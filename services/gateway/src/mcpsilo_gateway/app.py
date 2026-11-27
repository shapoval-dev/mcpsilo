import os
from pathlib import Path

import uvicorn
from mcp.server.transport_security import TransportSecuritySettings

from mcpsilo_gateway.auth import BearerGuard
from mcpsilo_gateway.tools import build_server

TOKEN_VARIABLE = "MCPSILO_ENTRY_TOKEN"
REGISTRY_FOLDER = Path("/registry")
LISTEN_HOST = "0.0.0.0"
LISTEN_PORT = 8100


def main() -> None:
    token = os.environ.pop(TOKEN_VARIABLE, "")
    if not token:
        raise SystemExit(f"{TOKEN_VARIABLE} is not set")
    app = build_server(REGISTRY_FOLDER).streamable_http_app(
        transport_security=TransportSecuritySettings(enable_dns_rebinding_protection=False),
        host=LISTEN_HOST,
    )
    uvicorn.run(BearerGuard(app, token), host=LISTEN_HOST, port=LISTEN_PORT)
