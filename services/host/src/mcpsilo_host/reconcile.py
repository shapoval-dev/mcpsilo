from dataclasses import dataclass
from pathlib import Path

from mcpsilo_protocol import Registry, RegistryProject

from mcpsilo_host.edge import Edge, OutsideLogin
from mcpsilo_host.podman import Podman, PodmanError
from mcpsilo_host.projects import Project, ProjectPathError, ProjectsConfig, check_project
from mcpsilo_host.sandbox import Sandbox
from mcpsilo_host.state import Directories, new_token


@dataclass(frozen=True)
class ProjectState:
    project: Project
    running: bool
    error: str = ""


@dataclass(frozen=True)
class Lifecycle:
    directories: Directories
    podman: Podman
    runsc: Path

    def sandbox(self, project: Project) -> Sandbox:
        return Sandbox(project, self.podman, self.edge(), self.runsc, self.directories.empty_file())

    def edge(self) -> Edge:
        return Edge(
            self.podman,
            self.directories.registry,
            self.directories.calls,
            OutsideLogin.load(self.directories.config),
        )

    def reconcile(self) -> list[ProjectState]:
        projects = ProjectsConfig(self.directories.config).load()
        previous = Registry.load(self.directories.registry)
        self.edge().up()
        states: list[ProjectState] = []
        registry = Registry()
        for project in projects:
            known = previous.find(project.name)
            token = known.token if known is not None else new_token()
            sandbox = self.sandbox(project)
            address = known.address if known is not None else ""
            error = ""
            try:
                if project.enabled:
                    check_project(project, projects, self.directories.own)
                    address, token = sandbox.up(token)
                else:
                    sandbox.down()
            except (ProjectPathError, PodmanError) as failure:
                error = str(failure)
            running = sandbox.is_running()
            states.append(ProjectState(project, running, error))
            registry.put(
                RegistryProject(
                    name=project.name,
                    path=str(project.path),
                    image=project.image.value,
                    address=address,
                    token=token,
                    key=project.key,
                    running=running and project.enabled,
                    visible=project.visible_paths(),
                )
            )
        registry.save(self.directories.registry)
        return states
