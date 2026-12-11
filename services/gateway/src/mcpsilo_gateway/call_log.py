import json
import logging
import os
import re
import time
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import TypeVar

from mcpsilo_protocol import CALLS_ENABLED_FILE, CALLS_LOG_FILE
from pydantic import BaseModel, JsonValue

T = TypeVar("T")
logger = logging.getLogger(__name__)

CALL_LOG_FOLDER = Path("/calls")
CLIENT_HEADER = "x-mcpsilo-client"
# The masking rules below mirror extensions/chats/app/tracing.py - change both.
SECRET_NAME = re.compile(
    r"(access_?key|api_?key|token|secret|password|passwd|authorization|cookie|verify|credential|^sig$|signature|^pin$)",
    re.IGNORECASE,
)
TYPED_NAMES = frozenset({"value", "text", "prompt"})
URL_USERINFO = re.compile(r"((?:https?|wss?)://)[^\s/@\"'<>]+@")
URL_TAIL = re.compile(r"((?:(?:https?|wss?)://[^\s?#\"'<>]+)|(?<![\w.])/[\w\-./%~]*)[?#][^\s\"'<>]*")
SECRET_PARAM = re.compile(
    r"([\"']?)\b([A-Za-z_]*(?:token|secret|password|passwd|authorization|cookie|credential|signature|verify)|access_?key|api_?key|sig)\1"
    r"(\s*[=:]\s*)(\"(?:[^\"\\]|\\.)*\"|'[^']*'|(?:Bearer|Basic)\s+[^\s,;&\"'}]+|[^\s,;&\"'}]+)",
    re.IGNORECASE,
)
PROJECT_KEY_LINE = re.compile(r"(access key of this project:\s*)\S+", re.IGNORECASE)
HIDDEN = "***"


class CallRecord(BaseModel):
    time: str
    client: str
    tool: str
    arguments: dict[str, JsonValue]
    result: JsonValue = None
    error: str | None = None
    duration_ms: int


class CallLog:
    def __init__(self, folder: Path) -> None:
        self._folder = folder

    def enabled(self) -> bool:
        return (self._folder / CALLS_ENABLED_FILE).exists()

    async def logged(
        self,
        client: str,
        tool: str,
        arguments: dict[str, JsonValue],
        work: Callable[[], Awaitable[T]],
        shown: Callable[[T], JsonValue],
    ) -> T:
        started = time.monotonic()
        try:
            value = await work()
        except Exception as error:
            self._safely(started, client, tool, arguments, lambda: None, str(error))
            raise
        self._safely(started, client, tool, arguments, lambda: shown(value), None)
        return value

    def _safely(
        self,
        started: float,
        client: str,
        tool: str,
        arguments: dict[str, JsonValue],
        result: Callable[[], JsonValue],
        error: str | None,
    ) -> None:
        try:
            if self.enabled():
                self.record(started, client, tool, arguments, result=result(), error=error)
        except Exception:
            logger.exception("call log write failed for %s", tool)

    def record(
        self,
        started: float,
        client: str,
        tool: str,
        arguments: dict[str, JsonValue],
        result: JsonValue = None,
        error: str | None = None,
    ) -> None:
        if not self.enabled():
            return
        record = CallRecord(
            time=datetime.now(UTC).isoformat(timespec="milliseconds"),
            client=client,
            tool=tool,
            arguments={name: _masked(name, value, typed=True) for name, value in arguments.items()},
            result=_masked("", result),
            error=_clean(error) if error else error,
            duration_ms=round((time.monotonic() - started) * 1000),
        )
        descriptor = os.open(self._folder / CALLS_LOG_FILE, os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o600)
        with open(descriptor, "a", encoding="utf-8") as file:
            file.write(record.model_dump_json() + "\n")


def _masked(name: str, value: JsonValue, typed: bool = False) -> JsonValue:
    if name and SECRET_NAME.search(name) and value not in (None, ""):
        return HIDDEN
    if typed and name in TYPED_NAMES and isinstance(value, str):
        return f"[{len(value)} chars]"
    if isinstance(value, str):
        return _clean(value)
    if isinstance(value, dict):
        return {inner: _masked(inner, item, typed) for inner, item in value.items()}
    if isinstance(value, list):
        return [_masked(name, item, typed) for item in value]
    return value


def _clean(text: str) -> str:
    if text.lstrip()[:1] in ("{", "["):
        try:
            parsed = json.loads(text)
        except ValueError:
            parsed = None
        if isinstance(parsed, (dict, list)):
            return json.dumps(_masked("", parsed), ensure_ascii=False)
    text = URL_USERINFO.sub(lambda found: f"{found.group(1)}{HIDDEN}@", text)
    text = URL_TAIL.sub(lambda found: f"{found.group(1)}?{HIDDEN}", text)
    text = PROJECT_KEY_LINE.sub(lambda found: f"{found.group(1)}{HIDDEN}", text)
    return SECRET_PARAM.sub(_hide_param, text)


def _hide_param(found: re.Match[str]) -> str:
    quote, name, separator, value = found.group(1), found.group(2), found.group(3), found.group(4)
    hidden = f'"{HIDDEN}"' if value.startswith('"') else HIDDEN
    return f"{quote}{name}{quote}{separator}{hidden}"
