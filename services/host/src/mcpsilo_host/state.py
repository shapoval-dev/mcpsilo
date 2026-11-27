import os
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class Directories:
    config: Path
    state: Path
    data: Path

    @classmethod
    def from_environment(cls) -> "Directories":
        home = Path.home()
        return cls(
            config=_xdg("XDG_CONFIG_HOME", home / ".config") / "mcpsilo",
            state=_xdg("XDG_STATE_HOME", home / ".local" / "state") / "mcpsilo",
            data=_xdg("XDG_DATA_HOME", home / ".local" / "share") / "mcpsilo",
        )

    def empty_file(self) -> Path:
        path = self.state / "empty"
        if not path.exists():
            path.parent.mkdir(parents=True, exist_ok=True)
            path.touch(mode=0o444)
        return path


def _xdg(variable: str, default: Path) -> Path:
    value = os.environ.get(variable, "")
    return Path(value) if value else default
