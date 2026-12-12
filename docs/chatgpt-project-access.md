# Giving ChatGPT a project through mcpsilo

[Back to MCP Silo](../README.md)

## Which models

Project access through the mcpsilo MCP connector is confirmed for ChatGPT only. For Claude and DeepSeek the material goes in the message (text, or an attachment the owner allows), because the connector is not confirmed there. If the owner wants a model other than ChatGPT to read project files, say that the access is not confirmed for it and ask which form the owner allows; do not replace project access with attachments on your own.

## Permission to give the project

A request to ask ChatGPT about code is not by itself permission to hand over a project key: the key is not a credential (a call also needs a client token or Access sign-in), but it opens every path the sandbox shows. Giving project access needs the owner's word for that project, unless the request already names it ("look in project X", "let it read this folder"). **The owner's standing word:** when the session works on a task of a project and the owner says to send it through mcpsilo, or to send ChatGPT a question whose answer needs that project's files or code, that is the word to give that project's access - give it without asking, after the visibility check below. When the request does not name it, ask the owner once, with the project and the paths in the question. Without that word, send the question without project access (the material in the message) or stop at the question. A paid mode or deep research is a separate permission and stays so.

## What the key opens

- The key opens the whole project as the sandbox shows it: every mounted path, and `/workspace` is writable by default (a `:rw` mount is writable too). The paths named in the prompt are an instruction to the model, not a technical limit; do not promise isolation by the text of a question.
- Before the key is given, check what is really visible and writable (`list_projects` for the project, [Running sandboxes](assistant-guide.md), [cli.md](cli.md)) against the question: no secrets, no credentials, no other reports on the subject (a blind review stays blind). `/workspace` stays writable: when the model must only read, the prompt says "do not change the project, write only the answer file", and the owner is not promised a technical read-only; if the owner needs a technical read-only or blind view, that is a narrower sandbox the owner sets up, or say it is not available. Earlier reports that are visible are named in the prompt as not to be read.
- Changing the visible set (`--include`, `--exclude`, `--mount`) recreates the sandbox and loses what was installed inside it. It is done only inside what the owner allowed for this project, never on your own to make a path appear; a needed file the sandbox does not show is reported as a missing access, not added silently. A narrower isolation than the project's mounts is a different sandbox that the owner sets up.

## When the project is given

**Access only when the recipient must read or look for project files itself.** A chat that gets ready material (a written prompt, a text, an image, a file) needs no project access: the material goes in the message or as an attachment, without the block. A question that needs no project files and names the files and screenshots to attach in a direct line is also sent without the block.

A prompt about the project's code or files gives ChatGPT the project through the connector. Not as a patch, bundle or other attachment file: only when the owner asks for that form.

## The prompt

The order of the message for a **new chat** is: the reset line ([writing a question](browser-chats/prompts/writing.md)), then the access block, then the task. A continuation of an existing task chat has no reset line and no second access block unless the paths or the answer file change.

The access block is the output of `mcpsilo prompt` run in the project folder (the project name, the host folder, the access key written out in full, the order to pass the key in every call, the start order), followed by:

- **the relevant paths only**, each with what to look at in it: the files and folders the question needs, not every path the sandbox shows (a needed file the sandbox does not show is never attached; see "What the key opens" for adding it);
- the read-only commands it may use (`git diff HEAD` for uncommitted changes);
- never our own reports and findings on the subject, so the review stays blind;
- the answer file.

On the owner's word to send it (and to give this project's access), the session does the whole delivery itself: checks that the project's sandbox runs with the directories the question needs (starting it is the owner's step unless the owner asked for it), writes the prompt with this block and sends it with `webchat.py`; the owner is not handed a prompt to paste.

**The prompt with the key is stored in two places on this machine:** as `prompt.md` in the round folder (`--out`, or the task folder `<data>/integration-web-chats/tasks/<task>/round-NN/` when `--out` is omitted), and inside the tool's task store, `<data>/integration-web-chats/tasks/<task>/task.json`, which keeps the prompt of every round. Both stay private local files: keep them out of anything committed, shared or sent, do not copy the prompt into a report, and report only paths and the project name. The permissions of those files and their cleaning were not checked here.

## The answer file and the chat reply

The prompt names a new answer file for every round (a fresh name, so an older file is never taken for the new answer) and tells the model: write the full answer into that file and reply in the chat only with a short summary; if the file cannot be written, reply in the chat with the exact error and then the full answer.

## Two waits

Right after sending, the session starts two background waits at once and owns both:

