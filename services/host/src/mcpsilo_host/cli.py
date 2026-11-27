import argparse
import sys
from pathlib import Path

from mcpsilo_host.gvisor import GVisorError, ensure_runsc
from mcpsilo_host.podman import Podman, PodmanError
from mcpsilo_host.projects import Image, ProjectPathError, project_at
from mcpsilo_host.sandbox import Sandbox
from mcpsilo_host.state import Directories


def main() -> None:
    arguments = _parser().parse_args()
    directories = Directories.from_environment()
    try:
        project = project_at(Path.cwd(), Image(arguments.image), arguments.include, arguments.exclude)
        sandbox = Sandbox(project, Podman(), ensure_runsc(directories.data), directories.empty_file())
        match arguments.command:
            case "up":
                sandbox.up()
                print(f"{project.name}: up")
            case "down":
                sandbox.down()
                print(f"{project.name}: down")
            case "login":
                sys.exit(sandbox.login())
    except (ProjectPathError, PodmanError, GVisorError) as error:
        sys.exit(f"mcpsilo: {error}")


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="mcpsilo", description="Isolated sandbox for the project in this folder")
    parser.add_argument("command", choices=["up", "down", "login"])
    parser.add_argument("--image", choices=[image.value for image in Image], default=Image.UBUNTU.value)
    paths = parser.add_mutually_exclusive_group()
    paths.add_argument("--include", action="append", default=[], metavar="PATH", help="mount only this folder")
    paths.add_argument("--exclude", action="append", default=[], metavar="PATH", help="hide this path")
    return parser
