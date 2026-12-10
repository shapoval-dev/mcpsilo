import re
from typing import Any

FINISHED = "finished_successfully"


def tidy(text: str) -> str:
    return re.sub(r"[-]", "", re.sub(r"[^]*", "", text or "")).strip()


def finished(answer: dict[str, Any]) -> bool:
    if not tidy(answer.get("text") or ""):
        return False
    if "status" in answer or "end_turn" in answer:
        closes = answer.get("end_turn") is True or answer.get("kind") == "image"
        return answer.get("status") == FINISHED and closes
    return True
