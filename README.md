<p align="center">
  <img src="media/brand/banner.svg" alt="MCP Silo - One MCP endpoint. Isolated projects." width="960">
</p>

<h1 align="center">MCP Silo</h1>

<p align="center"><strong>One MCP endpoint. Isolated projects.</strong></p>
<p align="center">Give AI agents access to your projects, not your entire machine.</p>

<p align="center">
  <img src="https://img.shields.io/badge/Linux-systemd-0d9488?style=flat-square" alt="Linux and systemd">
  <img src="https://img.shields.io/badge/Python-3.14%2B-3776AB?style=flat-square" alt="Python 3.14+">
  <img src="https://img.shields.io/badge/Podman-rootless-0d9488?style=flat-square" alt="Rootless Podman">
  <img src="https://img.shields.io/badge/Runtime-gVisor-0d9488?style=flat-square" alt="gVisor">
  <img src="https://img.shields.io/badge/Status-early_development-64748b?style=flat-square" alt="Early development">
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> · <a href="#how-it-works">Architecture</a> · <a href="#3-connect-an-mcp-client">Connect a client</a> · <a href="#security-model">Security</a> · <a href="#documentation">Documentation</a>
</p>

## Why MCP Silo?

AI agents need a shell to inspect code, edit files and run development tools. Giving them a shell on your workstation can expose unrelated projects, credentials and your local network.

MCP Silo gives each project folder its own Linux sandbox and exposes them through one Model Context Protocol (MCP) server. You decide which folders are visible. The agent works with your real project files at `/workspace`, while its tools and installed packages live in a separate environment.

<p align="center"><img src="media/brand/architecture.svg" width="900" alt="MCP clients connect to the gateway, which routes commands to separate gVisor project sandboxes. An HTTP proxy controls internet egress."></p>

## Features

| Capability | What you get |
|---|---|
| **One MCP endpoint** | Connect once and discover registered projects through two MCP tools. |
| **Per-project sandboxes** | A separate rootless Podman container under gVisor for each project, with Ubuntu or Alpine. |
| **Live project files** | Changes inside mounted project paths appear on the host immediately, and vice versa. |
| **Selective file access** | Mount only selected directories, hide specific paths, or expose additional host files and folders, read-only by default and writable with `:rw`. |
| **Restricted network** | Per-project internal networks and HTTP/HTTPS proxy egress restricted to ports 80 and 443, with private destinations blocked. |
| **Persistent environment** | Installed packages survive normal stop/start cycles. Changing the sandbox specification can recreate the container. |
| **Client credentials** | Issue, rotate and revoke individual bearer tokens; optionally use Cloudflare Access for remote OAuth clients. |
| **Resource limits** | Each sandbox runs in a systemd scope with a 2 GiB memory limit, no swap, CPU quota of 200% and a 512-task limit. |

## Quick start

### 1. Install

On Linux, with a working rootless Podman setup, systemd user session, cgroups v2 and [uv](https://docs.astral.sh/uv/):

```sh
uv tool install --python 3.14 'git+https://github.com/shapoval-dev/mcpsilo.git#subdirectory=services/host'
mcpsilo install
```

The installer downloads gVisor, builds the container images and enables a systemd user service. Run it as an ordinary user, not root. Enabling lingering may require administrator approval on some systems.

### 2. Add a project

```sh
cd ~/projects/my-project
mcpsilo up
mcpsilo ls
```

The default image is Ubuntu. The project is mounted at `/workspace`. Use `mcpsilo login` for a shell in its sandbox, or `mcpsilo down` to stop it.

<p align="center"><img src="media/brand/terminal.svg" width="760" alt="Illustrative terminal output: mcpsilo up and mcpsilo ls show a running project sandbox"></p>

### 3. Connect an MCP client

```sh
mcpsilo token add my-agent
```

| Client setting | Value |
|---|---|
| Transport | HTTP MCP |
| Endpoint | `http://127.0.0.1:8100/mcp` |
| Header | `Authorization: Bearer <token>` |

The local endpoint is bound to loopback. For web clients such as ChatGPT and claude.ai, a remote HTTPS endpoint and OAuth configuration are needed. See [connecting clients](docs/clients.md) for the Cloudflare Access setup.

## How it works

The host CLI creates and reconciles project containers. A shared edge container runs the MCP gateway and an HTTP proxy. Each project has an internal network and its own command executor. The gateway selects the requested project and forwards the command to that executor.

| MCP tool | Purpose |
|---|---|
| `list_projects(access_key)` | Return the project this access key opens: name, host path, image, running state and visible sandbox paths. |
| `run_command(project, access_key, command, cwd, timeout_seconds)` | Run a shell command in a running project's sandbox and return its result. |

Commands run as root **inside the sandbox**, not as host root. The default working directory is `/workspace`.

## Control what agents can see

```sh
# Hide an existing sensitive path
mcpsilo up --exclude .env

# Or expose only selected project directories
mcpsilo up --include src --include docs

# Add a host directory as a read-only sandbox mount
mcpsilo up --mount ~/.claude/skills:/root/.claude/skills
```

Use either inclusion or exclusion, not both. Mount options are stored in the project configuration; changing them may recreate the sandbox. See the [CLI reference](docs/cli.md) before changing an existing project's mounts.

## Security model

MCP Silo is designed to limit the scope of an agent's shell access. It is not a guarantee against every container escape, software vulnerability or data leak.

- By default, the mounted project is writable. An agent can modify or delete visible project files.
- Excluded paths are masked in the sandbox; extra host mounts are read-only unless you add `:rw`, and their contents are visible; a writable mount lets the agent change the host files.
- Each project has its own access key (shown by `mcpsilo ls`). Give an agent only the key of the project it may use: tool calls without the matching key are refused. A client token still gates the endpoint itself, and the key is not a defence against a client that has the token and learns the key.
- The network proxy permits public HTTP/HTTPS destinations, so visible data can still be sent over the internet.
- Use narrow mounts, protect credentials and keep backups. Do not expose the MCP endpoint publicly without authentication.

Read the [security and architecture guide](docs/security.md) for trust boundaries and limitations.

## Documentation

| Guide | Contents |
|---|---|
| [CLI and configuration](docs/cli.md) | Commands, project lifecycle, mount rules, tokens and configuration paths |
| [Connecting MCP clients](docs/clients.md) | Local bearer tokens, remote OAuth and MCP tools |
| [Security and architecture](docs/security.md) | Isolation model, network, limits and what is not protected |

MCP Silo is in early development. A license has not yet been declared in the repository.
