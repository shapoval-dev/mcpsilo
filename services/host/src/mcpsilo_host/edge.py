import ipaddress
from dataclasses import dataclass
from pathlib import Path

from mcpsilo_host.images import ensure_edge_image
from mcpsilo_host.podman import Podman

CONTAINER = "mcpsilo-edge"
EGRESS_NETWORK = "mcpsilo-egress"
HOST_PORT = 8100
PROXY_PORT = 3128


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
class Edge:
    podman: Podman
    registry: Path
    entry_token: str

    def up(self) -> None:
        if not self.podman.exists("network", EGRESS_NETWORK):
            self.podman.create_network(EGRESS_NETWORK, internal=False)
        if not self.podman.exists("container", CONTAINER):
            self.registry.mkdir(parents=True, exist_ok=True)
            self.podman.create(
                CONTAINER,
                [
                    "--network",
                    EGRESS_NETWORK,
                    "--publish",
                    f"127.0.0.1:{HOST_PORT}:8100",
                    "--volume",
                    f"{self.registry}:/registry:ro,Z",
                    "--env",
                    f"MCPSILO_ENTRY_TOKEN={self.entry_token}",
                    "--restart",
                    "unless-stopped",
                ],
                ensure_edge_image(self.podman),
            )
        if not self.podman.is_running(CONTAINER):
            self.podman.start(CONTAINER)

    def network_for(self, project_name: str) -> ProjectNetwork:
        name = f"mcpsilo-{project_name}"
        if not self.podman.exists("network", name):
            self.podman.create_network(name, internal=True)
        network = ProjectNetwork(name, self.podman.network_subnet(name))
        if name not in self.podman.container_networks(CONTAINER):
            self.podman.connect(name, CONTAINER, network.edge_address)
        return network
