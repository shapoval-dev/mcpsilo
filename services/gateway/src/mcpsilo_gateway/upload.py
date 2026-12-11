import mimetypes
import shlex
import uuid
from collections.abc import Awaitable, Callable
from posixpath import basename

from mcp.server.mcpserver.exceptions import ToolError
from pydantic import JsonValue

from mcpsilo_gateway.files import Shell, full_path

UPLOAD_TOOL = "upload_file"
PART_TOOL = "upload_part"
# MAX_BYTES, PART_CHARS and UID_MAX_CHARS mirror extensions/browser/extension/schema.js - change both.
MAX_BYTES = 10 * 1024 * 1024
PART_CHARS = 600_000
PUBLIC_ARGUMENTS = {"pageId", "uid", "path"}
UID_MAX_CHARS = 100
MAX_SAFE_INTEGER = 2**53 - 1

BrowserCall = Callable[[str, dict[str, JsonValue]], Awaitable[dict[str, JsonValue]]]


async def upload_file(call: BrowserCall, shell: Shell, arguments: dict[str, JsonValue]) -> dict[str, JsonValue]:
    """Read a sandbox file and hand it to the extension in parts below Chrome's native message limit."""
    if set(arguments) != PUBLIC_ARGUMENTS:
        raise ToolError(f"{UPLOAD_TOOL} takes exactly pageId, uid and path")
    page_id, uid = arguments["pageId"], arguments["uid"]
    if not isinstance(page_id, int) or isinstance(page_id, bool) or not 1 <= page_id <= MAX_SAFE_INTEGER:
        raise ToolError(f"{UPLOAD_TOOL}: pageId must be an integer from 1 to {MAX_SAFE_INTEGER}")
    if not isinstance(uid, str) or len(uid.encode("utf-16-le")) // 2 > UID_MAX_CHARS:
        raise ToolError(f"{UPLOAD_TOOL}: uid must be a string of at most {UID_MAX_CHARS} characters")
    path = arguments["path"]
    if not isinstance(path, str) or not path:
        raise ToolError(f"{UPLOAD_TOOL}: path must be a file path in the project sandbox")
    target = full_path(path)
    quoted = shlex.quote(target)
    size = await shell(f"test -f {quoted} && stat -c %s -- {quoted}")
    if size.exit_code != 0 or not size.stdout.strip().isdigit():
        raise ToolError(f"{UPLOAD_TOOL}: no such file in the sandbox: {target}")
    if int(size.stdout) > MAX_BYTES:
        raise ToolError(f"{UPLOAD_TOOL}: {target} is {int(size.stdout)} bytes; the limit is {MAX_BYTES}")
    encoded = await shell(f"base64 -w0 -- {quoted}")
    if encoded.exit_code != 0:
        raise ToolError(f"{UPLOAD_TOOL}: cannot read {target}: {encoded.stderr.strip()}")
    data = encoded.stdout.strip()
    upload = uuid.uuid4().hex
    for index, start in enumerate(range(0, max(len(data), 1), PART_CHARS)):
        part = await call(PART_TOOL, {"upload": upload, "index": index, "data": data[start : start + PART_CHARS]})
        if part.get("isError"):
            return part
    name = basename(target)
    return await call(
        UPLOAD_TOOL,
        {
            "pageId": arguments["pageId"],
            "uid": arguments["uid"],
            "upload": upload,
            "name": name,
            "type": mimetypes.guess_type(name)[0] or "application/octet-stream",
        },
    )
