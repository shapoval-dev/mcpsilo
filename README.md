# mcpsilo

One MCP entry point for AI agents, and an isolated sandbox per project folder. Each folder you add gets its own rootless Podman container under gVisor: the agent runs shell commands there, sees the project as `/workspace`, and does not see the rest of the machine, the home network or other projects. Internet access goes through a proxy that allows only ports 80 and 443 and no private addresses.

## Requirements

Linux with systemd, rootless Podman, cgroups v2 and [uv](https://docs.astral.sh/uv/). No root needed.

## Install

```sh
uv tool install "git+<repository URL>#subdirectory=services/host"
mcpsilo install
```

`mcpsilo install` checks the machine, downloads gVisor, builds the images, and enables a systemd user service that starts the projects that are on at boot, without a login.

## Use

In a project folder:

```sh
mcpsilo up                       # add this folder and start its sandbox (Ubuntu by default)
mcpsilo up --image alpine        # change the image; the sandbox is recreated
mcpsilo up --exclude .env        # hide paths (repeatable), or --include src to mount only some folders
mcpsilo up --mount ~/.claude/skills:/root/.claude/skills   # show a host folder read-only at a fixed sandbox path (repeatable)
mcpsilo down                     # stop the sandbox; installed packages are kept
mcpsilo login                    # shell inside the sandbox
mcpsilo ls                       # all projects and their state
```

`--mount` is always read-only. The host path may be outside the project, but not mcpsilo's own config or state; the sandbox path must be absolute and outside `/workspace`. Commands run as root, so the sandbox home is `/root`. Mount only the folders an agent needs: `~/.claude` as a whole holds `.credentials.json`.

Connect any MCP client to `http://127.0.0.1:8100/mcp` with the header `Authorization: Bearer <token>`. Each client gets its own token, so you can tell clients apart in the edge log and cut one off without touching the others:

```sh
mcpsilo token add claude         # issue a token for a client; it starts with the name, claude-...
mcpsilo token ls                 # tokens and who they belong to
mcpsilo token rotate claude      # new token for the same client; the old one stops working at once
mcpsilo token rm claude          # revoke the client's access
```

Web clients such as ChatGPT and claude.ai cannot send a header; they sign in with OAuth. Put the port behind Cloudflare Access with Managed OAuth (allow each client's redirect URI, for example `https://chatgpt.com/*` and `https://claude.ai/*`), and tell mcpsilo which Access application to trust in `~/.config/mcpsilo/access.toml`:

```toml
[cloudflare]
team_domain = "https://<team>.cloudflareaccess.com"
audience = "<application AUD tag>"
```

Run `mcpsilo reconcile` after changing it. Requests that come through Access are logged as `access:<email>`.

On connect the server sends instructions: call `list_projects` first, and if the sandbox has `/root/.claude/rules`, read them before work, then use `/root/.claude/skills` and `/root/.claude/tools`. The tools are `list_projects` and `run_command(project, command, cwd, timeout_seconds)`. Publishing the port beyond this machine (tunnel, VPN) is up to you.

Configuration lives in `~/.config/mcpsilo/config.toml`, state in `~/.local/state/mcpsilo/`.
