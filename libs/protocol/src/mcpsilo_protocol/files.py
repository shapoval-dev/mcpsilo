from pathlib import Path


def write_private(file: Path, text: str) -> None:
    file.parent.mkdir(parents=True, exist_ok=True)
    temporary = file.with_name(f".{file.name}.tmp")
    temporary.write_text(text)
    temporary.chmod(0o600)
    temporary.replace(file)
