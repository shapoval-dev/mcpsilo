import json
import re
import sys
import threading
from datetime import datetime
from pathlib import Path
from typing import Any, Optional

sys.path.insert(0, str(Path(__file__).resolve().parent))

from config import DATA_DIR
from filelock import locked

TASKS_DIR = DATA_DIR / "tasks"
PROJECTS_FILE = DATA_DIR / "projects.json"
GUARD = threading.Lock()


def _projects() -> dict[str, Any]:
    if not PROJECTS_FILE.exists():
        return {}
    try:
        return json.loads(PROJECTS_FILE.read_text(encoding="utf-8"))
    except ValueError:
        return {}


def remembered_project(site: str, name: str) -> Optional[dict[str, Any]]:
    entry = _projects().get(site)
    if not entry or entry.get("name") != name:
        return None
    ref = entry.get("ref") or {}
    return ref if ref.get("url") else None


def remember_project(site: str, name: str, ref: Optional[dict[str, Any]]) -> None:
    if not ref or not ref.get("url"):
        return
    with GUARD, locked(PROJECTS_FILE):
        known = _projects()
        known[site] = {
            "name": name,
            "ref": ref,
            "seen": datetime.now().isoformat(timespec="seconds"),
        }
        _write_projects(known)


def forget_project(site: str) -> None:
    with GUARD, locked(PROJECTS_FILE):
        known = _projects()
        if known.pop(site, None) is None:
            return
        _write_projects(known)


def _write_projects(known: dict[str, Any]) -> None:
    PROJECTS_FILE.parent.mkdir(parents=True, exist_ok=True)
    temporary = PROJECTS_FILE.with_suffix(".tmp")
    temporary.write_text(json.dumps(known, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temporary.replace(PROJECTS_FILE)


def task_dir(task_id: str) -> Path:
    return TASKS_DIR / task_id


def _file(task_id: str) -> Path:
    return task_dir(task_id) / "task.json"


def load(task_id: str) -> Optional[dict[str, Any]]:
    path = _file(task_id)
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else None


def save(task: dict[str, Any]) -> None:
    path = _file(task["id"])
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(task, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temporary.replace(path)


def create(task_id: str, title: str) -> dict[str, Any]:
    task = {
        "id": task_id,
        "title": title,
        "created": datetime.now().isoformat(timespec="seconds"),
        "project": "",
        "chats": {},
        "rounds": [],
    }
    save(task)
    return task


def start_round(task_id: str, title: str, prompt: str, sites: list[str]) -> int:
    with GUARD, locked(_file(task_id)):
        task = load(task_id) or create(task_id, title)
        number = len(task["rounds"]) + 1
        task["rounds"].append({
            "n": number,
            "asked_at": datetime.now().isoformat(timespec="seconds"),
            "prompt": prompt,
            "sites": sites,
            "answers": {},
        })
        save(task)
        return number


def round_dir(task_id: str, round_number: int) -> Path:
    for entry in (load(task_id) or {}).get("rounds") or []:
        if entry["n"] == round_number and entry.get("dir"):
            return Path(entry["dir"])
    return task_dir(task_id) / f"round-{round_number:02d}"


def place_round(task_id: str, round_number: int, folder: Path) -> None:
    with GUARD, locked(_file(task_id)):
        task = load(task_id)
        if not task:
            return
        for entry in task["rounds"]:
            if entry["n"] == round_number:
                entry["dir"] = str(folder)
        save(task)


TEMPORARY_MARKS = ("/web:", "/WEB:")


def looks_settled(url: str) -> bool:
    text = str(url or "")
    return bool(text.startswith("https://")) and not any(mark in text for mark in TEMPORARY_MARKS)


def remember_chat(task_id: str, site: str, url: str, project: str = "") -> None:
    with GUARD, locked(_file(task_id)):
        task = load(task_id)
        if not task or not looks_settled(url):
            return
        chat = task["chats"].get(site, {})
        # A late word about the chat drop has just deleted must not bring it
        # back; a new chat opened after the deletion replaces it.
        if chat.get("status") == "deleted" and chat.get("url") == url:
            return
        if chat.get("status") == "deleted":
            chat = {}
        chat.update({"url": url, "status": "active"})
        chat.setdefault("created", datetime.now().isoformat(timespec="seconds"))
        task["chats"][site] = chat
        if project:
            task["project"] = project
        save(task)


def forget_chat(task_id: str, site: str) -> None:
    with GUARD, locked(_file(task_id)):
        task = load(task_id)
        if not task:
            return
        task["chats"].pop(site, None)
        save(task)


def record_answer(
    task_id: str, round_number: int, site: str, status: str, note: str, path: str,
    details: Optional[dict[str, Any]] = None,
) -> None:
    """Keeps what is known of this round in this service; a later check
    overwrites the status and keeps the send time and the chosen settings."""
    with GUARD, locked(_file(task_id)):
        task = load(task_id)
        if not task:
            return
        for entry in task["rounds"]:
            if entry["n"] == round_number:
                kept = entry["answers"].get(site) or {}
                kept.update({"status": status, "note": note, "file": path or kept.get("file", "")})
                kept.update(details or {})
                entry["answers"][site] = kept
        save(task)


def last_sent(task_id: str, site: str) -> tuple[int, str, dict[str, Any]]:
    """The latest round whose question went to this service: its number, its
    question and what is known of it. 0 - nothing was ever sent there."""
    for entry in reversed((load(task_id) or {}).get("rounds") or []):
        answer = (entry.get("answers") or {}).get(site) or {}
        if site in (entry.get("sites") or []) and answer.get("sent_at"):
            return entry["n"], entry.get("prompt", ""), answer
    return 0, "", {}


def task_of_chat(url: str) -> Optional[str]:
    key = chat_key(url)
    if not TASKS_DIR.exists() or not key:
        return None
    for path in TASKS_DIR.glob("*/task.json"):
        task = json.loads(path.read_text(encoding="utf-8"))
        if any(chat_key(chat.get("url", "")) == key and chat.get("status") == "active" for chat in task["chats"].values()):
            return str(task["id"])
    return None


def chat_key(url: str) -> str:
    return re.split(r"[?#]", url or "")[0].rstrip("/").rsplit("/", 1)[-1]


def mark_deleted(task_id: str, sites: Optional[list[str]] = None) -> list[str]:
    with GUARD, locked(_file(task_id)):
        task = load(task_id)
        if not task:
            raise SystemExit(f"task '{task_id}' is not in the store")
        touched = []
        for site, chat in task["chats"].items():
            if sites and site not in sites:
                continue
            if chat.get("status") == "deleted":
                continue
            chat["status"] = "deleted"
            chat["deleted_at"] = datetime.now().isoformat(timespec="seconds")
            touched.append(site)
        save(task)
        return touched


def exists(task_id: str) -> bool:
    return load(task_id) is not None


def live_chats(task_id: str) -> dict[str, str]:
    task = load(task_id)
    if not task:
        return {}
    return {
        site: chat["url"]
        for site, chat in task["chats"].items()
        if chat.get("status") == "active" and chat.get("url")
    }


def latest_task() -> Optional[str]:
    found = list_tasks(limit=1)
    return found[0]["id"] if found else None


def list_tasks(limit: int = 20) -> list[dict[str, Any]]:
    if not TASKS_DIR.exists():
        return []
    found = []
    for path in sorted(TASKS_DIR.glob("*/task.json"), key=lambda item: item.stat().st_mtime, reverse=True):
        found.append(json.loads(path.read_text(encoding="utf-8")))
        if len(found) >= limit:
            break
    return found
