import json
from dataclasses import dataclass
from pathlib import Path

CONTRACT_FILE = Path(__file__).resolve().parent.parent / "contract.json"


@dataclass(frozen=True)
class Operation:
    name: str
    summary: str
    args: dict[str, str]
    returns: list[str]
    repeatable: bool

    def required(self) -> list[str]:
        return [name for name, kind in self.args.items() if not kind.endswith("?")]


def _load() -> tuple[dict[str, Operation], dict[str, str]]:
    raw = json.loads(CONTRACT_FILE.read_text(encoding="utf-8"))
    operations = {
        name: Operation(
            name=name,
            summary=body["summary"],
            args=body["args"],
            returns=body["returns"],
            repeatable=bool(body.get("repeatable", False)),
        )
        for name, body in raw["operations"].items()
    }
    return operations, raw["statuses"]


OPERATIONS, STATUSES = _load()
WAITING = ("queued", "handed", "running")


class ContractError(Exception):
    pass


def check(name: str, args: dict) -> None:
    operation = OPERATIONS.get(name)
    if not operation:
        known = ", ".join(OPERATIONS)
        raise ContractError(f"no such operation '{name}'. Known: {known}")
    missing = [key for key in operation.required() if args.get(key) in (None, "")]
    if missing:
        raise ContractError(f"operation '{name}' is missing: {', '.join(missing)}")
    extra = [key for key in args if key not in operation.args]
    if extra:
        raise ContractError(f"operation '{name}' does not accept: {', '.join(extra)}")
