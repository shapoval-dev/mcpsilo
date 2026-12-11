import argparse
import base64
import hashlib
import ipaddress
import json
import re
import sys
import threading
import time
import uuid
from dataclasses import asdict, dataclass, field
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Callable, Optional
from urllib.parse import urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parent))

import config
import contract
import tracing
from config import EXTENSION_DIR, LOG_FILE, STATE_DIR, load_selector_overrides
from contract import WAITING

JOURNAL_FILE = STATE_DIR / "journal.jsonl"
RESULTS_DIR = STATE_DIR / "results"
WIRE_DIR = STATE_DIR / "wire"
WIRE_SWITCH = STATE_DIR / "wire.on"
WIRE_CEILING = 200 * 1024 * 1024

QUEUE_LIMIT = 240.0
CLEANUP_LIMIT = 86400.0
HANDOVER_LIMIT = 45.0
IDLE_LIMIT = 180.0
HANDOVER_TRIES = 1
NET_EVENTS = ("installed", "request", "response", "response.failed", "stream.body", "stream.end", "stream.skip",
              "socket.open", "socket.send", "lifecycle")
NET_FIELDS = ("id", "method", "url", "status", "kind", "waited", "chars", "reason", "note", "transport", "state",
              "readyState", "seq")


@dataclass
class OpRecord:
    op_id: str
    batch_id: str
    site: str
    op: str
    args: dict[str, Any]
    timeout: float
    close: bool
    run_id: str = ""
    project: str = ""
    task: str = ""
    status: str = "queued"
    note: str = ""
    value: dict[str, Any] = field(default_factory=dict)
    progress: dict[str, Any] = field(default_factory=dict)
    submitted_at: float = 0.0
    queued_at: float = 0.0
    taken_at: float = 0.0
    touched_at: float = 0.0
    handovers: int = 0
    finished: bool = False
    finished_at: float = 0.0
    ended: str = ""
    code: str = ""

    def repeatable(self) -> bool:
        known = contract.OPERATIONS.get(self.op)
        return bool(known and known.repeatable)

    def handout(self) -> dict[str, Any]:
        return {
            "op_id": self.op_id,
            "site": self.site,
            "op": self.op,
            "args": self.args,
            "timeout": self.timeout,
            "close": self.close,
            "run_id": self.run_id,
            "project": self.project,
            "repeatable": self.repeatable(),
        }

    def report(self) -> dict[str, Any]:
        body = asdict(self)
        for key in ("submitted_at", "queued_at", "taken_at", "touched_at", "handovers", "finished"):
            body.pop(key)
        return body

    def since_submit_ms(self) -> int:
        return round((time.monotonic() - self.submitted_at) * 1000)


WAIT_GRACE = 120.0
CANCEL_KEEP = 86400.0
PROBLEM_WINDOW = 1800.0
PROBLEM_LIMIT = 5
STARTED_AT = time.time()


@dataclass
class WaitRecord:
    wait_id: str
    run_id: str
    site: str
    task: str
    project: str
    started_at: float
    next_at: float
    url: str = ""

    def chat(self) -> str:
        return f"{self.task or self.wait_id}/{self.site}"


