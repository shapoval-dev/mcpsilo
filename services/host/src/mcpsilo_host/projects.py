import hashlib
import re
from dataclasses import dataclass, field
from enum import StrEnum
from pathlib import Path, PurePosixPath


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

    def __post_init__(self) -> None:
        if self.include and self.exclude:
            raise ProjectPathError("use either include or exclude, not both")
        for relative in (*self.include, *self.exclude):
            _check_inside(self.path, relative)
        for relative in self.include:
            if not (self.path / relative).is_dir():
                raise ProjectPathError(f"include path is not a folder: {relative}")

    @property
    def name(self) -> str:
        folder = re.sub(r"[^a-z0-9_.-]+", "-", self.path.name.lower()).strip("-.") or "project"
        digest = hashlib.sha256(str(self.path).encode()).hexdigest()[:8]
        return f"{folder}-{digest}"


def project_at(folder: Path, image: Image, include: list[str], exclude: list[str]) -> Project:
    return Project(
        path=folder.resolve(strict=True),
        image=image,
        include=tuple(PurePosixPath(item) for item in include),
        exclude=tuple(PurePosixPath(item) for item in exclude),
    )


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
