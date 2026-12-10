import os
import shutil
import subprocess
from pathlib import Path

BROWSER_BINARIES = (
    "google-chrome-stable",
    "google-chrome",
    "chromium-browser",
    "chromium",
)
RUNNING_PATTERN = r"(google-chrome|chromium)(-browser|-stable)?\b"


def is_running() -> bool:
    found = subprocess.run(
        ["pgrep", "-f", RUNNING_PATTERN],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    return found.returncode == 0


def find_binary() -> str:
    for name in BROWSER_BINARIES:
        path = shutil.which(name)
        if path:
            return path
    return ""


def display_environment() -> tuple[dict[str, str], list[str]]:
    environment = dict(os.environ)
    runtime_dir = Path(environment.get("XDG_RUNTIME_DIR", "/run/user/%d" % os.getuid()))

    if not environment.get("WAYLAND_DISPLAY"):
        sockets = sorted(runtime_dir.glob("wayland-[0-9]*"))
        sockets = [socket for socket in sockets if socket.suffix != ".lock"]
        if sockets:
            environment["WAYLAND_DISPLAY"] = sockets[0].name

    if not environment.get("DISPLAY"):
        sockets = sorted(Path("/tmp/.X11-unix").glob("X[0-9]*"))
        if sockets:
            environment["DISPLAY"] = ":" + sockets[0].name[1:]

    if environment.get("WAYLAND_DISPLAY"):
        environment["XDG_SESSION_TYPE"] = "wayland"
        return environment, ["--ozone-platform=wayland"]

    if environment.get("DISPLAY"):
        return environment, []

    return environment, []


def start() -> str:
    binary = find_binary()
    if not binary:
        return "browser not found on this machine: " + ", ".join(BROWSER_BINARIES)

    environment, flags = display_environment()
    if not environment.get("WAYLAND_DISPLAY") and not environment.get("DISPLAY"):
        return "found no display: no wayland socket, no X socket - there is no graphical session"

    try:
        subprocess.Popen(
            [binary, *flags],
            env=environment,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            start_new_session=True,
        )
    except OSError as error:
        return f"browser did not start: {error}"

    return ""
