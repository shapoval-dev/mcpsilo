import logging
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
KEY_SHOWN = 4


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

    def started(self) -> float:
        return time.monotonic()

    async def logged(
        self,
        client: str,
        tool: str,
        arguments: dict[str, JsonValue],
        work: Callable[[], Awaitable[T]],
        shown: Callable[[T], JsonValue],
    ) -> T:
        started = self.started()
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
            arguments={name: _masked(name, value) for name, value in arguments.items()},
            result=result,
            error=error,
            duration_ms=round((time.monotonic() - started) * 1000),
        )
        with (self._folder / CALLS_LOG_FILE).open("a", encoding="utf-8") as file:
            file.write(record.model_dump_json() + "\n")


def _masked(name: str, value: JsonValue) -> JsonValue:
    if name == "access_key" and isinstance(value, str):
        return value[:KEY_SHOWN] + "***"
    return value
