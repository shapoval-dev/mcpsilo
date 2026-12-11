import httpx
from mcpsilo_protocol import EXECUTE_PATH, EXECUTOR_PORT, CommandRequest, CommandResult, RegistryProject

RESPONSE_MARGIN_SECONDS = 15


class SandboxError(Exception):
    def __init__(self, status: int, reason: str) -> None:
        super().__init__(f"HTTP {status}: {reason}")
        self.status = status
        self.reason = reason


async def execute(project: RegistryProject, request: CommandRequest) -> CommandResult:
    async with httpx.AsyncClient(timeout=request.timeout_seconds + RESPONSE_MARGIN_SECONDS) as client:
        response = await client.post(
            f"http://{project.address}:{EXECUTOR_PORT}{EXECUTE_PATH}",
            content=request.model_dump_json(),
            headers={"Authorization": f"Bearer {project.token}", "Content-Type": "application/json"},
        )
    if response.is_error:
        raise SandboxError(response.status_code, _reason(response))
    return CommandResult.model_validate_json(response.content)


def _reason(response: httpx.Response) -> str:
    try:
        body = response.json()
    except ValueError:
        return response.text.strip() or response.reason_phrase
    error = body.get("error") if isinstance(body, dict) else None
    return str(error) if error else response.reason_phrase
