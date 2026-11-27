import os
from dataclasses import dataclass

import jwt

TEAM_DOMAIN_VARIABLE = "MCPSILO_ACCESS_TEAM_DOMAIN"
AUDIENCE_VARIABLE = "MCPSILO_ACCESS_AUDIENCE"
ASSERTION_HEADER = b"cf-access-jwt-assertion"


@dataclass(frozen=True)
class AccessSettings:
    team_domain: str
    audience: str

    @classmethod
    def from_environment(cls) -> "AccessSettings | None":
        team_domain = os.environ.get(TEAM_DOMAIN_VARIABLE, "").rstrip("/")
        audience = os.environ.get(AUDIENCE_VARIABLE, "")
        if not team_domain and not audience:
            return None
        if not team_domain or not audience:
            raise SystemExit(f"set both {TEAM_DOMAIN_VARIABLE} and {AUDIENCE_VARIABLE}, or neither")
        return cls(team_domain, audience)


class CloudflareAccess:
    def __init__(self, settings: AccessSettings) -> None:
        self._settings = settings
        self._keys = jwt.PyJWKClient(f"{settings.team_domain}/cdn-cgi/access/certs", cache_keys=True)

    def identity(self, assertion: str) -> str | None:
        try:
            key = self._keys.get_signing_key_from_jwt(assertion)
            claims = jwt.decode(
                assertion,
                key.key,
                algorithms=["RS256"],
                audience=self._settings.audience,
                issuer=self._settings.team_domain,
                options={"require": ["exp", "iat", "iss", "aud"]},
            )
        except jwt.PyJWTError:
            return None
        who = claims.get("email") or claims.get("common_name") or claims.get("sub") or "unknown"
        return f"access:{who}"
