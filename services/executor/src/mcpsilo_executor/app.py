import hmac
import os

import uvicorn
from mcpsilo_protocol import EXECUTE_PATH, EXECUTOR_PORT, EXECUTOR_TOKEN_VARIABLE, CommandRequest
from pydantic import ValidationError
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import JSONResponse, Response
from starlette.routing import Route

from mcpsilo_executor.commands import run_command


class Executor:
    def __init__(self, token: str) -> None:
        self._expected = f"Bearer {token}"

    async def execute(self, request: Request) -> Response:
        if not hmac.compare_digest(request.headers.get("authorization", ""), self._expected):
            return JSONResponse({"error": "unauthorized"}, status_code=401)
        try:
            command = CommandRequest.model_validate_json(await request.body())
        except ValidationError as error:
            return JSONResponse({"error": error.errors(include_url=False)}, status_code=422)
        try:
            result = await run_command(command)
        except Exception as error:
            return JSONResponse({"error": f"{type(error).__name__}: {error}"}, status_code=500)
        return JSONResponse(result.model_dump())


def main() -> None:
    token = os.environ.pop(EXECUTOR_TOKEN_VARIABLE, "")
    if not token:
        raise SystemExit(f"{EXECUTOR_TOKEN_VARIABLE} is not set")
    executor = Executor(token)
    app = Starlette(routes=[Route(EXECUTE_PATH, executor.execute, methods=["POST"])])
    uvicorn.run(app, host="0.0.0.0", port=EXECUTOR_PORT)
