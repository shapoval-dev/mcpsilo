from pathlib import Path

import httpx
from mcp import types
from mcp.server import MCPServer
from mcp.server.mcpserver import Context
from mcp.server.mcpserver.exceptions import ToolError
from mcpsilo_protocol import CommandRequest, CommandResult, Registry
from mcpsilo_protocol.chrome import ChromeRequest
from pydantic import BaseModel, JsonValue

from mcpsilo_gateway.call_log import CLIENT_HEADER, CallLog
from mcpsilo_gateway.chrome import ChromeBridge
from mcpsilo_gateway.executor import SandboxError, execute
from mcpsilo_gateway.files import FileText, FileWritten, Shell, edit_file, read_file, write_file
from mcpsilo_gateway.upload import PART_TOOL, UPLOAD_TOOL, BrowserCall, upload_file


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

Read and change files with read_file, write_file and edit_file; use run_command for everything else, such as \
searching, building and running tests.

list_projects gives the project's visible paths: the parts of the project under /workspace and read-only host \
folders mounted elsewhere. Then list each visible path two levels deep so you know what you can use. If \
/root/.claude/rules exists, read every file in it and follow those rules; they come before everything else. Then use \
/root/.claude/skills: open a skill when its description matches the task, and run its scripts from \
/root/.claude/tools. These folders may be read-only. Keys and local settings are not mounted, so a skill or tool that \
needs them may fail; say so and carry on without it.

When the owner asks you for a prompt, handoff or instructions for a future agent, write a complete, ready-to-use \
text, not a template. It must state: the exact project name and its host folder from list_projects; the exact access \
key you were given, written out in full, with the order to pass that key in every tool call; \
that the future agent works only with this project and never tries other projects or keys; the files to read first \
(the CLAUDE.md files); and, concretely, the task the owner asked for and the state of the work. Never leave a \
placeholder such as <key> or "insert the key yourself": the future agent has nothing but your text.

The sandbox is yours to set up: install any utility, program or toolchain the work needs (apt-get, pip, npm and \
others) without asking. Installed packages last until the sandbox is recreated; files under /workspace stay.

Network: only HTTP and HTTPS through the sandbox proxy; the host, the local network and other projects are not \
reachable. If the owner configures browser origins for this project and enables the browser extension, \
chrome_list_tools and chrome_call_tool can operate only project-owned tabs on those origins; they do not grant \
a host shell.
"""

TYPED_TOOLS = frozenset({"fill", "handle_dialog", "wait_for"})
DENIED = "access denied: pass the access key of your project as access_key"
FILE_TIMEOUT_SECONDS = 60
READ_ONLY = types.ToolAnnotations(read_only_hint=True, open_world_hint=False)
FILE_EDIT = types.ToolAnnotations(read_only_hint=False, destructive_hint=False, open_world_hint=False)
FILE_REPLACE = types.ToolAnnotations(read_only_hint=False, destructive_hint=True, open_world_hint=False)
SHELL = types.ToolAnnotations(read_only_hint=False, destructive_hint=True, open_world_hint=True)
BROWSER = types.ToolAnnotations(read_only_hint=False, destructive_hint=False, open_world_hint=True)


def build_server(registry_folder: Path, call_log: CallLog, chrome: ChromeBridge) -> MCPServer:
    server = MCPServer("mcpsilo", instructions=INSTRUCTIONS)

    @server.tool(annotations=READ_ONLY)
    async def list_projects(access_key: str, ctx: Context) -> list[ProjectSummary]:
        """Show the project this access key opens and its visible paths; before other work, read every CLAUDE.md."""

        async def work() -> list[ProjectSummary]:
            return _project_summaries(registry_folder, access_key)

        return await call_log.logged(
            _client(ctx),
            "list_projects",
            {"access_key": access_key},
            work,
            lambda summaries: [summary.model_dump(mode="json") for summary in summaries],
        )

    @server.tool(name="read_file", annotations=READ_ONLY)
    async def read_file_tool(project: str, access_key: str, path: str, ctx: Context) -> FileText:
        """Read a text file of the project; a relative path starts at /workspace."""

        async def work() -> FileText:
            return await read_file(_shell(registry_folder, project, access_key), path)

        arguments: dict[str, JsonValue] = {"project": project, "access_key": access_key, "path": path}
        return await call_log.logged(_client(ctx), "read_file", arguments, work, lambda result: result.path)

    @server.tool(name="write_file", annotations=FILE_REPLACE)
    async def write_file_tool(project: str, access_key: str, path: str, text: str, ctx: Context) -> FileWritten:
        """Create or replace a text file of the project with the given text; missing folders are created."""

        async def work() -> FileWritten:
            return await write_file(_shell(registry_folder, project, access_key), path, text)

        arguments: dict[str, JsonValue] = {"project": project, "access_key": access_key, "path": path, "text": "<text>"}
        return await call_log.logged(
            _client(ctx), "write_file", arguments, work, lambda result: result.model_dump(mode="json")
        )

    @server.tool(name="edit_file", annotations=FILE_EDIT)
    async def edit_file_tool(
        project: str, access_key: str, path: str, old_text: str, new_text: str, ctx: Context
    ) -> FileWritten:
        """Replace old_text, which must occur exactly once, with new_text in a text file of the project."""

        async def work() -> FileWritten:
            return await edit_file(_shell(registry_folder, project, access_key), path, old_text, new_text)

        arguments: dict[str, JsonValue] = {
            "project": project,
            "access_key": access_key,
            "path": path,
            "old_text": "<text>",
            "new_text": "<text>",
        }
        return await call_log.logged(
            _client(ctx), "edit_file", arguments, work, lambda result: result.model_dump(mode="json")
        )

    @server.tool(annotations=SHELL)
    async def run_command(
        project: str,
        access_key: str,
        command: str,
        ctx: Context,
        cwd: str = "/workspace",
        timeout_seconds: int = 300,
    ) -> CommandResult:
        """Run a shell command in the project sandbox; for files use read_file, write_file and edit_file."""
        arguments: dict[str, JsonValue] = {
            "project": project,
            "access_key": access_key,
            "command": command,
            "cwd": cwd,
            "timeout_seconds": timeout_seconds,
        }

        async def work() -> CommandResult:
            return await _run(registry_folder, project, access_key, command, cwd, timeout_seconds)

        return await call_log.logged(
            _client(ctx), "run_command", arguments, work, lambda result: result.model_dump(mode="json")
        )

    @server.tool(annotations=READ_ONLY)
    async def chrome_list_tools(project: str, access_key: str, ctx: Context) -> dict[str, JsonValue]:
        """List browser tools available while the owner's mcpsilo Browser extension is on."""

        async def work() -> dict[str, JsonValue]:
            return await _browser(registry_folder, chrome, ChromeRequest(project=project, operation="list"), access_key)

        return await call_log.logged(
            _client(ctx),
            "chrome_list_tools",
            {"project": project, "access_key": access_key},
            work,
            lambda result: result,
        )

    @server.tool(annotations=BROWSER)
    async def chrome_call_tool(
        project: str, access_key: str, tool: str, arguments: dict[str, JsonValue], ctx: Context
    ) -> types.CallToolResult:
        """Call a browser tool in this project's own Chrome tabs; screenshots are returned as images."""
        request = ChromeRequest(project=project, operation="call", tool=tool, arguments=arguments)

        async def work() -> types.CallToolResult:
            if tool == PART_TOOL:
                raise ToolError(f"Unknown browser tool {tool!r}")
            if tool == UPLOAD_TOOL:
                shell = _shell(registry_folder, project, access_key)
                return types.CallToolResult.model_validate(
                    await upload_file(chrome_call(registry_folder, chrome, project, access_key), shell, arguments)
                )
            return types.CallToolResult.model_validate(await _browser(registry_folder, chrome, request, access_key))

        logged: dict[str, JsonValue] = {
            "project": project,
            "access_key": access_key,
            "tool": tool,
            "arguments": arguments,
        }
        shown = _typed_result if tool in TYPED_TOOLS else _browser_result
        return await call_log.logged(_client(ctx), "chrome_call_tool", logged, work, shown)

    return server


