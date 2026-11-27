import subprocess
from collections.abc import Sequence
from pathlib import Path

OWNER_KEY = "io.mcpsilo"
OWNER_LABEL = f"{OWNER_KEY}=true"
PROJECT_KEY = "io.mcpsilo.project"
SPEC_KEY = "io.mcpsilo.spec"


class PodmanError(RuntimeError):
    pass


class Podman:
    def exists(self, kind: str, name: str) -> bool:
        return subprocess.run(["podman", kind, "exists", name], check=False).returncode == 0

    def is_running(self, container: str) -> bool:
        return self._output(["podman", "container", "inspect", "--format", "{{.State.Running}}", container]) == "true"

    def container_label(self, container: str, key: str) -> str:
        value = self._output(
            ["podman", "container", "inspect", "--format", f'{{{{index .Config.Labels "{key}"}}}}', container]
        )
        return "" if value == "<no value>" else value

    def image_id(self, tag: str) -> str:
        return self._output(["podman", "image", "inspect", "--format", "{{.Id}}", tag])

    def container_image_id(self, container: str) -> str:
        return self._output(["podman", "container", "inspect", "--format", "{{.Image}}", container])

    def container_env(self, container: str, variable: str) -> str:
        lines = self._output(
            ["podman", "container", "inspect", "--format", "{{range .Config.Env}}{{println .}}{{end}}", container]
        )
        prefix = f"{variable}="
        return next((line.removeprefix(prefix) for line in lines.splitlines() if line.startswith(prefix)), "")

    def remove(self, container: str) -> None:
        self._run(["podman", "rm", "--force", container])

    def build(self, tag: str, containerfile: Path, context: Path) -> None:
        self._run(["podman", "build", "--tag", tag, "--file", str(containerfile), str(context)], quiet=False)

    def create_network(self, name: str, internal: bool) -> None:
        self._run(["podman", "network", "create", "--label", OWNER_LABEL, *(["--internal"] if internal else []), name])

    def network_subnet(self, name: str) -> str:
        return self._output(["podman", "network", "inspect", "--format", "{{range .Subnets}}{{.Subnet}}{{end}}", name])

    def container_networks(self, container: str) -> list[str]:
        names = self._output(
            [
                "podman",
                "container",
                "inspect",
                "--format",
                "{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}",
                container,
            ]
        )
        return names.split()

    def connect(self, network: str, container: str, address: str) -> None:
        self._run(["podman", "network", "connect", "--ip", address, network, container])

    def create(self, name: str, arguments: Sequence[str], image: str, runtime: Sequence[str] = ()) -> None:
        self._run(
            [
                "podman",
                "--cgroup-manager=cgroupfs",
                *runtime,
                "create",
                "--name",
                name,
                "--label",
                OWNER_LABEL,
                *arguments,
                image,
            ]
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
            ]
        )

    def stop(self, container: str) -> None:
        self._run(["podman", "stop", container])

    def stop_scope(self, scope: str) -> None:
        subprocess.run(["systemctl", "--user", "stop", f"{scope}.scope"], check=False, capture_output=True)

    def shell(self, container: str, command: Sequence[str]) -> int:
        return subprocess.run(["podman", "exec", "-it", container, *command], check=False).returncode

    def _run(self, command: list[str], quiet: bool = True) -> None:
        completed = subprocess.run(command, check=False, capture_output=quiet, text=True)
        if completed.returncode != 0:
            raise PodmanError(f"{command[0]} failed: {completed.stderr.strip() if quiet else completed.returncode}")

    def _output(self, command: list[str]) -> str:
        completed = subprocess.run(command, check=False, capture_output=True, text=True)
        if completed.returncode != 0:
            raise PodmanError(f"{command[0]} failed: {completed.stderr.strip()}")
        return completed.stdout.strip()
