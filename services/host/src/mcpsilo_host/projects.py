import hashlib
import json
import re
import tomllib
from collections.abc import Sequence
from dataclasses import dataclass, field, replace
from enum import StrEnum
from pathlib import Path, PurePosixPath

CONFIG_FILE = "config.toml"


class Image(StrEnum):
    ALPINE = "alpine"
    UBUNTU = "ubuntu"


class ProjectPathError(ValueError):
    pass


@dataclass(frozen=True)
class Project:
    path: Path
    image: Image = Image.UBUNTU
    include: tuple[PurePosixPath, ...] = field(default=())
    exclude: tuple[PurePosixPath, ...] = field(default=())
    enabled: bool = True

    @property
    def name(self) -> str:
        folder = re.sub(r"[^a-z0-9_.-]+", "-", self.path.name.lower()).strip("-.") or "project"
        digest = hashlib.sha256(str(self.path).encode()).hexdigest()[:8]
        return f"{folder}-{digest}"

    @property
    def spec(self) -> str:
        parts = [str(self.path), self.image.value, *map(str, self.include), "|", *map(str, self.exclude)]
        return hashlib.sha256("\n".join(parts).encode()).hexdigest()[:16]

    def with_changes(
        self, image: Image | None, include: Sequence[str] | None, exclude: Sequence[str] | None, enabled: bool
    ) -> "Project":
        changed = replace(self, enabled=enabled)
        if image is not None:
            changed = replace(changed, image=image)
        if include is not None:
            changed = replace(changed, include=_relative(include), exclude=())
        if exclude is not None:
            changed = replace(changed, exclude=_relative(exclude), include=())
        return changed


def new_project(folder: Path) -> Project:
    return Project(path=folder.resolve(strict=True))


def check_project(project: Project, others: Sequence[Project], reserved: Sequence[Path]) -> None:
    if not project.path.is_dir():
        raise ProjectPathError(f"project folder is missing: {project.path}")
    if project.include and project.exclude:
        raise ProjectPathError("use either include or exclude, not both")
    for relative in (*project.include, *project.exclude):
        _check_inside(project.path, relative)
    for relative in project.include:
        if not (project.path / relative).is_dir():
            raise ProjectPathError(f"include path is not a folder: {relative}")
    for other in others:
        if other.path != project.path and (_nested(other.path, project.path) or _nested(project.path, other.path)):
            raise ProjectPathError(f"projects may not be nested: {project.path} and {other.path}")
    for folder in reserved:
        if _nested(folder, project.path) or _nested(project.path, folder):
            raise ProjectPathError(f"project may not overlap mcpsilo's own folder {folder}")


class ProjectsConfig:
    def __init__(self, folder: Path) -> None:
        self._file = folder / CONFIG_FILE

    def load(self) -> list[Project]:
        if not self._file.exists():
            return []
        data = tomllib.loads(self._file.read_text())
        return [
            Project(
                path=Path(item["path"]),
                image=Image(item.get("image", Image.UBUNTU.value)),
                include=_relative(item.get("include", [])),
                exclude=_relative(item.get("exclude", [])),
                enabled=bool(item.get("enabled", True)),
            )
            for item in data.get("project", [])
        ]

    def save(self, projects: Sequence[Project]) -> None:
        blocks = [
            "\n".join(
                [
                    "[[project]]",
                    f"path = {json.dumps(str(project.path))}",
                    f"image = {json.dumps(project.image.value)}",
                    f"enabled = {'true' if project.enabled else 'false'}",
                    f"include = {json.dumps([str(item) for item in project.include])}",
                    f"exclude = {json.dumps([str(item) for item in project.exclude])}",
                ]
            )
            for project in projects
        ]
        self._file.parent.mkdir(parents=True, exist_ok=True)
        temporary = self._file.with_suffix(".tmp")
        temporary.write_text("\n\n".join(blocks) + "\n")
        temporary.replace(self._file)


def _relative(items: Sequence[str]) -> tuple[PurePosixPath, ...]:
    return tuple(PurePosixPath(item) for item in items)


def _nested(outer: Path, inner: Path) -> bool:
    return inner == outer or inner.is_relative_to(outer)


def _check_inside(root: Path, relative: PurePosixPath) -> None:
    if relative.is_absolute() or ".." in relative.parts or not relative.parts:
        raise ProjectPathError(f"path must be relative and inside the project: {relative}")
    current = root
    for part in relative.parts:
        current = current / part
        if current.is_symlink():
            raise ProjectPathError(f"path must not contain symlinks: {relative}")
    if not current.exists():
        raise ProjectPathError(f"path does not exist: {relative}")
