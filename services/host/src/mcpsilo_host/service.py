import getpass
import shutil
import subprocess
import sys
from pathlib import Path

UNIT = "mcpsilo.service"
REQUIRED_COMMANDS = ("podman", "systemctl", "systemd-run", "loginctl")


class SetupError(RuntimeError):
    pass


def check_prerequisites() -> None:
    missing = [command for command in REQUIRED_COMMANDS if shutil.which(command) is None]
    if missing:
        raise SetupError(f"missing commands: {', '.join(missing)}; mcpsilo needs rootless podman and systemd")
    if _run("systemctl", "--user", "show-environment").returncode != 0:
        raise SetupError("no systemd user session: log in as this user through a normal session first")
    info = _run("podman", "info", "--format", "{{.Host.Security.Rootless}} {{.Host.CgroupsVersion}}")
    if info.returncode != 0:
        raise SetupError(f"podman does not work for this user: {info.stderr.strip()}")
    rootless, cgroups = info.stdout.split()
    if rootless != "true":
        raise SetupError("run mcpsilo as an ordinary user, not root")
    if cgroups != "v2":
        raise SetupError(f"mcpsilo needs cgroups v2, this machine has {cgroups}")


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


def enable_lingering() -> None:
    completed = _run("loginctl", "enable-linger", getpass.getuser())
    if completed.returncode != 0:
        raise SetupError(
            f"could not enable lingering ({completed.stderr.strip()}); "
            f"ask an administrator to run: loginctl enable-linger {getpass.getuser()}"
        )


def current_executable() -> Path:
    return Path(sys.argv[0]).absolute()


def _systemctl(*arguments: str) -> None:
    completed = _run("systemctl", "--user", *arguments)
    if completed.returncode != 0:
        raise SetupError(f"systemctl --user {' '.join(arguments)} failed: {completed.stderr.strip()}")


def _run(*command: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(command, check=False, capture_output=True, text=True)
