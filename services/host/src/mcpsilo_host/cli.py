import argparse
import sys
from pathlib import Path

import argcomplete
from mcpsilo_protocol import CALLS_ENABLED_FILE, CALLS_LOG_FILE, AccessList, AccessNameError
from mcpsilo_protocol.browser_policy import BrowserOriginError

from mcpsilo_host.browser import BrowserReloadError, reload_extension
from mcpsilo_host.gvisor import GVisorError, ensure_runsc
from mcpsilo_host.images import build_edge_image, build_sandbox_image
from mcpsilo_host.podman import Podman, PodmanError
from mcpsilo_host.projects import Image, Project, ProjectPathError, ProjectsConfig, check_project, new_project
from mcpsilo_host.prompt import agent_prompt
from mcpsilo_host.reconcile import Lifecycle, ProjectState, narrow_browser
from mcpsilo_host.service import SetupError, check_prerequisites, current_executable, enable_lingering, install_unit
from mcpsilo_host.state import Directories


def main() -> None:
    parser = _parser()
    argcomplete.autocomplete(parser)
    arguments = parser.parse_args()
    directories = Directories.from_environment()
    try:
        match arguments.command:
            case "browser-reload":
                reload_extension(directories)
                print("browser extension reloaded")
            case "token":
                _token(directories, arguments)
            case "log":
                _call_log(directories, arguments.action)
            case "prompt":
                print(agent_prompt(_named(ProjectsConfig(directories.config).load(), arguments.project)), end="")
            case "completion":
                print(argcomplete.shellcode(["mcpsilo"], shell=arguments.shell))
            case "install":
                _install(directories)
            case "ls":
                lifecycle = _lifecycle(directories)
                _print_states(
                    [
                        ProjectState(project, lifecycle.sandbox(project).is_running())
                        for project in ProjectsConfig(directories.config).load()
                    ],
                    show_key=True,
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
    except (
        ProjectPathError,
        PodmanError,
        GVisorError,
        SetupError,
        AccessNameError,
        BrowserReloadError,
        BrowserOriginError,
    ) as error:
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
    directories.bash_completion.parent.mkdir(parents=True, exist_ok=True)
    directories.bash_completion.write_text(argcomplete.shellcode(["mcpsilo"], shell="bash"))
    enable_lingering()
    _print_states(_lifecycle(directories).reconcile())
    print(f"service: {unit} (starts at boot without a login)")
    print(
        "MCP: http://127.0.0.1:8100/mcp, header Authorization: Bearer <token>; issue one with: mcpsilo token add <name>"
    )


def _token(directories: Directories, arguments: argparse.Namespace) -> None:
    access = AccessList.load(directories.registry)
    match arguments.action:
        case "ls":
            for entry in access.tokens:
                print(f"{entry.name}  {entry.token}")
        case "add" | "rotate":
            exists = any(entry.name == arguments.name for entry in access.tokens)
            if arguments.action == "add" and exists:
                sys.exit(f"mcpsilo: token {arguments.name} exists; use mcpsilo token rotate {arguments.name}")
            if arguments.action == "rotate" and not exists:
                sys.exit(f"mcpsilo: no token named {arguments.name}")
            token = access.issue(arguments.name)
            access.save(directories.registry)
            print(token)
        case "rm":
            if not access.revoke(arguments.name):
                sys.exit(f"mcpsilo: no token named {arguments.name}")
            access.save(directories.registry)
            print(f"{arguments.name}: revoked")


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
        getattr(arguments, "mount", None) or None,
        enabled=arguments.command == "up",
        origins=[] if getattr(arguments, "no_browser", False) else getattr(arguments, "browser_origin", None),
    )
    if changed.enabled:
        check_project(changed, projects, directories.own)
    config.save(
        [changed if project.path == folder else project for project in projects] if existing else [*projects, changed]
    )
    narrow_browser(directories, changed)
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


def _named(projects: list[Project], name: str | None) -> Project:
    if name is None:
        return _current(projects)
    for project in projects:
        if project.name == name:
            return project
    raise ProjectPathError(f"no project named {name}; see mcpsilo ls")


def _project_names(**_: object) -> list[str]:
    return [project.name for project in ProjectsConfig(Directories.from_environment().config).load()]


def _call_log(directories: Directories, action: str) -> None:
    switch = directories.calls / CALLS_ENABLED_FILE
    match action:
        case "on":
            directories.calls.mkdir(mode=0o700, parents=True, exist_ok=True)
            directories.calls.chmod(0o700)
            switch.touch(mode=0o600)
        case "off":
            switch.unlink(missing_ok=True)
    print(f"call log: {'on' if switch.exists() else 'off'}, file: {directories.calls / CALLS_LOG_FILE}")


def _lifecycle(directories: Directories) -> Lifecycle:
    return Lifecycle(directories, Podman(), ensure_runsc(directories.data))


def _print_states(states: list[ProjectState], show_key: bool = False) -> None:
    for state in states:
        status = "running" if state.running else ("on, not running" if state.project.enabled else "off")
        line = f"{state.project.name}  {status}  {state.project.image.value}  {state.project.path}"
        if show_key:
            line += f"  key: {state.project.key}"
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
    up.add_argument(
        "--mount",
        action="append",
        metavar="HOST_PATH:SANDBOX_PATH[:rw]",
        help="show a host folder or file here; read-only unless it ends with :rw (repeatable; replaces the list)",
    )
    browser = up.add_mutually_exclusive_group()
    browser.add_argument(
        "--browser-origin",
        action="append",
        metavar="ORIGIN",
        help="permit an exact HTTP(S) browser origin (repeatable; replaces the list)",
    )
    browser.add_argument("--no-browser", action="store_true", help="revoke all browser permissions for this project")
    commands.add_parser("down", help="stop this folder's sandbox; it stays in the config")
    commands.add_parser("ls", help="list projects, their state, path and access key")
    prompt = commands.add_parser("prompt", help="text to hand a project to an agent: name, folder, key, rules")
    prompt.add_argument(
        "project", nargs="?", help="project name (Tab completes it); default: the project of this folder"
    ).completer = _project_names  # type: ignore[attr-defined]
    completion = commands.add_parser("completion", help="shell code that enables Tab completion")
    completion.add_argument("--shell", choices=["bash", "zsh", "fish"], default="bash")
    commands.add_parser("login", help="shell inside this folder's sandbox")
    commands.add_parser("browser-reload", help="reload the mcpsilo Browser extension after changing its files")
    token = commands.add_parser("token", help="MCP access tokens, one per client")
    actions = token.add_subparsers(dest="action", required=True)
    actions.add_parser("ls", help="list tokens and who they belong to")
    for action, text in (
        ("add", "issue a token for a new client"),
        ("rotate", "replace a client's token; the old one stops working"),
        ("rm", "revoke a client's token"),
    ):
        actions.add_parser(action, help=text).add_argument(
            "name", help="who the token is for, for example claude or gpt"
        )
    log = commands.add_parser("log", help="log of MCP tool calls: arguments, results and errors")
    log.add_argument("action", choices=["on", "off", "status"])
    commands.add_parser("install", help="check the machine, fetch gVisor, build images, start at boot")
    commands.add_parser("reconcile", help="bring containers to the config")
    return parser
