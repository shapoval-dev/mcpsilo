import logging
from pathlib import Path

import uvicorn
from mcp.server.transport_security import TransportSecuritySettings

from mcpsilo_gateway.auth import BearerGuard
from mcpsilo_gateway.tools import build_server

SHARED_FOLDER = Path("/registry")
LISTEN_HOST = "0.0.0.0"
LISTEN_PORT = 8100


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    app = build_server(SHARED_FOLDER).streamable_http_app(
        transport_security=TransportSecuritySettings(enable_dns_rebinding_protection=False),
        host=LISTEN_HOST,
    )
    uvicorn.run(BearerGuard(app, SHARED_FOLDER), host=LISTEN_HOST, port=LISTEN_PORT)
