import argparse
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))

import store
import tracing
from checking import EXIT_CODES, worst
from cli_args import TASK_NAME, chat_site, new_task_id, pairs, read_prompt
from client import Broker, log, require_worker
from delivery import DELIVERY_WORDS
from journal import Journal
from landing import Download
from pipeline import Plan, assemble
from rounds import RoundOpener
from runner import Job, Outcome, run_all, send_row
from steps import Question, Takeout, Tuning

from config import (
    AUTO_MODEL,
    DEFAULT_SITES,
    SITES,
    load_preferences,
    resolve_sites,
)

STOP_LIMIT_MINUTES = 10.0
ASK_EXIT = {"limited": 5}


@dataclass(frozen=True)
class Asking:
    prompt: str
    project: str
    preferences: dict[str, Any]
    modes: dict[str, str]
    models: dict[str, str]
    efforts: dict[str, str]
    attachments: tuple[str, ...]
    research: bool
    title: str
    out: str


def add_question_flags(parser: argparse.ArgumentParser) -> None:
    question = parser.add_mutually_exclusive_group()
    question.add_argument("--prompt", help="question text")
    question.add_argument("--prompt-file", help="file with the question (or - for standard input)")
    parser.add_argument("--project", help="project name for this request (default - the configured project, not saved)")
    parser.add_argument("--mode", action="append", metavar="SERVICE=MODE")
    parser.add_argument("--model", action="append", metavar="SERVICE=MODEL")
    parser.add_argument("--effort", action="append", metavar="SERVICE=LEVEL")
    parser.add_argument("--title", help="task title")
    parser.add_argument("--out", help="round folder: the question and the answer that collect will put there")
    parser.add_argument("--research", action="store_true",
                        help="deep research (ChatGPT - Глубокое исследование, Claude - Research)")
    parser.add_argument("--attach", action="append", metavar="FILE", help="attach a local file (can be repeated)")


def add_wait_flag(parser: argparse.ArgumentParser, default: float) -> None:
    parser.add_argument("--for", type=float, dest="limit_minutes", default=default, metavar="MINUTES",
                        help=f"how many minutes to repeat visits while the chat is being written, did not open or the service did not return it (default {default:g})")


def read_asking(args: argparse.Namespace, parser: argparse.ArgumentParser) -> Asking:
    prompt = read_prompt(args, parser).strip()
    if not prompt:
        parser.error("empty request")
    preferences = load_preferences()
    project = (args.project.strip() if args.project else preferences["project"]).strip()
    if not project:
        parser.error("no project set: a chat is created only inside a project, name it with --project")
    attachments: list[str] = []
    for raw in args.attach or []:
        found = Path(raw).expanduser().resolve()
        if not found.is_file():
            parser.error(f"no file for --attach: {found}")
        attachments.append(str(found))
    return Asking(
        prompt=prompt, project=project, preferences=preferences,
        modes=pairs(args.mode, "--mode"), models=pairs(args.model, "--model"), efforts=pairs(args.effort, "--effort"),
        attachments=tuple(attachments), research=args.research, title=args.title or "", out=args.out or "",
    )


def tuning_for(asking: Asking, key: str) -> Tuning:
    chosen = asking.preferences["sites"].get(key, {})
    return Tuning(
        mode=asking.modes.get(key, chosen.get("mode", "")),
        model=asking.models.get(key, chosen.get("model", "")),
        effort=asking.efforts.get(key, chosen.get("effort", "")),
        never=tuple(chosen.get("never") or ()),
        skip=tuple(chosen.get("skip") or ()),
        retune=key in asking.modes or key in asking.models or key in asking.efforts,
    )


def ask_context(asking: Asking, key: str, task_id: str, opener: RoundOpener) -> dict[str, Any]:
    return {
        "project": asking.project,
        "tuning": tuning_for(asking, key),
        "question": Question(asking.prompt, asking.attachments, asking.research),
        "task_id": task_id,
        "begin_round": opener,
    }


def log_tuning(asking: Asking, key: str, tuning: Tuning, follows: bool) -> None:
    if follows and not tuning.retune:
        log(f"[{key}] continuing the chat: leaving mode and model alone, will check the effort level before sending ({tuning.effort or '-'})")
        return
    model = "the latest main chat model (auto)" if tuning.model == AUTO_MODEL else tuning.model
    log(f"[{key}] mode: {tuning.mode or '-'}   model: {model or '-'}   level: {tuning.effort or '-'}   project: {asking.project or '-'}")


def pick_task(args: argparse.Namespace, parser: argparse.ArgumentParser) -> tuple[str, str]:
    wanted = args.task
    if wanted in ("last", "последняя"):
        wanted = store.latest_task()
        if not wanted:
            parser.error("nothing to continue: there has been no task yet")
    if wanted and not TASK_NAME.match(wanted):
        parser.error("task name - Latin letters, digits, hyphen and underscore, up to 60 characters")
    return wanted or "", wanted or new_task_id()


