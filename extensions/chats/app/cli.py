import argparse
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import config
import tracing
from client import WorkerSilent, log
from cmd_chat import (
    STOP_LIMIT_MINUTES,
    add_question_flags,
    add_wait_flag,
    command_ask,
    command_collect,
    command_drop,
    command_stop,
)
from cmd_info import (
    command_capture,
    command_ops,
    command_reload,
    command_selectors,
    command_sites,
    command_tasks,
)
from cmd_trace import command_log, command_trace
from retry import DEFAULT_LIMIT_MINUTES

from config import BROKER_URL, DEFAULT_SITES, SITES

PLAIN_ROUTES = {
    "sites": command_sites,
    "log": command_log,
    "trace": command_trace,
    "reload": command_reload,
    "selectors": command_selectors,
    "ops": command_ops,
    "tasks": command_tasks,
    "capture": command_capture,
}
CHAT_ROUTES = {"ask": command_ask, "collect": command_collect, "stop": command_stop, "drop": command_drop}


def add_ask_parser(commands: "argparse._SubParsersAction[argparse.ArgumentParser]") -> None:
    ask = commands.add_parser(
        "ask",
        help="a new question in one visit in one tab: project - chat - mode - model - effort - attachments - send - new chat with an empty field; "
             "with --task in a live chat - without a new chat; does not wait for the answer",
    )
    add_question_flags(ask)
    ask.add_argument("--to", help=f"services separated by commas or all (default {DEFAULT_SITES})")
    ask.add_argument("--task", help="task name: its chat is continued; last - the latest task")
    ask.add_argument("--new-chat", action="store_true", dest="new_chat",
                     help="continue the task in a new chat: the previous chat is forgotten (needed when the mode limit is used up)")
    ask.add_argument("--stop", action="store_true",
                     help="first stop the running answer in the task chat, then send (in the same tab)")
    add_wait_flag(ask, DEFAULT_LIMIT_MINUTES)


def add_collect_parser(commands: "argparse._SubParsersAction[argparse.ArgumentParser]") -> None:
    collect = commands.add_parser(
        "collect",
        help="collect the result from the chat in one visit in one tab: text, files, pictures, conversation; "
             "while the answer is being written or the chat is not returned - waits and repeats the visit (new tab) every 90 seconds",
    )
    collect.add_argument("--task", help="task: its chats and its last sent question")
    collect.add_argument("--url", help="chat address: without --task it judges by the last question of the chat itself, with --task it binds the chat to the task")
    collect.add_argument("--site", choices=list(SITES), help="only this service of the task, or the service of the address")
    collect.add_argument("--files", metavar="FOLDER", help="collect the answer files (sandbox:/mnt/data/...) into this folder")
    collect.add_argument("--last", type=int, help="with --files: only the last N files")
    collect.add_argument("--name", help="with --files: only files whose path contains this string")
    collect.add_argument("--images", metavar="FOLDER", help="collect the drawn pictures of the answer into this folder")
    collect.add_argument("--history", metavar="FILE", help="export the whole chat conversation into one file")
    collect.add_argument("--ask", action="store_true",
                         help="after collecting, in the same tab send the next question to the task chat (needs --task and the question text) and open a new chat")
    add_question_flags(collect)
    add_wait_flag(collect, DEFAULT_LIMIT_MINUTES)


def add_stop_parser(commands: "argparse._SubParsersAction[argparse.ArgumentParser]") -> None:
    stop = commands.add_parser("stop", help="stop the answer being written now in the task chats or in the chat at the address")
    stop.add_argument("task", nargs="?")
    stop.add_argument("--to", help="only these services")
    stop.add_argument("--url", help="chat address: stop the answer in it, without a task")
    stop.add_argument("--site", choices=list(SITES), help="chat service, if it cannot be told from the address")
    add_wait_flag(stop, STOP_LIMIT_MINUTES)
    drop = commands.add_parser("drop", help="end the collect waits of a task whose answer is already taken (from the answer file); the chat is not touched")
    drop.add_argument("task")
    drop.add_argument("--to", help="only these services")


def add_info_parsers(commands: "argparse._SubParsersAction[argparse.ArgumentParser]") -> None:
    log_command = commands.add_parser("log", help="extension journal")
    log_command.add_argument("-n", "--tail", type=int, default=40)
    log_command.add_argument("--follow", action="store_true", help="follow the journal")

    trace_command = commands.add_parser("trace", help="detailed trace: every step of the command, broker, extension and page")
    trace_command.add_argument("-n", "--tail", type=int, default=200, help="how many last entries (0 - all)")
    trace_command.add_argument("--task", help="only runs of this task")
    trace_command.add_argument("--run", help="only this run")
    trace_command.add_argument("--op", help="only this operation (op_id)")
    trace_command.add_argument("--site", choices=list(SITES))
    trace_command.add_argument("--grep", help="only entries containing this string")
    trace_command.add_argument("--raw", action="store_true", help="entries as they are, one JSON per line")
    trace_command.add_argument("--follow", action="store_true", help="follow the trace")

    commands.add_parser("reload", help="reload the extension after edits in its files")
    commands.add_parser("selectors", help="corrections to the page markers")
    commands.add_parser("sites", help="services and settings")
    commands.add_parser("ops", help="dictionary of operations")
    commands.add_parser("tasks", help="tasks and their chats")

    capture = commands.add_parser("capture", help="capture of the page exchange with the server")
    capture.add_argument("switch", nargs="?", choices=["on", "off"], help="turn the capture on or off")
    capture.add_argument("--name", help="snapshot file name")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="webchat", description="Operations on web chats through the browser extension.")
    parser.add_argument("--broker", default=BROKER_URL, help="address of the local broker")
    commands = parser.add_subparsers(dest="command", required=True)
    add_ask_parser(commands)
    add_collect_parser(commands)
    add_stop_parser(commands)
    add_info_parsers(commands)
    return parser


def main() -> int:
    config.keep_private()
    parser = build_parser()
    args = parser.parse_args()
    if args.command in ("log", "trace"):
        return PLAIN_ROUTES[args.command](args)
    if getattr(args, "task", None):
        tracing.TASK.set(args.task)
    tracing.process_start("cli", argv=tracing.safe_argv(sys.argv[1:]))
    code: int | str | None = 1
    try:
        code = CHAT_ROUTES[args.command](args, parser) if args.command in CHAT_ROUTES else PLAIN_ROUTES[args.command](args)
        return code
    except WorkerSilent as silent:
        log(str(silent))
        return 1
    except SystemExit as leaving:
        code = leaving.code
        raise
    finally:
        tracing.write("cli", "cli.exit", pid=os.getpid(), command=args.command, code=code)


if __name__ == "__main__":
    raise SystemExit(main())
