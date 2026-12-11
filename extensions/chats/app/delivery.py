# Same text in extension/core/recipes.js ATTACHED_TEXT - change both.
ATTACHED_TEXT = "Answer the questions in the attached file: read it in full and do everything it says. Answer in the language of the file."
# The text sent before; still recognised in chats asked with it.
EARLIER_ATTACHED_TEXTS = ("Ответь на вопросы из приложенного файла: прочитай его целиком и выполни всё, что в нём написано.",)
DELIVERY_ATTACHMENT = "attachment"
DELIVERY_WORDS = {
    "text": "text",
    "attachment": "attachment (the service turned the long text into a file, a short line with one attachment went to the chat)",
}


def as_asked(prompt: str, delivery: str) -> str:
    return ATTACHED_TEXT if prompt and delivery == DELIVERY_ATTACHMENT else prompt
