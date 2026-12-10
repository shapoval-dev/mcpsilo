import re
import subprocess
import sys
from datetime import datetime
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))

from config import SITES

MD_LINT = Path(__file__).resolve().parents[3] / "system" / "md-lint"
FIXER = MD_LINT / ".venv" / "bin" / "pymarkdown"
FIXER_CONFIG = MD_LINT / "pymarkdown.json"
KEPT_TAGS = {"kbd", "sup", "sub"}
CITATION = re.compile(r"<(?:FileCite|Cite)\b[^>]*/>")
WIDGET_TAG = re.compile(r"</?([A-Za-z][\w-]*)\b(?:[^>\"']|\"[^\"]*\"|'[^']*')*/?>")
FENCE = re.compile(r"^\s*(```|~~~)")


def answer_file(out_dir: Path, site: str, body: dict[str, Any]) -> Path:
    out_dir.mkdir(parents=True, exist_ok=True)
    path = out_dir / f"{site}.md"
    head = [
        f"# {SITES[site].title}",
        "",
        f"- Shot: {datetime.now():%Y-%m-%d %H:%M}",
        f"- Chat: [{body.get('url', '')}]({body.get('url', '')})",
        f"- Mode: {body.get('mode') or '-'}",
        f"- Model in the menu: {body.get('model') or '-'}",
        f"- Model that answered: {body.get('answered_by') or 'the service did not name it'}",
        f"- Effort level: {body.get('effort') or '-'}",
        f"- How the text was taken: {body.get('source') or '-'}",
        "",
        "---",
        "",
        "",
    ]
    path.write_text("\n".join(head) + clean(body.get("text") or "") + "\n", encoding="utf-8")
    tidy(path)
    return path


def transcript(body: dict[str, Any], site: str) -> str:
    spoke = {"user": "Owner", "assistant": SITES[site].title}
    head = [
        f"# {body.get('title') or 'Conversation'}",
        "",
        f"- Service: {SITES[site].title}",
        f"- Chat: [{body.get('url', '')}]({body.get('url', '')})",
        f"- Created: {_moment(body.get('created'))}",
        f"- Messages: {body.get('count', 0)}",
        f"- Exported: {datetime.now():%d.%m.%Y %H:%M}",
        "",
    ]
    parts = []
    for number, message in enumerate(body.get("messages") or [], start=1):
        who = spoke.get(message.get("role"), message.get("role") or "?")
        model = message.get("model")
        mark = f"## {number}. {who} · {_moment(message.get('at'))}" + (f" · {model}" if model else "")
        parts.append(f"{mark}\n\n{clean(message.get('text') or '')}\n")
    return "\n".join(head).rstrip() + "\n\n" + "\n".join(parts)


def clean(text: str) -> str:
    lines, fenced, depth = [], False, 0
    for line in text.strip().splitlines():
        if FENCE.match(line):
            fenced = not fenced
        elif not fenced:
            line = CITATION.sub("", line)
            inside = depth > 0
            for tag in WIDGET_TAG.finditer(line):
                if tag.group(1).lower() not in KEPT_TAGS and not tag.group(0).endswith("/>"):
                    depth += -1 if tag.group(0).startswith("</") else 1
            had_tag = WIDGET_TAG.search(line) is not None
            line = WIDGET_TAG.sub(lambda tag: tag.group(0) if tag.group(1).lower() in KEPT_TAGS else "", line)
            if inside or had_tag:
                line = line.strip()
        lines.append(line.rstrip())
    return "\n".join(lines).strip()


def tidy(path: Path) -> None:
    if not FIXER.is_file():
        print(f"report: no Markdown fixer {FIXER} (make md-lint-install): {path} is saved as is", file=sys.stderr)
        return
    result = subprocess.run([str(FIXER), "-c", str(FIXER_CONFIG), "fix", str(path)], capture_output=True, text=True, check=False)
    if result.returncode not in (0, 3):
        print(f"report: Markdown fixer exited {result.returncode} on {path}, saved as is: {(result.stderr or result.stdout).strip()[:300]}", file=sys.stderr)


def _moment(stamp: Any) -> str:
    if not stamp:
        return "-"
    return f"{datetime.fromtimestamp(float(stamp)):%d.%m.%Y %H:%M}"


def prompt_file(out_dir: Path, prompt: str) -> Path:
    out_dir.mkdir(parents=True, exist_ok=True)
    path = out_dir / "prompt.md"
    path.write_text(prompt.rstrip() + "\n", encoding="utf-8")
    tidy(path)
    return path
