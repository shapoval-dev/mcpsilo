import time
from datetime import UTC, datetime
from pathlib import Path

from mcpsilo_protocol import CALLS_ENABLED_FILE, CALLS_LOG_FILE
from pydantic import BaseModel, JsonValue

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

    def started(self) -> float:
        return time.monotonic()

    def record(
        self,
        started: float,
        client: str,
        tool: str,
        arguments: dict[str, JsonValue],
        result: JsonValue = None,
        error: str | None = None,
    ) -> None:
        if not (self._folder / CALLS_ENABLED_FILE).exists():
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
