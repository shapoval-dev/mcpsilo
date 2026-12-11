import re
import sys
import time
from dataclasses import dataclass
from email.utils import parsedate_to_datetime
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))

from answertext import FINISHED, finished, tidy
from delivery import ATTACHED_TEXT, EARLIER_ATTACHED_TEXTS
from store import chat_key

EXIT_CODES = {"done": 0, "writing": 2, "unreachable": 3, "error": 1, "not_delivered": 4, "limited": 5, "stalled": 6,
              "throttled": 7}
# Several chats checked at once: the code of the most pressing state wins.
EXIT_ORDER = ("error", "limited", "not_delivered", "stalled", "throttled", "unreachable", "writing", "done")
# The service refused to hand over this conversation for now (429): the answer
# keeps being written on its side, the remedy is a pause, not a nudge.
THROTTLED_HTTP = 429
# Refusals of the history request that pass by themselves: the answer is not
# read yet, nothing is known about the question. Any other refusal (401, 403)
# is a real error.
TRANSIENT_HTTP = (0, 408, THROTTLED_HTTP, 500, 502, 503, 504)
# An open turn whose length and message count have not moved for this long is
# stalled. Normal turns of the 07.10 night stood still up to 17 minutes and then
# finished; the stuck one stood 3.5 hours. Do not lower it: a 6-minute pause
# once passed for a stall and was wrong.
STALL_AFTER = 30 * 60
# The tab never opened or the page never loaded and the service said nothing:
# a refusal of the extension's own tab step, not an answer of the service.
UNREACHABLE_MARKS = ("page did not finish loading", "tab disappeared", "does not respond to the extension", "operation script was not injected")
# The chat page opened and then stopped running mid-look (PAGE_SILENT_MARK in
# extension/core/worker.js): the next look loads the page anew.
PAGE_SILENT_MARK = "page went silent mid-operation"
PROMPT_HEAD = 120
# The same text asked in an earlier round is not this round's question: the
# service's own timestamp must not predate our send by more than clock skew.
SEND_SKEW = 60.0
RESEARCH_STOPPED = ("completed", "failed", "cancelled", "canceled", "stopped", "error")
# "chat" - the chat itself reports a failed or dropped turn: a short nudge into
# the same chat; "page" - the chat page did not load (429): a pause, then check.
IN_CHAT = "chat"
NOT_LOADED = "page"


@dataclass(frozen=True)
class Verdict:
    state: str
    detail: str
    text: str = ""
    chars: int = 0
    source: str = ""
    error_kind: str = ""
    replies: int = 0
    open_turn: bool = False
    answered_by: str = ""
    retry_after: float = 0.0
    files: tuple = ()
    files_error: str = ""

    @property
    def code(self) -> int:
        return EXIT_CODES[self.state]


def judge(value: dict[str, Any], url: str, prompt: str, sent_at: float, before: dict[str, Any]) -> Verdict:
    limit = str(value.get("limit") or "")
    notice = str(value.get("notice") or "")
    alerts = [str(one) for one in value.get("alerts") or [] if str(one).strip()]
    shown = str(value.get("url") or "")
    from_api = bool(value.get("feed_api")) and isinstance(value.get("history"), dict)
    if not value.get("feed") and not from_api:
        if limit:
            return Verdict("limited", limit)
        screen = "; ".join(alerts) or str(value.get("screen") or "") or "empty screen"
        moved = "" if chat_key(shown) == chat_key(url) else f", the page went to {shown}"
        http = int(value.get("http") or 0)
        said = f"; the conversation via API was not returned either ({http or value.get('history_note') or 'network'})" if "history_note" in value else ""
        throttled = _transient(value) and not moved
        return Verdict("throttled" if throttled else "error", f'the conversation did not show on the page{moved}: "{screen}"{said}',
                       error_kind=NOT_LOADED, retry_after=_retry_after(value) if throttled else 0.0)
    if "page" in value:
        unread = _unread(value) if _refused(value) else None
        return _by_page(value["page"], prompt, limit, notice, before, bool(value.get("busy")), unread)
    history = value.get("history")
    if not isinstance(history, dict):
        why = str(value.get("history_note") or "")
        http = int(value.get("http") or 0)
        if http in (404, 410):
            return Verdict("error", f"the service answered {http} - the chat is gone", error_kind=NOT_LOADED)
        said = f'; the page shows: "{"; ".join(alerts)}"' if alerts else ""
        throttled = _transient(value)
        return Verdict("throttled" if throttled else "error", f"the conversation was not returned: {why or http or 'network'}{said}",
                       error_kind=NOT_LOADED, retry_after=_retry_after(value) if throttled else 0.0)
    return _by_history(history, value, prompt, sent_at, limit, notice, alerts)


