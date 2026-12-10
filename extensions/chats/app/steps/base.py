from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Protocol

from journal import Journal
from landing import Download, Landing
from visit import Visit

STATUS_OF_STATE = {"limited": "limited", "lost": "lost"}


@dataclass(frozen=True)
class Halt:
    state: str
    detail: str
    retry_after: float = 0.0
    retryable: bool = False

    @property
    def status(self) -> str:
        return STATUS_OF_STATE.get(self.state, "failed")


@dataclass(frozen=True)
class Tuning:
    mode: str = ""
    model: str = ""
    effort: str = ""
    never: tuple[str, ...] = ()
    skip: tuple[str, ...] = ()
    retune: bool = False


@dataclass(frozen=True)
class Question:
    prompt: str
    attachments: tuple[str, ...] = ()
    research: bool = False


@dataclass(frozen=True)
class Takeout:
    files: Download | None = None
    images: Path | None = None
    history: Path | None = None


@dataclass
class Context:
    visit: Visit
    site: str
    project: str = ""
    tuning: Tuning = field(default_factory=Tuning)
    question: Question | None = None
    takeout: Takeout = field(default_factory=Takeout)
    task_id: str = ""
    round_number: int = 0
    journal: Journal | None = None
    landing: Landing | None = None
    fresh_project: dict[str, Any] = field(default_factory=dict)
    opened_fresh: bool = False
    row: dict[str, Any] = field(default_factory=dict)
    lines: list[str] = field(default_factory=list)
    sent_at: float = 0.0
    begin_round: Callable[[], int] = field(default=lambda: 0)

    @property
    def scope(self) -> dict[str, Any]:
        return {"project": self.fresh_project} if self.fresh_project else {}


class Step(Protocol):
    tolerates_writing: bool

    def run(self, ctx: Context) -> Halt | None: ...
