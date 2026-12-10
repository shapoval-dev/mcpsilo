from typing import Any

import store
from client import OperationFailed, Result, log
from landing import fresh

from steps.base import Context, Halt

PROJECT_GONE_SIGNS = ("project did not open", "another project opened")
OPEN_TIMEOUT = 180.0
PICK_TIMEOUT = 120.0
CREATE_TIMEOUT = 180.0


class PrepareNewChat:
    tolerates_writing = False

    def run(self, ctx: Context) -> Halt | None:
        open_in_project(ctx)
        ctx.landing = fresh()
        tune(ctx, is_fresh_chat=True)
        return None


class TuneChat:
    tolerates_writing = False

    def run(self, ctx: Context) -> Halt | None:
        if ctx.tuning.retune:
            tune(ctx, is_fresh_chat=False)
        else:
            check_effort(ctx)
        return None


def open_in_project(ctx: Context) -> None:
    remembered = store.remembered_project(ctx.site, ctx.project)
    if remembered:
        try:
            open_in(ctx, remembered)
            return
        except OperationFailed as error:
            if error.result.op != "chat.open":
                raise
            if not ctx.visit.session and not error.result.value.get("gave_up"):
                raise
            note = error.result.note or ""
            if not any(sign in note for sign in PROJECT_GONE_SIGNS):
                found = project_ref(ctx)
                if found.get("url") == remembered.get("url"):
                    raise
                log(f"[{ctx.site}] the remembered project address '{ctx.project}' is stale ({note}); the service has the project at {found.get('url')}")
                store.forget_project(ctx.site)
                open_in(ctx, found)
                return
            log(f"[{ctx.site}] the remembered project '{ctx.project}' did not open ({note}) - looking it up by name")
            store.forget_project(ctx.site)
    open_in(ctx, project_ref(ctx))


def open_in(ctx: Context, ref: dict[str, Any]) -> None:
    ctx.visit.open_new(ref, OPEN_TIMEOUT).need("session")
    ctx.opened_fresh = True
    if ref.get("url"):
        ctx.fresh_project = ref
        store.remember_project(ctx.site, ctx.project, ref)
        log(f"[{ctx.site}] clean chat opened in project '{ctx.project}' ({ref['url']})")
    else:
        log(f"[{ctx.site}] clean chat opened outside a project - the service has no projects")


def project_ref(ctx: Context) -> dict[str, Any]:
    if not ctx.project:
        raise OperationFailed(Result(site=ctx.site, op="project.find", status="failed",
                                     note="a chat is created only inside a project, and the project name is not set"))
    found = ctx.visit.provision("project.find", {"name": ctx.project})
    if found.status == "unsupported":
        return {}
    ref = found.need("ref")
    if ref:
        log(f"[{ctx.site}] project '{ctx.project}' found by name: {ref['url']}")
        twins = found.value.get("twins") or []
        if twins:
            log(f"[{ctx.site}] projects with the same name, not taken into work (not deleting): " + "; ".join(
                f"{twin['url']}{' - empty' if twin.get('empty') else ''}" for twin in twins))
        return ref
    log(f"[{ctx.site}] project '{ctx.project}' is neither at the remembered address nor by name - creating it")
    made = ctx.visit.provision("project.create", {"name": ctx.project}, CREATE_TIMEOUT).need("ref")
    if not made or not made.get("url"):
        raise OperationFailed(Result(site=ctx.site, op="project.create", status="failed",
                                     note=f"project '{ctx.project}' was created, but its page address did not come back"))
    return made


def tune(ctx: Context, is_fresh_chat: bool) -> None:
    tuning, visit = ctx.tuning, ctx.visit
    scope = ctx.scope if is_fresh_chat else {}
    if tuning.mode and not is_fresh_chat:
        log(f"[{ctx.site}] not applying mode '{tuning.mode}': the conversation already exists, the mode of an existing chat does not change")
    if tuning.mode and is_fresh_chat:
        ctx.row["mode"] = visit.call("chat.mode", {"mode": tuning.mode, **scope}, PICK_TIMEOUT).need("mode")
    bans = {"never": list(tuning.never)} if tuning.never else {}
    if tuning.model:
        limits = {**bans, "skip": list(tuning.skip)} if tuning.skip else bans
        picked = visit.call("chat.model", {"model": tuning.model, **limits, **scope}, PICK_TIMEOUT)
        model = picked.need("model")
        rule = picked.value.get("rule")
        if rule:
            log(f"[{ctx.site}] model chosen automatically ({rule}): {model}; the menu had: {' | '.join(picked.value.get('offered') or [])}")
            model = f"{model} (chosen automatically: {rule})"
        ctx.row["model"] = model
    if tuning.effort:
        ctx.row["effort"] = visit.call("chat.effort", {"effort": tuning.effort, **bans, **scope}, PICK_TIMEOUT).need("effort")


def check_effort(ctx: Context) -> None:
    if not ctx.tuning.effort:
        return
    bans = {"never": list(ctx.tuning.never)} if ctx.tuning.never else {}
    log(f"[{ctx.site}] checking the effort level before sending (need '{ctx.tuning.effort}')")
    ctx.row["effort"] = ctx.visit.call("chat.effort", {"effort": ctx.tuning.effort, **bans}, PICK_TIMEOUT).need("effort")
