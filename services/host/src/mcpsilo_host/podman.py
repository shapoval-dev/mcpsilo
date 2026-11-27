import subprocess
from collections.abc import Sequence
from pathlib import Path

LABEL = "io.mcpsilo.project"


class PodmanError(RuntimeError):
    pass


class Podman:
    def exists(self, kind: str, name: str) -> bool:
        return subprocess.run(["podman", kind, "exists", name], check=False).returncode == 0

    def is_running(self, container: str) -> bool:
        state = self._output(["podman", "container", "inspect", "--format", "{{.State.Running}}", container])
        return state.strip() == "true"

    def build(self, tag: str, containerfile: Path, context: Path) -> None:
        self._run(["podman", "build", "--tag", tag, "--file", str(containerfile), str(context)])

    def create(self, name: str, arguments: Sequence[str], runtime: Sequence[str], image: str) -> None:
        self._run(
            ["podman", "--cgroup-manager=cgroupfs", *runtime, "create", "--name", name, *arguments, image], quiet=True
        )

    def start_in_scope(self, container: str, scope: str, limits: Sequence[str], runtime: Sequence[str]) -> None:
        properties = [part for limit in limits for part in ("-p", limit)]
        self._run(
            [
                "systemd-run",
                "--user",
                "--scope",
                "--quiet",
                f"--unit={scope}",
                *properties,
                "podman",
                "--cgroup-manager=cgroupfs",
                *runtime,
                "start",
                container,
            ],
            quiet=True,
        )

    def stop(self, container: str) -> None:
        self._run(["podman", "stop", container], quiet=True)

    def stop_scope(self, scope: str) -> None:
        subprocess.run(["systemctl", "--user", "stop", f"{scope}.scope"], check=False, capture_output=True)

    def shell(self, container: str, command: Sequence[str]) -> int:
        return subprocess.run(["podman", "exec", "-it", container, *command], check=False).returncode

    def _run(self, command: list[str], quiet: bool = False) -> None:
        completed = subprocess.run(command, check=False, capture_output=quiet, text=True)
        if completed.returncode != 0:
            raise PodmanError(f"{command[0]} failed: {completed.stderr.strip() if quiet else completed.returncode}")

    def _output(self, command: list[str]) -> str:
        completed = subprocess.run(command, check=False, capture_output=True, text=True)
        if completed.returncode != 0:
            raise PodmanError(f"{command[0]} failed: {completed.stderr.strip()}")
        return completed.stdout
