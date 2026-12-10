ATTACHED_TEXT = "Ответь на вопросы из приложенного файла: прочитай его целиком и выполни всё, что в нём написано."
DELIVERY_ATTACHMENT = "attachment"
DELIVERY_WORDS = {
    "text": "text",
    "attachment": "attachment (the service turned the long text into a file, a short line with one attachment went to the chat)",
}


def as_asked(prompt: str, delivery: str) -> str:
    return ATTACHED_TEXT if prompt and delivery == DELIVERY_ATTACHMENT else prompt