def _by_history(
    history: dict[str, Any], value: dict[str, Any], prompt: str, sent_at: float,
    limit: str, notice: str, alerts: list[str],
) -> Verdict:
    messages = history.get("messages") or []
    asked = [index for index, message in enumerate(messages) if message.get("role") == "user"]
    if prompt and sent_at:
        ours = [index for index in asked
                if _is_mine(prompt, messages[index].get("text") or "") and _asked_now(messages[index], sent_at)]
    else:
        ours = asked[-1:]
    if not ours:
        if limit:
            return Verdict("limited", limit)
        if notice:
            return Verdict("error", f'our question is not in the conversation, the page shows: "{notice}"', error_kind=IN_CHAT)
        return Verdict("not_delivered", _missing(messages, asked, prompt))
    following = messages[ours[-1] + 1:]
    later = [index for index, message in enumerate(following) if message.get("role") == "user"]
    after = following[:later[0]] if later else following
    running = any(message.get("status") == "in_progress" for message in following)
    if later and (running or value.get("busy")):
        return Verdict("writing", "the chat is still answering a question asked after ours - waiting until it ends")
    replies = [message for message in after if message.get("role") == "assistant"]
    reports = [message for message in replies if message.get("kind") == "research"]
    if reports:
        text = tidy(reports[-1].get("text") or "")
        return Verdict("done", "deep research report", text=text, chars=len(text), source="deep research report",
                       answered_by=_models(reports))
    if any(message.get("kind") == "blocked" for message in replies):
        return Verdict("error", "the answer is blocked by the service moderation: the message is empty, there will be no answer in the chat; "
                       "files the model managed to write may have arrived", error_kind=IN_CHAT)
    research = history.get("research") or {}
    last = replies[-1] if replies else {}
    text = tidy(last.get("text") or "")
    if research and not research.get("ready") and not research.get("waiting") and research.get("status") not in RESEARCH_STOPPED:
        return Verdict("writing", f"research is still running ({research.get('status') or '-'})", chars=len(text))
    if last and finished(last) and not running:
        source = "answer and documents from the service conversation" if last.get("documents") else "answer from the service conversation"
        return Verdict("done", "answer finished", text=text, chars=len(text), source=source, answered_by=_models(replies))
    if limit:
        return Verdict("limited", limit)
    if notice:
        return Verdict("error", f'the page shows: "{notice}" (answer in the conversation: {len(text)} chars)', chars=len(text), error_kind=IN_CHAT)
    broken = str(last.get("status") or "") if last else ""
    if broken and broken not in (FINISHED, "in_progress") and not running:
        return Verdict("error", f"the service ended the turn without an answer: last message {broken} ({len(text)} chars)", chars=len(text), error_kind=IN_CHAT)
    # A turn stays open until the service records a message that ends the turn: intermediate
    # thinking messages (end_turn=false) and a long web search cannot be told
    # from a stalled turn by length or by the button on a background tab -
    # only the service itself decides.
    shown = "stop button is visible on the page" if value.get("busy") else "stop button is not visible on a fresh tab"
    total = sum(len(tidy(message.get("text") or "")) for message in replies)
    if not replies:
        state = f"no answer in the conversation yet ({shown})"
    elif running:
        state = f"the answer is still being written: {len(text)} chars"
    else:
        state = f"intermediate messages of the turn: {len(replies)}, {total} chars in total, the service has not yet recorded the end of the turn ({shown})"
    tail = f'; on the page: "{"; ".join(alerts)}"' if alerts else ""
    return Verdict("writing", state + tail, chars=total, replies=len(replies), open_turn=True)


def track(before: dict[str, Any], verdict: Verdict, now: float) -> tuple[dict[str, Any], Verdict]:
    """Remembers since when neither the length nor the message count of the open
    turn has changed; an open turn standing still for STALL_AFTER is stalled.
    Returns the record to keep for the next look and the verdict."""
    same = (
        int(before.get("chars", -1)) == verdict.chars
        and int(before.get("replies", -1)) == verdict.replies
        and float(before.get("unchanged_since") or 0) > 0
    )
    since = float(before["unchanged_since"]) if same else now
    look = {"chars": verdict.chars, "replies": verdict.replies, "unchanged_since": since,
            "checked_at": time.strftime("%H:%M")}
    standing = now - since
    if verdict.open_turn and standing >= STALL_AFTER:
        detail = (f"the turn is not finished and unchanged for {int(standing // 60)} min (threshold {STALL_AFTER // 60}): "
                  f"{verdict.detail}")
        return look, Verdict("stalled", detail, chars=verdict.chars, replies=verdict.replies)
    return look, verdict


