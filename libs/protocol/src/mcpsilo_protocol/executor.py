from pydantic import BaseModel, Field

EXECUTOR_PORT = 8080
EXECUTE_PATH = "/commands"
WORKSPACE = "/workspace"
EXECUTOR_TOKEN_VARIABLE = "MCPSILO_EXECUTOR_TOKEN"


class CommandRequest(BaseModel):
    command: str = Field(min_length=1)
    cwd: str = WORKSPACE
    timeout_seconds: int = Field(default=300, ge=1, le=3600)
    stdin: str = ""


class CommandResult(BaseModel):
    exit_code: int
    stdout: str
    stderr: str
    timed_out: bool
