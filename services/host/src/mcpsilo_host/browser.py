import time

from mcpsilo_protocol.chrome import BROWSER_RELOAD_FILE, BROWSER_STARTED_FILE, RELOAD_TIMEOUT

from mcpsilo_host.state import Directories


class BrowserReloadError(RuntimeError):
    pass


def reload_extension(directories: Directories) -> None:
    directories.bridge.mkdir(parents=True, exist_ok=True)
    mark = directories.bridge / BROWSER_RELOAD_FILE
    started = directories.bridge / BROWSER_STARTED_FILE
    mark.touch()
    deadline = time.monotonic() + RELOAD_TIMEOUT
    while time.monotonic() < deadline:
        if not mark.exists() and started.exists():
            return
        time.sleep(0.5)
    passed = not mark.exists()
    mark.unlink(missing_ok=True)
    if passed:
        raise BrowserReloadError("the extension got the reload but did not connect again; is it switched on?")
    raise BrowserReloadError("the browser extension did not answer; is it installed and switched on?")
