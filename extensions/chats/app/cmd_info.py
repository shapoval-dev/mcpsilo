import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import argparse

import contract
import store
from client import Broker, require_worker

from config import SELECTORS_FILE, SITES, load_preferences, load_selector_overrides


def command_sites(args: argparse.Namespace) -> int:
    preferences = load_preferences()
    print(f"project for new chats: {preferences['project']}\n")
    for key, site in SITES.items():
        chosen = preferences["sites"].get(key, {})
        print(f"{key:<10} {site.title:<10} {site.url}")
        print(f"{'':<10} mode: {chosen.get('mode') or '-'}   model: {chosen.get('model') or '-'}"
              f"   effort level: {chosen.get('effort') or '-'}")
    return 0


def command_ops(args: argparse.Namespace) -> int:
    for name, operation in contract.OPERATIONS.items():
        repeat = "safe to repeat" if operation.repeatable else "do not repeat"
        print(f"{name:<16} {operation.summary}")
        print(f"{'':<16} accepts: {', '.join(operation.args) or '-'}   returns: {', '.join(operation.returns) or '-'}   {repeat}")
    print("\nstates:")
    for name, meaning in contract.STATUSES.items():
        print(f"    {name:<12} {meaning}")
    return 0


def command_reload(args: argparse.Namespace) -> int:
    broker = Broker(args.broker)
    broker.ensure_running()
    require_worker(broker)
    result = broker.call(next(iter(SITES)), "system.reload", {}, timeout=60)
    print("extension reloaded" if result.ok else f"failed: {result.status} {result.note}")
    return 0 if result.ok else 1


def command_selectors(args: argparse.Namespace) -> int:
    print(f"corrections file: {SELECTORS_FILE}")
    overrides = load_selector_overrides()
    if not overrides:
        print("no corrections - the markers from the service files are in use")
        return 0
    for site, groups in overrides.items():
        print(f"{site}:")
        for name, value in groups.items():
            print(f"    {name} = {value}")
    return 0


def command_capture(args: argparse.Namespace) -> int:
    broker = Broker(args.broker)
    broker.ensure_running()
    if args.switch == "on":
        state = broker.wire_switch(True, args.name or "")
        print(f"exchange capture is on: {state['file']}")
        return 0
    if args.switch == "off":
        broker.wire_switch(False)
        print("exchange capture is off")
        return 0
    state = broker.wire_state()
    print(f"exchange capture: {'running' if state['on'] else 'off'}")
    if state.get("file"):
        path = Path(state["file"])
        print(f"file: {path}   {path.stat().st_size if path.exists() else 0} bytes")
    return 0


def command_tasks(args: argparse.Namespace) -> int:
    for task in store.list_tasks():
        print(f"{task['id']:<14} {task['created'][:16]}  {task['title'][:52]}")
        for site, chat in task["chats"].items():
            state = "deleted " if chat.get("status") == "deleted" else "active "
            print(f"    {site:<10} {state}  {chat.get('url', '')}")
        print(f"    rounds: {len(task['rounds'])}  folder: {store.task_dir(task['id'])}")
    return 0
