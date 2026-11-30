import asyncio
import logging
from pathlib import Path

from mcpsilo_protocol import AccessList
from starlette.types import ASGIApp, Receive, Scope, Send

from mcpsilo_gateway.call_log import CLIENT_HEADER
from mcpsilo_gateway.outside_login import ASSERTION_HEADER, CloudflareAccess

logger = logging.getLogger("mcpsilo.access")
BEARER = "Bearer "


class BearerGuard:
    def __init__(self, app: ASGIApp, folder: Path, outside_login: CloudflareAccess | None) -> None:
        self._app = app
        self._folder = folder
        self._outside_login = outside_login

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http":
            owner = await self._owner(dict(scope["headers"]))
            if owner is None:
                logger.warning("rejected request without a known token")
                await send(
                    {"type": "http.response.start", "status": 401, "headers": [(b"content-type", b"text/plain")]}
                )
                await send({"type": "http.response.body", "body": b"unauthorized"})
                return
            logger.info("request from %s", owner)
            scope = {**scope, "headers": _with_client(scope["headers"], owner)}
        await self._app(scope, receive, send)

    async def _owner(self, headers: dict[bytes, bytes]) -> str | None:
        header = headers.get(b"authorization", b"").decode(errors="replace")
        if header.startswith(BEARER):
            owner = AccessList.load(self._folder).owner_of(header.removeprefix(BEARER))
            if owner is not None:
                return owner
        assertion = headers.get(ASSERTION_HEADER)
        if assertion is not None and self._outside_login is not None:
            return await asyncio.to_thread(self._outside_login.identity, assertion.decode(errors="replace"))
        return None


def _with_client(headers: list[tuple[bytes, bytes]], owner: str) -> list[tuple[bytes, bytes]]:
    name = CLIENT_HEADER.encode()
    return [(key, value) for key, value in headers if key.lower() != name] + [(name, owner.encode())]
