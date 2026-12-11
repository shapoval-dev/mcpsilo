import sys
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, cast

sys.path.insert(0, str(Path(__file__).resolve().parent))

import store
import tracing
from client import Broker, log
from journal import Journal
from landing import Expectation, look_at_chat
from pipeline import Pipeline
from retry import RETRY_PAUSE, Retrier
from steps import Context, Halt
from visit import Visit

SENT_STATUSES = ("sent", "unconfirmed", "lost")
CANCEL_CHECK_SECONDS = 5.0


class WaitCancelled(Exception):
    pass
DETAIL_KEYS = ("mode", "model", "effort", "delivery")


@dataclass(frozen=True)
class Job:
    broker: Broker
    site: str
    pipeline: Pipeline
    chat_url: str
    limit_seconds: float
    journal: Journal | None = None
    context: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True)
class Outcome:
    site: str
    ctx: Context
    halt: Halt | None


def run_job(job: Job) -> Outcome:
    seen: list[Context] = []

    # One visit, one tab: every action of a visit runs in its tab, and the tab closes when the visit ends,
    # so no tab stays open on the site during the pause before the next visit.
    def attempt() -> Halt | None:
        with Visit(job.broker, job.site) as visit:
            ctx = Context(visit=visit, site=job.site, journal=job.journal, **job.context)
            seen[:] = [ctx]
            try:
                halt = landing_halt(job, ctx)
                return halt if halt else job.pipeline.run(ctx)
            except (OSError, ValueError, KeyError, TypeError, RuntimeError, SystemExit) as error:
                return Halt("error", f"failed midway: {error}")

    try:
        stop_if_cancelled(job)
        wait_after_send(job)
        halt = Retrier(job.limit_seconds, sleep=lambda seconds: pause(job, seconds)).run(attempt)
    except (OSError, ValueError, KeyError, TypeError, RuntimeError, SystemExit) as error:
        known = seen and seen[-1].row.get("status")
        log(f"[{job.site}] broke off after the work{' (its result is kept)' if known else ''}: {error}")
        halt = None if known else Halt("error", f"broke off halfway: {error}")
    except WaitCancelled:
        log(f"[{job.site}] stopped from the extension - not entering the chat any more")
        halt = Halt("cancelled", "stopped from the extension popup")
    finally:
        try:
            job.broker.end_wait(job.site)
        except (OSError, ValueError, KeyError, TypeError, RuntimeError, SystemExit) as trouble:
            log(f"[{job.site}] could not end the wait at the broker: {trouble}")
    return Outcome(job.site, seen[-1] if seen else Context(visit=cast(Visit, None), site=job.site), halt)


def pause(job: Job, seconds: float) -> None:
    due = time.monotonic() + seconds
    while (left := due - time.monotonic()) > 0:
        if job.broker.mark_wait(job.site, time.time() + left, job.chat_url):
            raise WaitCancelled()
        time.sleep(min(CANCEL_CHECK_SECONDS, max(0.0, due - time.monotonic())))
    stop_if_cancelled(job)


def stop_if_cancelled(job: Job) -> None:
    if job.broker.mark_wait(job.site, time.time(), job.chat_url):
        raise WaitCancelled()


def wait_after_send(job: Job) -> None:
    if not (job.pipeline.collects and job.journal):
        return
    sent_at = float(job.journal.answer.get("sent_at") or 0)
    left = RETRY_PAUSE - (time.time() - sent_at) if sent_at else 0.0
    if left > 0:
        log(f"[{job.site}] the question was sent {int(RETRY_PAUSE - left)} s ago - first visit in {int(left)} s")
        pause(job, left)


def landing_halt(job: Job, ctx: Context) -> Halt | None:
    if not job.chat_url:
        return None
    expectation = job.journal.expectation() if job.journal else Expectation()
    download = ctx.takeout.files if job.pipeline.collects else None
    ctx.landing = look_at_chat(ctx.visit, job.chat_url, expectation, download)
    if job.journal:
        job.journal.seen(ctx.landing)
    return job.pipeline.accepts(ctx.landing)


def run_all(jobs: list[Job]) -> list[Outcome]:
    done: dict[str, Outcome] = {}
    threads = []
    for job in jobs:
        thread = threading.Thread(target=lambda item=job: done.__setitem__(item.site, traced(item)))
        thread.start()
        threads.append(thread)
    for thread in threads:
        thread.join()
    return [done.get(job.site) or lost_outcome(job) for job in jobs]


def lost_outcome(job: Job) -> Outcome:
    log(f"[{job.site}] the job ended without a result - see the trace: webchat.py trace --run {job.broker.run_id}")
    return Outcome(job.site, Context(visit=cast(Visit, None), site=job.site),
                   Halt("error", "the job ended without a result; whether the question was sent is unknown, check with collect"))


def traced(job: Job) -> Outcome:
    tracing.TASK.set(str(job.context.get("task_id") or ""))
    tracing.RUN.set(job.broker.run_id)
    return run_job(job)


def send_row(outcome: Outcome) -> dict[str, Any]:
    ctx = outcome.ctx
    row: dict[str, Any] = {"site": outcome.site, "status": "failed", "note": "", "url": "", **ctx.row}
    if outcome.halt:
        row.update(status=outcome.halt.status, note=outcome.halt.detail)
    details: dict[str, Any] = {key: row[key] for key in DETAIL_KEYS if row.get(key)}
    if ctx.sent_at and row["status"] in SENT_STATUSES:
        details.update({"sent_at": ctx.sent_at, "sent_to": row["url"]})
    if ctx.round_number:
        store.record_answer(ctx.task_id, ctx.round_number, outcome.site, row["status"], row["note"], "", details)
    return row
