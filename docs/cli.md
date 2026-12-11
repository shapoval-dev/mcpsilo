# CLI and configuration

[Back to MCP Silo](../README.md)

## Requirements and installation

Linux with systemd, a working systemd user session, rootless Podman, cgroups v2, and uv. The installed CLI requires Python 3.14 or newer. Run as an ordinary user.

```sh
uv tool install --python 3.14 'git+https://github.com/shapoval-dev/mcpsilo.git#subdirectory=services/host'
mcpsilo install
```

The installer checks the machine, downloads gVisor, builds images, enables a systemd user service and reconciles configured projects. If enabling lingering is denied, an administrator must enable it for your user.

## Project commands

Run project-specific commands from the project root.

| Command | Behavior |
|---|---|
| `mcpsilo up` | Register the current folder if needed and start its sandbox |
| `mcpsilo up --image alpine` | Select Alpine instead of the default Ubuntu image |
| `mcpsilo up --include src` | Mount only selected existing project directories |
| `mcpsilo up --exclude .env` | Mask an existing project file or directory |
| `mcpsilo up --mount ~/.claude/skills:/root/.claude/skills` | Expose an additional host file or directory read-only |
| `mcpsilo up --mount ~/.claude/rules:/root/.claude/rules:rw` | Expose it writable: the agent can change or delete the host files |
| `mcpsilo up --browser-origin https://example.com` | Allow the project's agent to open this exact origin in the owner's Chrome (mcpsilo Browser); repeatable; replaces the stored list |
| `mcpsilo up --no-browser` | Remove every browser permission of this project |
| `mcpsilo down` | Stop the sandbox while retaining its configuration and installed packages |
| `mcpsilo login` | Open a shell in the running sandbox |
| `mcpsilo ls` | List projects, their running state, image, host path and access key (a secret) |
| `mcpsilo prompt [NAME]` | Print a ready text for an agent: `@mcpsilo`, project name, folder, access key, the rule to pass the key in every call, and an empty `Task:` line to fill in. Without `NAME` it uses the project of the current folder; with `NAME` it works from anywhere |
| `mcpsilo completion [--shell bash\|zsh\|fish]` | Print shell code for Tab completion of commands and project names; `mcpsilo install` already enables it for bash through `~/.local/share/bash-completion/completions/mcpsilo` (new shells pick it up); for zsh or fish add `eval "$(mcpsilo completion --shell zsh)"` to the shell's startup file |
| `mcpsilo reconcile` | Bring running containers into alignment with configuration |
| `mcpsilo browser-reload` | Reload the mcpsilo Browser extension after its files changed |
| `mcpsilo log on\|off\|status` | Turn the log of MCP tool calls on or off, or show its state and file |

The generated project name includes a short hash of the absolute project path, so same-named folders can be distinguished. Nested or overlapping project roots are rejected.

## Mount options

- By default, the whole project root is mounted read-write at `/workspace`.
- `--include` and `--exclude` are mutually exclusive and repeatable. Included paths must be existing directories. Paths must be relative, inside the project and without symbolic links in the selected path.
- Excluded directories are covered by read-only empty tmpfs mounts; excluded files by a read-only empty file.
- `--mount HOST_PATH:SANDBOX_PATH` is repeatable and read-only; add `:rw` (`HOST_PATH:SANDBOX_PATH:rw`) to make that mount writable. A writable mount lets the agent change or delete the host files, including rules and tools it is expected to follow. The target must be absolute and cannot overlap `/workspace`, `/opt/mcpsilo`, `/proc`, `/sys` or `/dev`. Source paths cannot overlap MCP Silo's own configuration and state directories.
- The host path may be outside the project. Do not mount an entire credentials directory merely to share a few instructions; for example, `~/.claude` can contain `.credentials.json`.
- Options not supplied on a subsequent `up` retain their existing values; supplying mount options replaces the stored mount list. Changing include/exclude selects that mode and clears the other one.
- Changing image or mount specifications recreates the sandbox, losing its container-local installed packages. Host project files remain.

Commands run as root inside the sandbox, with home at `/root`.

## Browser origins

`--browser-origin ORIGIN` and `--no-browser` set which pages the project's agent may open through mcpsilo Browser ([usage](browser-agent/usage.md)). They are mutually exclusive.

- `--browser-origin` is repeatable and **replaces** the stored list: to add an origin, pass the existing ones again together with the new one. Without either option the stored list is kept.
- `--no-browser` empties the list: the project has no browser access (its calls answer "Browser access is not configured for this project").
- An origin is an exact HTTP or HTTPS origin, optionally followed by `/*`: no path, query, fragment or credentials. It is lowercased, a default port is dropped and duplicates are merged, so `https://Example.com:443/*` is stored as `https://example.com`. Anything else is refused with `Expected an exact HTTP(S) origin, optionally followed by /*`.
- A narrowed list takes effect at once, and a stopped project has no browser access.
- The stored list is `browser_origins` of the project in `config.toml`.

## Client tokens

```sh
mcpsilo token add claude
mcpsilo token ls
mcpsilo token rotate claude
mcpsilo token rm claude
```

Token names identify clients in the edge log. Rotation invalidates the previous token immediately; removal revokes it. Token listing prints token values, so do not share its output.

## Call log

```sh
mcpsilo log on
mcpsilo log status
mcpsilo log off
```

While the log is on, the gateway appends one JSON line per MCP tool call to `~/.local/state/mcpsilo/calls/calls.jsonl`: time, client, tool, arguments, the full result or the error text, and duration. The access key and every field named like a secret (token, password, cookie, key and the like) are written as `***` at any depth of the arguments and the result, whatever their type; values typed into a browser page (`value`, `text`, `prompt`) are written as their length; addresses lose their query and user part, and `name=value` pairs with a secret name are hidden in any text. Commands and their output are written as they are. The switch takes effect on the next call, without a restart. Results include command output, which may contain project secrets, so keep the file on this machine. The file is never rotated or removed by mcpsilo; delete it yourself when it is no longer needed.

## Configuration and state

| Path | Purpose |
|---|---|
| `~/.config/mcpsilo/config.toml` | Project configuration |
| `~/.config/mcpsilo/access.toml` | Optional Cloudflare Access trust configuration |
| `~/.local/state/mcpsilo/` | Local state |

See [connecting clients](clients.md) for OAuth and endpoint configuration.
