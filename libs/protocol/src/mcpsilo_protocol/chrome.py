from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field, JsonValue, model_validator

from mcpsilo_protocol.registry import REGISTRY_FILE

CHROME_PROTOCOL = 2
BRIDGE_FOLDER = "bridge"
CHROME_SOCKET = "chrome-gateway.sock"
BROWSER_RELOAD_FILE = "browser-reload"
BROWSER_STARTED_FILE = "browser-started"
CHROME_MAX_MESSAGE = 32 * 1024 * 1024
BRIDGE_TIMEOUT = 120
GATEWAY_TIMEOUT = BRIDGE_TIMEOUT + 10
RELOAD_TIMEOUT = GATEWAY_TIMEOUT + 30


class ChromeRequest(BaseModel):
    project: str
    operation: Literal["list", "call"]
    tool: str = ""
    arguments: dict[str, JsonValue] = Field(default_factory=dict)


class ChromeResponse(BaseModel):
    """Either a result or an error, never both. An empty success acknowledges a session."""

    result: dict[str, JsonValue] = Field(default_factory=dict)
    error: str | None = None

    @model_validator(mode="after")
    def _one_outcome(self) -> "ChromeResponse":
        if self.error is not None and self.result:
            raise ValueError("a browser response carries a result or an error, not both")
        return self


class ChromeSession(BaseModel):
    project: str
    access_key: str
    protocol: int


def native_host_config(state: Path, origin: str) -> dict[str, JsonValue]:
    """Settings the standalone native host reads instead of importing this package."""
    bridge = state / BRIDGE_FOLDER
    return {
        "origin": origin,
        "registry": str(state / "registry" / REGISTRY_FILE),
        "socket": str(bridge / CHROME_SOCKET),
        "reload": str(bridge / BROWSER_RELOAD_FILE),
        "started": str(bridge / BROWSER_STARTED_FILE),
        "protocol": CHROME_PROTOCOL,
        "timeout": BRIDGE_TIMEOUT,
        "max_message": CHROME_MAX_MESSAGE,
    }