1. the answer file appears in the project and is finished: not empty, belongs to this round (the fresh name of this round's file), and has stopped changing (the same size on two checks a few seconds apart). A size that did not change for a few seconds is a hint, not proof that writing ended; if the model can mark the end (for example it writes the file under a temporary name and renames it, or ends it with a line the prompt named), ask for that in the prompt and check it;
2. `webchat.py collect --task <task>`, which waits for the chat's answer by itself.

The same holds for a table or a document: the prompt names its path and tells the model to save it there. **A picture is never asked for as a file:** the model cannot save a drawn picture into the project (checked: ChatGPT drew it and wrote neither the picture nor a note), so pictures are taken only from the chat with `collect --images`.

**A round closes only on a complete answer:**

- the answer file, finished and belonging to this round; the answer is read from it and the browser is not needed for it; or
- a chat reply that names a write error and carries the full answer: that reply is the answer, the error is reported to the owner.

A short chat summary does not close the round, even when it comes first: keep waiting for the file. A missing file is never reported as success.

**One deadline per round,** taken at the send (the `--for` of `collect`, default 120 minutes, or the owner's time). Both waits end at it; a round that ran out is reported, not silently repeated and not sent again. The repeat advice of `collect` exit codes 2, 3 and 7 works inside this deadline only.

**Whose waits are stopped.** The session stops only the background processes it started for this round: the other wait once the round is closed (when the file closed it, `webchat.py drop <task>` ends the `collect` wait without touching the chat), and the file watcher when `collect` ended with `cancelled`. It never ends waits of other tasks, services or sessions. It does not run `webchat.py stop <task>` unless the owner asked to cancel the answer: `stop` ends the generation in the chat, and for a task with several services it stops all of them. When the owner cancels the work, stop both waits and run `stop` as the owner asked. A popup stop of the wait inside the tool is seen only in the `collect` result (`cancelled`); the file watcher does not learn about it by itself.

## When the connector fails

- **A technical failure of the connector** (the model reports it cannot reach the connector, a timeout or a transient error): the session repeats the full same command once, with the same `--to`, prompt file, `--out`, `--project` and attachments, changing only the chat: add `--new-chat` (and a fresh reset line and answer file name in the prompt when the old file may be taken for the new answer). The failed chat is left as it is, not deleted. `--new-chat` without `--to` would forget the chats of the default services, so `--to` stays. One retry only, and only for a question the owner already allowed to send and in the same limits (no new paid mode); a second failure is reported with the model's words.
- **A security or access refusal** (the security system refused the request, access to the project was denied, a permission is missing): report it to the owner with the model's words. It is never retried in a new chat, never worked around, and the access is never widened to get past it.

## Ready material and several chats

Several chats for one task split the work: one chat (an existing chat of the task, with access when it needs the files) prepares the material, for example N prompts as N files; each execution chat (one image style, one variant) then gets only its ready prompt in a new chat, without reading the project, so it does not reread the project N times.

A chat that generates images hands them over only in the chat: the session takes each picture with `collect --images <dir>` into a folder git ignores, and the prompt asks for no picture file. Icons and sprites are ordered on a real alpha channel.

## Checking a live site: code, request or browser

A question like "check X" can be answered three ways, and the prompt says which ones the model may use:

- **By the code** - always available through the access block.
- **By a plain request from the sandbox** (`curl` and the like): the sandbox reaches public HTTP and HTTPS sites, not the host or the local network. Enough for status codes, headers, redirects, page text and APIs.
- **In the owner's Chrome through mcpsilo Browser** - for what needs a real page: clicks, forms, scripts, what a signed-in user sees. Only on the origins the owner allowed for this project (`mcpsilo up --browser-origin <origin>`); the model calls `chrome_list_tools`, then `chrome_call_tool` with the same access key, follows [mcpsilo Browser usage](browser-agent/usage.md) and closes its tabs when done. The prompt names the origin and what to check there. Browser work needs the owner's permission for it; no origin is added on your own, and a site outside the list is reported as not allowed.

**Before the browser, check that it is reachable.** mcpsilo does not start Chrome or switch the extension on, and the model must not ask for that. If `chrome_list_tools` or the first `chrome_call_tool` answers that mcpsilo Browser is not connected (Chrome is closed, the extension is off, or it has not reconnected yet - it retries every minute), or that browser access is not configured for the project, the model says so in its answer, checks what it can by the code or a plain request, and does not retry in a loop. The prompt tells the model this.

**Signing in.** mcpsilo Browser tabs use the owner's own Chrome profile, so a site the owner is signed in to is already signed in for the model; passwords never go into the prompt, and the extension does not fill password fields. If the page asks to sign in, the model does not try: it says in its answer which page needs the owner to sign in, gives what it could check by the code or a plain request, and stops the browser part. A chat turn cannot wait for a person. The session tells the owner, and after the owner signs in it sends the browser check again in the same chat as a next round.

The answer says which way each finding was checked, so a finding from the code is not taken for a checked page.

## Visual review: the model looks for itself

A review of a page, screen or design is not sent as screenshots. The prompt says the work is ready and asks the model to run the project in the sandbox and take its own screenshots at the widths it chooses, **only as far as the rules that reach the model and the owner allow**: installing a browser or other packages, starting a preview and taking screenshots each need that permission, and the sandbox being isolated is not a permission. Allowed - everything it installs or produces stays inside the sandbox (outside `/workspace`, or in a folder git ignores); nothing new appears in the project. A step that is not allowed: the model reports the obstacle and does not do it. Screenshots from the session are used only when the sandbox cannot run the project, and the prompt says why; they too follow the session's own browser rules.
