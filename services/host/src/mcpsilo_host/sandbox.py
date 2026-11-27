from dataclasses import dataclass
from pathlib import Path

from mcpsilo_protocol import EXECUTOR_TOKEN_VARIABLE, Registry, RegistryProject

from mcpsilo_host.edge import PROXY_PORT, Edge, ProjectNetwork
from mcpsilo_host.images import ensure_sandbox_image
from mcpsilo_host.podman import LABEL, Podman
from mcpsilo_host.projects import Project
from mcpsilo_host.state import new_token

WORKSPACE = "/workspace"
LIMITS = ("MemoryMax=2G", "MemorySwapMax=0", "CPUQuota=200%", "TasksMax=512")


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

    def up(self) -> None:
        self.edge.up()
        network = self.edge.network_for(self.project.name)
        registry = Registry.load(self.edge.registry)
        known = registry.find(self.project.name)
        token = known.token if known is not None else new_token()
        if not self.podman.exists("container", self.container):
            image = ensure_sandbox_image(self.podman, self.project.image)
            self.podman.create(self.container, self._create_arguments(network, token), image, self._runtime())
        if not self.podman.is_running(self.container):
            self.podman.stop_scope(self.scope)
            self.podman.start_in_scope(self.container, self.scope, LIMITS, self._runtime())
        registry.put(self._entry(network.sandbox_address, token, running=True))
        registry.save(self.edge.registry)

    def down(self) -> None:
        if self.podman.exists("container", self.container) and self.podman.is_running(self.container):
            self.podman.stop(self.container)
        self.podman.stop_scope(self.scope)
        registry = Registry.load(self.edge.registry)
        known = registry.find(self.project.name)
        if known is not None:
            registry.put(known.model_copy(update={"running": False}))
            registry.save(self.edge.registry)

    def login(self) -> int:
        return self.podman.shell(self.container, ["/bin/bash"])

    def _entry(self, address: str, token: str, running: bool) -> RegistryProject:
        return RegistryProject(
            name=self.project.name,
            path=str(self.project.path),
            image=self.project.image.value,
            address=address,
            token=token,
            running=running,
        )

    def _runtime(self) -> list[str]:
        return ["--runtime", str(self.runsc), "--runtime-flag", "ignore-cgroups", "--runtime-flag", "overlay2=none"]

    def _create_arguments(self, network: ProjectNetwork, token: str) -> list[str]:
        proxy = f"http://{network.edge_address}:{PROXY_PORT}"
        proxy_variables = [
            f"{name}={value}"
            for name, value in (
                ("HTTP_PROXY", proxy),
                ("HTTPS_PROXY", proxy),
                ("http_proxy", proxy),
                ("https_proxy", proxy),
                ("NO_PROXY", "localhost,127.0.0.1"),
                ("no_proxy", "localhost,127.0.0.1"),
            )
        ]
        return [
            "--hostname",
            self.project.name,
            "--label",
            f"{LABEL}={self.project.name}",
            "--network",
            f"{network.name}:ip={network.sandbox_address}",
            "--security-opt",
            "label=disable",
            "--env",
            f"{EXECUTOR_TOKEN_VARIABLE}={token}",
            *[part for variable in proxy_variables for part in ("--env", variable)],
            *self._mounts(),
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
