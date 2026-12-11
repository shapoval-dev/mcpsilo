import sys
import time
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))

from checking import (
    IN_CHAT,
    NOT_LOADED,
    PAGE_SILENT_MARK,
    SEND_SKEW,
    UNREACHABLE_MARKS,
    Verdict,
    judge,
    track,
)
from client import Result, WorkerSilent
from visit import Visit

READY = "ready"
NEW_CHAT = "new_chat"
WRITING = "writing"
THROTTLED = "throttled"
FAILED = "failed"

KIND_OF_STATE = {"done": READY, "writing": WRITING, "throttled": THROTTLED}
OPEN_TIMEOUT = 120.0
DOWNLOAD_TIMEOUT = 180.0


@dataclass(frozen=True)
class Download:
    folder: Path
    last: int | None = None
    name: str | None = None


@dataclass(frozen=True)
class Expectation:
    prompt: str = ""
    sent_at: float = 0.0
    before: dict[str, Any] = field(default_factory=dict)
    research: bool = False

    @property
    def asks_for_ours(self) -> bool:
        return bool(self.prompt and self.sent_at)


@dataclass(frozen=True)
class Landing:
    kind: str
    verdict: Verdict | None = None
    look: dict[str, Any] = field(default_factory=dict)
    value: dict[str, Any] = field(default_factory=dict)

    @property
    def state(self) -> str:
        return self.verdict.state if self.verdict else "done"

    @property
    def detail(self) -> str:
        return self.verdict.detail if self.verdict else ""

    @property
    def retry_after(self) -> float:
        return self.verdict.retry_after if self.verdict else 0.0

    @property
    def retryable(self) -> bool:
        return self.kind in (WRITING, THROTTLED) or self.state == "unreachable"


def fresh() -> Landing:
    return Landing(NEW_CHAT)


def look_at_chat(visit: Visit, url: str, expectation: Expectation, download: Download | None) -> Landing:
    request: dict[str, Any] = {}
    # A deep research report lives only in the conversation data, not in the page text.
    if expectation.research:
        request["history"] = True
    if download:
        request["download"] = True
        if expectation.sent_at:
            request["since"] = expectation.sent_at - SEND_SKEW
        request.update({key: value for key, value in (("last", download.last), ("name", download.name)) if value})
    try:
        got = visit.open_chat(url, request, DOWNLOAD_TIMEOUT if download else OPEN_TIMEOUT)
    except WorkerSilent as silent:
        return Landing(FAILED, Verdict("error", str(silent), error_kind=NOT_LOADED))
    return classify(got, url, expectation)


def classify(got: Result, url: str, expectation: Expectation) -> Landing:
    if not got.ok:
        note = got.note or ""
        not_started = note.startswith("could not start:") and any(mark in note for mark in UNREACHABLE_MARKS)
        if (not_started or note.startswith(PAGE_SILENT_MARK)) and not got.value.get("gave_up"):
            return Landing(FAILED, Verdict("unreachable", note))
        return Landing(FAILED, Verdict("error", f"{got.op}: {got.status} - {got.note}", error_kind=NOT_LOADED))
    verdict = judge(got.value, url, expectation.prompt, expectation.sent_at, expectation.before)
    files = got.value.get("files")
    if verdict.state == "done" and (files or got.value.get("files_error")):
        verdict = replace(verdict, files=tuple(files or ()), files_error=str(got.value.get("files_error") or ""))
    look: dict[str, Any] = {}
    if verdict.state in ("writing", "done") or (verdict.state == "error" and verdict.error_kind == IN_CHAT):
        look, verdict = track(expectation.before, verdict, time.time())
    kind = KIND_OF_STATE.get(verdict.state, FAILED)
    if verdict.state == "not_delivered" and not expectation.asks_for_ours:
        kind = READY
    return Landing(kind, verdict, look, got.value)
