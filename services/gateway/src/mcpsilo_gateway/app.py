import logging
from pathlib import Path

import uvicorn
from mcp.server.transport_security import TransportSecuritySettings

from mcpsilo_gateway.auth import BearerGuard
from mcpsilo_gateway.call_log import CALL_LOG_FOLDER, CallLog
from mcpsilo_gateway.outside_login import AccessSettings, CloudflareAccess
from mcpsilo_gateway.tools import build_server

SHARED_FOLDER = Path("/registry")
LISTEN_HOST = "0.0.0.0"
LISTEN_PORT = 8100


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    app = build_server(SHARED_FOLDER, CallLog(CALL_LOG_FOLDER)).streamable_http_app(
        transport_security=TransportSecuritySettings(enable_dns_rebinding_protection=False),
        host=LISTEN_HOST,
    )
    settings = AccessSettings.from_environment()
    outside_login = CloudflareAccess(settings) if settings is not None else None
    uvicorn.run(BearerGuard(app, SHARED_FOLDER, outside_login), host=LISTEN_HOST, port=LISTEN_PORT)
