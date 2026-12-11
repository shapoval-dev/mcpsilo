import base64
import mimetypes
from pathlib import Path

import report
from landing import Landing

from config import SITES
from steps.base import Context, Halt

IMAGES_TIMEOUT = 180.0
HISTORY_TIMEOUT = 180.0


HTTP_TOO_MANY = 429

class CollectAnswer:
    tolerates_writing = False

    def run(self, ctx: Context) -> Halt | None:
        landing = ctx.landing
        verdict = landing.verdict if landing else None
        if landing is None or verdict is None or verdict.state != "done":
            state = verdict.state if verdict else "error"
            return Halt(state, verdict.detail if verdict else "nothing to collect: the chat was not read")
        saved = ctx.journal.save_answer(landing) if ctx.journal else ""
        ctx.lines.append(f"{verdict.state:<14} {verdict.chars:>7} chars  {saved or ctx.visit.chat_url}")
        ctx.lines.append(verdict.detail)
        ctx.lines.append(f"model answered: {verdict.answered_by or 'the service did not name it'}")
        steps = (self._files, self._images, self._history)
        for step in steps:
            halt = step(ctx, landing)
            if halt:
                return halt
        return None

    def _files(self, ctx: Context, landing: Landing) -> Halt | None:
        download = ctx.takeout.files
        if download is None:
            return None
        verdict = landing.verdict
        if verdict.files_error:
            return Halt("error", f"could not collect the files: {verdict.files_error}")
        download.folder.mkdir(parents=True, exist_ok=True)
        for entry in verdict.files:
            where = download.folder / Path(str(entry["name"])).name
            where.write_bytes(base64.b64decode(entry["data"]))
            ctx.lines.append(f"{SITES[ctx.site].title}: {entry['path']} ({entry['bytes']} bytes) -> {where}")
        if not verdict.files:
            ctx.lines.append("no file links in the answer")
        return None

    def _images(self, ctx: Context, landing: Landing) -> Halt | None:
        folder = ctx.takeout.images
        if folder is None:
            return None
        got = ctx.visit.call("chat.images", {}, IMAGES_TIMEOUT)
        if not got.ok:
            if got.value.get("http") == HTTP_TOO_MANY:
                return Halt("throttled", f"the answer is ready, but the service limits requests (429) - the pictures are taken on the next visit: {got.note}",
                            retryable=True, throttled=True)
            return Halt("error", f"could not collect the pictures: {got.note or got.status}")
        folder.mkdir(parents=True, exist_ok=True)
        for image in got.value.get("images", []):
            suffix = mimetypes.guess_extension(str(image.get("mime") or "")) or ".png"
            where = folder / f"{image['id']}{suffix}"
            where.write_bytes(base64.b64decode(image["data"]))
            ctx.lines.append(f"{SITES[ctx.site].title}: picture {image['id']} ({image['bytes']} bytes) -> {where}")
        return None

    def _history(self, ctx: Context, landing: Landing) -> Halt | None:
        target = ctx.takeout.history
        if target is None:
            return None
        body = landing.value.get("history")
        if not (isinstance(body, dict) and body.get("messages")):
            got = ctx.visit.call("chat.history", {}, HISTORY_TIMEOUT)
            if not got.ok:
                return Halt("error", f"could not export the conversation: {got.status} - {got.note}")
            body = got.value
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(report.transcript({**body, "url": ctx.visit.chat_url}, ctx.site), encoding="utf-8")
        report.tidy(target)
        ctx.lines.append(f"{SITES[ctx.site].title}: {body.get('count', len(body.get('messages') or []))} messages -> {target}")
        return None
