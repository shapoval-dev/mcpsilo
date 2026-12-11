import re
import time

import store
from client import OperationFailed, Result, log
from delivery import DELIVERY_WORDS

from steps.base import Context, Halt

CHAT_ADDRESS = re.compile(r"https://\S+?/(?:c|chat)/[0-9a-f-]{8,}")
SENT_UNSURE_SIGN = "most likely sent"
CLEAR_TIMEOUT = 90.0
ATTACH_TIMEOUT = 90.0
SEND_TIMEOUT = 300.0


class AttachAndSend:
    tolerates_writing = False

    def run(self, ctx: Context) -> Halt | None:
        question = ctx.question
        if question is None:
            return Halt("error", "no question given")
        ctx.visit.call("chat.clear", dict(ctx.scope), CLEAR_TIMEOUT).need("cleared")
        ctx.round_number = ctx.begin_round()
        for path in question.attachments:
            attached = ctx.visit.call("chat.attach", {"path": path, **ctx.scope}, ATTACH_TIMEOUT)
            if not attached.ok:
                raise OperationFailed(attached)
            log(f"[{ctx.site}] attached file {path}")
        ctx.sent_at = time.time()
        if question.research:
            ctx.row["research"] = True
        sent = ctx.visit.call("chat.send", {"text": question.prompt, "research": question.research, "attachments": len(question.attachments), **ctx.scope}, SEND_TIMEOUT)
        if not sent.ok:
            sent = unsure_send(ctx.site, sent)
        self._note(ctx, sent)
        return None

    def _note(self, ctx: Context, sent: Result) -> None:
        url = str(sent.value.get("url") or "")
        ctx.visit.chat_url = url
        ctx.row["url"] = url
        delivery = str(sent.value.get("delivery") or "")
        if delivery:
            ctx.row["delivery"] = delivery
            log(f"[{ctx.site}] the question went as: {DELIVERY_WORDS.get(delivery, delivery)}")
        if url:
            store.remember_chat(ctx.task_id, ctx.site, url, ctx.project)
        if sent.value.get("unsure"):
            ctx.row.update({"status": "unconfirmed", "note": sent.note})
        elif not url:
            shown = str(sent.value.get("raw_url") or "")
            ctx.row.update({"status": "sent", "note": (
                f"the question is in the feed, but the chat address did not settle in 30 s (on the page: {shown or '-'}) - "
                "there is nothing to check by the task, find the chat in the service project and collect the answer by address: webchat.py collect --url <address> --task "
                f"{ctx.task_id}")})
        else:
            ctx.row["status"] = "sent"


def unsure_send(site: str, sent: Result) -> Result:
    unsure = CHAT_ADDRESS.search(sent.note or "") if SENT_UNSURE_SIGN in (sent.note or "") else None
    if not unsure:
        raise OperationFailed(sent)
    return Result(site=site, op="chat.send", status="done", note=sent.note, value={"url": unsure.group(0), "unsure": True})
