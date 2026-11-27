import logging
from pathlib import Path

from mcpsilo_protocol import AccessList
from starlette.types import ASGIApp, Receive, Scope, Send

logger = logging.getLogger("mcpsilo.access")
BEARER = "Bearer "


class BearerGuard:
    def __init__(self, app: ASGIApp, folder: Path) -> None:
        self._app = app
        self._folder = folder

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http":
            header = dict(scope["headers"]).get(b"authorization", b"").decode(errors="replace")
            owner = (
                AccessList.load(self._folder).owner_of(header.removeprefix(BEARER))
                if header.startswith(BEARER)
                else None
            )
            if owner is None:
                logger.warning("rejected request without a known token")
                await send(
                    {"type": "http.response.start", "status": 401, "headers": [(b"content-type", b"text/plain")]}
                )
                await send({"type": "http.response.body", "body": b"unauthorized"})
                return
            logger.info("request from %s", owner)
        await self._app(scope, receive, send)
