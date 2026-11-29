# Connecting MCP clients

[Back to MCP Silo](../README.md)

## Local clients

Create a separate token for each client:

```sh
mcpsilo token add claude
```

Configure the client's HTTP MCP connection with:

- URL: `http://127.0.0.1:8100/mcp`
- Header: `Authorization: Bearer <token>`

Tokens can be rotated and revoked with the [CLI](cli.md#client-tokens). The endpoint binds to loopback and is not directly available from another machine.

## Web clients and remote access

For clients such as ChatGPT and claude.ai that require OAuth rather than a custom bearer header, expose the endpoint through an authenticated HTTPS service. MCP Silo supports Cloudflare Access with Managed OAuth. Configure the Access application with the client's required redirect URIs (the existing setup examples are `https://chatgpt.com/*` and `https://claude.ai/*`; prefer the exact callback where supported).

Create `~/.config/mcpsilo/access.toml`:

```toml
[cloudflare]
team_domain = "https://<team>.cloudflareaccess.com"
audience = "<application AUD tag>"
```

Then apply the configuration:

```sh
mcpsilo reconcile
```

Requests authenticated via Access are logged as `access:<email>`. Setting up the public HTTPS URL, tunnel or VPN is the operator's responsibility. Do not expose the local endpoint without authentication. Client setup screens and OAuth requirements vary; no claim is made that every client has been tested.

## MCP tools

The server exposes two tools:

| Tool | Arguments | Result |
|---|---|---|
| `list_projects` | `access_key` | The project this access key opens: name, folder path, image, running state and visible paths |
| `run_command` | `project`, `access_key`, `command`, optional `cwd` (default `/workspace`), optional `timeout_seconds` (default 300) | Exit code, stdout, stderr and timeout status |

On connection the server supplies instructions: call `list_projects` with the project access key (`access_key`) first, read visible project and shared `CLAUDE.md` guidance, then inspect visible paths and mounted rules or skills where present. Use the exact project name returned by the tool and the same key in every call; a missing or wrong key is refused. A stopped project must be started by its owner with `mcpsilo up`. When the owner asks for a prompt for a future agent, the instructions require a complete text with the project name, host folder, the actual key, the rule to pass it in every call, the files to read first and the concrete task, never a placeholder for the key.

All authenticated clients share the registered project set; tokens are not project-specific access controls.
