import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import argparse
import json
from typing import Any

import tracing
from client import Broker
from config import LOG_FILE


def command_log(args: argparse.Namespace) -> int:
    broker = Broker(args.broker)
    broker.ensure_running()
    if not args.follow:
        for line in broker.log_lines(args.tail):
            print(line)
        return 0
    position = 0
    first = True
    while True:
        if LOG_FILE.exists():
            if LOG_FILE.stat().st_size < position:
                position = 0
            with LOG_FILE.open("rb") as handle:
                handle.seek(position)
                fresh = handle.read()
            cut = fresh.rfind(b"\n") + 1
            position += cut
            lines = fresh[:cut].decode("utf-8", errors="replace").splitlines()
            for line in lines[-args.tail:] if first else lines:
                print(line, flush=True)
        first = False
        time.sleep(2)


TRACE_HEAD_FIELDS = ("at", "src", "site", "op_id", "ev", "msg", "run", "task")



def trace_files() -> list[Path]:
    rotated = sorted(tracing.TRACE_FILE.parent.glob(tracing.TRACE_FILE.name + ".*"), key=lambda path: path.suffix, reverse=True)
    return [path for path in [*rotated, tracing.TRACE_FILE] if path.suffix != ".lock" and path.exists()]



def trace_entries(paths: list[Path]) -> list[dict[str, Any]]:
    entries: list[dict[str, Any]] = []
    for path in paths:
        with path.open(encoding="utf-8", errors="replace") as handle:
            for raw in handle:
                try:
                    entry = json.loads(raw)
                except ValueError:
                    continue
                if isinstance(entry, dict):
                    entries.append(entry)
    return entries



def trace_runs_of(task: str, entries: list[dict[str, Any]]) -> set[str]:
    return {str(entry["run"]) for entry in entries if entry.get("task") == task and entry.get("run")}



def trace_line(entry: dict[str, Any]) -> str:
    head = "  ".join([
        str(entry.get("at", ""))[11:23],
        f"{entry.get('src', ''):<6}",
        f"{entry.get('site') or '-':<8}",
        f"{entry.get('op_id') or '-':<12}",
        str(entry.get("ev", "")),
    ])
    rest = [
        f"{key}={value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)}"
        for key, value in entry.items() if key not in TRACE_HEAD_FIELDS
    ]
    return "  ".join([head, *([str(entry["msg"])] if entry.get("msg") else []), *rest])



def command_trace(args: argparse.Namespace) -> int:
    if not tracing.TRACE_FILE.exists() and not args.follow:
        print(f"no trace yet: {tracing.TRACE_FILE}")
        return 1
    narrowed = bool(args.op or args.run or args.task)
    entries = trace_entries(trace_files() if narrowed else [tracing.TRACE_FILE] if tracing.TRACE_FILE.exists() else [])
    runs = trace_runs_of(args.task, entries) if args.task else {args.run} if args.run else set()
    if args.task and not runs:
        print(f"no runs of task '{args.task}'")
        return 1
    ops_of_runs = {entry["op_id"] for entry in entries if entry.get("run") in runs and entry.get("op_id")}

    def wanted(entry: dict[str, Any]) -> bool:
        if args.op and entry.get("op_id") != args.op:
            return False
        if runs and entry.get("run") not in runs and entry.get("op_id") not in ops_of_runs:
            return False
        if args.site and entry.get("site") != args.site:
            return False
        return not args.grep or args.grep.lower() in json.dumps(entry, ensure_ascii=False).lower()

    def show(entry: dict[str, Any]) -> None:
        print(json.dumps(entry, ensure_ascii=False) if args.raw else trace_line(entry), flush=True)

    chosen = [entry for entry in entries if wanted(entry)]
    for entry in sorted(chosen[-args.tail:] if args.tail else chosen, key=lambda one: str(one.get("at", ""))):
        show(entry)
    offset = tracing.TRACE_FILE.stat().st_size if tracing.TRACE_FILE.exists() else 0
    while args.follow:
        time.sleep(1)
        if not tracing.TRACE_FILE.exists():
            continue
        if tracing.TRACE_FILE.stat().st_size < offset:
            offset = 0
        with tracing.TRACE_FILE.open("rb") as handle:
            handle.seek(offset)
            fresh = handle.read()
        whole = fresh[:fresh.rfind(b"\n") + 1]
        offset += len(whole)
        for raw in whole.decode("utf-8", errors="replace").splitlines():
            try:
                entry = json.loads(raw)
            except ValueError:
                continue
            if isinstance(entry, dict) and wanted(entry):
                show(entry)
    return 0
