from pathlib import Path

import httpx
from mcp.server import MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from mcpsilo_protocol import CommandRequest, CommandResult, Registry
from pydantic import BaseModel

from mcpsilo_gateway.executor import execute


class ProjectSummary(BaseModel):
    name: str
    folder: str
    image: str
    running: bool
    visible: list[str]


INSTRUCTIONS = """\
mcpsilo gives you one isolated Linux sandbox per project. Call list_projects first and pass the exact project name \
to run_command. The project code is in /workspace; commands run as root, home is /root.

list_projects gives each project's visible paths: the parts of the project under /workspace and read-only host \
folders mounted elsewhere. Before working in a project, list each visible path two levels deep so you know what you \
can use. If /root/.claude/CLAUDE.md exists, read it first. If /root/.claude/rules exists, read every file in it \
and follow those rules; they come before everything else. Then use /root/.claude/skills: open a skill when its \
description matches the task, and run its scripts from /root/.claude/tools. These folders are read-only. Keys and \
local settings are not mounted, so a skill or tool that needs them may fail; say so and carry on without it.

Network: only HTTP and HTTPS through the sandbox proxy; the host, the local network and other projects are not \
reachable.
"""


def build_server(registry_folder: Path) -> MCPServer:
    server = MCPServer("mcpsilo", instructions=INSTRUCTIONS)

    @server.tool()
    async def list_projects() -> list[ProjectSummary]:
        """List the projects whose sandboxes this server can run commands in."""
        return [
            ProjectSummary(
                name=project.name,
                folder=project.path,
                image=project.image,
                running=project.running,
                visible=project.visible,
            )
            for project in Registry.load(registry_folder).projects
        ]

    @server.tool()
    async def run_command(
        project: str, command: str, cwd: str = "/workspace", timeout_seconds: int = 300
    ) -> CommandResult:
        """Run a shell command in the sandbox of the named project; the project folder is /workspace."""
        entry = Registry.load(registry_folder).find(project)
        if entry is None:
            raise ToolError(f"unknown project {project}; call list_projects")
        if not entry.running:
            raise ToolError(f"project {project} is down; the owner starts it with mcpsilo up")
        try:
            return await execute(entry, CommandRequest(command=command, cwd=cwd, timeout_seconds=timeout_seconds))
        except httpx.HTTPError as error:
            raise ToolError(f"sandbox of {project} did not answer: {error}") from error

    return server
