import hashlib
import platform
import tarfile
import tempfile
import urllib.request
from pathlib import Path

RELEASE_URL = "https://storage.googleapis.com/gvisor/releases/release/latest/{arch}/gvisor.tar.zstd"
ARCHITECTURES = {"x86_64": "x86_64", "aarch64": "aarch64", "arm64": "aarch64"}


class GVisorError(RuntimeError):
    pass


def ensure_runsc(data_dir: Path) -> Path:
    target = data_dir / "gvisor"
    runsc = target / "runsc"
    if runsc.exists():
        return runsc
    arch = ARCHITECTURES.get(platform.machine())
    if arch is None:
        raise GVisorError(f"gVisor has no build for {platform.machine()}")
    url = RELEASE_URL.format(arch=arch)
    with tempfile.TemporaryDirectory() as temporary:
        archive = Path(temporary) / "gvisor.tar.zstd"
        urllib.request.urlretrieve(url, archive)
        with urllib.request.urlopen(f"{url}.sha512") as response:
            expected = response.read().decode().split()[0]
        if hashlib.sha512(archive.read_bytes()).hexdigest() != expected:
            raise GVisorError("gVisor download failed the checksum")
        target.mkdir(parents=True, exist_ok=True)
        with tarfile.open(archive, "r:zst") as bundle:
            bundle.extractall(target, filter="data")
    if not runsc.exists():
        raise GVisorError("gVisor archive has no runsc")
    return runsc
