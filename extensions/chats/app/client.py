import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any, Callable, Optional

sys.path.insert(0, str(Path(__file__).resolve().parent))

import browser
import contract
import tracing
from config import BROKER_URL, EXTENSION_DIR, load_preferences

BROKER_SCRIPT = Path(__file__).resolve().parent / "broker.py"
POLL_SECONDS = 1.5
POLL_FAILURE_LIMIT = 5
# The extension asks the broker for work at least every half minute, also while
# an operation runs; this much silence means it is gone, not busy.
STALL_LIMIT = 90.0
WAIT_TIMEOUT = 3.0
HEALTH_EVERY = 5.0
EXTENSION_CEILING_EXTRA = 300.0
CEILING_MARGIN = 60.0


class BrokerDown(Exception):
    pass


class WorkerSilent(Exception):
    """The extension stopped polling the broker: no answer will come, stop waiting."""

    def __init__(self, site: str, op: str, since: Optional[float], stage: str = "") -> None:
        self.site = site
        self.op = op
        self.since = since
        self.stage = stage
        when = f"since {datetime.fromtimestamp(since):%H:%M}" if since else "never during the broker uptime"
        what = {
            "queued": f"{op} was never taken from the queue",
            "handed": f"{op} was taken, but the work was not started",
            "running": f"{op} was taken into work, and the extension went silent",
        }.get(stage, f"{op} is not queued")
        # Once the send was handed over, the question may already be in the chat:
        # repeating the command would ask it a second time.
        self.sent = op == "chat.send" and stage in ("handed", "running")
        self.lead = f"extension is offline {when}: {what} - there will be no answer."
        if self.sent:
            tail = "the question may already be in the chat - do not send it again blindly, check the chat first: webchat.py check"
        elif op == "chat.delete" and stage in ("handed", "running"):
            tail = "the chat may already be deleted - check it in the service before deleting again"
        else:
            tail = "check the browser and repeat the command"
        super().__init__(f"{self.lead} Nothing was sent again; {tail}.")


@dataclass
class Result:
    site: str
    op: str
    status: str = "queued"
    note: str = ""
    value: dict[str, Any] = field(default_factory=dict)

    @property
    def ok(self) -> bool:
        return self.status == "done"

    def need(self, key: str) -> Any:
        if not self.ok:
            raise OperationFailed(self)
        return self.value.get(key)


class OperationFailed(Exception):
    def __init__(self, result: Result) -> None:
        super().__init__(f"[{result.site}] {result.op}: {result.status}" + (f" - {result.note}" if result.note else ""))
        self.result = result


def log(message: str) -> None:
    print(message, file=sys.stderr, flush=True)
    tracing.write("cli", "say", pid=os.getpid(), msg=message)


