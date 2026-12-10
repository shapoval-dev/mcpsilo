import os
import secrets
from dataclasses import dataclass
from pathlib import Path

from mcpsilo_protocol.chrome import BRIDGE_FOLDER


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

    @property
    def own(self) -> list[Path]:
        return [self.config, self.state, self.data]

    @property
    def bash_completion(self) -> Path:
        return self.data.parent / "bash-completion" / "completions" / "mcpsilo"

    @property
    def registry(self) -> Path:
        return self.state / "registry"

    @property
    def calls(self) -> Path:
        return self.state / "calls"

    @property
    def bridge(self) -> Path:
        return self.state / BRIDGE_FOLDER

    def empty_file(self) -> Path:
        path = self.state / "empty"
        if not path.exists():
            path.parent.mkdir(parents=True, exist_ok=True)
            path.touch(mode=0o444)
        return path


def new_token() -> str:
    return secrets.token_urlsafe(32)


def _xdg(variable: str, default: Path) -> Path:
    value = os.environ.get(variable, "")
    return Path(value) if value else default
