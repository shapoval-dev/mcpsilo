from pathlib import Path

import httpx
from mcp.server import MCPServer
from mcp.server.mcpserver import Context
from mcp.server.mcpserver.exceptions import ToolError
from mcpsilo_protocol import CommandRequest, CommandResult, Registry
from pydantic import BaseModel, JsonValue

from mcpsilo_gateway.call_log import CLIENT_HEADER, CallLog
from mcpsilo_gateway.executor import execute


class ProjectSummary(BaseModel):
    name: str
    folder: str
    image: str
    running: bool
    visible: list[str]


INSTRUCTIONS = """\
mcpsilo gives you an isolated Linux sandbox for each project you were given an access key for. The owner hands you \
the access key of a project; pass it as access_key in every call. Work only with that project: do not look \
for, list or try to open any other project, and do not guess keys. Without the right key every call is refused; \
a refusal is final, do not retry with other keys.

First, before any answer or work on a project, even reading its documentation: call list_projects with the \
access key (parameter access_key), then read /root/.claude/CLAUDE.md and every other CLAUDE.md among the \
project's visible paths or at /workspace/CLAUDE.md, whichever exist. They say how to work with projects; do nothing \
else in the project until they are read. The project code is in /workspace; commands run as root, home is /root.

list_projects gives the project's visible paths: the parts of the project under /workspace and read-only host \
folders mounted elsewhere. Then list each visible path two levels deep so you know what you can use. If \
/root/.claude/rules exists, read every file in it and follow those rules; they come before everything else. Then use \
/root/.claude/skills: open a skill when its description matches the task, and run its scripts from \
/root/.claude/tools. These folders may be read-only. Keys and local settings are not mounted, so a skill or tool that \
needs them may fail; say so and carry on without it.

When the owner asks you for a prompt, handoff or instructions for a future agent, write a complete, ready-to-use \
text, not a template. It must state: the exact project name and its host folder from list_projects; the exact access \
key you were given, written out in full, with the order to pass that key in every list_projects and run_command call; \
that the future agent works only with this project and never tries other projects or keys; the files to read first \
(the CLAUDE.md files); and, concretely, the task the owner asked for and the state of the work. Never leave a \
placeholder such as <key> or "insert the key yourself": the future agent has nothing but your text.

The sandbox is yours to set up: install any utility, program or toolchain the work needs (apt-get, pip, npm and \
others) without asking. Installed packages last until the sandbox is recreated; files under /workspace stay.

Network: only HTTP and HTTPS through the sandbox proxy; the host, the local network and other projects are not \
reachable.
"""

DENIED = "access denied: pass the access key of your project as access_key"


def build_server(registry_folder: Path, call_log: CallLog) -> MCPServer:
    server = MCPServer("mcpsilo", instructions=INSTRUCTIONS)

    @server.tool()
    async def list_projects(access_key: str, ctx: Context) -> list[ProjectSummary]:
        """Show the project this access key opens and its visible paths; before other work, read every CLAUDE.md."""
        started = call_log.started()
        arguments: dict[str, JsonValue] = {"access_key": access_key}
        try:
            summaries = _project_summaries(registry_folder, access_key)
        except Exception as error:
            call_log.record(started, _client(ctx), "list_projects", arguments, error=str(error))
            raise
        call_log.record(
            started,
            _client(ctx),
            "list_projects",
            arguments,
            result=[summary.model_dump(mode="json") for summary in summaries],
        )
        return summaries

    @server.tool()
    async def run_command(
        project: str,
        access_key: str,
        command: str,
        ctx: Context,
        cwd: str = "/workspace",
        timeout_seconds: int = 300,
    ) -> CommandResult:
        """Run a shell command in the sandbox of the project this access key opens; read CLAUDE.md first."""
        started = call_log.started()
        arguments: dict[str, JsonValue] = {
            "project": project,
            "access_key": access_key,
            "command": command,
            "cwd": cwd,
            "timeout_seconds": timeout_seconds,
        }
        try:
            result = await _run(registry_folder, project, access_key, command, cwd, timeout_seconds)
        except Exception as error:
            call_log.record(started, _client(ctx), "run_command", arguments, error=str(error))
            raise
        call_log.record(started, _client(ctx), "run_command", arguments, result=result.model_dump(mode="json"))
        return result

    return server


def _client(ctx: Context) -> str:
    headers = ctx.headers
    return headers.get(CLIENT_HEADER, "unknown") if headers is not None else "unknown"


def _project_summaries(registry_folder: Path, access_key: str) -> list[ProjectSummary]:
    project = Registry.load(registry_folder).find_by_key(access_key)
    if project is None:
        raise ToolError(DENIED)
    return [
        ProjectSummary(
            name=project.name,
            folder=project.path,
            image=project.image,
            running=project.running,
            visible=project.visible,
        )
    ]


async def _run(
    registry_folder: Path, project: str, access_key: str, command: str, cwd: str, timeout_seconds: int
) -> CommandResult:
    entry = Registry.load(registry_folder).find_by_key(access_key)
    if entry is None or entry.name != project:
        raise ToolError(DENIED)
    if not entry.running:
        raise ToolError(f"project {project} is down; the owner starts it with mcpsilo up")
    try:
        return await execute(entry, CommandRequest(command=command, cwd=cwd, timeout_seconds=timeout_seconds))
    except httpx.HTTPError as error:
        raise ToolError(f"sandbox of {project} did not answer: {error}") from error
