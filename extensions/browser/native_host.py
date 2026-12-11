#!/usr/bin/python3
# Chrome starts this with the system Python: it imports nothing from mcpsilo; extensions/browser/install.py writes its settings.

import contextlib
import io
import json
import os
import select
import socket
import struct
import sys
import time
from dataclasses import dataclass
from pathlib import Path
from typing import BinaryIO, TypedDict

MAX_TO_CHROME = 1024 * 1024  # Chrome's limit for one message from a native host
POLL_SECONDS = 2
Json = dict[str, object]


class Project(TypedDict):
    name: str
    key: str
    browser_origins: list[str]


@dataclass(frozen=True)
class Bridge:
    registry: Path
    socket: Path
    reload: Path
    started: Path
    protocol: int
    timeout: int
    max_message: int

    @classmethod
    def from_config(cls, config: Json) -> 'Bridge':
        def path(name: str) -> Path:
            return Path(str(config[name]))

        def number(name: str) -> int:
            return int(str(config[name]))

        return cls(
            path('registry'), path('socket'), path('reload'), path('started'),
            number('protocol'), number('timeout'), number('max_message'),
        )


def encode(message: Json) -> bytes:
    return json.dumps(message, ensure_ascii=False, separators=(',', ':')).encode('utf-8')


def decode(payload: bytes) -> Json:
    result = json.loads(payload)
    if not isinstance(result, dict):
        raise ValueError('Expected JSON object')
    return result


def read_exact(stream: BinaryIO, size: int) -> bytes:
    result = bytearray()
    while len(result) < size:
        chunk = stream.read(size - len(result))
        if not chunk:
            raise EOFError
        result.extend(chunk)
    return bytes(result)


def read_native(bridge: Bridge, stream: BinaryIO) -> Json:
    size = struct.unpack('=I', read_exact(stream, 4))[0]
    if not 0 < size <= bridge.max_message:
        raise ValueError('Invalid native message size')
    return decode(read_exact(stream, size))


def write_native(stream: BinaryIO, message: Json) -> None:
    payload = encode(message)
    if len(payload) > MAX_TO_CHROME:
        raise ValueError('Native request exceeds Chrome message limit')
    stream.write(struct.pack('=I', len(payload)) + payload)
    stream.flush()


class BridgeError(ValueError):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


def running_projects(bridge: Bridge) -> list[Project]:
    try:
        registry = json.loads(bridge.registry.read_text())
    except (OSError, ValueError) as error:
        raise BridgeError('registry_error', 'Cannot read the mcpsilo project registry') from error
    return [
        {'name': entry['name'], 'key': entry['key'], 'browser_origins': entry['browser_origins']}
        for entry in registry['projects']
        if entry.get('running') is True and isinstance(entry.get('name'), str)
        and isinstance(entry.get('key'), str) and entry['key']
        and isinstance(entry.get('browser_origins'), list) and entry['browser_origins']
        and all(isinstance(origin, str) for origin in entry['browser_origins'])
    ]


def reload_requested(bridge: Bridge, target: BinaryIO) -> bool:
    if not bridge.reload.exists():
        return False
    bridge.started.unlink(missing_ok=True)
    write_native(target, {'kind': 'reload'})
    bridge.reload.unlink(missing_ok=True)
    return True


def read_gateway(bridge: Bridge, stream: io.RawIOBase) -> Json:
    line = stream.readline(bridge.max_message + 1)
    if not line:
        raise EOFError
    if len(line) > bridge.max_message or not line.endswith(b'\n'):
        raise ValueError('Invalid gateway message size')
    return decode(line)


def send_gateway(bridge: Bridge, connection: socket.socket, message: Json) -> None:
    line = encode(message) + b'\n'
    if len(line) > bridge.max_message:
        line = encode({'error': 'Browser response too large'}) + b'\n'
    connection.sendall(line)


def relay(bridge: Bridge, source: BinaryIO, target: BinaryIO) -> None:
    if reload_requested(bridge, target):
        return
    bridge.started.touch()
    write_native(target, {'kind': 'projects', 'projects': [entry['name'] for entry in running_projects(bridge)]})
    grant = read_native(bridge, source)
    if grant.get('kind') != 'connect' or not isinstance(grant.get('project'), str):
        raise BridgeError('protocol_error', 'Expected configured project connection')
    project = next((entry for entry in running_projects(bridge) if entry['name'] == grant['project']), None)
    if project is None:
        raise BridgeError('project_unavailable', 'Project is not running')

    def permitted() -> bool:
        return project in running_projects(bridge)

    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as connection:
        connection.settimeout(10)
        try:
            connection.connect(str(bridge.socket))
        except OSError as error:
            raise BridgeError('gateway_unreachable', 'mcpsilo server is not reachable') from error
        with connection.makefile('rb', buffering=0) as gateway:
            send_gateway(bridge, connection,
                         {'project': project['name'], 'access_key': project['key'], 'protocol': bridge.protocol})
            if read_gateway(bridge, gateway).get('error'):
                raise BridgeError('gateway_refused', 'Gateway refused the browser session')
            connection.settimeout(None)
            ready: Json = {'kind': 'ready', 'project': project['name'], 'browser_origins': project['browser_origins']}
            write_native(target, ready)
            watched: list[BinaryIO | socket.socket] = [source, connection]
            while True:
                readable, _, _ = select.select(watched, [], [], POLL_SECONDS)
                if not permitted() or reload_requested(bridge, target):
                    return
                if not readable:
                    continue
                if source in readable:
                    return
                request = read_gateway(bridge, gateway)
                if request.get('project') != project['name'] or request.get('operation') not in ('list', 'call'):
                    raise ValueError('Invalid gateway request')
                if len(encode({'kind': 'request', 'request': request})) > MAX_TO_CHROME:
                    send_gateway(bridge, connection, {'error': 'Browser request too large'})
                    continue
                write_native(target, {'kind': 'request', 'request': request})
                deadline = time.monotonic() + bridge.timeout
                readable = []
                while not readable and time.monotonic() < deadline:
                    readable, _, _ = select.select(watched, [], [], POLL_SECONDS)
                    if not permitted():
                        return
                if source not in readable or connection in readable:
                    return
                response = read_native(bridge, source)
                answer = response.get('response')
                if response.get('kind') != 'response' or not isinstance(answer, dict):
                    raise ValueError('Invalid browser response')
                send_gateway(bridge, connection, answer)


def main() -> None:
    config = decode(Path(__file__).with_name('native-config.json').read_bytes())
    if os.geteuid() == 0 or len(sys.argv) < 2 or sys.argv[1] != config.get('origin'):
        return
    with os.fdopen(0, 'rb', buffering=0) as source, os.fdopen(1, 'wb') as target:
        try:
            relay(Bridge.from_config(config), source, target)
        except EOFError:
            pass
        except (OSError, ValueError, KeyError, TypeError) as error:
            code = error.code if isinstance(error, BridgeError) else 'bridge_error'
            message = 'Browser bridge unavailable; check mcpsilo configuration'
            with contextlib.suppress(OSError):
                write_native(target, {'kind': 'error', 'code': code, 'message': message})


if __name__ == '__main__':
    main()
