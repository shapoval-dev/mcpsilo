from pathlib import Path

from mcpsilo_host.podman import Podman
from mcpsilo_host.projects import Image

BUILD_CONTEXT = Path(__file__).resolve().parents[4]


def sandbox_tag(image: Image) -> str:
    return f"localhost/mcpsilo-sandbox-{image.value}:latest"


def ensure_sandbox_image(podman: Podman, image: Image) -> str:
    tag = sandbox_tag(image)
    if not podman.exists("image", tag):
        podman.build(tag, BUILD_CONTEXT / "images" / "sandbox" / image.value / "Containerfile", BUILD_CONTEXT)
    return tag
