import hashlib
import json
import os
import subprocess
import sys
from contextvars import ContextVar
from datetime import UTC, datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from filelock import locked

from config import STATE_DIR, TOOL_DIR

TRACE_FILE = STATE_DIR / "trace.jsonl"
ROTATE_AT = 64 * 1024 * 1024
KEEP_ROTATED = 3
TEXT_LIMIT = 200
TEXT_HEAD = 100
LIST_LIMIT = 30
DEPTH_LIMIT = 5
CODE_GLOBS = ("app/*.py", "app/steps/*.py", "extension/core/*.js", "extension/sites/*.js", "extension/page/*.js", "contract.json")

RUN: ContextVar[str] = ContextVar("webchat_run", default="")
TASK: ContextVar[str] = ContextVar("webchat_task", default="")


def brief(value: object, depth: int = 0) -> object:
    if isinstance(value, str):
        return value if len(value) <= TEXT_LIMIT else f"{value[:TEXT_HEAD]}… [{len(value)} chars.]"
    if depth >= DEPTH_LIMIT:
        return "…"
    if isinstance(value, dict):
        return {str(key): brief(inner, depth + 1) for key, inner in value.items()}
    if isinstance(value, (list, tuple)):
        shown = [brief(inner, depth + 1) for inner in value[:LIST_LIMIT]]
        return shown + [f"… {len(value) - LIST_LIMIT} more"] if len(value) > LIST_LIMIT else shown
    return value


def moment(epoch_ms: float | None = None) -> str:
    when = datetime.fromtimestamp(epoch_ms / 1000, tz=UTC) if epoch_ms else datetime.now(UTC)
    return when.astimezone().isoformat(timespec="milliseconds")


def entry(src: str, ev: str, fields: dict[str, object]) -> dict[str, object]:
    head: dict[str, object] = {"at": moment(), "src": src, "ev": ev}
    if RUN.get():
        head["run"] = RUN.get()
    if TASK.get():
        head["task"] = TASK.get()
    return head | {key: value for key, value in fields.items() if value not in (None, "")}


def write(src: str, ev: str, **fields: object) -> None:
    append([entry(src, ev, fields)])


def append(entries: list[dict[str, object]]) -> None:
    if not entries:
        return
    lines = "".join(json.dumps(one, ensure_ascii=False, default=str) + "\n" for one in entries)
    try:
        with locked(TRACE_FILE):
            _rotate()
            with TRACE_FILE.open("a", encoding="utf-8") as handle:
                handle.write(lines)
    except OSError as error:
        print(f"trace is not written: {error}", file=sys.stderr, flush=True)


def _rotate() -> None:
    if not TRACE_FILE.exists() or TRACE_FILE.stat().st_size < ROTATE_AT:
        return
    for number in range(KEEP_ROTATED - 1, 0, -1):
        older = TRACE_FILE.with_suffix(f".jsonl.{number}")
        if older.exists():
            older.replace(TRACE_FILE.with_suffix(f".jsonl.{number + 1}"))
    TRACE_FILE.replace(TRACE_FILE.with_suffix(".jsonl.1"))


def code_version() -> dict[str, str]:
    digest = hashlib.sha1()
    for pattern in CODE_GLOBS:
        for path in sorted(TOOL_DIR.glob(pattern)):
            digest.update(path.name.encode())
            digest.update(path.read_bytes())
    version = {"code": digest.hexdigest()[:10], "dir": str(TOOL_DIR)}
    try:
        return version | {"commit": _git("rev-parse", "--short", "HEAD"), "branch": _git("branch", "--show-current")}
    except (OSError, subprocess.SubprocessError):
        return version | {"commit": "unknown"}


def _git(*args: str) -> str:
    found = subprocess.run(["git", "-C", str(TOOL_DIR), *args], capture_output=True, text=True, timeout=3, check=True)
    return found.stdout.strip()


def process_start(src: str, **fields: object) -> None:
    write(src, f"{src}.start", pid=os.getpid(), **code_version(), **fields)
