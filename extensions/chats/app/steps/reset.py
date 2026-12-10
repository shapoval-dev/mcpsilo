from typing import Any

import store
from client import WorkerSilent, log
from delivery import DELIVERY_ATTACHMENT, as_asked

from config import SITES
from steps.base import Context, Halt
from steps.field import (
    DRAFT_CLEAR_MS,
    DRAFT_FIELD,
    DRAFT_HEAD,
    DRAFT_RESTORE_MS,
    DRAFT_SITES,
    FIELD_WAIT_MS,
    INSPECT_TIMEOUT,
)

KEEP_WAIT_MS = 800
SENT = ("sent", "unconfirmed")


class ResetToNewChat:
    tolerates_writing = False

    def run(self, ctx: Context) -> Halt | None:
        if ctx.row.get("status") not in SENT or ctx.question is None:
            return None
        entry = self._entry(ctx)
        delivery = str(ctx.row.get("delivery") or "")
        head = " ".join(as_asked(ctx.question.prompt, delivery).split())[:DRAFT_HEAD]
        guard = ctx.site in DRAFT_SITES
        steps = draft_steps(head, delivery) if guard else [{"wait": KEEP_WAIT_MS}]
        try:
            got = ctx.visit.call("inspect", {"navigate": entry, "steps": steps}, INSPECT_TIMEOUT)
        except WorkerSilent as silent:
            return self._left(ctx, guard, f"the new chat page ({entry}) did not open, the draft was not checked: {silent}")
        ctx.visit.chat_url = ""
        trace = got.value.get("trace") or []
        failed = next((one for one in trace if "error" in one), None)
        if not got.ok or failed:
            return self._left(ctx, guard, f"the new chat page ({entry}) was not read: {got.note or failed}")
        if guard:
            self._verify(ctx, trace, entry, head)
        return None

    def _entry(self, ctx: Context) -> str:
        project = ctx.fresh_project or store.remembered_project(ctx.site, ctx.project) or {}
        return str(project.get("url") or SITES[ctx.site].url)

    def _verify(self, ctx: Context, trace: list[dict[str, Any]], entry: str, head: str) -> None:
        filled = next((one for one in trace if "fill" in one), {})
        if not filled.get("done"):
            log(f"[{ctx.site}] our text is not in the new chat field ({entry}) - nothing to clear")
            return
        after = [str(node.get("html") or "") for one in trace if "sample" in one for node in one.get("nodes") or []]
        marker = head[:20]
        if marker in str(filled.get("value") or "") or any(marker in html for html in after):
            self._left(ctx, True, f"our text is left in the new chat field ({entry}) after clearing")
            return
        log(f"[{ctx.site}] the new chat draft with our text was removed ({entry})")

    def _left(self, ctx: Context, guard: bool, why: str) -> None:
        log(f"[{ctx.site}] {'WARNING: the typed text may stay as a draft in the browser: ' if guard else ''}{why}")
        if guard:
            ctx.row["draft_left"] = why


def draft_steps(head: str, delivery: str) -> list[dict[str, Any]]:
    steps: list[dict[str, Any]] = [
        {"waitFor": DRAFT_FIELD, "limit": FIELD_WAIT_MS},
        {"wait": DRAFT_RESTORE_MS},
        {"fill": DRAFT_FIELD, "text": "", "ifHolds": head},
    ]
    if delivery == DELIVERY_ATTACHMENT:
        steps.append({"clickText": "Удалить вложение", "afterFill": True, "limit": 1500, "after": 800})
    return steps + [{"wait": DRAFT_CLEAR_MS, "afterFill": True}, {"sample": DRAFT_FIELD}]
