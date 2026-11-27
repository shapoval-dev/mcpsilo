from pathlib import Path

from mcpsilo_host.podman import Podman
from mcpsilo_host.projects import Image

BUNDLE = Path(__file__).resolve().parent / "bundle"
REPOSITORY = Path(__file__).resolve().parents[4]
EDGE_TAG = "localhost/mcpsilo-edge:latest"


def build_context() -> Path:
    return BUNDLE if BUNDLE.is_dir() else REPOSITORY


def sandbox_tag(image: Image) -> str:
    return f"localhost/mcpsilo-sandbox-{image.value}:latest"


def ensure_sandbox_image(podman: Podman, image: Image) -> str:
    tag = sandbox_tag(image)
    if not podman.exists("image", tag):
        build_sandbox_image(podman, image)
    return tag


def ensure_edge_image(podman: Podman) -> str:
    if not podman.exists("image", EDGE_TAG):
        build_edge_image(podman)
    return EDGE_TAG


def build_sandbox_image(podman: Podman, image: Image) -> None:
    _build(podman, sandbox_tag(image), Path("images") / "sandbox" / image.value)


def build_edge_image(podman: Podman) -> None:
    _build(podman, EDGE_TAG, Path("images") / "edge")


def _build(podman: Podman, tag: str, folder: Path) -> None:
    context = build_context()
    podman.build(tag, context / folder / "Containerfile", context)
