import sys
from pathlib import Path
from typing import Any, Self

sys.path.insert(0, str(Path(__file__).resolve().parent))

from client import Broker, Result, WorkerSilent, log


class NoTab(Exception):
    pass


class Visit:
    def __init__(self, broker: Broker, site: str) -> None:
        self.broker = broker
        self.site = site
        self.session = ""
        self.chat_url = ""

    def __enter__(self) -> Self:
        return self

    def __exit__(self, *failure: object) -> None:
        self.close()

    @property
    def ref(self) -> dict[str, str]:
        if not self.session:
            raise NoTab(f"[{self.site}] the tab of this visit is not open yet")
        return {"session": self.session, **({"url": self.chat_url} if self.chat_url else {})}

    def open_chat(self, url: str, args: dict[str, Any], timeout: float) -> Result:
        result = self._send("chat.check", {"ref": {"url": url}, **args}, timeout)
        self.chat_url = url
        return result

    def open_new(self, project_ref: dict[str, Any], timeout: float) -> Result:
        ref = {"ref": {"session": self.session}} if self.session else {}
        return self._send("chat.open", {**ref, "project": project_ref}, timeout)

    def call(self, op: str, args: dict[str, Any] | None = None, timeout: float = 120.0) -> Result:
        return self._send(op, {"ref": self.ref, **(args or {})}, timeout)

    def provision(self, op: str, args: dict[str, Any], timeout: float = 120.0) -> Result:
        """project.find / project.create: in the visit's tab once it exists; as the first op they open it."""
        ref = {"ref": {"session": self.session}} if self.session else {}
        return self._send(op, {**ref, **args}, timeout)

    def _send(self, op: str, args: dict[str, Any], timeout: float) -> Result:
        result = self.broker.call(self.site, op, args, timeout=timeout, close=False)
        # A refused op keeps its tab and session too: the visit goes on in that same tab.
        if result.value.get("session"):
            self.session = str(result.value["session"])
        return result

    def close(self) -> None:
        broker = self.broker
        if broker.silent:
            try:
                left = broker.leave(self.site, "system.close")
            except (OSError, ValueError, KeyError, TypeError, RuntimeError, SystemExit) as trouble:
                log(f"could not queue the tab clean-up: {trouble}")
                return
            if left:
                log("extension is offline - left the tab cleanup in the broker queue: "
                    "if the extension returns within a day it closes the tabs of this run by itself")
            else:
                log("not closing the tabs: the extension is offline, nobody can close them")
            return
        try:
            result = broker.call(self.site, "system.close", {}, timeout=60)
        except (WorkerSilent, OSError, ValueError, KeyError, RuntimeError, SystemExit) as trouble:
            log(f"could not close the tabs: {trouble}")
            return
        if not result.ok:
            log(f"could not close the tabs: {result.status} {result.note}")
