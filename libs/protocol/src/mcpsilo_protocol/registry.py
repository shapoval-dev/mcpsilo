import hmac
from pathlib import Path

from pydantic import BaseModel

from mcpsilo_protocol.files import write_private

REGISTRY_FILE = "registry.json"


class RegistryProject(BaseModel):
    name: str
    path: str
    image: str
    address: str
    token: str
    running: bool
    key: str = ""
    visible: list[str] = []
    browser_origins: list[str] = []


class Registry(BaseModel):
    projects: list[RegistryProject] = []

    @classmethod
    def load(cls, folder: Path) -> "Registry":
        file = folder / REGISTRY_FILE
        return cls.model_validate_json(file.read_text()) if file.exists() else cls()

    def save(self, folder: Path) -> None:
        write_private(folder / REGISTRY_FILE, self.model_dump_json(indent=2))

    def find(self, name: str) -> RegistryProject | None:
        return next((project for project in self.projects if project.name == name), None)

    def authorize(self, name: str, key: str) -> RegistryProject | None:
        """The project named `name` if `key` is its access key."""
        entry = self.find_by_key(key)
        return entry if entry is not None and entry.name == name else None

    def find_by_key(self, key: str) -> RegistryProject | None:
        matches = [project for project in self.projects if project.key and hmac.compare_digest(project.key, key)]
        return matches[0] if matches else None

    def put(self, entry: RegistryProject) -> None:
        self.projects = [project for project in self.projects if project.name != entry.name] + [entry]