class Waits:
    """Commands that sleep between chat visits: shown to the owner and stoppable.

    Cancelling a chat stops every command on it that started before the cancel; later commands run.
    """

    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.records: dict[str, WaitRecord] = {}
        self.cancels: dict[str, float] = {}

    def mark(self, payload: dict[str, Any]) -> dict[str, Any]:
        record = WaitRecord(
            wait_id=str(payload["wait_id"]), run_id=str(payload.get("run_id") or ""), site=str(payload["site"]),
            task=str(payload.get("task") or ""), project=str(payload.get("project") or ""),
            started_at=float(payload["started_at"]), next_at=float(payload["next_at"]),
            url=str(payload.get("url") or ""),
        )
        with self.lock:
            self.records[f"{record.wait_id}/{record.site}"] = record
            cancelled = self.cancels.get(record.chat(), 0.0) >= record.started_at
        return {"cancelled": cancelled}

    def done(self, payload: dict[str, Any]) -> dict[str, Any]:
        with self.lock:
            self.records.pop(f"{payload['wait_id']}/{payload['site']}", None)
        return {"ok": True}

    def cancel(self, payload: dict[str, Any]) -> dict[str, Any]:
        chat = f"{payload.get('task') or payload['wait_id']}/{payload['site']}"
        with self.lock:
            self.cancels[chat] = time.time()
        tracing.write("broker", "wait.cancelled", chat=chat)
        return {"ok": True}

    def live(self) -> dict[str, Any]:
        now = time.time()
        with self.lock:
            for key in [key for key, record in self.records.items() if record.next_at + WAIT_GRACE < now]:
                del self.records[key]
            for chat in [chat for chat, at in self.cancels.items() if at + CANCEL_KEEP < now]:
                del self.cancels[chat]
            return {"waits": [asdict(record) for record in self.records.values()
                              if self.cancels.get(record.chat(), 0.0) < record.started_at]}


def trace_op(ev: str, record: OpRecord, **fields: object) -> None:
    tracing.write("broker", ev, run=record.run_id, op_id=record.op_id, op=record.op, site=record.site, **fields)


def _went_wrong(record: OpRecord) -> bool:
    if record.status == "failed":
        return True
    if record.status == "lost":
        return record.ended != "cancelled"
    return record.status == "done" and bool(record.value.get("unsure"))


