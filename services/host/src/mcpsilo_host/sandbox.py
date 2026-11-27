from dataclasses import dataclass
from pathlib import Path

from mcpsilo_host.images import ensure_sandbox_image
from mcpsilo_host.podman import LABEL, Podman
from mcpsilo_host.projects import Project

WORKSPACE = "/workspace"
LIMITS = ("MemoryMax=2G", "MemorySwapMax=0", "CPUQuota=200%", "TasksMax=512")


@dataclass(frozen=True)
class Sandbox:
    project: Project
    podman: Podman
    runsc: Path
    empty_file: Path

    @property
    def container(self) -> str:
        return f"mcpsilo-{self.project.name}-sandbox"

    @property
    def scope(self) -> str:
        return f"mcpsilo-{self.project.name}-limits"

    def up(self) -> None:
        if not self.podman.exists("container", self.container):
            image = ensure_sandbox_image(self.podman, self.project.image)
            self.podman.create(self.container, self._create_arguments(), self._runtime(), image)
        if not self.podman.is_running(self.container):
            self.podman.stop_scope(self.scope)
            self.podman.start_in_scope(self.container, self.scope, LIMITS, self._runtime())

    def down(self) -> None:
        if self.podman.exists("container", self.container) and self.podman.is_running(self.container):
            self.podman.stop(self.container)
        self.podman.stop_scope(self.scope)

    def login(self) -> int:
        return self.podman.shell(self.container, ["/bin/bash"])

    def _runtime(self) -> list[str]:
        return ["--runtime", str(self.runsc), "--runtime-flag", "ignore-cgroups", "--runtime-flag", "overlay2=none"]

    def _create_arguments(self) -> list[str]:
        return [
            "--hostname",
            self.project.name,
            "--label",
            f"{LABEL}={self.project.name}",
            "--security-opt",
            "label=disable",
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
