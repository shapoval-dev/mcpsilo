import argparse
import os
import re
import socket
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from client import log

from config import SITES


def read_prompt(args: argparse.Namespace, parser: argparse.ArgumentParser) -> str:
    if args.prompt_file:
        if args.prompt_file == "-":
            return sys.stdin.read()
        path = Path(args.prompt_file)
        if not path.is_file():
            parser.error(f"no question file: {path}")
        return path.read_text(encoding="utf-8")
    if args.prompt:
        return args.prompt
    if not sys.stdin.isatty():
        return sys.stdin.read()
    parser.error("need --prompt, --prompt-file or text on input")
    return ""


def pairs(values: list[str] | None, flag: str) -> dict[str, str]:
    found: dict[str, str] = {}
    for item in values or []:
        key, separator, value = item.partition("=")
        key = key.strip().lower()
        if not separator or key not in SITES:
            raise SystemExit(f"{flag} expects the form <service>=<value>, known services: {', '.join(SITES)}")
        found[key] = value.strip()
    return found


TASK_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,59}$")


def new_task_id() -> str:
    machine = socket.gethostname().split(".")[0].lower()
    machine = "".join(letter for letter in machine if letter.isalnum() or letter == "-") or "host"
    return f"{machine}-{os.urandom(2).hex()}"


def free_dir(requested: Path, round_number: int) -> Path:
    if not requested.exists() or not any(requested.iterdir()):
        return requested
    for attempt in range(round_number, round_number + 100):
        nested = requested / f"round-{attempt:02d}"
        if not nested.exists() or not any(nested.iterdir()):
            log(f"folder {requested} is not empty - putting the answers into {nested}")
            return nested
    raise SystemExit(f"no free place for the answers in {requested}")


def chat_site(url: str) -> str:
    host = re.sub(r"^https?://", "", url).split("/", 1)[0].lower()
    return next((key for key, site in SITES.items() if host and host in site.url), "")
