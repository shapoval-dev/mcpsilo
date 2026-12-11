import hashlib
import ipaddress
import tomllib
from dataclasses import dataclass
from pathlib import Path

from mcpsilo_host.images import ensure_edge_image
from mcpsilo_host.podman import OWNER_KEY, SPEC_KEY, Podman, PodmanError

OUTSIDE_LOGIN_FILE = "access.toml"

CONTAINER = "mcpsilo-edge"
SCOPE = "mcpsilo-edge"
EGRESS_NETWORK = "mcpsilo-egress"
HOST_PORT = 8100
PROXY_PORT = 3128
CALLS_VOLUME = "/calls:rw,Z"
BRIDGE_VOLUME = "/bridge:rw,Z"


@dataclass(frozen=True)
class ProjectNetwork:
    name: str
    subnet: str

    @property
    def edge_address(self) -> str:
        return str(ipaddress.ip_network(self.subnet)[2])

    @property
    def sandbox_address(self) -> str:
        return str(ipaddress.ip_network(self.subnet)[3])


@dataclass(frozen=True)
class OutsideLogin:
    team_domain: str
    audience: str

    @classmethod
    def load(cls, config: Path) -> "OutsideLogin | None":
        file = config / OUTSIDE_LOGIN_FILE
        if not file.exists():
            return None
        data = tomllib.loads(file.read_text()).get("cloudflare", {})
        return cls(team_domain=str(data["team_domain"]).rstrip("/"), audience=str(data["audience"]))

    def environment(self) -> list[str]:
        return [
            f"MCPSILO_ACCESS_TEAM_DOMAIN={self.team_domain}",
            f"MCPSILO_ACCESS_AUDIENCE={self.audience}",
        ]


@dataclass(frozen=True)
class Edge:
    podman: Podman
    registry: Path
    calls: Path
    bridge: Path
    outside_login: OutsideLogin | None = None

    def _spec(self, image: str) -> str:
        parts = [
            self.podman.image_id(image),
            CALLS_VOLUME,
            BRIDGE_VOLUME,
            *(self.outside_login.environment() if self.outside_login else []),
        ]
        return hashlib.sha256("\n".join(parts).encode()).hexdigest()[:16]

    def up(self) -> None:
        if not self.podman.exists("network", EGRESS_NETWORK):
            self.podman.create_network(EGRESS_NETWORK, internal=False)
        if self.podman.exists("container", CONTAINER) and self.podman.container_label(CONTAINER, OWNER_KEY) != "true":
            raise PodmanError(f"container {CONTAINER} exists but is not mcpsilo's; not touching it")
        image = ensure_edge_image(self.podman)
        spec = self._spec(image)
        if self.podman.exists("container", CONTAINER) and self.podman.container_label(CONTAINER, SPEC_KEY) != spec:
            self.podman.stop(CONTAINER)
            self.podman.stop_scope(SCOPE)
            self.podman.remove(CONTAINER)
        self.calls.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.calls.chmod(0o700)
        if not self.podman.exists("container", CONTAINER):
            self.registry.mkdir(parents=True, exist_ok=True)
            self.bridge.mkdir(parents=True, exist_ok=True)
            self.podman.create(
                CONTAINER,
                [
                    "--network",
                    EGRESS_NETWORK,
                    "--publish",
                    f"127.0.0.1:{HOST_PORT}:8100",
                    "--volume",
                    f"{self.registry}:/registry:ro,Z",
                    "--volume",
                    f"{self.calls}:{CALLS_VOLUME}",
                    "--volume",
                    f"{self.bridge}:{BRIDGE_VOLUME}",
                    "--label",
                    f"{SPEC_KEY}={spec}",
                    *[part for variable in self._environment() for part in ("--env", variable)],
                ],
                image,
            )
        if not self.podman.is_running(CONTAINER):
            self.podman.stop_scope(SCOPE)
            self.podman.start_in_scope(CONTAINER, SCOPE, limits=(), runtime=())

    def _environment(self) -> list[str]:
        return self.outside_login.environment() if self.outside_login is not None else []

    def network_for(self, project_name: str) -> ProjectNetwork:
        name = f"mcpsilo-{project_name}"
        if not self.podman.exists("network", name):
            self.podman.create_network(name, internal=True)
        network = ProjectNetwork(name, self.podman.network_subnet(name))
        if name not in self.podman.container_networks(CONTAINER):
            self.podman.connect(name, CONTAINER, network.edge_address)
        return network
