import base64
import shlex
from collections.abc import Awaitable, Callable
from posixpath import dirname, join

from mcp.server.mcpserver.exceptions import ToolError
from mcpsilo_protocol import CommandResult
from mcpsilo_protocol.executor import WORKSPACE
from pydantic import BaseModel

Shell = Callable[[str], Awaitable[CommandResult]]


class FileText(BaseModel):
    path: str
    text: str


class FileWritten(BaseModel):
    path: str
    characters: int


def full_path(path: str) -> str:
    return path if path.startswith("/") else join(WORKSPACE, path)


async def read_file(shell: Shell, path: str) -> FileText:
    target = full_path(path)
    result = await shell(f"cat -- {shlex.quote(target)}")
    _check(result, f"cannot read {target}")
    return FileText(path=target, text=result.stdout)


async def write_file(shell: Shell, path: str, text: str) -> FileWritten:
    target = full_path(path)
    encoded = base64.b64encode(text.encode()).decode()
    folder = shlex.quote(dirname(target))
    command = f"mkdir -p -- {folder} && printf %s {encoded} | base64 -d > {shlex.quote(target)}"
    _check(await shell(command), f"cannot write {target}")
    return FileWritten(path=target, characters=len(text))


async def edit_file(shell: Shell, path: str, old_text: str, new_text: str) -> FileWritten:
    current = await read_file(shell, path)
    found = current.text.count(old_text) if old_text else 0
    if found != 1:
        raise ToolError(f"old_text must occur exactly once in {current.path}; it occurs {found} times")
    return await write_file(shell, current.path, current.text.replace(old_text, new_text))


def _check(result: CommandResult, failure: str) -> None:
    if result.timed_out:
        raise ToolError(f"{failure}: the sandbox timed out")
    if result.exit_code != 0:
        raise ToolError(f"{failure}: {result.stderr.strip()}")
