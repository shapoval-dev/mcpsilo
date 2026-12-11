import asyncio
import contextlib
import os
import signal
import tempfile
from typing import IO

from mcpsilo_protocol import CommandRequest, CommandResult


async def run_command(request: CommandRequest) -> CommandResult:
    with tempfile.TemporaryFile() as stdout, tempfile.TemporaryFile() as stderr:
        try:
            process = await asyncio.create_subprocess_shell(
                request.command,
                cwd=request.cwd,
                stdin=asyncio.subprocess.PIPE if request.stdin else asyncio.subprocess.DEVNULL,
                stdout=stdout,
                stderr=stderr,
                start_new_session=True,
            )
        except OSError as error:
            return CommandResult(exit_code=-1, stdout="", stderr=f"cannot start the command: {error}", timed_out=False)
        timed_out = False
        try:
            await asyncio.wait_for(_finish(process, request.stdin), timeout=request.timeout_seconds)
        except TimeoutError:
            timed_out = True
            _kill_group(process.pid)
            await process.wait()
        return CommandResult(
            exit_code=process.returncode if process.returncode is not None else -1,
            stdout=_read(stdout),
            stderr=_read(stderr),
            timed_out=timed_out,
        )


async def _finish(process: asyncio.subprocess.Process, stdin: str) -> None:
    if process.stdin is not None:
        with contextlib.suppress(BrokenPipeError, ConnectionResetError):
            process.stdin.write(stdin.encode())
            await process.stdin.drain()
        process.stdin.close()
    await process.wait()


def _kill_group(pid: int) -> None:
    with contextlib.suppress(ProcessLookupError):
        os.killpg(pid, signal.SIGKILL)


def _read(output: IO[bytes]) -> str:
    output.seek(0)
    return output.read().decode(errors="replace")
