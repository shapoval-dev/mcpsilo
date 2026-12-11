import hashlib
from dataclasses import dataclass
from pathlib import Path

from mcpsilo_protocol import EXECUTOR_TOKEN_VARIABLE

from mcpsilo_host.edge import PROXY_PORT, Edge, ProjectNetwork
from mcpsilo_host.images import ensure_sandbox_image, sandbox_tag
from mcpsilo_host.podman import OWNER_KEY, PROJECT_KEY, SPEC_KEY, Podman, PodmanError
from mcpsilo_host.projects import HostMount, Project

WORKSPACE = "/workspace"
LIMITS = ("MemoryMax=8G", "MemorySwapMax=0", "CPUQuota=400%", "TasksMax=512")


@dataclass(frozen=True)
class Sandbox:
    project: Project
    podman: Podman
    edge: Edge
    runsc: Path
    empty_file: Path

    @property
    def container(self) -> str:
        return f"mcpsilo-{self.project.name}-sandbox"

    @property
    def scope(self) -> str:
        return f"mcpsilo-{self.project.name}-limits"

    def up(self, token: str) -> tuple[str, str]:
        network = self.edge.network_for(self.project.name)
        image = ensure_sandbox_image(self.podman, self.project.image)
        if self._exists() and self.podman.container_label(self.container, SPEC_KEY) != self._spec(image):
            self.down()
            self.podman.remove(self.container)
        if self._exists():
            token = self.podman.container_env(self.container, EXECUTOR_TOKEN_VARIABLE) or token
        else:
            self.podman.create(self.container, self._create_arguments(network, token), image, self._runtime())
        if not self.podman.is_running(self.container):
            self.podman.stop_scope(self.scope)
            self.podman.start_in_scope(self.container, self.scope, LIMITS, self._runtime())
        return network.sandbox_address, token

    def down(self) -> None:
        if self._exists() and self.podman.is_running(self.container):
            self.podman.stop(self.container)
        self.podman.stop_scope(self.scope)

    def is_running(self) -> bool:
        return self._exists() and self.podman.is_running(self.container)

    def login(self) -> int:
        return self.podman.shell(self.container, ["/bin/bash"])

    def _spec(self, image: str) -> str:
        """The project's settings plus the image id, so a rebuilt image recreates the sandbox."""
        return hashlib.sha256(f"{self.project.spec}\n{self.podman.image_id(image)}".encode()).hexdigest()[:16]

    def _exists(self) -> bool:
        if not self.podman.exists("container", self.container):
            return False
        if self.podman.container_label(self.container, OWNER_KEY) != "true":
            raise PodmanError(f"container {self.container} exists but is not mcpsilo's; not touching it")
        return True

    def _runtime(self) -> list[str]:
        return ["--runtime", str(self.runsc), "--runtime-flag", "ignore-cgroups", "--runtime-flag", "overlay2=none"]

    def _create_arguments(self, network: ProjectNetwork, token: str) -> list[str]:
        proxy = f"http://{network.edge_address}:{PROXY_PORT}"
        variables = [f"{name}={proxy}" for name in ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy")]
        variables += [f"{name}=localhost,127.0.0.1" for name in ("NO_PROXY", "no_proxy")]
        variables.append(f"{EXECUTOR_TOKEN_VARIABLE}={token}")
        return [
            "--hostname",
            self.project.name,
            "--label",
            f"{PROJECT_KEY}={self.project.name}",
            "--label",
            f"{SPEC_KEY}={self._spec(sandbox_tag(self.project.image))}",
            "--network",
            f"{network.name}:ip={network.sandbox_address}",
            "--security-opt",
            "label=disable",
            *[part for variable in variables for part in ("--env", variable)],
            *self._mounts(),
            *[part for mount in self.project.mounts for part in ("-v", _volume(mount))],
        ]

    def _mounts(self) -> list[str]:
        root = self.project.path
        if self.project.include:
            return [
                arg for relative in self.project.include for arg in ("-v", f"{root / relative}:{WORKSPACE}/{relative}")
            ]
        mounts = ["-v", f"{root}:{WORKSPACE}"]
        for relative in self.project.exclude:
            target = f"{WORKSPACE}/{relative}"
            if (root / relative).is_dir():
                mounts += ["--mount", f"type=tmpfs,destination={target},ro=true,notmpcopyup"]
            else:
                mounts += ["-v", f"{self.empty_file}:{target}:ro"]
        return mounts


def _volume(mount: HostMount) -> str:
    return f"{mount.source}:{mount.target}:{'rw' if mount.writable else 'ro'}"
