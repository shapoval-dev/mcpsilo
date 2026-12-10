import asyncio
import logging
import stat
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from pathlib import Path

from mcpsilo_protocol import Registry
from mcpsilo_protocol.chrome import (
    CHROME_MAX_MESSAGE,
    CHROME_PROTOCOL,
    CHROME_SOCKET,
    GATEWAY_TIMEOUT,
    ChromeRequest,
    ChromeResponse,
    ChromeSession,
)
from starlette.types import ASGIApp, Receive, Scope, Send

logger = logging.getLogger(__name__)

BRIDGE_MOUNT = Path("/bridge")


NOT_CONNECTED = (
    "mcpsilo Browser is not connected for this project: Chrome is closed, the extension is switched off,"
    " or it has not reconnected yet (it retries every minute). Nothing was opened. Do not retry in a loop;"
    " answer from the code or a plain request and say that the page was not checked in the browser."
)


@dataclass
class ChromeConnection:
    project: str
    key: str = field(repr=False)
    writer: asyncio.StreamWriter = field(repr=False)
    origins: tuple[str, ...]
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    pending: asyncio.Future[ChromeResponse] | None = None

    def close(self) -> None:
        self.writer.close()
        if self.pending is not None and not self.pending.done():
            self.pending.set_result(ChromeResponse(error="Chrome session disconnected; outcome may be unknown"))


class ChromeBridge:
    def __init__(self, folder: Path, registry: Path) -> None:
        self._socket = folder / CHROME_SOCKET
        self._registry = registry
        self._active: dict[str, ChromeConnection] = {}

    def _origins(self, project: str, key: str) -> tuple[str, ...]:
        entry = Registry.load(self._registry).authorize(project, key)
        return tuple(entry.browser_origins) if entry is not None and entry.running else ()

    @asynccontextmanager
    async def listen(self) -> AsyncIterator[None]:
        if self._socket.exists():
            if not stat.S_ISSOCK(self._socket.lstat().st_mode):
                raise RuntimeError("unexpected file at Chrome gateway socket path")
            self._socket.unlink()
        server = await asyncio.start_unix_server(self._handle, path=self._socket, limit=CHROME_MAX_MESSAGE)
        self._socket.chmod(0o600)
        try:
            async with server:
                yield
        finally:
            for connection in list(self._active.values()):
                connection.close()
            self._socket.unlink(missing_ok=True)

    async def _handle(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        connection: ChromeConnection | None = None
        try:
            async with asyncio.timeout(10):
                hello = ChromeSession.model_validate_json(await reader.readline())
                error = None
                origins = self._origins(hello.project, hello.access_key)
                if hello.protocol != CHROME_PROTOCOL or not origins:
                    error = "Browser access not configured or incompatible browser bridge"
                elif hello.project in self._active:
                    error = "another browser session is active for this project"
                else:
                    connection = ChromeConnection(hello.project, hello.access_key, writer, origins)
                    self._active[hello.project] = connection
                writer.write(ChromeResponse(error=error).model_dump_json().encode() + b"\n")
                await writer.drain()
            if connection is None:
                return
            logger.info("Chrome connected for %s", connection.project)
            while line := await reader.readline():
                response = ChromeResponse.model_validate_json(line)
                pending = connection.pending
                if pending is None or pending.done():
                    raise ValueError("unexpected Chrome response")
                pending.set_result(response)
        except (OSError, TimeoutError, ValueError) as error:
            logger.warning("Chrome connection failed: %s", type(error).__name__)
        finally:
            if connection is not None:
                connection.close()
                if self._active.get(connection.project) is connection:
                    self._active.pop(connection.project)
                logger.info("Chrome disconnected for %s", connection.project)
            writer.close()

    async def forward(self, request: ChromeRequest) -> ChromeResponse:
        connection = self._active.get(request.project)
        if connection is None:
            return ChromeResponse(error=NOT_CONNECTED)
        try:
            async with asyncio.timeout(GATEWAY_TIMEOUT):
                await connection.lock.acquire()
        except TimeoutError:
            return ChromeResponse(error="Browser is busy with another call of this project; try again")
        try:
            if self._active.get(request.project) is not connection:
                return ChromeResponse(error="Browser session closed")
            origins = self._origins(connection.project, connection.key)
            if not origins or origins != connection.origins:
                connection.close()
                return ChromeResponse(error="Browser permission changed; reconnecting")
            if connection.writer.is_closing():
                return ChromeResponse(error="Chrome session closed")
            future: asyncio.Future[ChromeResponse] = asyncio.get_running_loop().create_future()
            connection.pending = future
            try:
                async with asyncio.timeout(GATEWAY_TIMEOUT):
                    connection.writer.write(request.model_dump_json().encode() + b"\n")
                    await connection.writer.drain()
                    response = await future
                    if self._origins(connection.project, connection.key) != origins:
                        connection.close()
                        return ChromeResponse(error="Browser permission changed during operation")
                    return response
            except (OSError, TimeoutError):
                connection.close()
                return ChromeResponse(error="Chrome connection failed; outcome may be unknown")
            except asyncio.CancelledError:
                connection.close()
                raise
            finally:
                connection.pending = None
        finally:
            connection.lock.release()


class ChromeLifespan:
    def __init__(self, app: ASGIApp, bridge: ChromeBridge) -> None:
        self._app = app
        self._bridge = bridge

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "lifespan":
            async with self._bridge.listen():
                await self._app(scope, receive, send)
        else:
            await self._app(scope, receive, send)
