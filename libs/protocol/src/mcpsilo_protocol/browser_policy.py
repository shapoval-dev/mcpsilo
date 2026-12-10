import ipaddress
import re
from urllib.parse import urlsplit

EXPECTED = "Expected an exact HTTP(S) origin, optionally followed by /*"


class BrowserOriginError(ValueError):
    pass


def browser_origin(value: str) -> str:
    try:
        return _canonical(value)
    except BrowserOriginError:
        raise
    except ValueError as error:
        raise BrowserOriginError(f"{EXPECTED}: {value}") from error


def _canonical(value: str) -> str:
    if (
        not isinstance(value, str)
        or not value
        or not value.isascii()
        or any(character.isspace() or ord(character) < 33 for character in value)
        or any(character in value for character in ("\\", "?", "#", "%"))
    ):
        raise BrowserOriginError(f"{EXPECTED}: {value}")
    parts = urlsplit(value)
    if (
        parts.scheme not in {"http", "https"}
        or not parts.hostname
        or parts.username is not None
        or parts.password is not None
        or parts.path not in {"", "/", "/*"}
        or parts.netloc.endswith(":")
    ):
        raise BrowserOriginError(f"{EXPECTED}: {value}")
    host = parts.hostname.lower()
    if ":" in host:
        host = f"[{ipaddress.IPv6Address(host).compressed}]"
    else:
        labels = host.split(".")
        if not all(re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", label) for label in labels):
            raise BrowserOriginError(f"Invalid host or wildcard host: {value}")
        if labels[-1].isdigit() or re.fullmatch(r"0x[0-9a-f]*", labels[-1]):
            host = str(ipaddress.IPv4Address(host))
    port = parts.port
    if port == 0:
        raise BrowserOriginError(f"Invalid browser port: {value}")
    default = 443 if parts.scheme == "https" else 80
    return f"{parts.scheme}://{host}" + (f":{port}" if port is not None and port != default else "")


def browser_origins(values: list[str] | tuple[str, ...]) -> tuple[str, ...]:
    """A set of origins in one canonical order, so the same permission always compares equal."""
    return tuple(sorted({browser_origin(value) for value in values}))
