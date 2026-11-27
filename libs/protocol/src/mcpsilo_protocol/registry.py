from pathlib import Path

from pydantic import BaseModel

REGISTRY_FILE = "registry.json"


class RegistryProject(BaseModel):
    name: str
    path: str
    image: str
    address: str
    token: str
    running: bool


class Registry(BaseModel):
    projects: list[RegistryProject] = []

    @classmethod
    def load(cls, folder: Path) -> "Registry":
        file = folder / REGISTRY_FILE
        return cls.model_validate_json(file.read_text()) if file.exists() else cls()

    def save(self, folder: Path) -> None:
        folder.mkdir(parents=True, exist_ok=True)
        temporary = folder / f".{REGISTRY_FILE}.tmp"
        temporary.write_text(self.model_dump_json(indent=2))
        temporary.chmod(0o600)
        temporary.replace(folder / REGISTRY_FILE)

    def find(self, name: str) -> RegistryProject | None:
        return next((project for project in self.projects if project.name == name), None)

    def put(self, entry: RegistryProject) -> None:
        self.projects = [project for project in self.projects if project.name != entry.name] + [entry]
