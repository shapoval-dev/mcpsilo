# Running mcpsilo for the owner

[Back to MCP Silo](../README.md)

The owner says which folder an agent may work in and which directories it sees; you start the sandbox with `mcpsilo` and report what is up. The agent then runs shell commands there over MCP and does not see the rest of the machine, the home network or other projects. Behaviour below is what the installed `mcpsilo` does.

## Flow

| No. | Stage | Input | What to do | Done when | Who decides |
|---|---|---|---|---|---|
| 1 | Machine ready | `command -v mcpsilo` | if missing: name the missing installation and stop; installing it (`uv tool install <mcpsilo repository>/services/host`, then `mcpsilo install`) is a separate mode, only when the owner asked for the installation or allowed it | `mcpsilo ls` runs without an error | executor |
| 2 | Folder and directories | the owner's words | absolute folder path; the directories to show (`--include`) or to hide (`--exclude`); extra host folders (read-only unless `:rw`) and where they appear (`--mount`, see "Agent rules and other host folders"); image `ubuntu` (default) or `alpine` | all are named; unclear folder - one question | owner |
| 3 | Start | stage 2 | `cd <folder> && mcpsilo up [--image ...] [--include <dir> ...] [--exclude <path> ...] [--mount <host>:<sandbox> ...] [--browser-origin <origin> ...]` | the line for the project says `running` | executor |
| 4 | Report | `mcpsilo ls`, `mcpsilo prompt` | project name (folder name plus hash, for example `api-6f2d92b0`), image, what is visible, MCP address; only the project in question, never the whole `mcpsilo ls` output (it lists every project with its key). For an agent that must work in the project, when the owner named that handover: the text of `mcpsilo prompt` run in the project folder, which carries the project name, host folder and the project key | the owner has the project name, and the agent text with the key when an agent is to work in it | executor |
| 5 | Stop | "stop", "turn off" | `cd <folder> && mcpsilo down` | the line says `off` | owner's word |

## Commands

