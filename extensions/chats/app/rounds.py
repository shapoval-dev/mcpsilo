import sys
import threading
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import report
import store
from cli_args import free_dir

TITLE_LIMIT = 70


class RoundOpener:
    def __init__(self, task_id: str, title: str, prompt: str, sites: list[str], out: str) -> None:
        self.task_id = task_id
        self.title = title
        self.prompt = prompt
        self.sites = sites
        self.out = out
        self.out_dir: Path | None = None
        self.number = 0
        self._lock = threading.Lock()

    def __call__(self) -> int:
        with self._lock:
            if self.number:
                return self.number
            first_line = next((line for line in self.prompt.splitlines() if line.strip()), "question")
            self.number = store.start_round(self.task_id, self.title or first_line[:TITLE_LIMIT], self.prompt, self.sites)
            if self.out:
                self.out_dir = free_dir(Path(self.out).expanduser().resolve(), self.number)
            else:
                self.out_dir = store.task_dir(self.task_id) / f"round-{self.number:02d}"
            store.place_round(self.task_id, self.number, self.out_dir)
            report.prompt_file(self.out_dir, self.prompt)
            return self.number
