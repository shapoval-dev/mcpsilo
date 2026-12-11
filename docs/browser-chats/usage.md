# mcpsilo Chats: send data, take the result

[Back to MCP Silo](../../README.md)

> The whole caller's view of `webchat.py`: installation, commands, exit codes, what to do with each outcome.

`webchat.py` takes text and files, delivers them to ChatGPT, Claude or DeepSeek in the owner's browser and brings back the answer and its files. The caller's job is only that: data in, result or error out. Everything on the page (opening, field and attachments, mode, model, effort, waiting, retries, one tab per visit) is inside the command; the caller adds nothing around it.

Below, `webchat.py` stands for `python3 <data>/mcpsilo/chats/webchat.py`. Folders are written by their default place: `<data>` is `$XDG_DATA_HOME` when that is set, else `~/.local/share`; `<config>` is `$XDG_CONFIG_HOME`, else `~/.config`; `<state>` is `$XDG_STATE_HOME`, else `~/.local/state`. Use the real place of this installation in every command.

## Install (on the host only)

- Installation happens on the owner's host, as the desktop user, never from a sandbox and never as root (the installer refuses both). If `<data>/mcpsilo/chats/webchat.py` is missing and you are inside a sandbox, name the missing install and stop.
- From a checkout of mcpsilo: `python3 extensions/chats/install.py`. It copies the tool into `<data>/mcpsilo/chats/` and creates the settings folder `<config>/mcpsilo/chats/`. The files in it appear later: `preferences.json` is written with the defaults by the first command that reads the settings (or copied from an earlier installation's settings when it has one), `selectors.json` exists only when it was carried over or the owner adds it. Do not promise both files right after the installation.
- First time only: the owner opens `chrome://extensions`, turns on Developer mode and loads `<data>/mcpsilo/chats/extension` with Load unpacked: the installed copy, never `extensions/chats/extension` of the checkout, because Chrome drops an unpacked extension whose folder moved or vanished on its next reload. The extension has a fixed ID, so reinstalling keeps its settings. After an update of the tool: `python3 extensions/chats/install.py` again, then `webchat.py reload`. The reload is refused while the extension runs operations (repeat when they end), and it reports success only after the new extension instance reaches the broker. When it says the running broker is older than the installed tool, the agent restarts the broker itself: once no `ask` or `collect` runs and the extension popup shows no working chats, stop the `broker.py` process, run any `webchat.py` command (it starts the new broker), then `webchat.py reload` again; while work runs, wait and repeat later.
- Check: `webchat.py --help` runs, `webchat.py sites` prints the services and their settings. Whether the extension answers shows only on the first command that visits the browser: when it is silent the command says so and waits up to a minute; report that, do not repair it.

## Who sends

The session that owns the task sends and collects itself. There is no courier agent and no subagent sends to or collects from a web chat; a helper may only prepare prompt text. This holds for every route in this file.

## Commands

```text
webchat.py ask --to chatgpt --task <task> --prompt-file <file> --out <dir> --project <name> [--attach <file> ...]
webchat.py collect --task <task> [--site <service>] [--files <dir>] [--images <dir>] [--history <file>]
webchat.py collect --task <task> --site <service> --ask --prompt-file <next> --out <dir> --project <name> [--attach <file> ...]
webchat.py stop <task>
webchat.py drop <task>
```

- `ask` - sends a question and returns at once, without waiting for the answer. With a `--task` that already has a chat, it continues that chat; otherwise it creates the chat. One chat, one question: while the previous answer of that chat is not collected, `ask` refuses; collect it first, or send a corrected question with `--stop`, which stops the previous answer.
- `collect` - takes the result; waits by itself (a visit every 90 seconds, no interval flag) for up to `--for` minutes (default 120), so run it in the background.
- `collect --ask` - takes the result and sends the next question in the same visit. It selects the chat by `--site` (`collect` has no `--to`); `--task` and the question text are required.
- `stop <task>` - the owner cancelled: stops the answer being written in the chat. Only on the owner's word; it stops generation, not just your wait, and for a task with several services it stops all of them (`--to` narrows it). To end only your own wait, use `drop`.
- `drop <task>` - the answer is already taken from the answer file: ends the `collect` waits of the task (as the popup Cancel does); the chat and its answer are not touched, and the task leaves the popup list. `collect` then ends with `cancelled`.
- **Visits of `collect`** go every 90 s, one tab per visit: every action of a visit runs in that tab, and it closes when the visit ends, so no tab stays open during the pause. A check sends no request of its own to ChatGPT or DeepSeek (ChatGPT: the answer is read from the page's own load of the conversation); Claude gets one conversation request per visit. After the first 429 (the service limits requests) in a chat, that chat alone is visited every 180 s until its `collect` ends; other chats keep 90 s. A corrected question: `ask --task <task> --stop --prompt-file <file>`.

Flags that matter:

- **`--to <service>[,<service>]`** (`chatgpt`, `claude`, `deepseek`, or `all`). Without it a new question goes to both `chatgpt` and `claude`. **Always pass `--to` when the owner named one model.** Without `--to`, a task that already has chats continues in those chats; with `--new-chat` and no `--to` all of them move to new chats, so pass `--to` when only one service should.
- **`--task <name>`** - latin letters, digits, hyphen and underscore, up to 60 characters; `ask --task last` continues the latest task. Always name the task; without it the tool makes up a name and prints it.
- **`--out <dir>`** - the folder for this round: the tool writes `prompt.md` there and `collect` writes the answer there as `<service>.md`. Use the folder the owner or the task named; if the folder is not empty, the round goes to its `round-NN` subfolder (the path is printed). When the owner and the task name no folder, omit `--out`: the files then stay in the tool's own task folder `<data>/integration-web-chats/tasks/<task>/round-NN/` (not in the project); name that real path when you report. The answer is delivered either way as a file at a named path.
- `--project <name>` - the ChatGPT or Claude project the chat is created in; the default is the `project` value of `preferences.json`, which is empty after a clean installation. `ask` and `collect --ask` refuse without a non-empty project, a continuation included, so before the first send check the setting: when it is empty, take the project the owner named, or ask the owner once; never guess a name. The examples of this file pass `--project` for that reason.
- `--new-chat` - continue the task in a new chat. The old chat is not deleted, and the task keeps it until the new question is sent; a failed send leaves the task on the old chat. Without `--to` every chat of the task moves to a new one.
- `--research` - deep research; ChatGPT and Claude only, DeepSeek refuses it. Only when the owner asks for deep research.
- `--attach <file>` (repeatable), `--mode`, `--model`, `--effort` (each as `<service>=<value>`), `--title`, `--for <minutes>`; `--prompt <text>` or `--prompt-file <file>` (`-` reads standard input).
- `collect` also takes `--url <address>` (a chat by its link, with `--site` when the service cannot be told from the address), `--last <n>` and `--name <text>` (with `--files`).

Help: `webchat.py --help`, `webchat.py ask --help`, `webchat.py collect --help`, `webchat.py stop --help`. Other commands: `sites`, `tasks`, `log`, `trace --task <task>` (the detailed trace of a failed command, for the report), `reload`, `selectors`, `ops`, `capture`.

## Exit codes and decisions

A usage error (wrong or missing flags) ends with exit 2 and a message before anything is done; it is not an outcome of the tables below.

### `ask`

| Exit | Meaning | Decision |
|---|---|---|
| 0 | The question is in the chat of every chosen service and the chat address is known. The answer is not received yet | `collect --task <task>` (in the background) |
| 1 | Not sent, or not sure. Read the printed line of each service: `failed` with its reason (for example "the answer is still being written - the new question was not sent", the page did not open, cancelled from the extension popup), `unconfirmed` (probably went), `lost` (the extension fell silent while sending), `sent` without a chat address, or different outcomes of several services | Do not send again at once. For `unconfirmed` and `lost` with a known chat address run `collect --task <task>` first (it is the line `collect the answer` the command prints); its exit 4 says the question is not in the chat, then `ask` the same once more. `sent` without a chat address: `collect --task` has no live chat to read and refuses, and the code does not recover it; do not call this exit 4 and do not send a duplicate: report that the delivery is uncertain, and when the owner gives the chat link, `collect --url <address> --task <task>` binds it to the task and reads it. "Still being written": `collect` first, `--stop` only when the owner cancelled. Anything else: report |
| 5 | The mode's limit is reached on every chosen service (the reset time is in the output) | Wait for the reset time, or continue in a new chat: the same `ask` command with `--new-chat` and a digest |

### `collect`

| Exit | Meaning | Decision |
|---|---|---|
| 0 | The answer is finished and saved (the path is printed; `model answered` names the model, or says the service did not name it) | Use the result; name the model that answered, or say "the actual model was not given"; a collect run is not extended only to learn it |
| 1 | Error: the page did not show the conversation, the service blocked the answer, ended the turn without one, the chat is gone, a file, image or history take-out failed, or the owner stopped the wait from the extension popup (printed as `cancelled`) | Report the printed message. After a popup stop do not retry and do not resend |
| 2 | Still writing when `--for` minutes ran out | `collect` again, or a larger `--for` |
| 3 | The tab did not open or the page fell silent (three visits in a row, or `--for` ran out) | Report that the browser or the extension does not answer; do not repair; one more `collect` later is allowed |
| 4 | The question is not in the chat (or the same text was asked there earlier, with the time shown) | Your own question only: the same full `ask` command once more (same `--to`, prompt file, `--out`, `--project`). After `collect --url` (read only) - report, send nothing |
| 5 | The mode's limit | As in `ask` exit 5; after `collect --url` (read only) - report, send nothing |
| 6 | Stalled: the unfinished answer did not change for 30 minutes | Your own question only (owner's standing rule): `ask --task <task> --to <service> --stop --prompt "Continue from where you stopped"`; this stops the stalled answer and asks to continue it in the same chat. After `collect --url` (read only) - report, send nothing |
| 7 | Throttled (HTTP 429 and similar): the service did not hand over the conversation; the answer is probably still being written | Pause for the printed `Retry-After` or a few minutes, then `collect` again. Never a new chat, never a new send |

With several services the exit code is the most pressing state in this order: 1, 5, 4, 6, 7, 3, 2, 0. A service that finished has its answer saved even when the code is not 0: read the printed line of each service and decide for each by its own state. Repeat a `collect` only inside the deadline of the round (see "Waiting for an answer"); the exit-code advice "collect again" does not extend it.

A file with no `--task` (only `--url`): `collect --url <address> --history <file>` saves no answer file, only the history. The result is the history file at exactly the path you named: check that it exists and has the messages before reporting. Getting an answer and exporting a history are different outcomes; report which of them you have.

### `collect --ask`

The collect part ends as in the `collect` table; a question is sent only when the answer was taken, so a service that did not take the answer did not get the new question. When the answer was taken, the send part ends: sent; the send failed or is not confirmed (handle as `ask` exit 1; the answer is already saved); the limit. The code is the worst over the chosen services, and it is 0 only when every chosen service took the answer and its send row says `sent`. After any nonzero code read the printed result and send row of each service of this round first: a service whose row says `sent` got the question and is never sent to again; handle each other service by its own row. "Not sent" is a conclusion only for a service whose row says it.

### The documented decision comes first

Do what the table says for a known outcome. Only an unexpected failure (a crash, an exit code or message not in the tables, a silent extension, a changed page) is reported with the command, its exit code and its message, without reloading, restarting, opening or closing tabs, running low-level operations, asking the owner to click in the browser, or working around it; repair is a separate task. Other people's tabs are never touched.

## Continuation

One task is one chat; one turn at a time in a chat. About 10 rounds per chat is a guide, not a limit: past it the answers get less precise as the context fades, so a new chat with a digest of what matters is usually better, but not required.

- The answer is not collected yet and the next question is known: `collect --task <task> --site <service> --ask --prompt-file <next> --out <dir> --project <name>`. It takes the answer and sends the next question in one visit.
- The answer is already read (collected earlier, or read from the answer file in the project) and the next question is known: `ask --task <task> --to <service> --prompt-file <next> --out <dir> --project <name>` with the same task. While the previous answer is not collected, `ask` refuses: after reading the answer from the answer file, run one `collect --task <task>` first so the round is closed, or add `--stop`.
- Do not start a new task without a reason; a new chat only for a new task or a stated reason (limit, chat deleted, not accepting messages). Then `--new-chat`, and the first message carries the reset line and a digest ([writing a question](prompts/writing.md)). A 429 is a pause, not a new chat.

## Waiting for an answer

- **One deadline per round.** Take it at the send: the `--for` of `collect` (default 120 minutes), or the owner's time. Everything that repeats - `collect` again after exit 2, 3 or 7, a second look at the answer file - happens inside it. When it has run out, report the state; do not repeat the send and do not start a new wait.
- **You stop only your own waits.** Your session owns the background processes it started for this round (the `collect` process, the file watcher): end those and nothing else. A wait of another task, another service or another session stays. A `collect` that ended with `cancelled` was stopped from the extension popup: also end your file watcher, do not resend.
- **`webchat.py stop` ends the generation in the chat**, not your wait: use it only when the owner asked to cancel the answer. The one standing exception is a stalled answer of your own question (`collect` exit 6), which the owner allows to stop and continue.

## Owner rules

- **A question about project files gives ChatGPT the project through mcpsilo,** not as attachments: [Giving ChatGPT a project](../chatgpt-project-access.md).
- **A prompt that names a result file in the project: two background waits right after `ask`.** The rule of the two waits - what closes the round, one deadline, which waits you stop - is in [Giving ChatGPT a project](../chatgpt-project-access.md), "Two waits". A short chat summary never closes the round.
- **A chat link from the owner.** The owner's request to look at, read or take the chat behind a link is permission to read exactly that chat, without a follow-up question: `collect --url <address> --history <file>` (read-only, one tab). A ChatGPT share link (`chatgpt.com/share/<id>`) is read the same way, no login needed. Never open the link in a browser tab by hand. Sending new questions to that chat, or passing its content to anyone, needs its own word from the owner.
- **Defaults come from `preferences.json`** in `<config>/mcpsilo/chats/`: the installed defaults are a regular chat (mode `Чат`, "Chat"), the latest main ChatGPT model on effort `Высокий` ("High"), Claude Opus on `High`, DeepSeek on `Глубокое мышление` ("Deep thinking"); ChatGPT never picks `Instant` or `Pro` and skips the smaller and special models. Another mode, model or effort only on the owner's word, per request with `--mode`, `--model`, `--effort`, or by editing that file.
- **A test of the tool takes the cheapest model:** a question sent only to check how mcpsilo Chats or mcpsilo Browser works (sending, collecting, tabs, requests) never uses the default top model (Opus, Fable, the latest main ChatGPT model) and its high effort. Name the cheapest model and the lowest effort the service offers on the command: `--model claude=Haiku --effort claude=Low`, the lightest ChatGPT model and its lowest effort, DeepSeek without deep thinking. The defaults stay for real questions.
- **Check the answer header of your own question:** effort `-` or an `instant` model in the saved answer file means the setting was not applied; ask again in the same chat only when the question is your own and the owner authorised it, within its earlier limits (no paid mode or other model on your own). Never in a chat the owner gave by a link, and never on the read-only route (`collect --url`): that permission is only to read. Name the model that answered when bringing the answer.
- **The owner asks about the answer:** one fresh `collect --task <task> --for 1` now, then answer by its result. It is not instant: the first visit waits until 90 seconds have passed since the send, so it may take that long. Report the result as it is: the answer, still writing, cancelled, or the state is unknown.
- **An answer that breaks off** is our capture: `collect` once more, never ask the other side to resend.
- **The prompt stays on this machine in two places.** The round folder (`--out`, or the task folder when `--out` is omitted) holds `prompt.md`, and the tool's task store `<data>/integration-web-chats/tasks/<task>/task.json` keeps the text of every prompt of the task. A prompt with a project key is a secret in both: keep them out of anything committed, shared or sent, and do not copy the prompt into a report; report only the paths. Whether the access of those files is private on this machine, and removal of old tasks, were not checked.
- **Answers are files.** Save the result in the folder the owner or the task named (`--out`); when you take files or images, name their folders (`--files`, `--images`). For research or any answer with sources, open the sources and take what is valuable in them before reporting.
- **In parallel:** different services and up to three chats of one service, each its own task; one chat, one turn at a time.
- **Size:** the tool does not check it. A long text is turned by the service into one attachment (the output says so); as a guide, keep attachments to about 300 KB of text per question and the first message of a new ChatGPT chat under 95 000 characters. Not checked by the tool.
- **A set of frames** (images from a brief): `python3 <data>/mcpsilo/chats/frames.py <brief.md> --group "<number or part of the title>" [--only <n>] [--limit <n>] [--wait <minutes>]` generates the frames of one group one by one in one ChatGPT chat and saves each beside the brief. The brief is a Markdown file: a header between the first two `---` lines (lines `set`, `kind`, `niche`, `tags` are not sent), then `# Group <title>` with the group's text (service lines `group`, `name`, `order`, `group_order`, `target_count`, `target_frames`, `references`, `attach_references`, `sequence`, `allowed_changes_later` are not sent; `references: a.png, b.png` attaches those files to the first message), then one `## <file name> - <aspect ratio>` section per frame with the frame text. Do not put `frames.py` on a batch loop: one frame at a time while the owner reviews.

## Commands are not browser visits

The `webchat.py` commands are not trips to the browser: you give a command and its extension works in the browser. Their number does not count toward the browser visits of [mcpsilo Browser](../browser-agent/usage.md) and is neither counted nor announced to the owner. There is no ceiling on distinct questions or review subjects; a chat takes about 10 rounds and then a new chat opens with a digest. The two-pass limit for the same review subject ([writing a question](prompts/writing.md)) still applies across chats.
