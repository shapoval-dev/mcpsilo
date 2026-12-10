from client import log
from visit import Visit

from steps.base import Context, Halt

CHAT_GONE_SIGNS = ("it looks deleted",)
CHAT_UNLOADED_SIGN = "did not load"
STOP_TIMEOUT = 180.0
IN_PROGRESS = "in_progress"
HALTED = ("stopped", "idle", "gone", "unsupported")

HALT_SAYS = {
    "stopped": "answer stopped",
    "idle": "no answer is being written now",
    "gone": "the chat no longer exists in the service",
    "unsupported": "this service does not allow stopping the answer",
    "unreachable": "the chat does not load now - could not stop, touched nothing",
    "failed": "could not stop",
    "resumed": "after stopping, an answer is being written in the chat again",
}


def press_stop(visit: Visit) -> tuple[str, str]:
    result = visit.call("chat.stop", timeout=STOP_TIMEOUT)
    note = result.note or ""
    if result.status == "unsupported":
        return "unsupported", f"{visit.site} cannot stop an answer"
    if result.ok:
        service = str(result.value.get("service") or "")
        return ("stopped" if result.value.get("stopped") else "idle"), service
    if any(sign in note for sign in CHAT_GONE_SIGNS):
        return "gone", note
    if CHAT_UNLOADED_SIGN in note:
        return "unreachable", note
    return "failed", f"{result.status}: {note}" if note else result.status


def written_again(visit: Visit) -> bool:
    got = visit.call("chat.history", timeout=STOP_TIMEOUT)
    messages = got.value.get("messages") or [] if got.ok else []
    tail = messages[-1] if messages else {}
    return tail.get("role") == "assistant" and tail.get("status") == IN_PROGRESS


class StopAnswer:
    tolerates_writing = True

    def run(self, ctx: Context) -> Halt | None:
        outcome, detail = press_stop(ctx.visit)
        said = f"{HALT_SAYS[outcome]}{' (' + detail + ')' if detail else ''}"
        log(f"[{ctx.site}] {said}")
        ctx.lines.append(said)
        if outcome not in HALTED:
            return Halt("error", f"an answer could have been running in chat {ctx.visit.chat_url}, and {said}")
        if outcome == "stopped" and written_again(ctx.visit):
            return Halt("error", HALT_SAYS["resumed"])
        return None
