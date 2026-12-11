import sys
from dataclasses import dataclass
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from checking import IN_CHAT
from client import OperationFailed, WorkerSilent
from landing import FAILED, NEW_CHAT, READY, WRITING, Landing
from retry import NOT_OPENED
from steps import (
    AttachAndSend,
    CollectAnswer,
    Context,
    Halt,
    PrepareNewChat,
    ResetToNewChat,
    Step,
    StopAnswer,
    TuneChat,
)
from visit import NoTab

HTTP_TOO_MANY = 429


@dataclass(frozen=True)
class Plan:
    stop: bool = False
    collect: bool = False
    ask: bool = False
    new_chat: bool = False


class Pipeline:
    def __init__(self, steps: list[Step]) -> None:
        self.steps = tuple(steps)

    @property
    def collects(self) -> bool:
        return any(isinstance(step, CollectAnswer) for step in self.steps)

    def accepts(self, landing: Landing) -> Halt | None:
        if landing.kind in (READY, NEW_CHAT):
            return None
        if landing.kind == WRITING and self.steps and self.steps[0].tolerates_writing:
            return None
        if self.collects:
            return Halt(landing.state, landing.detail, landing.retry_after, landing.retryable,
                        throttled=int(landing.value.get("http") or 0) == HTTP_TOO_MANY or landing.state == "throttled")
        if landing.kind == WRITING and self._really_writing(landing):
            return Halt(landing.state, f"{landing.detail}; the answer is still being written - the new question was not sent: add --stop or collect the answer with collect")
        if landing.kind == WRITING:
            return None
        if landing.kind == FAILED and landing.verdict and landing.verdict.error_kind == IN_CHAT:
            return None
        return Halt(landing.state, landing.detail, landing.retry_after, landing.state in NOT_OPENED)

    @staticmethod
    def _really_writing(landing: Landing) -> bool:
        return bool(landing.value.get("busy")) or bool(landing.verdict and landing.verdict.open_turn)

    def run(self, ctx: Context) -> Halt | None:
        for step in self.steps:
            try:
                halt = step.run(ctx)
            except WorkerSilent as silent:
                return Halt("lost", str(silent))
            except OperationFailed as error:
                failed = error.result
                state = "limited" if failed.status == "limited" else "error"
                return Halt(state, f"{failed.op}: {failed.note or failed.status}")
            except NoTab as lost:
                return Halt("error", str(lost))
            if halt:
                return halt
        return None


def assemble(plan: Plan) -> Pipeline:
    steps: list[Step] = []
    if plan.stop:
        steps.append(StopAnswer())
    if plan.collect:
        steps.append(CollectAnswer())
    if plan.ask:
        steps.append(PrepareNewChat() if plan.new_chat else TuneChat())
        steps += [AttachAndSend(), ResetToNewChat()]
    return Pipeline(steps)
