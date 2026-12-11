# MCP Silo

<p align="center"><img src="media/brand/banner.svg" width="960" alt="One MCP endpoint. Isolated projects. Give AI agents access to your projects, not your entire machine."></p>

<p align="center">
  <img src="https://img.shields.io/badge/Linux-systemd-0d9488?style=flat-square" alt="Linux and systemd">
  <img src="https://img.shields.io/badge/Python-3.14%2B-3776AB?style=flat-square" alt="Python 3.14+">
  <img src="https://img.shields.io/badge/Podman-rootless-0d9488?style=flat-square" alt="Rootless Podman">
  <img src="https://img.shields.io/badge/Runtime-gVisor-0d9488?style=flat-square" alt="gVisor">
  <img src="https://img.shields.io/badge/Status-early_development-64748b?style=flat-square" alt="Early development">
</p>

<p align="center"><a href="#quick-start">Quick start</a> | <a href="#how-it-works">Architecture</a> | <a href="#3-connect-an-mcp-client">Connect a client</a> | <a href="#browser-extensions">Browser extensions</a> | <a href="#security-model">Security</a> | <a href="#documentation">Documentation</a></p>

**MCP Silo gives AI agents a separate Linux sandbox for each project, through one Model Context Protocol (MCP) server.** Agents work with live project files at `/workspace`, using tools and packages installed in their own environment.

## Why MCP Silo?

A shell on your workstation can expose unrelated projects, credentials and your local network. MCP Silo lets you decide which project files and folders an agent can access instead.

| Project isolation | Live files | Controlled access |
| --- | --- | --- |
| Separate rootless Podman containers under gVisor, with Ubuntu or Alpine. | Edits in mounted paths appear on the host immediately, and vice versa. | One MCP endpoint, individual project keys, selective mounts and restricted network egress. |

## Quick start

### 1. Install

**Requirements:** Linux, rootless Podman, a systemd user session, cgroups v2 and [uv](https://docs.astral.sh/uv/).

```sh
uv tool install --python 3.14 'git+https://github.com/shapoval-dev/mcpsilo.git#subdirectory=services/host'
mcpsilo install
```

Run as an ordinary user, not root. The installer downloads gVisor, builds the container images and enables a systemd user service. Enabling lingering may require administrator approval.

### 2. Add a project

```sh
cd ~/projects/my-project
mcpsilo up
mcpsilo ls
```

The default image is Ubuntu; the project is mounted at `/workspace`. Use `mcpsilo login` for a shell in the sandbox or `mcpsilo down` to stop it. The project access key is shown by `mcpsilo ls`.

### 3. Connect an MCP client

```sh
mcpsilo token add my-agent
```

| Local HTTP MCP | Configuration |
| --- | --- |
| Endpoint | `http://127.0.0.1:8100/mcp` |
| Header | `Authorization: Bearer <token>` |
| Project access | Pass the project's access key in every tool call. |

The local endpoint binds to loopback. For web clients such as ChatGPT and claude.ai, configure an authenticated remote HTTPS endpoint and OAuth. See [connecting clients](docs/clients.md) for Cloudflare Access and token management. Using Claude Code in auto mode to hand a project to ChatGPT? Allow the project key once, as [connecting clients](docs/clients.md#claude-code-auto-mode-handing-a-project-key-to-a-web-chat) shows, or the auto mode classifier blocks the send.

## How it works

<p align="center"><img src="media/brand/architecture-readme.svg" width="960" alt="MCP clients connect to a shared edge. The gateway routes calls to isolated gVisor project sandboxes; the proxy permits public HTTP and HTTPS."></p>

The host CLI creates and reconciles project containers. The shared edge runs the MCP gateway and HTTP proxy. Each project has its own internal network and command executor.

- `list_projects` - discover only the project opened by the access key; every call takes that key ([arguments](docs/clients.md#mcp-tools)).
- `read_file`, `write_file`, `edit_file` - work with visible project files.
- `run_command` - execute shell commands as root inside the sandbox, not as host root. Default directory: `/workspace`.
- `chrome_list_tools`, `chrome_call_tool` - use the optional mcpsilo Browser extension.

## Control what agents can see

| Goal | Example |
| --- | --- |
| Hide a path | `mcpsilo up --exclude .env` |
| Expose selected directories only | `mcpsilo up --include src --include docs` |
| Add a read-only host folder | `mcpsilo up --mount ~/agent-rules:/root/.claude/rules` |

Use either include or exclude, not both. Extra host files and folders are read-only unless you add `:rw`. Mount settings persist in project configuration; changes may recreate the sandbox. See the [CLI reference](docs/cli.md) before changing existing mounts.

## Browser extensions

<p align="center"><img src="media/brand/browser-extensions.svg" width="960" alt="mcpsilo Browser interacts with pages in allowed project tabs. mcpsilo Chats asks other AI models and collects answers as files."></p>

Both extensions are optional and live in `browser/`. From a checkout on the host, install and load them unpacked in `chrome://extensions`; allow a site with `mcpsilo up --browser-origin https://example.com`.

| Extension | What it does | Install |
| --- | --- | --- |
| **mcpsilo Browser** | Click, type and read pages with real input in the agent's own tabs, on allowed origins only. | `uv run python extensions/browser/install.py` |
| **mcpsilo Chats** | Send questions to ChatGPT, Claude or DeepSeek in your signed-in browser and collect answers as files. | `python3 extensions/chats/install.py` |

## Security model

MCP Silo limits the scope of shell access. It is not a guarantee against every container escape, software vulnerability or data leak.

| Boundary | What it means |
| --- | --- |
| Project files | Writable by default. Agents can modify or delete visible files. |
| Extra host mounts | Read-only by default, but contents are visible. `:rw` allows host file changes. Excluded paths are masked. |
| Authentication | Client tokens (or authenticated Cloudflare Access) gate the endpoint; project keys open individual projects. No per-client project ACL beyond the key. |
| Network | Public HTTP/HTTPS on ports 80 and 443 through the proxy; private destinations are blocked. Visible data can still be sent to public services. |

Give agents only the keys and files they need. Protect credentials, keep backups and never expose the MCP endpoint without authentication. Read the [security guide](docs/security.md) for trust boundaries and limitations.

## Documentation

Agents start at [AGENT.md](AGENT.md): it routes every agent task to the relevant documentation.

| Guide | Contents |
| --- | --- |
| [CLI and configuration](docs/cli.md) | Commands, project lifecycle, mounts, tokens and configuration paths |
| [Connecting MCP clients](docs/clients.md) | Local bearer tokens, remote OAuth and MCP tools |
| [Security and architecture](docs/security.md) | Isolation, network and trust boundaries |
| [Running sandboxes](docs/assistant-guide.md) | Start, stop, connect, report and diagnose sandboxes |
| [mcpsilo Browser](docs/browser-agent/usage.md) | Agent work in its own Chrome tabs |
| [mcpsilo Chats](docs/browser-chats/usage.md) | Asking ChatGPT, Claude and DeepSeek: commands and outcomes |

**Status:** MCP Silo is in early development. A license has not yet been declared in the repository.
