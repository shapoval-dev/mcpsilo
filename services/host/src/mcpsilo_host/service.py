import subprocess
import sys
from pathlib import Path

UNIT = "mcpsilo.service"


def install_unit(executable: Path) -> Path:
    unit = Path.home() / ".config" / "systemd" / "user" / UNIT
    unit.parent.mkdir(parents=True, exist_ok=True)
    unit.write_text(
        "\n".join(
            [
                "[Unit]",
                "Description=mcpsilo: start the projects that are on",
                "",
                "[Service]",
                "Type=oneshot",
                "RemainAfterExit=yes",
                f"ExecStart={executable} reconcile",
                "",
                "[Install]",
                "WantedBy=default.target",
                "",
            ]
        )
    )
    _systemctl("daemon-reload")
    _systemctl("enable", UNIT)
    return unit


def current_executable() -> Path:
    return Path(sys.argv[0]).resolve()


def _systemctl(*arguments: str) -> None:
    subprocess.run(["systemctl", "--user", *arguments], check=True, capture_output=True)
