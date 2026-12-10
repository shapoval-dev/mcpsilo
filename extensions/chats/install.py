import os
import shutil
from pathlib import Path

DATA_HOME = Path(os.environ.get('XDG_DATA_HOME', Path.home() / '.local' / 'share'))
CONFIG_HOME = Path(os.environ.get('XDG_CONFIG_HOME', Path.home() / '.config'))
TARGET = DATA_HOME / 'mcpsilo' / 'chats'
CONFIG = CONFIG_HOME / 'mcpsilo' / 'chats'
EARLIER_CONFIG = Path.home() / '.claude' / 'config' / 'webchat'
SKIPPED = shutil.ignore_patterns('install.py', '__pycache__', '.ruff_cache', '.webchat')


def carry_settings() -> None:
    CONFIG.mkdir(parents=True, exist_ok=True)
    for name in ('preferences.json', 'selectors.json'):
        earlier = EARLIER_CONFIG / name
        if earlier.is_file() and not (CONFIG / name).exists():
            shutil.copy2(earlier, CONFIG / name)


def main() -> None:
    if os.geteuid() == 0:
        raise SystemExit('Run installation as the desktop user, not root or in a sandbox')
    source = Path(__file__).resolve().parent
    shutil.rmtree(TARGET, ignore_errors=True)
    shutil.copytree(source, TARGET, ignore=SKIPPED)
    carry_settings()
    print(f'Installed mcpsilo Chats into {TARGET}')
    print(f'Settings: {CONFIG}')
    print(f'First time: load {TARGET / "extension"} in chrome://extensions with Load unpacked (this installed copy, not the checkout folder)')
    print(f'After an update: python3 {TARGET / "webchat.py"} reload')


if __name__ == '__main__':
    main()