async def _browser(
    registry_folder: Path, chrome: ChromeBridge, request: ChromeRequest, access_key: str
) -> dict[str, JsonValue]:
    entry = Registry.load(registry_folder).authorize(request.project, access_key)
    if entry is None or not entry.running:
        raise ToolError(DENIED)
    if not entry.browser_origins:
        raise ToolError("Browser access is not configured for this project")
    response = await chrome.forward(request)
    if response.error:
        raise ToolError(response.error)
    if not response.result:
        raise ToolError("the browser extension sent an empty answer")
    return response.result


def chrome_call(registry_folder: Path, chrome: ChromeBridge, project: str, access_key: str) -> BrowserCall:
    async def call(tool: str, arguments: dict[str, JsonValue]) -> dict[str, JsonValue]:
        request = ChromeRequest(project=project, operation="call", tool=tool, arguments=arguments)
        return await _browser(registry_folder, chrome, request, access_key)

    return call


def _typed_result(result: types.CallToolResult) -> JsonValue:
    texts = [item.text for item in result.content if isinstance(item, types.TextContent)]
    return {"isError": result.is_error, "content": [f"[{len(text)} chars]" for text in texts]}


def _browser_result(result: types.CallToolResult) -> JsonValue:
    content: list[JsonValue] = [
        item.text if isinstance(item, types.TextContent) else f"<{item.type}>" for item in result.content
    ]
    logged: dict[str, JsonValue] = {"isError": result.is_error, "content": content}
    if result.meta and "overlay" in result.meta:
        logged["overlay"] = result.meta["overlay"]
    return logged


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


def _shell(registry_folder: Path, project: str, access_key: str) -> Shell:
    async def shell(command: str, stdin: str = "") -> CommandResult:
        return await _run(registry_folder, project, access_key, command, "/", FILE_TIMEOUT_SECONDS, stdin)

    return shell


async def _run(
    registry_folder: Path,
    project: str,
    access_key: str,
    command: str,
    cwd: str,
    timeout_seconds: int,
    stdin: str = "",
) -> CommandResult:
    entry = Registry.load(registry_folder).authorize(project, access_key)
    if entry is None:
        raise ToolError(DENIED)
    if not entry.running:
        raise ToolError(f"project {project} is down; the owner starts it with mcpsilo up")
    try:
        return await execute(
            entry, CommandRequest(command=command, cwd=cwd, timeout_seconds=timeout_seconds, stdin=stdin)
        )
    except SandboxError as error:
        raise ToolError(
            f"the sandbox of {project} failed (HTTP {error.status}, server error): {error.reason}; "
            f"nothing was done; the owner can check: podman logs mcpsilo-{project}-sandbox"
        ) from error
    except httpx.HTTPError as error:
        raise ToolError(f"sandbox of {project} did not answer: {error}") from error
