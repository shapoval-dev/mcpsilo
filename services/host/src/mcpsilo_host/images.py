from pathlib import Path

from mcpsilo_host.podman import Podman
from mcpsilo_host.projects import Image

BUILD_CONTEXT = Path(__file__).resolve().parents[4]
EDGE_TAG = "localhost/mcpsilo-edge:latest"


def sandbox_tag(image: Image) -> str:
    return f"localhost/mcpsilo-sandbox-{image.value}:latest"


def ensure_sandbox_image(podman: Podman, image: Image) -> str:
    return _ensure(podman, sandbox_tag(image), Path("images") / "sandbox" / image.value)


def ensure_edge_image(podman: Podman) -> str:
    return _ensure(podman, EDGE_TAG, Path("images") / "edge")


def _ensure(podman: Podman, tag: str, folder: Path) -> str:
    if not podman.exists("image", tag):
        podman.build(tag, BUILD_CONTEXT / folder / "Containerfile", BUILD_CONTEXT)
    return tag
