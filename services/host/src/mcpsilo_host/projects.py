import hashlib
import json
import re
import tomllib
from collections.abc import Sequence
from dataclasses import dataclass, field, replace
from enum import StrEnum
from pathlib import Path, PurePosixPath

from mcpsilo_protocol.access import new_token
from mcpsilo_protocol.browser_policy import browser_origins
from mcpsilo_protocol.files import write_private

CONFIG_FILE = "config.toml"


class Image(StrEnum):
    ALPINE = "alpine"
    UBUNTU = "ubuntu"


WRITABLE_MODE = "rw"
WORKSPACE = PurePosixPath("/workspace")
PROTECTED_TARGETS = (
    PurePosixPath("/opt/mcpsilo"),
    PurePosixPath("/proc"),
    PurePosixPath("/sys"),
    PurePosixPath("/dev"),
)


class ProjectPathError(ValueError):
    pass


@dataclass(frozen=True)
class HostMount:
    source: Path
    target: PurePosixPath
    writable: bool = False

    @classmethod
    def parse(cls, value: str) -> "HostMount":
        source, separator, rest = value.partition(":")
        target, _, mode = rest.partition(":")
        if not separator or not source or not target or mode not in ("", WRITABLE_MODE):
            raise ProjectPathError(f"mount must be HOST_PATH:SANDBOX_PATH or HOST_PATH:SANDBOX_PATH:rw, got {value}")
        return cls(Path(source).expanduser().absolute(), PurePosixPath(target), writable=mode == WRITABLE_MODE)

    def __str__(self) -> str:
        return f"{self.source}:{self.target}:{WRITABLE_MODE}" if self.writable else f"{self.source}:{self.target}"


@dataclass(frozen=True)
class Project:
    path: Path
    image: Image = Image.UBUNTU
    include: tuple[PurePosixPath, ...] = field(default=())
    exclude: tuple[PurePosixPath, ...] = field(default=())
    mounts: tuple[HostMount, ...] = field(default=())
    enabled: bool = True
    key: str = field(default_factory=new_token)
    browser_origins: tuple[str, ...] = ()

    def visible_paths(self) -> list[str]:
        workspace = [str(WORKSPACE / item) for item in self.include] or [str(WORKSPACE)]
        return [*workspace, *(str(mount.target) for mount in self.mounts)]

    @property
    def name(self) -> str:
        folder = re.sub(r"[^a-z0-9_.-]+", "-", self.path.name.lower()).strip("-.") or "project"
        digest = hashlib.sha256(str(self.path).encode()).hexdigest()[:8]
        return f"{folder}-{digest}"

    @property
    def spec(self) -> str:
        parts = [
            str(self.path),
            self.image.value,
            *map(str, self.include),
            "|",
            *map(str, self.exclude),
            "|",
            *map(str, self.mounts),
        ]
        return hashlib.sha256("\n".join(parts).encode()).hexdigest()[:16]

    def with_changes(
        self,
        image: Image | None,
        include: Sequence[str] | None,
        exclude: Sequence[str] | None,
        mounts: Sequence[str] | None,
        enabled: bool,
        origins: Sequence[str] | None = None,
    ) -> "Project":
        changed = replace(self, enabled=enabled)
        if origins is not None:
            changed = replace(changed, browser_origins=browser_origins(tuple(origins)))
        if mounts is not None:
            changed = replace(changed, mounts=tuple(HostMount.parse(item) for item in mounts))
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
    for mount in project.mounts:
        _check_mount(mount, reserved)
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
        items = tomllib.loads(self._file.read_text()).get("project", [])
        projects = [
            Project(
                path=Path(item["path"]),
                image=Image(item.get("image", Image.UBUNTU.value)),
                include=_relative(item.get("include", [])),
                exclude=_relative(item.get("exclude", [])),
                mounts=tuple(HostMount.parse(entry) for entry in item.get("mounts", [])),
                enabled=bool(item.get("enabled", True)),
                key=item.get("key") or new_token(),
                browser_origins=browser_origins(tuple(item.get("browser_origins", []))),
            )
            for item in items
        ]
        if any(not item.get("key") for item in items):
            self.save(projects)
        return projects

    def save(self, projects: Sequence[Project]) -> None:
        blocks = [
            "\n".join(
                [
                    "[[project]]",
                    f"path = {json.dumps(str(project.path), ensure_ascii=False)}",
                    f"image = {json.dumps(project.image.value, ensure_ascii=False)}",
                    f"enabled = {'true' if project.enabled else 'false'}",
                    f"key = {json.dumps(project.key, ensure_ascii=False)}",
                    f"include = {json.dumps([str(item) for item in project.include], ensure_ascii=False)}",
                    f"exclude = {json.dumps([str(item) for item in project.exclude], ensure_ascii=False)}",
                    f"mounts = {json.dumps([str(item) for item in project.mounts], ensure_ascii=False)}",
                    f"browser_origins = {json.dumps(list(project.browser_origins), ensure_ascii=False)}",
                ]
            )
            for project in projects
        ]
        write_private(self._file, "\n\n".join(blocks) + "\n")


def _check_mount(mount: HostMount, reserved: Sequence[Path]) -> None:
    if not mount.source.exists():
        raise ProjectPathError(f"mount source does not exist: {mount.source}")
    if mount.source.resolve() != mount.source:
        raise ProjectPathError(f"mount source must not contain symlinks: {mount.source}")
    for folder in reserved:
        if _nested(folder, mount.source) or _nested(mount.source, folder):
            raise ProjectPathError(f"mount source may not overlap mcpsilo's own folder {folder}")
    target = mount.target
    if not target.is_absolute() or ".." in target.parts or target == PurePosixPath("/"):
        raise ProjectPathError(f"mount target must be an absolute path below /: {target}")
    for protected in (WORKSPACE, *PROTECTED_TARGETS):
        if target == protected or target.is_relative_to(protected) or protected.is_relative_to(target):
            raise ProjectPathError(f"mount target may not overlap {protected}: {target}")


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