class Exchange:
    def __init__(self) -> None:
        self.gate = threading.Condition()
        self.records: dict[str, OpRecord] = {}
        self.batches: dict[str, list[str]] = {}
        self.queue: list[str] = []
        self.worker_seen_at: float = 0.0
        self.worker_born_at: float = 0.0

    def submit(self, payload: dict[str, Any]) -> dict[str, Any]:
        batch_id = uuid.uuid4().hex[:12]
        created: list[str] = []
        now = time.monotonic()
        with self.gate:
            for item in payload["ops"]:
                record = OpRecord(
                    op_id=uuid.uuid4().hex[:12],
                    batch_id=batch_id,
                    site=item["site"],
                    op=item["op"],
                    args=item.get("args") or {},
                    timeout=float(item.get("timeout") or 0),
                    close=bool(item.get("close", False)),
                    run_id=str(item.get("run_id") or ""),
                    project=str(item.get("project") or ""),
                    task=str(item.get("task") or ""),
                    submitted_at=now,
                    queued_at=now,
                )
                self.records[record.op_id] = record
                self.queue.append(record.op_id)
                created.append(record.op_id)
                trace_op(
                    "op.queued", record, batch=batch_id, args=tracing.brief(record.args), timeout=record.timeout,
                    close=record.close, project=record.project, repeatable=record.repeatable(), queue=len(self.queue),
                )
            self.batches[batch_id] = created
            self.gate.notify_all()
        return {"batch_id": batch_id, "ops": created}

    def take(self, wait_seconds: float, born_at: float = 0.0) -> Optional[dict[str, Any]]:
        deadline = time.monotonic() + wait_seconds
        with self.gate:
            self.worker_seen_at = time.time()
            self.worker_born_at = born_at or self.worker_born_at
            while True:
                if self.queue:
                    record = self.records[self.queue.pop(0)]
                    record.status = "handed"
                    record.taken_at = record.touched_at = time.monotonic()
                    trace_op("op.handed", record, waited_ms=round((record.taken_at - record.queued_at) * 1000))
                    return record.handout()
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    return None
                self.gate.wait(remaining)
                self.worker_seen_at = time.time()

    def seen(self, born_at: float = 0.0) -> dict[str, Any]:
        """The extension is alive but takes no new work right now (its hands are full)."""
        with self.gate:
            self.worker_seen_at = time.time()
            self.worker_born_at = born_at or self.worker_born_at
        return {"ok": True}

    def cancel(self, op_id: str, note: str) -> dict[str, Any]:
        """The caller stopped waiting: a queued op must not run later behind its back."""
        with self.gate:
            record = self.records.get(op_id)
            if not record or record.finished:
                return {"ok": False}
            self._give_up(record, note or "the client stopped waiting", "op.cancelled", "cancelled")
            self.gate.notify_all()
            return {"ok": True, "was": "queued" if record.taken_at == 0.0 else "taken"}

    def touch(self, op_id: str, progress: Optional[dict[str, Any]] = None) -> bool:
        with self.gate:
            record = self.records.get(op_id)
            if not record or record.finished:
                return False
            record.touched_at = time.monotonic()
            if progress is not None and progress != record.progress:
                trace_op("op.progress", record, progress=tracing.brief(progress))
            if progress is not None:
                record.progress = progress
            if record.status in ("queued", "handed"):
                trace_op("op.running", record, since_ms=record.since_submit_ms())
                record.status = "running"
                if op_id in self.queue:
                    self.queue.remove(op_id)
            return True

    def finish(self, op_id: str, payload: dict[str, Any]) -> str:
        with self.gate:
            record = self.records.get(op_id)
            if not record:
                tracing.write("broker", "op.orphan", op_id=op_id, status=payload.get("status"), note=payload.get("note"))
                self._save_orphan(op_id, payload)
                return "unknown"
            if record.finished:
                trace_op("op.late", record, status=payload.get("status"), note=payload.get("note"), was=record.status)
                self._save_late(record, payload)
                return "duplicate"
            if op_id in self.queue:
                self.queue.remove(op_id)
            record.status = payload.get("status", "done")
            record.value = payload.get("value") or {}
            record.note = payload.get("note", "")
            record.code = str(payload.get("code") or "")
            record.finished = True
            record.finished_at = time.time()
            record.ended = "reported"
            trace_op(
                "op.finished", record, status=record.status, note=record.note, total_ms=record.since_submit_ms(),
                value=tracing.brief(record.value),
            )
            self._journal(record)
            self.gate.notify_all()
            return "stored"

    def batch(self, batch_id: str) -> Optional[dict[str, Any]]:
        with self.gate:
            ops = self.batches.get(batch_id)
            if ops is None:
                return None
            return {"batch_id": batch_id, "ops": [self.records[op_id].report() for op_id in ops]}

    def recent(self, limit: int = 15) -> dict[str, Any]:
        with self.gate:
            records = list(self.records.values())[-limit:]
            return {"ops": [record.report() | {"waiting": record.status in WAITING} for record in records]}

    def problems(self, window: float = PROBLEM_WINDOW, limit: int = PROBLEM_LIMIT) -> dict[str, Any]:
        """Work that ended badly a short while ago: failed, lost without a
        cancel, or done without a confirmation. Housekeeping ops are left out."""
        since = time.time() - window
        with self.gate:
            found = [
                record for record in self.records.values()
                if record.finished_at >= since and not record.op.startswith("system.") and _went_wrong(record)
            ]
            found.sort(key=lambda record: record.finished_at, reverse=True)
            return {"ops": [record.report() for record in found[:limit]]}

    def health(self) -> dict[str, Any]:
        with self.gate:
            return {
                "ok": True, "worker_seen_at": self.worker_seen_at, "worker_born_at": self.worker_born_at,
                "queued": len(self.queue),
                "now": time.time(), "started_at": STARTED_AT,
            }

    def sweep(self, now: float) -> None:
        with self.gate:
            for record in self.records.values():
                if record.finished or record.status not in WAITING:
                    continue
                if record.status == "queued":
                    if now - record.queued_at >= (CLEANUP_LIMIT if record.op == "system.close" else QUEUE_LIMIT):
                        self._give_up(record, "nobody took the job - the extension is off or not installed")
                    continue
                limit = IDLE_LIMIT if record.status == "running" else HANDOVER_LIMIT
                if now - record.touched_at < limit:
                    continue
                # Handed out and never acknowledged: the extension never began
                # it (a long poll left by an extension that was just reloaded),
                # so nothing reached the service - it is handed out once more.
                # Anything acknowledged is never handed out again: a repeat
                # would reach the service without the caller asking for it.
                if record.status == "handed" and record.handovers < HANDOVER_TRIES:
                    self._hand_again(record)
                    continue
                self._give_up(record, "the extension took the job and went silent - not repeating; if the work is still needed, run the command again"
                              if record.repeatable() else
                              "the extension went silent, and this operation must not be repeated - it is visible in the service, check there")
            self.gate.notify_all()

    def _give_up(self, record: OpRecord, reason: str, ev: str = "op.lost", ended: str = "lost") -> None:
        trace_op(ev, record, note=reason, was=record.status, total_ms=record.since_submit_ms())
        record.status = "lost"
        record.note = reason
        record.finished = True
        record.finished_at = time.time()
        record.ended = ended
        if record.op_id in self.queue:
            self.queue.remove(record.op_id)
        self._journal(record)

    def _hand_again(self, record: OpRecord) -> None:
        record.handovers += 1
        trace_op("op.handed_again", record, note="the extension did not confirm the start - it did not reach the service, handing over again")
        record.status = "queued"
        record.queued_at = time.monotonic()
        record.taken_at = record.touched_at = 0.0
        if record.op_id not in self.queue:
            self.queue.append(record.op_id)

    def _journal(self, record: OpRecord) -> None:
        entry = {
            "at": datetime.now().isoformat(timespec="seconds"),
            "op_id": record.op_id,
            "site": record.site,
            "op": record.op,
            "status": record.status,
            "note": tracing.clean_text(record.note),
        }
        try:
            STATE_DIR.mkdir(parents=True, exist_ok=True)
            with JOURNAL_FILE.open("a", encoding="utf-8") as handle:
                handle.write(json.dumps(entry, ensure_ascii=False) + "\n")
            if record.value.get("text"):
                RESULTS_DIR.mkdir(parents=True, exist_ok=True)
                (RESULTS_DIR / f"{record.op_id}.json").write_text(
                    json.dumps(record.report(), ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
                )
        except OSError as error:
            print(f"journal is not written: {error}", flush=True)

    def _save_late(self, record: OpRecord, payload: dict[str, Any]) -> None:
        if not (payload.get("value") or {}).get("text"):
            return
        self._save_orphan(f"late-{record.op_id}", payload)
        print(f"late answer for {record.site} {record.op} saved to {RESULTS_DIR}", flush=True)

    def _save_orphan(self, op_id: str, payload: dict[str, Any]) -> None:
        if not (payload.get("value") or {}).get("text"):
            return
        try:
            RESULTS_DIR.mkdir(parents=True, exist_ok=True)
            (RESULTS_DIR / f"orphan-{op_id}.json").write_text(
                json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
            )
            print(f"answer for the forgotten operation {op_id} saved to {RESULTS_DIR}", flush=True)
        except OSError as error:
            print(f"orphan answer not saved: {error}", flush=True)


EXCHANGE = Exchange()
WAITS = Waits()


def write_log(payload: dict[str, Any]) -> tuple[int, Any]:
    line = "  ".join([
        datetime.now().strftime("%H:%M:%S"),
        f"{tracing.clean_text(str(payload.get('source', '?'))):<8}",
        tracing.clean_text(str(payload.get("text", ""))),
    ])
    tracing.write(
        "ext", "say", site=payload.get("source"), op_id=payload.get("op_id"), op=payload.get("op"),
        run=payload.get("run"), tab=payload.get("tab"), msg=str(payload.get("text", "")),
    )
    try:
        STATE_DIR.mkdir(parents=True, exist_ok=True)
        with LOG_FILE.open("a", encoding="utf-8") as handle:
            handle.write(line + "\n")
    except OSError as error:
        return 500, {"error": str(error)}
    return 200, {"ok": True}


def _error_of(body: object) -> str:
    if isinstance(body, dict) and isinstance(body.get("error"), str):
        return body["error"]
    return f"[{type(body).__name__}]"


def write_trace(payload: dict[str, Any]) -> tuple[int, Any]:
    entries: list[dict[str, object]] = []
    for event in payload.get("events") or []:
        if not isinstance(event, dict) or not event.get("ev"):
            continue
        skipped = ("at", "src", "ev", "msg")
        fields = {key: tracing.brief(value, key) for key, value in event.items() if key not in skipped}
        entries.append({
            "at": tracing.moment(float(event.get("at") or 0) or None),
            "src": str(event.get("src") or "ext"),
            "ev": str(event["ev"]),
            **({"msg": str(event["msg"])} if event.get("msg") else {}),
            **{key: value for key, value in fields.items() if value not in (None, "")},
        })
    tracing.append(entries)
    return 200, {"ok": True, "kept": len(entries)}


def trace_page_network(payload: dict[str, Any]) -> None:
    entries: list[dict[str, object]] = []
    for event in payload.get("events") or []:
        kind = event.get("type")
        if kind not in NET_EVENTS:
            continue
        fields: dict[str, object] = {key: event[key] for key in NET_FIELDS if event.get(key) not in (None, "")}
        for bulky in ("body", "text"):
            if event.get(bulky):
                fields[f"{bulky}_chars"] = len(str(event[bulky]))
        if kind == "installed":
            fields["missed"] = len(event.get("missed") or [])
        entries.append({
            "at": tracing.moment(float(event.get("at") or 0) or None),
            "src": "net",
            "ev": f"net.{kind}",
            "site": payload.get("site") or None,
            "op_id": payload.get("op_id") or None,
            "tab": payload.get("tab_id"),
            "page": payload.get("url") if kind == "installed" else None,
            **{key: tracing.brief(value, key) for key, value in fields.items()},
        })
    tracing.append([{key: value for key, value in one.items() if value not in (None, "")} for one in entries])


def wire_state() -> dict[str, Any]:
    if not WIRE_SWITCH.exists():
        return {"on": False, "file": ""}
    name = WIRE_SWITCH.read_text(encoding="utf-8").strip()
    return {"on": True, "file": str(WIRE_DIR / name) if name else ""}


PRIVATE_URL = re.compile(r"(^|/)(api/auth|auth|login|oauth|sessions?)(/|$)", re.IGNORECASE)


def write_wire(payload: dict[str, Any]) -> tuple[int, Any]:
    trace_page_network(payload)
    state = wire_state()
    if not state["on"] or not state["file"]:
        return 200, {"ok": True, "kept": False}
    path = Path(state["file"])
    try:
        if path.exists() and path.stat().st_size > WIRE_CEILING:
            return 200, {"ok": True, "kept": False, "note": "the snapshot grew past the ceiling"}
        WIRE_DIR.mkdir(parents=True, exist_ok=True)
        with path.open("a", encoding="utf-8") as handle:
            for event in payload.get("events") or []:
                if PRIVATE_URL.search(urlsplit(str(event.get("url") or "")).path):
                    continue
                handle.write(json.dumps(tracing.redact({
                    "site": payload.get("site", ""),
                    "op_id": payload.get("op_id", ""),
                    "tab_id": payload.get("tab_id"),
                    "page": payload.get("url", ""),
                    **event,
                }, content=True), ensure_ascii=False) + "\n")
    except OSError as error:
        return 500, {"error": str(error)}
    return 200, {"ok": True, "kept": True}


def switch_wire(payload: dict[str, Any]) -> tuple[int, Any]:
    if payload.get("on"):
        name = str(payload.get("name") or datetime.now().strftime("%Y%m%d-%H%M%S")) + ".jsonl"
        WIRE_DIR.mkdir(parents=True, exist_ok=True)
        (WIRE_DIR / name).touch()
        STATE_DIR.mkdir(parents=True, exist_ok=True)
        WIRE_SWITCH.write_text(name, encoding="utf-8")
    elif WIRE_SWITCH.exists():
        WIRE_SWITCH.unlink()
    return 200, wire_state()


def read_log(query: dict[str, str]) -> tuple[int, Any]:
    if not LOG_FILE.exists():
        return 200, {"lines": []}
    lines = LOG_FILE.read_text(encoding="utf-8").splitlines()
    return 200, {"lines": lines[-int(query.get("tail", 40)):]}

Route = tuple[str, re.Pattern[str], Callable[..., tuple[int, Any]]]


def route_table() -> list[Route]:
    return [
        ("GET", re.compile(r"^/health$"), lambda query: (200, EXCHANGE.health())),
        ("GET", re.compile(r"^/next$"), lambda query: (200, EXCHANGE.take(float(query.get("wait", 25)), float(query.get("born_at", 0))) or {})),
        ("GET", re.compile(r"^/log$"), read_log),
        ("GET", re.compile(r"^/selectors$"), lambda query: (200, load_selector_overrides())),
        ("POST", re.compile(r"^/log$"), write_log),
        ("POST", re.compile(r"^/trace$"), write_trace),
        ("POST", re.compile(r"^/wire$"), write_wire),
        ("GET", re.compile(r"^/wire$"), lambda query: (200, wire_state())),
        ("POST", re.compile(r"^/wire/switch$"), switch_wire),
        ("GET", re.compile(r"^/ops$"), lambda query: (200, EXCHANGE.recent(int(query.get("limit", 15))))),
        ("GET", re.compile(r"^/batch/(?P<batch_id>\w+)$"), _batch),
        ("POST", re.compile(r"^/batch$"), lambda body: (200, EXCHANGE.submit(body))),
        ("POST", re.compile(r"^/op/(?P<op_id>\w+)/ack$"), lambda body, op_id: (200, {"ok": EXCHANGE.touch(op_id)})),
        ("POST", re.compile(r"^/op/(?P<op_id>\w+)/progress$"), lambda body, op_id: (200, {"ok": EXCHANGE.touch(op_id, body)})),
        ("POST", re.compile(r"^/op/(?P<op_id>\w+)/result$"), _result),
        ("POST", re.compile(r"^/op/(?P<op_id>\w+)/cancel$"), lambda body, op_id: (200, EXCHANGE.cancel(op_id, str(body.get("note") or "")))),
        ("POST", re.compile(r"^/seen$"), lambda body: (200, EXCHANGE.seen(float(body.get("born_at") or 0)))),
        ("GET", re.compile(r"^/waits$"), lambda query: (200, WAITS.live())),
        ("GET", re.compile(r"^/problems$"), lambda query: (200, EXCHANGE.problems())),
        ("POST", re.compile(r"^/wait$"), lambda body: (200, WAITS.mark(body))),
        ("POST", re.compile(r"^/wait/done$"), lambda body: (200, WAITS.done(body))),
        ("POST", re.compile(r"^/wait/cancel$"), lambda body: (200, WAITS.cancel(body))),
    ]


def _batch(query: dict[str, str], batch_id: str) -> tuple[int, Any]:
    state = EXCHANGE.batch(batch_id)
    return (200, state) if state else (404, {"error": "no such batch"})


def _result(body: dict[str, Any], op_id: str) -> tuple[int, Any]:
    outcome = EXCHANGE.finish(op_id, body)
    if outcome == "unknown":
        return 404, {"ok": False, "outcome": outcome}
    return 200, {"ok": True, "outcome": outcome}


def _extension_origin() -> str:
    """The origin of this tool's own extension: its ID follows from the fixed key in the manifest."""
    key = json.loads((EXTENSION_DIR / "manifest.json").read_text(encoding="utf-8"))["key"]
    digest = hashlib.sha256(base64.b64decode(key, validate=True)).hexdigest()[:32]
    return "chrome-extension://" + digest.translate(str.maketrans("0123456789abcdef", "abcdefghijklmnop"))


EXTENSION_ORIGIN = _extension_origin()


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    routes = route_table()

    def caller_allowed(self) -> bool:
        origin = self.headers.get("Origin")
        return origin is None or origin == EXTENSION_ORIGIN

    def log_message(self, *args: Any) -> None:
        pass

    def do_OPTIONS(self) -> None:
        if not self.caller_allowed():
            self._send(403, {"error": "the broker answers only its own extension"})
            return
        self._send(204, {})

    def do_GET(self) -> None:
        path, _, raw_query = self.path.partition("?")
        query = dict(pair.split("=", 1) for pair in raw_query.split("&") if "=" in pair)
        self._dispatch("GET", path, query)

    def do_POST(self) -> None:
        self._dispatch("POST", self.path.partition("?")[0], self._body())

    def _dispatch(self, method: str, path: str, payload: Any) -> None:
        if not self.caller_allowed():
            print(f"refused the page {self.headers.get('Origin')} - it asked for {method} {path}", flush=True)
            tracing.write("broker", "http.refused", method=method, path=path, origin=self.headers.get("Origin"))
            self._send(403, {"error": "the broker answers only its own extension"})
            return
        for verb, pattern, handler in self.routes:
            if verb != method:
                continue
            found = pattern.match(path)
            if not found:
                continue
            try:
                code, body = handler(payload, **found.groupdict())
            except (KeyError, TypeError, ValueError) as error:
                code, body = 400, {"error": f"the broker did not understand the request: {error}"}
            if code >= 400:
                tracing.write(
                    "broker", "http.error", method=method, path=path, code=code, error=tracing.brief(_error_of(body)),
                )
            self._send(code, body)
            return
        tracing.write("broker", "http.error", method=method, path=path, code=404, body="unknown path")
        self._send(404, {"error": "unknown path"})

    def _send(self, code: int, body: Any) -> None:
        data = json.dumps(body, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        origin = self.headers.get("Origin")
        if origin == EXTENSION_ORIGIN:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.end_headers()
        self.wfile.write(data)

    def _body(self) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length", 0) or 0)
        raw = self.rfile.read(length) if length > 0 else b""
        try:
            return json.loads(raw or b"{}")
        except ValueError:
            return {}


def watchdog(poll: float = 15.0) -> None:
    while True:
        time.sleep(poll)
        EXCHANGE.sweep(time.monotonic())


def loopback(value: str) -> str:
    try:
        address = ipaddress.ip_address(value)
    except ValueError:
        raise argparse.ArgumentTypeError(f"the broker listens only on the loopback address, not '{value}'")
    if not address.is_loopback:
        raise argparse.ArgumentTypeError(f"the broker listens only on the loopback address, not '{value}'")
    return value


def main() -> int:
    parser = argparse.ArgumentParser(description="Local intermediary between the command and the browser extension.")
    parser.add_argument("--host", default="127.0.0.1", type=loopback)
    parser.add_argument("--port", type=int, default=8766)
    config.keep_private()
    args = parser.parse_args()
    threading.Thread(target=watchdog, daemon=True).start()
    print(f"broker listening on http://{args.host}:{args.port}", flush=True)
    tracing.process_start("broker", host=args.host, port=args.port)
    ThreadingHTTPServer((args.host, args.port), Handler).serve_forever()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
