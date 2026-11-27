import uvicorn
from mcpsilo_protocol import EXECUTE_PATH, EXECUTOR_PORT, CommandRequest
from pydantic import ValidationError
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import JSONResponse, Response
from starlette.routing import Route

from mcpsilo_executor.commands import run_command


async def execute(request: Request) -> Response:
    try:
        command = CommandRequest.model_validate_json(await request.body())
    except ValidationError as error:
        return JSONResponse({"error": error.errors(include_url=False)}, status_code=422)
    result = await run_command(command)
    return JSONResponse(result.model_dump())


def main() -> None:
    app = Starlette(routes=[Route(EXECUTE_PATH, execute, methods=["POST"])])
    uvicorn.run(app, host="0.0.0.0", port=EXECUTOR_PORT)