def start_broker(url: str, project: str = "") -> Broker:
    broker = Broker(url, project=project)
    broker.ensure_running()
    require_worker(broker)
    return broker


UNCOLLECTED = ("sent", "unconfirmed", "lost", "writing", "stalled", "throttled", "unreachable")


def command_ask(args: argparse.Namespace, parser: argparse.ArgumentParser) -> int:
    asking = read_asking(args, parser)
    wanted, task_id = pick_task(args, parser)
    chosen = [site.key for site in resolve_sites(args.to or DEFAULT_SITES)]
    follow: dict[str, str] = {}
    tracing.TASK.set(task_id)
    if wanted:
        known = store.exists(wanted)
        follow = store.live_chats(wanted) if known else {}
        if follow and not args.to:
            chosen = [key for key in follow if key in SITES]
        if args.new_chat:
            follow = {key: url for key, url in follow.items() if key not in chosen}
            log(f"task '{wanted}': continuing in a NEW chat ({', '.join(chosen)}); the previous chat stays bound until the new one is sent")
        log(f"task '{wanted}': {'continuing in ' + ', '.join(follow) if follow else 'no chat yet - will create one in the project'}")
    else:
        recent = store.latest_task()
        log("starting a NEW conversation without a task name - better to name it: --task <task-name>"
            + (f"; the last one was {recent}" if recent else ""))
    if asking.research and "deepseek" in chosen:
        parser.error("DeepSeek has no deep research - --research is only for chatgpt and claude")
    if args.stop and any(key not in follow for key in chosen):
        parser.error("--stop works only in the live chat of a task: --task <name> that already has one")
    if not args.stop:
        waiting = [key for key in chosen if key in follow and store.last_sent(wanted, key)[2].get("status") in UNCOLLECTED]
        if waiting:
            parser.error(
                f"the previous question in {', '.join(waiting)} is sent and its answer is not collected yet - "
                f"one chat, one question: collect it first (webchat.py collect --task {wanted}), "
                "or, to correct the question, send the new one with --stop"
            )

    first = start_broker(args.broker, asking.project)
    log(f"task {task_id}, run {first.run_id}: detailed trace - webchat.py trace --task {task_id}")
    opener = RoundOpener(task_id, asking.title, asking.prompt, chosen, asking.out)
    jobs = []
    for key in chosen:
        log_tuning(asking, key, tuning_for(asking, key), key in follow)
        jobs.append(Job(
            broker=Broker(args.broker, project=asking.project), site=key,
            pipeline=assemble(Plan(stop=args.stop, ask=True, new_chat=key not in follow)),
            chat_url=follow.get(key, ""), limit_seconds=args.limit_minutes * 60,
            context=ask_context(asking, key, task_id, opener),
        ))
    outcomes = run_all(jobs)
    return print_asked(outcomes, task_id, opener)


def print_row(row: dict[str, Any]) -> None:
    print(f"{SITES[row['site']].title:<10} {row['status']:<12} {row.get('url') or '-'}")
    if row.get("note"):
        print(f"{'':<10} {row['note']}")
    if row.get("delivery"):
        print(f"{'':<10} delivery: {DELIVERY_WORDS.get(row['delivery'], row['delivery'])}")
    if row.get("draft_left"):
        print(f"{'':<10} WARNING: the typed text may stay as a draft in the browser: {row['draft_left']}")


def print_asked(outcomes: list[Outcome], task_id: str, opener: RoundOpener) -> int:
    rows = [send_row(outcome) for outcome in outcomes]
    print()
    for row in rows:
        print_row(row)
    if opener.out_dir:
        print(f"\nrequest: {opener.out_dir / 'prompt.md'}")
        print(f"task: {task_id}   round {opener.number}   {store.task_dir(task_id)}")
    if any(row["status"] in ("sent", "unconfirmed") for row in rows):
        print(f"collect the answer: webchat.py collect --task {task_id}  (waits by itself and repeats the visit every 90 seconds)")
    states = {row["status"] for row in rows}
    if states == {"sent"}:
        return 0 if all(row.get("url") for row in rows) else 1
    return ASK_EXIT.get(next(iter(states)), 1) if len(states) == 1 else 1


def collect_targets(args: argparse.Namespace, parser: argparse.ArgumentParser) -> dict[str, str]:
    url = (args.url or "").strip()
    if url and not url.startswith("https://"):
        parser.error("need the full chat address, starting with https://")
    if args.task and not TASK_NAME.match(args.task):
        parser.error("task name - Latin letters, digits, hyphen and underscore, up to 60 characters")
    if not args.task and not url:
        parser.error("name a task or a chat address: collect --task <task> | collect --url <address>")
    if url:
        site = args.site or chat_site(url)
        if not site:
            parser.error(f"could not tell the service from the address - name it: --site ({url})")
        return {site: url}
    if not store.exists(args.task):
        raise SystemExit(f"task '{args.task}' is not in the storage")
    targets = {key: chat for key, chat in store.live_chats(args.task).items() if not args.site or key == args.site}
    if not targets:
        raise SystemExit(f"task '{args.task}' has no live chat{' in ' + args.site if args.site else ''}")
    return targets


