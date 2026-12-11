import hashlib
import json
import os
import re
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

# The masking rules below mirror services/gateway/src/mcpsilo_gateway/call_log.py - change both.
SECRET_KEY = re.compile(
    r"(access_?key|api_?key|token|secret|password|passwd|authorization|cookie|verify|credential|^sig$|signature|^pin$)",
    re.IGNORECASE,
)
CONTENT_KEYS = frozenset({"prompt", "asked", "text", "answer", "body", "history", "html", "content", "chunk", "data"})
CONTENT_FLAGS = frozenset({"--prompt"})
LENGTH_MARK = re.compile(r"^\[\d+ chars\.\]$|^\[hidden\]$")
URL_USERINFO = re.compile(r"((?:https?|wss?)://)[^\s/@\"'<>]+@")
URL_TAIL = re.compile(r"((?:(?:https?|wss?)://[^\s?#\"'<>]+)|(?<![\w.])/[\w\-./%~]*)[?#][^\s\"'<>]*")
SECRET_PARAM = re.compile(
    r"([\"']?)\b([A-Za-z_]*(?:token|secret|password|passwd|authorization|cookie|credential|signature|verify)|access_?key|api_?key|sig)\1"
    r"(\s*[=:]\s*)(\"(?:[^\"\\]|\\.)*\"|'[^']*'|(?:Bearer|Basic)\s+[^\s,;&\"'}]+|[^\s,;&\"'}]+)",
    re.IGNORECASE,
)
PROJECT_KEY_LINE = re.compile(r"(access key of this project:\s*)\S+", re.IGNORECASE)
HIDDEN = "***"

RUN: ContextVar[str] = ContextVar("webchat_run", default="")
TASK: ContextVar[str] = ContextVar("webchat_task", default="")


def brief(value: object, key: str = "") -> object:
    return _shorten(redact(value, key))


def _shorten(value: object, depth: int = 0) -> object:
    if isinstance(value, str):
        return value if len(value) <= TEXT_LIMIT else f"{value[:TEXT_HEAD]}… [{len(value)} chars.]"
    if depth >= DEPTH_LIMIT:
        return "…"
    if isinstance(value, dict):
        return {str(key): _shorten(inner, depth + 1) for key, inner in value.items()}
    if isinstance(value, (list, tuple)):
        shown = [_shorten(inner, depth + 1) for inner in value[:LIST_LIMIT]]
        return shown + [f"… {len(value) - LIST_LIMIT} more"] if len(value) > LIST_LIMIT else shown
    return value


def safe_argv(argv: list[str]) -> list[str]:
    shown: list[str] = []
    hide_next = False
    for part in argv:
        if hide_next:
            shown.append(f"[{len(part)} chars.]")
            hide_next = False
            continue
        flag, sep, rest = part.partition("=")
        if flag in CONTENT_FLAGS or (flag.startswith("--") and SECRET_KEY.search(flag.lstrip("-"))):
            if sep:
                shown.append(f"{flag}=[{len(rest)} chars.]")
            else:
                shown.append(part)
                hide_next = True
            continue
        shown.append(clean_text(part))
    return shown


def clean_text(text: str) -> str:
    if text.lstrip()[:1] in ("{", "["):
        try:
            parsed = json.loads(text)
        except ValueError:
            parsed = None
        if isinstance(parsed, (dict, list)):
            return json.dumps(redact(parsed, content=True), ensure_ascii=False)
    text = URL_USERINFO.sub(lambda found: f"{found.group(1)}{HIDDEN}@", text)
    text = URL_TAIL.sub(lambda found: f"{found.group(1)}?{HIDDEN}", text)
    text = PROJECT_KEY_LINE.sub(lambda found: f"{found.group(1)}{HIDDEN}", text)
    return SECRET_PARAM.sub(_hide_param, text)


def redact(value: object, key: str = "", content: bool = False) -> object:
    if isinstance(value, str) and LENGTH_MARK.match(value):
        return value
    if key and SECRET_KEY.search(key):
        return HIDDEN if value not in (None, "") else value
    if not content and key in CONTENT_KEYS and value not in (None, ""):
        return f"[{len(value)} chars.]" if isinstance(value, str) else "[hidden]"
    if isinstance(value, str):
        return clean_text(value)
    if isinstance(value, dict):
        return {str(inner_key): redact(inner, str(inner_key), content) for inner_key, inner in value.items()}
    if isinstance(value, (list, tuple)):
        return [redact(inner, key, content) for inner in value]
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
    lines = "".join(json.dumps(redact(one), ensure_ascii=False, default=str) + "\n" for one in entries)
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


def _hide_param(found: re.Match[str]) -> str:
    quote, name, separator, value = found.group(1), found.group(2), found.group(3), found.group(4)
    hidden = f'"{HIDDEN}"' if value.startswith('"') else HIDDEN
    return f"{quote}{name}{quote}{separator}{hidden}"
