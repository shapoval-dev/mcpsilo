import json
import os
from dataclasses import dataclass
from pathlib import Path

TOOL_DIR = Path(__file__).resolve().parent.parent
SITES_FILE = TOOL_DIR / "sites.json"
EXTENSION_DIR = TOOL_DIR / "extension"

CONFIG_DIR = Path(os.environ.get("XDG_CONFIG_HOME", Path.home() / ".config")) / "mcpsilo" / "chats"
DATA_DIR = Path(os.environ.get("XDG_DATA_HOME", Path.home() / ".local/share")) / "integration-web-chats"
STATE_DIR = Path(os.environ.get("XDG_STATE_HOME", Path.home() / ".local/state")) / "integration-web-chats"
LOG_FILE = STATE_DIR / "extension.log"
PREFERENCES_FILE = CONFIG_DIR / "preferences.json"
SELECTORS_FILE = CONFIG_DIR / "selectors.json"

BROKER_URL = "http://127.0.0.1:8766"
DEFAULT_PROJECT = ""
DEFAULT_SITES = "chatgpt,claude"
AUTO_MODEL = "auto"

DEFAULT_PREFERENCES = {
    "project": DEFAULT_PROJECT,
    "sites": {
        "chatgpt": {
            "mode": "Чат",
            "model": AUTO_MODEL,
            "effort": "Высокий",
            "never": ["Instant", "Pro"],
            "skip": ["Mini", "Terra", "Luna", "Astra"],
        },
        "claude": {"mode": "", "model": "Opus", "effort": "High"},
        "deepseek": {"mode": "", "model": "", "effort": "Глубокое мышление"},
    },
}


@dataclass(frozen=True)
class Site:
    key: str
    title: str
    url: str


def load_sites() -> dict[str, Site]:
    raw = json.loads(SITES_FILE.read_text(encoding="utf-8"))
    return {key: Site(key=key, **body) for key, body in raw.items()}


SITES = load_sites()


def resolve_sites(names: str) -> list[Site]:
    if names.strip().lower() in ("all", "*"):
        return list(SITES.values())
    chosen: list[Site] = []
    for raw in names.split(","):
        key = raw.strip().lower()
        if not key:
            continue
        if key not in SITES:
            raise SystemExit(f"no such service '{key}'. Known: {', '.join(SITES)}")
        if SITES[key] not in chosen:
            chosen.append(SITES[key])
    if not chosen:
        raise SystemExit("no service selected")
    return chosen


def load_preferences() -> dict:
    if not PREFERENCES_FILE.exists():
        save_preferences(DEFAULT_PREFERENCES)
        return json.loads(json.dumps(DEFAULT_PREFERENCES))
    stored = json.loads(PREFERENCES_FILE.read_text(encoding="utf-8"))
    merged = json.loads(json.dumps(DEFAULT_PREFERENCES))
    merged["project"] = stored.get("project", merged["project"])
    for key, values in (stored.get("sites") or {}).items():
        merged["sites"].setdefault(key, {"mode": "", "model": "", "effort": ""})
        merged["sites"][key].update(values)
    return merged


def save_preferences(preferences: dict) -> None:
    CONFIG_DIR.mkdir(parents=True, exist_ok=True)
    temporary = PREFERENCES_FILE.with_suffix(".tmp")
    temporary.write_text(json.dumps(preferences, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temporary.replace(PREFERENCES_FILE)


def load_selector_overrides() -> dict:
    if not SELECTORS_FILE.exists():
        return {}
    try:
        return json.loads(SELECTORS_FILE.read_text(encoding="utf-8"))
    except ValueError as error:
        raise SystemExit(f"{SELECTORS_FILE} is not valid JSON: {error}") from error


def keep_private() -> None:
    os.umask(0o077)
    for folder in (STATE_DIR, DATA_DIR):
        folder.mkdir(parents=True, exist_ok=True)
        folder.chmod(0o700)
