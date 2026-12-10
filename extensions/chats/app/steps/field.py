# ChatGPT keeps an unsent draft of a new chat input outside page storage and does not drop it when the message goes out (23.11): our text is emptied by hand
DRAFT_SITES = ("chatgpt",)
DRAFT_FIELD = "div.ProseMirror[contenteditable='true']"
DRAFT_RESTORE_MS = 3500
DRAFT_CLEAR_MS = 2500
DRAFT_HEAD = 60
FIELD_WAIT_MS = 20000
INSPECT_TIMEOUT = 120.0
