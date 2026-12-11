import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))

import report
import store
from client import log
from delivery import as_asked
from landing import Expectation, Landing


class Journal:
    def __init__(self, task_id: str | None, site: str, url: str) -> None:
        self.task_id = task_id
        self.site = site
        self.url = url
        self.round_number = 0
        self.answer: dict[str, Any] = {}
        self.prompt = ""
        self.memory: dict[str, Any] = {}
        if task_id:
            self._bind(task_id)

    def _bind(self, task_id: str) -> None:
        if store.exists(task_id):
            store.remember_chat(task_id, self.site, self.url)
        self.round_number, self.prompt, self.answer = store.last_sent(task_id, self.site)
        if self.round_number and store.chat_key(self.answer.get("sent_to", "")) not in ("", store.chat_key(self.url)):
            self.round_number, self.prompt, self.answer = 0, "", {}
        if self.round_number:
            return
        note = f"(connected to the chat by address, the question was not sent by the skill: {self.url})"
        if not store.exists(task_id):
            store.create(task_id, note[:70])
            store.remember_chat(task_id, self.site, self.url)
        self.round_number = store.start_round(task_id, note[:70], note, [self.site])
        self.answer = {}

    def expectation(self) -> Expectation:
        sent_at = float(self.answer.get("sent_at") or 0)
        if self.task_id and not sent_at:
            log(f"[{self.site}] our question is not in the task journal - judging by the last question in the chat")
        before = (self.answer.get("check") if self.task_id else self.memory) or {}
        prompt = as_asked(self.prompt, str(self.answer.get("delivery") or "")) if sent_at else ""
        return Expectation(prompt, sent_at, before, bool(self.answer.get("research")))

    def seen(self, landing: Landing) -> None:
        if landing.look:
            self.memory = landing.look
            self.answer["check"] = landing.look
        if not (self.task_id and self.round_number and landing.verdict):
            return
        details: dict[str, Any] = {"check": landing.look} if landing.look else {}
        if landing.verdict.answered_by:
            details["answered_by"] = landing.verdict.answered_by
        store.record_answer(self.task_id, self.round_number, self.site, landing.state, landing.detail, "", details or None)

    def save_answer(self, landing: Landing) -> str:
        verdict = landing.verdict
        if not (verdict and verdict.state == "done"):
            return ""
        if not (self.task_id and self.round_number):
            log(f"[{self.site}] this chat has no task - the text is not saved; to save it, repeat with --task <task>")
            return ""
        body = {"text": verdict.text, "url": self.url, "source": verdict.source, "answered_by": verdict.answered_by,
                **{key: self.answer.get(key, "") for key in ("mode", "model", "effort")}}
        saved = str(report.answer_file(store.round_dir(self.task_id, self.round_number), self.site, body))
        store.record_answer(self.task_id, self.round_number, self.site, verdict.state, verdict.detail, saved, None)
        return saved
