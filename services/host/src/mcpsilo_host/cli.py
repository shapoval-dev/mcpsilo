import argparse
import sys
from pathlib import Path

from mcpsilo_host.gvisor import GVisorError, ensure_runsc
from mcpsilo_host.images import build_edge_image, build_sandbox_image
from mcpsilo_host.podman import Podman, PodmanError
from mcpsilo_host.projects import Image, Project, ProjectPathError, ProjectsConfig, check_project, new_project
from mcpsilo_host.reconcile import Lifecycle, ProjectState
from mcpsilo_host.service import SetupError, check_prerequisites, current_executable, enable_lingering, install_unit
from mcpsilo_host.state import Directories


def main() -> None:
    arguments = _parser().parse_args()
    directories = Directories.from_environment()
    try:
        match arguments.command:
            case "token":
                print(directories.entry_token())
            case "install":
                _install(directories)
            case "ls":
                lifecycle = _lifecycle(directories)
                _print_states(
                    [
                        ProjectState(project, lifecycle.sandbox(project).is_running())
                        for project in ProjectsConfig(directories.config).load()
                    ]
                )
            case "reconcile":
                states = _lifecycle(directories).reconcile()
                _print_states(states)
                if any(state.error for state in states):
                    sys.exit(1)
            case "up" | "down":
                _switch(directories, arguments)
            case "login":
                project = _current(ProjectsConfig(directories.config).load())
                sys.exit(_lifecycle(directories).sandbox(project).login())
    except (ProjectPathError, PodmanError, GVisorError, SetupError) as error:
        sys.exit(f"mcpsilo: {error}")


def _install(directories: Directories) -> None:
    check_prerequisites()
    print("gVisor ...", flush=True)
    ensure_runsc(directories.data)
    podman = Podman()
    print("images ...", flush=True)
    build_edge_image(podman)
    for image in Image:
        build_sandbox_image(podman, image)
    unit = install_unit(current_executable())
    enable_lingering()
    _print_states(_lifecycle(directories).reconcile())
    print(f"service: {unit} (starts at boot without a login)")
    print("MCP: http://127.0.0.1:8100/mcp, header Authorization: Bearer <mcpsilo token>")


def _switch(directories: Directories, arguments: argparse.Namespace) -> None:
    config = ProjectsConfig(directories.config)
    projects = config.load()
    folder = Path.cwd().resolve()
    existing = next((project for project in projects if project.path == folder), None)
    if existing is None and arguments.command == "down":
        raise ProjectPathError(f"{folder} is not a mcpsilo project")
    base = existing if existing is not None else new_project(folder)
    changed = base.with_changes(
        Image(arguments.image) if getattr(arguments, "image", None) else None,
        getattr(arguments, "include", None) or None,
        getattr(arguments, "exclude", None) or None,
        enabled=arguments.command == "up",
    )
    if changed.enabled:
        check_project(changed, projects, directories.own)
    config.save(
        [changed if project.path == folder else project for project in projects] if existing else [*projects, changed]
    )
    states = _lifecycle(directories).reconcile()
    state = next(state for state in states if state.project.path == folder)
    _print_states([state])
    if state.error:
        sys.exit(1)


def _current(projects: list[Project]) -> Project:
    folder = Path.cwd().resolve()
    for project in projects:
        if project.path == folder:
            return project
    raise ProjectPathError(f"{folder} is not a mcpsilo project")


def _lifecycle(directories: Directories) -> Lifecycle:
    return Lifecycle(directories, Podman(), ensure_runsc(directories.data))


def _print_states(states: list[ProjectState]) -> None:
    for state in states:
        status = "running" if state.running else ("on, not running" if state.project.enabled else "off")
        line = f"{state.project.name}  {status}  {state.project.image.value}  {state.project.path}"
        print(f"{line}  error: {state.error}" if state.error else line)


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="mcpsilo", description="Isolated sandboxes for project folders, one MCP entry"
    )
    commands = parser.add_subparsers(dest="command", required=True)
    up = commands.add_parser("up", help="add this folder if needed and start its sandbox")
    up.add_argument("--image", choices=[image.value for image in Image])
    paths = up.add_mutually_exclusive_group()
    paths.add_argument("--include", action="append", metavar="PATH", help="mount only this folder (repeatable)")
    paths.add_argument("--exclude", action="append", metavar="PATH", help="hide this path (repeatable)")
    commands.add_parser("down", help="stop this folder's sandbox; it stays in the config")
    commands.add_parser("ls", help="list projects and their state")
    commands.add_parser("login", help="shell inside this folder's sandbox")
    commands.add_parser("token", help="print the MCP entry token")
    commands.add_parser("install", help="check the machine, fetch gVisor, build images, start at boot")
    commands.add_parser("reconcile", help="bring containers to the config")
    return parser
