import hmac
import re
import secrets
from pathlib import Path

from pydantic import BaseModel

from mcpsilo_protocol.files import write_private

ACCESS_FILE = "tokens.json"
TOKEN_CHARS = 8
NAME_PATTERN = re.compile(r"^[a-z][a-z0-9]{0,31}$")


def new_token() -> str:
    return secrets.token_urlsafe(TOKEN_CHARS)[:TOKEN_CHARS]


class AccessNameError(ValueError):
    pass


class AccessToken(BaseModel):
    name: str
    token: str


class AccessList(BaseModel):
    tokens: list[AccessToken] = []

    @classmethod
    def load(cls, folder: Path) -> "AccessList":
        file = folder / ACCESS_FILE
        return cls.model_validate_json(file.read_text()) if file.exists() else cls()

    def save(self, folder: Path) -> None:
        write_private(folder / ACCESS_FILE, self.model_dump_json(indent=2))

    def owner_of(self, token: str) -> str | None:
        matches = [entry.name for entry in self.tokens if hmac.compare_digest(entry.token, token)]
        return matches[0] if matches else None

    def issue(self, name: str) -> str:
        if not NAME_PATTERN.match(name):
            raise AccessNameError("token name: a lowercase letter, then up to 31 lowercase letters or digits")
        token = f"{name}-{new_token()}"
        self.tokens = [entry for entry in self.tokens if entry.name != name] + [AccessToken(name=name, token=token)]
        return token

    def revoke(self, name: str) -> bool:
        kept = [entry for entry in self.tokens if entry.name != name]
        removed = len(kept) != len(self.tokens)
        self.tokens = kept
        return removed
