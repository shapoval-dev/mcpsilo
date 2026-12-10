import base64
import hashlib
import json
import os
import shutil
from pathlib import Path

from mcpsilo_host.state import Directories
from mcpsilo_protocol.chrome import native_host_config

HOST = 'com.mcpsilo.browser'


def extension_id(key: str) -> str:
    digest = hashlib.sha256(base64.b64decode(key, validate=True)).hexdigest()[:32]
    return digest.translate(str.maketrans('0123456789abcdef', 'abcdefghijklmnop'))


def private_json(path: Path, value: object) -> None:
    path.write_text(json.dumps(value, indent=2) + '\n')
    path.chmod(0o600)


def main() -> None:
    if os.geteuid() == 0:
        raise SystemExit('Run installation as the desktop user, not root or in a sandbox')
    source = Path(__file__).resolve().parent
    directories = Directories.from_environment()
    data = directories.data / 'browser'
    home = Path.home()
    chrome_config = Path(os.environ.get('CHROME_CONFIG_HOME') or os.environ.get('XDG_CONFIG_HOME') or home / '.config')
    manifest = json.loads((source / 'extension/manifest.json').read_text())
    origin = 'chrome-extension://' + extension_id(manifest['key']) + '/'
    data.mkdir(mode=0o700, parents=True, exist_ok=True)
    data.chmod(0o700)
    extension = data / 'extension'
    shutil.rmtree(extension, ignore_errors=True)
    shutil.copytree(source / 'extension', extension)
    helper = data / 'native_host.py'
    shutil.copyfile(source / 'native_host.py', helper)
    helper.chmod(0o700)
    private_json(data / 'native-config.json', native_host_config(directories.state, origin))
    hosts = chrome_config / 'google-chrome/NativeMessagingHosts'
    hosts.mkdir(parents=True, exist_ok=True)
    private_json(hosts / (HOST + '.json'), {
        'name': HOST, 'description': 'mcpsilo browser bridge', 'path': str(helper),
        'type': 'stdio', 'allowed_origins': [origin],
    })
    print('Open chrome://extensions, enable Developer mode, and Load unpacked this installed copy, not the checkout folder:')
    print(extension)
    print('After updates, run mcpsilo browser-reload; the first time, turn the extension on in its popup.')


if __name__ == '__main__':
    main()