All commands act on the current folder; run them from the project folder, never from `~` (the home folder contains mcpsilo's own config and is refused). Full option list: [cli.md](cli.md).

- `mcpsilo up` - add the folder to `~/.config/mcpsilo/config.toml` if new and start its sandbox. Options change the stored settings; without options the stored ones are kept.
  - `--include <dir>` (repeatable) - mount only these folders; nothing else of the project exists inside.
  - `--exclude <path>` (repeatable) - mount the whole folder, these paths appear empty and read-only (secrets, `.env`).
  - include and exclude are exclusive; a new list replaces the old one, it does not add to it.
  - `--mount <host path>:<sandbox path>` (repeatable) - a host folder or file outside the project at a fixed absolute path, read-only unless it ends with `:rw`; a new list replaces the old one. Refused: mcpsilo's own config and state, targets in `/workspace`, `/opt/mcpsilo`, `/proc`, `/sys`, `/dev`, `/`.
  - `--browser-origin <origin>` and `--no-browser` - see "Browser work from a host session" and [cli.md](cli.md#browser-origins).
  - `--image ubuntu|alpine`.
- `mcpsilo down` - stop the sandbox; it stays in the config, files and installed packages are kept.
- `mcpsilo ls` - all projects: name, `running` / `off`, image, folder, key, error if any. It shows the key of every project: copy into a report or a prompt only the line of the project in question, and its key only when its handover is the owner's word; never the whole output.
- `mcpsilo prompt [NAME]` - the ready text for an agent: project, folder, key, the order to pass the key, an empty `Task:` line.
- `mcpsilo login` - interactive shell in the sandbox; needs a terminal, so give it to the owner as `! cd <folder> && mcpsilo login`.
- `mcpsilo reconcile` - bring containers in line with the config; the boot service runs the same.
- `mcpsilo token add|ls|rotate|rm <name>` - client tokens.

## Agent rules and other host folders

An agent follows rules and skills that live in files; to give it some, mount the host folder that holds them into the sandbox home, which is `/root` (commands run as root), for example `--mount <host folder>:/root/.claude/rules`. The choice of what to mount and whether it may change is the owner's:

- A mount is read-only by default. A `:rw` mount lets the agent change or delete the host files, including the rules it is expected to follow; use it only when the owner asks for it, and say so in the report.
- Mount the narrowest folder that holds the rules, skills or tools, not a folder with credentials, keys or sessions.
- A host folder that is deleted and recreated while the sandbox runs can show up empty inside it. Restart the sandbox with `mcpsilo down` and `mcpsilo up`; if the folder is still empty, report it.
- The owner's default list of mounts, if there is one, is the owner's configuration of this installation, not a rule of mcpsilo; take it from the owner.

## What survives and what is lost

- `down` and `up`, reboot - nothing is lost: files live in the folder on the host, installed packages stay in the stopped container.
- A changed image, directory list or mount list recreates the container: packages installed inside are lost, files in the folder are not. Say so to the owner before such an `up`.
- Paths in include and exclude are relative to the folder, must exist and contain no symlinks; a folder inside another project, or a project containing mcpsilo's own folders, is refused - pass the error to the owner, do not work around it.

## Connecting clients

Paths under `~/.config` and `~/.local` in this file are the defaults: with `XDG_CONFIG_HOME`, `XDG_DATA_HOME` or `XDG_STATE_HOME` set, mcpsilo uses those folders instead.

- MCP address on the machine: `http://127.0.0.1:8100/mcp`. The tools are `list_projects`, `read_file`, `write_file`, `edit_file`, `run_command`, `chrome_list_tools` and `chrome_call_tool`; arguments and results are in [clients.md](clients.md#mcp-tools). On connect the gateway sends `instructions`: call `list_projects` first, before any work on the project read `/root/.claude/CLAUDE.md` and every other `CLAUDE.md` among the visible paths, then list each visible path two levels deep and read `/root/.claude/rules` if present; the agent may install any packages it needs (rules first, skills second), tools without keys may fail.
- **Three different things, not to be mixed:**
  - the **project name** identifies the project (`mcpsilo ls`);
  - the **project key** (`access_key`) opens exactly that project in every tool call; it is shown by `mcpsilo ls` and `mcpsilo prompt`, treat it as a secret, hand it only to the recipient the owner named;
  - the **client token** lets one MCP client reach the gateway (`mcpsilo token add <client>` prints `<client>-<random>`, sent as `Authorization: Bearer <token>`); it does not open a project by itself, and tokens are not project-specific.
- **Giving access to a project** is its own step: start the project, run `mcpsilo prompt` in its folder and give that text to the permitted recipient. Starting a sandbox, handing out the key and issuing a client token are three separate actions; do only the ones the owner named. Adding a server to a client's config (`claude mcp add ...`) changes persistent configuration - only on the owner's word.
- **Revoking.** A client's connection: `mcpsilo token rotate <client>` (new token, the old one stops at once) or `rm`; no restart needed. This does not change any project key. No mcpsilo command rotates a project key; to stop every holder of a key at once, stop that project with `mcpsilo down` (calls to a stopped project are refused). Changing the key itself means editing the owner's config: ask the owner.
- Web clients (ChatGPT, claude.ai) cannot send a header: they come through the public address behind Cloudflare Access with Managed OAuth and are logged as `access:<email>`. The public address and tunnel are the owner's, outside mcpsilo - ask for them; the Access application to trust - `~/.config/mcpsilo/access.toml`, then `mcpsilo reconcile`. Details: [clients.md](clients.md).
- claude.ai connector settings are closed to the browser extension: give the owner the steps (custom connector, the public address, sign in now, register automatically).
- A client fails OAuth registration - its redirect URI is missing from the Access application's Managed OAuth "Allowed redirect URIs" (`https://chatgpt.com/*`, `https://claude.ai/*`); changing it is a security setting - only on the owner's word.

## Browser work from a host session

mcpsilo Browser is used through the project's MCP tools `chrome_list_tools` and `chrome_call_tool`. A session on the host that has no such tools does this:

1. Check that the project is `running` (`mcpsilo ls`). If it is `off`, start it only on the owner's word.
2. Check that the page's origin is allowed. The allowed list is `browser_origins` of the project in `~/.config/mcpsilo/config.toml`. A project without origins refuses browser calls ("Browser access is not configured for this project").
3. To allow an origin, ask the owner to name it, then `cd <folder> && mcpsilo up --browser-origin <origin>`. The option **replaces** the whole list, so repeat every origin that must stay; `--no-browser` removes all of them. Never widen the list on your own.
4. The session needs an MCP connection to the gateway (a client token; connecting a client is the owner's step) and the project key (`mcpsilo prompt`). Without them name what is missing and stop.
5. Check that the tools `chrome_list_tools` and `chrome_call_tool` are really available in the current session after the connection. A host session cannot add tools to itself: if they are not there, say so and continue in a session that is connected, as the owner decides; do not replace mcpsilo Browser by another extension.
6. Then, unless this session has already done it for this project, call `list_projects(access_key)` and read the files its instructions name ([clients.md](clients.md#mcp-tools)); this once per session, not before every click.
7. Then `chrome_list_tools(project, access_key)` and `chrome_call_tool(project, access_key, tool, arguments)` as in [mcpsilo Browser: usage](browser-agent/usage.md): open the page with `new_page`, work from `take_snapshot` uids, check the real result, close only your own tabs.

The extension itself is installed once by the owner on the host (`python3 extensions/browser/install.py`, then Load unpacked of the installed copy (`~/.local/share/mcpsilo/browser/extension` by default) in `chrome://extensions`, never the checkout folder, and turn it on in its popup); after changing its files, run the installer again and then `mcpsilo browser-reload`. Never from a sandbox.

## Diagnosis

- Who called and with what result: `podman logs mcpsilo-edge` (`request from <client>`, `rejected request without a known token`); with `mcpsilo log on` also every tool call, see [cli.md](cli.md#call-log).
- 401 on the machine address - no token issued or wrong token: `mcpsilo token ls`.
- The agent gets "project ... is down" - `mcpsilo up` in that folder; "unknown project" - the agent should call `list_projects` for the exact name; "access denied" - the key does not match the project.
- After updating mcpsilo: `uv tool install --reinstall <mcpsilo repository>/services/host && mcpsilo install`; edge is recreated, sandboxes keep their packages. Installing, reinstalling and updating mcpsilo are done only with the owner's permission.
- `down` and `up` of a project to diagnose it interrupt whatever runs in it (other agents, long commands): only with the owner's permission for that project. Diagnosis by reading (`ls`, logs, `token ls`) needs none.
- mcpsilo touches only containers and networks labelled `io.mcpsilo`; never stop or remove its containers with plain `podman` instead of `mcpsilo down`.
