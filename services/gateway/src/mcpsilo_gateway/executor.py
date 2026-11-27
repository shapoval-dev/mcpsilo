import httpx
from mcpsilo_protocol import EXECUTE_PATH, EXECUTOR_PORT, CommandRequest, CommandResult, RegistryProject

RESPONSE_MARGIN_SECONDS = 15


async def execute(project: RegistryProject, request: CommandRequest) -> CommandResult:
    async with httpx.AsyncClient(timeout=request.timeout_seconds + RESPONSE_MARGIN_SECONDS) as client:
        response = await client.post(
            f"http://{project.address}:{EXECUTOR_PORT}{EXECUTE_PATH}",
            content=request.model_dump_json(),
            headers={"Authorization": f"Bearer {project.token}", "Content-Type": "application/json"},
        )
    response.raise_for_status()
    return CommandResult.model_validate_json(response.content)