def _by_page(
    page: dict[str, Any], prompt: str, limit: str, notice: str, before: dict[str, Any], busy: bool = False,
    unread: Verdict | None = None,
) -> Verdict:
    """A service without history (DeepSeek), or a history request refused
    while the page shows the feed (ChatGPT 429): the page itself, read once.
    With no sign of the turn's end, a length that held between two checks
    while the stop button is gone is the end. The page alone never proves the
    question missing once the history was refused: `unread` is then the verdict."""
    text = str(page.get("text") or "").strip()
    if prompt and not _is_mine(prompt, str(page.get("asked") or "")):
        if limit:
            return Verdict("limited", limit)
        if unread:
            return unread
        return Verdict("not_delivered", "the last question on the page is not ours")
    if notice:
        return Verdict("error", f'the page shows: "{notice}"', chars=len(text), error_kind=IN_CHAT)
    if text and _only_tiles(text):
        return Verdict("writing", f"after the question the page has only file tiles ({len(text)} chars) - this is our question, not an answer; no answer yet", chars=0)
    if not busy and int(page.get("images") or 0):
        return Verdict("done", "answer finished (a picture)", text=text, chars=len(text), source="picture on the page")
    if text and not busy and (page.get("copy_ready") or int(before.get("chars", -1)) == len(text)):
        return Verdict("done", "answer finished", text=text, chars=len(text), source="answer markup")
    if limit and not text:
        return Verdict("limited", limit)
    return Verdict("writing", f"answer on the page: {len(text)} chars; the service does not show the end of the turn - the same size on the next check counts as the end", chars=len(text))


FILE_LINE = re.compile(r"^\S+\.[A-Za-z0-9]{1,6}$")
TILE_KINDS = {"документ", "document", "файл", "file", "pdf", "таблица", "spreadsheet", "изображение", "image", "код", "code", "текст", "text"}


def _only_tiles(text: str) -> bool:
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    return bool(lines) and any(FILE_LINE.match(line) for line in lines) and all(
        FILE_LINE.match(line) or line.casefold() in TILE_KINDS for line in lines)


def _refused(value: dict[str, Any]) -> bool:
    return "history_note" in value


def _transient(value: dict[str, Any]) -> bool:
    return _refused(value) and int(value.get("http") or 0) in TRANSIENT_HTTP


def _retry_after(value: dict[str, Any]) -> float:
    raw = str(value.get("retry_after") or "").strip()
    if raw.isdigit():
        return float(raw)
    try:
        return max(0.0, parsedate_to_datetime(raw).timestamp() - time.time())
    except (TypeError, ValueError):
        return 0.0


def _unread(value: dict[str, Any]) -> Verdict:
    http = int(value.get("http") or 0)
    why = str(value.get("history_note") or "") or f"answer {http or 'network'}"
    if not _transient(value):
        return Verdict("error", f"the conversation was not read: {why}; whether our question is there is unknown - do not send again",
                       error_kind=NOT_LOADED)
    cause = "the service limited the request rate" if http == THROTTLED_HTTP else "the service temporarily did not return the conversation"
    generating = "the page shows the answer is being generated" if value.get("busy") else "the stop button is not visible on the page"
    wait = _retry_after(value)
    asked = f"; the service asks to wait {int(wait)} s (Retry-After)" if wait else ""
    return Verdict("throttled", f"{cause}, the conversation was not read ({why}): whether our question is there and the answer is ready is unknown, "
                                f"do not send again; {generating}{asked}", error_kind=NOT_LOADED, retry_after=wait)


def _models(replies: list[dict[str, Any]]) -> str:
    return ", ".join(dict.fromkeys(str(message.get("model")) for message in replies if message.get("model")))


def _missing(messages: list[dict[str, Any]], asked: list[int], prompt: str) -> str:
    if not asked:
        return "there is no question in the conversation"
    last = messages[asked[-1]]
    if _is_mine(prompt, last.get("text") or "") and last.get("at"):
        when = time.strftime("%d.%m %H:%M", time.localtime(float(last["at"])))
        return f"the same question was asked there before this send, at {when}"
    head = " ".join((last.get("text") or "").split())[:80]
    return f'the last question there: "{head}"'


def _squeeze(value: str) -> str:
    # The page shows the question rendered: markdown marks (`code`, **bold**,
    # # headings, > quotes) are gone there, while the history keeps them.
    # 07.10 a question opening with `state-services.txt` was taken for not
    # ours on the page because of its backticks. A question sent with deep
    # research is kept escaped (\*\*, a backslash at each line end): 10.11 it was
    # taken for not delivered while the research ran.
    return re.sub(r"[\s`*_#>\\]+", "", value or "")


def _is_mine(prompt: str, text: str) -> bool:
    asked = _squeeze(text)
    forms = (prompt, *EARLIER_ATTACHED_TEXTS) if prompt == ATTACHED_TEXT else (prompt,)
    return any(mine and mine in asked for mine in (_squeeze(form)[:PROMPT_HEAD] for form in forms))


def _asked_now(message: dict[str, Any], sent_at: float) -> bool:
    at = float(message.get("at") or 0)
    return not at or at >= sent_at - SEND_SKEW


def worst(states: list[str]) -> int:
    for state in EXIT_ORDER:
        if state in states:
            return EXIT_CODES[state]
    return 1

