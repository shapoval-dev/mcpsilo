"""Generate one group of frames from an images.prompt.md brief through the web-chat skill.

A group is one chat (one task of the skill): the first message carries the set
header, the group header and the first frame; every next message carries only
its own frame. Each frame is two visits of one tab each: `ask` (send, then a new
chat with an empty field) and `collect --images` (waits for the answer with its own
90-second retries and takes the pictures in the same visit). Pictures are told
apart by id, so an earlier frame is never mistaken for the new one.
"""

from __future__ import annotations

import argparse
import re
import shutil
import subprocess
import sys
from pathlib import Path

ENTRY = Path(__file__).resolve().parent / "webchat.py"
sys.path.insert(0, str(ENTRY.parent / "app"))

import store

SITE = "chatgpt"
DONE = 0
STATES = {1: "error", 2: "writing", 3: "unreachable", 4: "not_delivered", 5: "limited", 6: "stalled", 7: "throttled"}


def skill(*arguments: str, text: str = "") -> tuple[int, str]:
    completed = subprocess.run(
        [sys.executable, str(ENTRY), *arguments], input=text, capture_output=True, text=True, timeout=7200, check=False,
    )
    return completed.returncode, (completed.stdout + completed.stderr).strip()


def parse(brief: Path) -> tuple[str, list[dict]]:
    text = brief.read_text()
    header = text.split("---", 2)[1].strip()
    groups: list[dict] = []
    for chunk in re.split(r"^# (?=Group )", text, flags=re.M)[1:]:
        title, _, body = chunk.partition("\n")
        frames = []
        for frame_chunk in re.split(r"^## ", body, flags=re.M)[1:]:
            head, _, rest = frame_chunk.partition("\n")
            name, _, ratio = head.partition(" - ")
            paragraph = re.split(r"\n#{1,2} ", rest)[0]
            paragraph = paragraph.split("\n\n", 1)[1] if paragraph.lstrip().startswith("tags:") else paragraph
            frames.append({"name": name.strip(), "ratio": ratio.strip(), "text": paragraph.strip()})
        groups.append({
            "title": title.strip(),
            "contract": re.split(r"^## ", body, flags=re.M)[0].strip(),
            "frames": frames,
        })
    return header, groups


# The group header is read by two parties: the person running the shoot and the generator, to which it
# goes verbatim. Instructions to the executor - which references to attach, in which
# order to shoot, how many frames are planned - are not addressed to the generator, and
# it reads them as talk about attachments: it asks for the source instead of a picture.
SERVICE_KEYS = (
    "group", "name", "order", "group_order", "target_count", "target_frames",
    "references", "attach_references", "sequence", "allowed_changes_later",
)


# Set header lines that people and the media library index need, but the generator does not:
# tags and the set name do not go to the generator (skill images, references/prompting/brief-file.md).
INDEX_KEYS = ("set", "kind", "niche", "tags")


def spoken_header(header: str) -> str:
    """Set header without index lines - only what holds for every frame."""
    kept = [line for line in header.splitlines()
            if not re.match(rf"^\s*(?:{'|'.join(INDEX_KEYS)})\s*:", line)]
    return "\n".join(kept).strip()


def located(folder: Path, name: str) -> Path:
    """Where a frame or reference lives: by the path from the header, else the only file with this name in the set subfolders."""
    direct = folder / name
    if direct.is_file():
        return direct
    found = sorted(folder.rglob(Path(name).name))
    if len(found) > 1:
        raise RuntimeError(f"{name}: several files with this name in the set folder: {', '.join(str(p.relative_to(folder)) for p in found)}")
    return found[0] if found else direct


def spoken(contract: str) -> str:
    """Group header without service lines - what describes the frame, nothing more."""
    kept = [line for line in contract.splitlines()
            if not re.match(rf"^\s*(?:{'|'.join(SERVICE_KEYS)})\s*:", line)]
    return "\n".join(kept).strip()


def remember(folder: Path, line: str) -> None:
    """The journal is kept AS WE GO: it is needed exactly when the run has failed."""
    (folder / "shots.log").open("a", encoding="utf-8").write(line.rstrip() + "\n")


def chat_of(folder: Path, group: str) -> str:
    """Chat address of this group, if one was already created."""
    log = folder / "shots.log"
    if not log.is_file():
        return ""
    for line in reversed(log.read_text(encoding="utf-8").splitlines()):
        if line.startswith(f"chat\t{group}\t"):
            return line.split("\t")[2]
    return ""


def references(contract: str, folder: Path) -> list[Path]:
    line = re.search(r"^\s*(?:attach_)?references?:\s*(.+)$", contract, flags=re.M)
    if not line or "none" in line.group(1).lower():
        return []
    names = re.findall(r"[\w./-]+\.png", line.group(1))
    return [path for path in (located(folder, name) for name in names) if path.is_file()]


def task_of(folder: Path, group: str) -> str:
    """The skill's task for this group: one task - one chat."""
    slug = re.sub(r"[^A-Za-z0-9]+", "-", f"frames-{folder.name}-{group}").strip("-").lower()
    return slug[:60].rstrip("-")


def bind(task: str, chat: str) -> None:
    """A group shot before the skill kept tasks still lives in its chat."""
    if chat and not store.live_chats(task).get(SITE):
        if not store.exists(task):
            store.create(task, task)
        store.remember_chat(task, SITE, chat)


