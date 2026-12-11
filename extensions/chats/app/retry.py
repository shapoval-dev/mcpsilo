import sys
import time
from collections.abc import Callable
from dataclasses import replace
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from client import log
from steps import Halt

RETRY_PAUSE = 90.0
# After the first 429 of a job its own visits go twice as rarely, until the job ends; other jobs keep RETRY_PAUSE.
THROTTLED_PAUSE = RETRY_PAUSE * 2
DEFAULT_LIMIT_MINUTES = 120.0
UNOPENED_LIMIT = 3
NOT_OPENED = ("throttled", "unreachable")


class Retrier:
    def __init__(
        self, limit_seconds: float, pause: float = RETRY_PAUSE,
        sleep: Callable[[float], None] = time.sleep, clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.limit = limit_seconds
        self.pause = pause
        self.sleep = sleep
        self.clock = clock

    def run(self, attempt: Callable[[], Halt | None]) -> Halt | None:
        started = self.clock()
        unopened = 0
        number = 0
        while True:
            number += 1
            log(f"=== visit {number}, {time.strftime('%H:%M:%S')}")
            halt = attempt()
            if halt is None or not halt.retryable:
                return halt
            unopened = unopened + 1 if halt.state in NOT_OPENED else 0
            if unopened >= UNOPENED_LIMIT:
                return replace(halt, retryable=False, detail=f"{halt.detail}; the page did not open {UNOPENED_LIMIT} visits in a row - polling stopped")
            if halt.throttled and self.pause < THROTTLED_PAUSE:
                self.pause = THROTTLED_PAUSE
                log(f"the service limits requests (429) - this chat is visited every {int(self.pause)} s from now on")
            wait = max(self.pause, halt.retry_after)
            if self.clock() - started + wait > self.limit:
                return replace(halt, retryable=False, detail=f"{halt.detail}; the {int(self.limit // 60)} min limit is up - polling stopped")
            log(f"{halt.state}: {halt.detail} - next visit in {int(wait)} s")
            self.sleep(wait)