def takeout_of(args: argparse.Namespace, parser: argparse.ArgumentParser) -> Takeout:
    if (args.last or args.name) and not args.files:
        parser.error("--last and --name work only together with --files")
    return Takeout(
        files=Download(Path(args.files).expanduser(), args.last, args.name) if args.files else None,
        images=Path(args.images).expanduser() if args.images else None,
        history=Path(args.history).expanduser() if args.history else None,
    )


def command_collect(args: argparse.Namespace, parser: argparse.ArgumentParser) -> int:
    targets = collect_targets(args, parser)
    if args.history and len(targets) > 1:
        sites = ", ".join(targets)
        parser.error(f"--history writes one file, but the task has several services ({sites}) - name one: --site")
    takeout = takeout_of(args, parser)
    asking = read_asking(args, parser) if args.ask else None
    if args.ask and not args.task:
        parser.error("--ask works only with --task: the new question goes to the task chat")
    if args.task:
        tracing.TASK.set(args.task)
    first = start_broker(args.broker, asking.project if asking else "")
    opener = RoundOpener(args.task or "", asking.title, asking.prompt, list(targets), asking.out) if asking else None
    jobs = []
    for key, url in targets.items():
        context: dict[str, Any] = {"takeout": takeout, "task_id": args.task or ""}
        if asking and opener:
            context.update(ask_context(asking, key, args.task, opener))
            log_tuning(asking, key, tuning_for(asking, key), True)
        jobs.append(Job(
            broker=first if len(targets) == 1 else Broker(args.broker, project=asking.project if asking else ""),
            site=key, pipeline=assemble(Plan(collect=True, ask=asking is not None)), chat_url=url,
            limit_seconds=args.limit_minutes * 60, journal=Journal(args.task, key, url), context=context,
        ))
    return run_collect(jobs, opener)


def run_collect(jobs: list[Job], opener: RoundOpener | None) -> int:
    states: list[str] = []
    for outcome in run_all(jobs):
        print_lines(outcome)
        state = outcome.halt.state if outcome.halt else "done"
        if opener and opener.number:
            row = send_row(outcome)
            print_row(row)
            state = state if outcome.halt else "done" if row["status"] == "sent" else "error"
        states.append(state if state in EXIT_CODES else "error")
    if opener and opener.out_dir:
        print(f"\nrequest: {opener.out_dir / 'prompt.md'}   round {opener.number}")
    return worst(states)


def print_lines(outcome: Outcome) -> None:
    title = SITES[outcome.site].title
    lines = outcome.ctx.lines
    for index, line in enumerate(lines):
        print(f"{title if index == 0 else '':<10} {line}")
    if outcome.halt:
        print(f"{title if not lines else '':<10} {outcome.halt.state:<14} {outcome.halt.detail}")


def command_drop(args: argparse.Namespace, parser: argparse.ArgumentParser) -> int:
    """The answer came as a file: the collect of this task has nothing left to wait for.
    Its waits end as from the popup Cancel; the chat and its answer are not touched."""
    if not store.exists(args.task):
        raise SystemExit(f"task '{args.task}' is not in the storage")
    only = [site.key for site in resolve_sites(args.to)] if args.to else None
    sites = [site for site in store.live_chats(args.task) if not only or site in only]
    if not sites:
        print("this task has no live chats")
        return 0
    broker = Broker(args.broker)
    for site in sites:
        broker.cancel_wait(args.task, site)
        print(f"{site}: the collect wait of task {args.task} is ended; the chat is not touched")
    return 0


def command_stop(args: argparse.Namespace, parser: argparse.ArgumentParser) -> int:
    if args.url:
        url = args.url.strip()
        site = args.site or chat_site(url)
        if not site:
            raise SystemExit(f"could not tell the service from the address - name it: --site chatgpt|claude ({url})")
        live = {site: url}
    else:
        if not args.task:
            raise SystemExit("name a task or a chat address: webchat.py stop <task> | webchat.py stop --url <chat address>")
        only = [site.key for site in resolve_sites(args.to)] if args.to else None
        if not store.exists(args.task):
            raise SystemExit(f"task '{args.task}' is not in the storage")
        live = {site: url for site, url in store.live_chats(args.task).items() if not only or site in only}
    if not live:
        print("this task has no live chats")
        return 0
    start_broker(args.broker)
    jobs = [
        Job(broker=Broker(args.broker), site=key, pipeline=assemble(Plan(stop=True)), chat_url=url,
            limit_seconds=args.limit_minutes * 60)
        for key, url in live.items()
    ]
    failed = 0
    for outcome in run_all(jobs):
        print_lines(outcome)
        failed += 1 if outcome.halt else 0
    return 1 if failed else 0