def send(task: str, text: str, attachments: list[Path]) -> str:
    """One send (one visit); nothing is ever sent a second time on its own."""
    arguments = ["ask", "--task", task, "--to", SITE, "--prompt-file", "-",
                 "--mode", f"{SITE}=", "--model", f"{SITE}=", "--effort", f"{SITE}=", "--for", "1"]
    for path in attachments:
        arguments += ["--attach", str(path.resolve())]
    code, said = skill(*arguments, text=text)
    if code != 0:
        raise RuntimeError(f"ask failed (code {code}):\n{said[-1500:]}")
    chat = store.live_chats(task).get(SITE, "")
    if not chat:
        raise RuntimeError(f"ask succeeded, but the chat address of task {task} is not recorded:\n{said[-800:]}")
    return chat


def pictures(task: str, wait_minutes: float) -> dict[str, Path]:
    """One visit: waits for the answer, then takes every picture of the chat; id -> file."""
    folder = store.task_dir(task) / "frames-images"
    shutil.rmtree(folder, ignore_errors=True)
    code, said = skill("collect", "--task", task, "--site", SITE, "--images", str(folder), "--for", str(wait_minutes))
    if code != DONE:
        raise RuntimeError(f"collect: {STATES.get(code, f'code {code}')} - the owner decides whether to wait or retry\n{said[-1500:]}")
    return {path.stem: path for path in sorted(folder.glob("*")) if path.is_file()} if folder.is_dir() else {}


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("brief", type=Path)
    parser.add_argument("--group", required=True, help="group number or part of its title")
    parser.add_argument("--only", type=int, default=0, help="make this many first frames of the group")
    parser.add_argument("--limit", type=int, default=0, help="shoot this many remaining frames and stop")
    parser.add_argument("--wait", type=float, default=60.0, help="how many minutes to wait for the answer to one frame (collect retries the visit every 90 seconds by itself)")
    arguments = parser.parse_args()

    folder = arguments.brief.parent
    header, groups = parse(arguments.brief)
    picked = [g for g in groups if arguments.group.lower() in g["title"].lower()]
    if len(picked) != 1:
        print(f"groups: {[g['title'] for g in groups]}", file=sys.stderr)
        return 1
    group = picked[0]
    frames = group["frames"][: arguments.only] if arguments.only else group["frames"]
    missing = [f for f in frames if located(folder, f["name"]).is_file()]
    frames = [f for f in frames if f not in missing]
    if missing:
        print(f'already there, skipping: {", ".join(f["name"] for f in missing)}')
    if arguments.limit:
        frames = frames[: arguments.limit]
    if not frames:
        print("all frames of the group are already shot")
        return 0

    print(f'{group["title"]}: frames to shoot: {len(frames)}')
    task = task_of(folder, group["title"])
    log = folder / "shots.log"
    got = [line.split("\t") for line in log.read_text(encoding="utf-8").splitlines()] if log.is_file() else []
    known = [line[3] for line in got if line[0] == "got" and line[1] == group["title"] and len(line) > 3]
    # One chat per group: a failed run returns to where it was.
    known_chat = chat_of(folder, group["title"])
    if known_chat:
        bind(task, known_chat)
        print(f"continuing in the previous chat: {known_chat} (task {task})")
        inside = set(pictures(task, 1.0))
        if inside - set(known):
            print(f"the chat has {len(inside)} pictures, {len(known)} collected - there is an uncollected one, deal with it before ordering a new one")
            return 1
        known = sorted(set(known) | inside)
    for position, frame in enumerate(frames):
        first = not known_chat and position == 0
        if first:
            parts = [f'There is no source photograph. Create one new photorealistic image from scratch, {frame["ratio"]}, PNG.']
            parts += [f"SET CONTRACT\n{spoken_header(header)}", f'GROUP CONTRACT\n{spoken(group["contract"])}']
        else:
            parts = [f'Create one new photorealistic image from scratch, {frame["ratio"]}, PNG.']
        parts.append(f'FRAME\n{frame["text"]}')
        attachments = references(group["contract"], folder) if first else []
        for path in attachments:
            remember(folder, f'attach\t{group["title"]}\t{path.name}')
        prompt = "\n\n".join(parts)
        chat = send(task, prompt, attachments)
        print(f'sent: {frame["name"]} -> {chat}')
        if not known_chat:
            known_chat = chat
            remember(folder, f'chat\t{group["title"]}\t{known_chat}')
        remember(folder, f'sent\t{group["title"]}\t{frame["name"]}')

        found = pictures(task, arguments.wait)
        fresh = [identifier for identifier in found if identifier not in known]
        if len(fresh) != 1:
            # The model answered with text, or drew several: that is the owner's call, not a resend.
            print(f"frame {frame['name']}: new pictures {len(fresh)}; the model answer is in the round folder of the task {store.task_dir(task)}")
            return 1
        known.append(fresh[0])
        destination = located(folder, frame["name"])
        destination.write_bytes(found[fresh[0]].read_bytes())
        # Sidecar - exactly what went to the generator (rules/images.md).
        destination.with_suffix(".prompt.md").write_text(prompt, encoding="utf-8")
        size = destination.stat().st_size
        print(f'shot: {destination.name}, {size} bytes')
        remember(folder, f'got\t{group["title"]}\t{frame["name"]}\t{fresh[0]}\t{size}')

    print("group shot")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