class Broker:
    def __init__(self, url: str = BROKER_URL, project: str = "") -> None:
        self.url = url.rstrip("/")
        # The run number is born upstream: all commands of one shoot carry
        # the same number, otherwise the final cleanup does not recognise its tabs.
        self.run_id = os.environ.get("WEBCHAT_WORK_ID") or uuid.uuid4().hex[:12]
        tracing.RUN.set(self.run_id)
        self.project = project or load_preferences()["project"]
        self.task = tracing.TASK.get()
        self.wait_id = uuid.uuid4().hex[:12]
        self.started_at = time.time()
        self.silent: Optional[WorkerSilent] = None
        # The last "worker seen" mark, the monotonic moment it stands for, and
        # the monotonic moment it was looked at.
        self._seen: Optional[tuple[float, float, float]] = None

    def alive(self) -> bool:
        try:
            return bool(self._get("/health", timeout=2).get("ok"))
        except BrokerDown:
            return False

    def ensure_running(self) -> None:
        if self.alive():
            return
        port = self.url.rsplit(":", 1)[-1]
        log(f"starting the broker on port {port}")
        subprocess.Popen(
            [sys.executable, str(BROKER_SCRIPT), "--port", port],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            start_new_session=True,
        )
        deadline = time.monotonic() + 15
        while time.monotonic() < deadline:
            if self.alive():
                return
            time.sleep(0.5)
        raise SystemExit("the broker did not start - start it yourself: python3 app/broker.py")

    def log_lines(self, tail: int) -> list[str]:
        return self._get(f"/log?tail={tail}").get("lines", [])

    def wire_state(self) -> dict[str, Any]:
        return self._get("/wire")

    def wire_switch(self, on: bool, name: str = "") -> dict[str, Any]:
        return self._post("/wire/switch", {"on": on, "name": name})

    def worker_silent_for(self) -> float:
        seen = self._get("/health").get("worker_seen_at") or 0
        return time.time() - seen if seen else float("inf")

    def _worker_silence(self) -> tuple[float, float]:
        """Seconds the extension has not polled, and the wall-clock mark (0 - never).

        Counted on the monotonic clock, which stands still while the machine
        sleeps: right after a resume the extension has not had its turn to poll
        yet, and the wall-clock gap is the sleep, not silence."""
        seen = self._get("/health").get("worker_seen_at") or 0
        if not seen:
            return float("inf"), 0.0
        now = time.monotonic()
        wall = max(0.0, time.time() - seen)
        if self._seen and self._seen[0] == seen:
            stood = self._seen[1]
        else:
            # A new mark appeared after the previous look, so it is not older than that look.
            stood = max(now - wall, self._seen[2]) if self._seen else now - wall
        self._seen = (seen, stood, now)
        return min(wall, now - stood), seen

    def _check_worker(self, site: str, op: str, stage: str = "") -> None:
        """Raises WorkerSilent once the extension has not polled for STALL_LIMIT seconds."""
        try:
            silent, seen = self._worker_silence()
        except BrokerDown:
            return
        if silent <= STALL_LIMIT:
            return
        self.silent = WorkerSilent(site, op, seen or None, stage)
        tracing.write("cli", "worker.silent", site=site, op=op, stage=stage, silent_s=round(silent, 1), msg=str(self.silent))
        raise self.silent

    def call(
        self,
        site: str,
        op: str,
        args: Optional[dict[str, Any]] = None,
        timeout: float = 0.0,
        close: bool = False,
        on_progress: Optional[Callable[[dict[str, Any]], None]] = None,
    ) -> Result:
        args = args or {}
        contract.check(op, args)
        # Nothing is queued for an extension that is already gone: a queued
        # operation could run much later, when nobody waits for it any more.
        self._check_worker(site, op)
        return self._call_once(site, op, args, timeout, close, on_progress)

    def _call_once(
        self,
        site: str,
        op: str,
        args: dict[str, Any],
        timeout: float,
        close: bool,
        on_progress: Callable[[dict[str, Any]], None] | None,
    ) -> Result:
        item = {
            "site": site, "op": op, "args": args, "timeout": timeout,
            "close": close, "run_id": self.run_id, "project": self.project, "task": self.task,
        }
        started = time.monotonic()
        batch = self._post("/batch", {"ops": [item]})
        op_id = batch["ops"][0]
        tracing.write("cli", "call.sent", pid=os.getpid(), site=site, op=op, op_id=op_id, args=tracing.brief(args),
                    timeout=timeout, close=close)
        result = self._await(batch["batch_id"], op_id, site, op, timeout, on_progress)
        tracing.write("cli", "call.result", pid=os.getpid(), site=site, op=op, op_id=op_id, status=result.status,
                    note=result.note, ms=round((time.monotonic() - started) * 1000), value=tracing.brief(result.value))
        return result

    def leave(self, site: str, op: str) -> bool:
        """Queues an op without waiting for it: the extension runs it if it comes
        back before the broker gives the op up. False - the broker is down."""
        item = {
            "site": site, "op": op, "args": {}, "timeout": 60,
            "close": False, "run_id": self.run_id, "project": self.project, "task": self.task,
        }
        try:
            batch = self._post("/batch", {"ops": [item]})
        except SystemExit:
            return False
        tracing.write("cli", "call.left", pid=os.getpid(), site=site, op=op, op_id=batch["ops"][0])
        return True

    def _await(
        self,
        batch_id: str,
        op_id: str,
        site: str,
        op: str,
        timeout: float,
        on_progress: Optional[Callable[[dict[str, Any]], None]],
    ) -> Result:
        result = Result(site=site, op=op)
        deadline = time.monotonic() + timeout + EXTENSION_CEILING_EXTRA + CEILING_MARGIN if timeout > 0 else None
        failures = 0
        seen_progress: dict[str, Any] = {}
        checked = time.monotonic()
        while deadline is None or time.monotonic() < deadline:
            try:
                state = self._get(f"/batch/{batch_id}")
                failures = 0
            except BrokerDown as error:
                failures += 1
                tracing.write("cli", "broker.unreachable", site=site, op=op, op_id=op_id, failures=failures, note=str(error))
                if failures >= POLL_FAILURE_LIMIT:
                    return Result(site=site, op=op, status="lost", note=f"connection to the broker lost: {error}")
                time.sleep(POLL_SECONDS)
                continue
            body = state["ops"][0]
            result.status, result.note, result.value = body["status"], body["note"], body["value"]
            if on_progress and body.get("progress") and body["progress"] != seen_progress:
                seen_progress = body["progress"]
                on_progress(seen_progress)
            if result.status not in contract.WAITING:
                return result
            if time.monotonic() - checked >= HEALTH_EVERY:
                checked = time.monotonic()
                try:
                    self._check_worker(site, op, result.status)
                except WorkerSilent as silent:
                    self._cancel(op_id, str(silent))
                    raise
            time.sleep(POLL_SECONDS)
        return Result(site=site, op=op, status="timeout", note="the broker did not return a result in time")

    def _cancel(self, op_id: str, note: str) -> None:
        """Withdraws an op nobody waits for; a broker without this route just keeps it until its own sweep."""
        request = urllib.request.Request(
            f"{self.url}/op/{op_id}/cancel",
            data=json.dumps({"note": note}).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=5):
                pass
        except (OSError, urllib.error.URLError, ValueError):
            pass

    def _get(self, path: str, timeout: float = 30) -> dict[str, Any]:
        try:
            with urllib.request.urlopen(f"{self.url}{path}", timeout=timeout) as response:
                return json.load(response)
        except (OSError, urllib.error.URLError, ValueError) as error:
            raise BrokerDown(str(error))

    def mark_wait(self, site: str, next_at: float, url: str = "") -> bool:
        """Say when the next chat visit is due; True when the owner cancelled this chat."""
        payload = {
            "wait_id": self.wait_id, "run_id": self.run_id, "site": site, "task": self.task,
            "project": self.project, "started_at": self.started_at, "next_at": next_at, "url": url,
        }
        try:
            return bool(self._post("/wait", payload, timeout=WAIT_TIMEOUT).get("cancelled"))
        except SystemExit:
            return False

    def end_wait(self, site: str) -> None:
        try:
            self._post("/wait/done", {"wait_id": self.wait_id, "site": site}, timeout=WAIT_TIMEOUT)
        except SystemExit:
            pass

    def _post(self, path: str, payload: dict[str, Any], timeout: float = 30) -> dict[str, Any]:
        request = urllib.request.Request(
            f"{self.url}{path}",
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                return json.load(response)
        except urllib.error.HTTPError as error:
            raise SystemExit(f"the broker refused: {error}")
        except (OSError, urllib.error.URLError) as error:
            raise SystemExit(f"broker unavailable: {error}")


def require_worker(broker: Broker, wait_seconds: float = 60.0) -> None:
    if broker.worker_silent_for() <= STALL_LIMIT:
        return

    if not browser.is_running():
        failure = browser.start()
        if failure:
            log(f"the browser is not running and could not be started: {failure}")
        else:
            log("the browser was not running - started it, waiting for the extension")
            wait_seconds = max(wait_seconds, 90.0)

    log(f"extension is offline - waiting up to {int(wait_seconds)} s (extension folder: {EXTENSION_DIR})")

    deadline = time.time() + wait_seconds

    while time.time() < deadline:
        time.sleep(2)

        if broker.worker_silent_for() <= STALL_LIMIT:
            log("extension is online, continuing")

            return

    raise SystemExit(
        "the extension never came online - the browser is running, but the extension is off "
        f"or not installed (folder: {EXTENSION_DIR}). Turn it on at chrome://extensions and repeat the command; "
        "the question is saved and not lost."
    )
