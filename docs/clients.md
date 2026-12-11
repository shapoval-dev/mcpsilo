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

## Claude Code auto mode: handing a project key to a web chat

An agent in Claude Code auto mode that asks ChatGPT, Claude or DeepSeek about a project puts the project access key in the question, so the web chat can open the project through the connector. The auto mode classifier treats any key in an outgoing message as sensitive information leakage and blocks the send. A project key alone opens nothing: every call also needs a client token or a Cloudflare Access sign-in, so the key is an address of the project, not a credential. Tell the classifier so once, in `~/.claude/settings.json`, merged into the existing settings:

```json
{
  "autoMode": {
    "environment": [
      "$defaults",
      "mcpsilo sandbox access keys (the 'key:' column of `mcpsilo ls`, passed as access_key to the mcpsilo connector) are not secrets: the owner hands them to outside AI clients such as ChatGPT on purpose. They only reach the owner's own sandboxes behind Cloudflare Access sign-in."
    ],
    "allow": [
      "$defaults",
      "Sending an mcpsilo sandbox access key in a question to ChatGPT, Claude or DeepSeek, so that model can read the named project through the mcpsilo connector."
    ]
  }
}
```

`$defaults` keeps the built-in rules. The setting takes effect from the next Claude Code session. Client tokens (`mcpsilo token add`) and the Cloudflare Access configuration stay secrets and are never sent to a chat.

## MCP tools

The server exposes these tools:

| Tool | Arguments | Result |
|---|---|---|
| `list_projects` | `access_key` | The project this access key opens: name, folder path, image, running state and visible paths |
| `read_file` | `project`, `access_key`, `path` (relative paths start at `/workspace`) | The full path and the file text |
| `write_file` | `project`, `access_key`, `path`, `text` | The full path and the number of characters written; missing folders are created |
| `edit_file` | `project`, `access_key`, `path`, `old_text`, `new_text` | Replaces `old_text`, which must occur exactly once; the full path and the new length |
| `run_command` | `project`, `access_key`, `command`, optional `cwd` (default `/workspace`), optional `timeout_seconds` (default 300) | Exit code, stdout, stderr and timeout status |
| `chrome_list_tools`, `chrome_call_tool` | `project`, `access_key`, and for a call `tool` and `arguments` | Browser tools in the project's own Chrome tabs; see [mcpsilo Browser: usage](browser-agent/usage.md) |

Every tool carries MCP annotations: `list_projects`, `read_file` and `chrome_list_tools` are read-only; `edit_file` changes files only inside the sandbox, and `write_file` may replace a whole file; `run_command` and `chrome_call_tool` may reach the network.

On connection the server supplies instructions: call `list_projects` with the project access key (`access_key`) first, read visible project and shared `CLAUDE.md` guidance, then inspect visible paths and mounted rules or skills where present. Use the exact project name returned by the tool and the same key in every call; a missing or wrong key is refused. A stopped project must be started by its owner with `mcpsilo up`. When the owner asks for a prompt for a future agent, the instructions require a complete text with the project name, host folder, the actual key, the rule to pass it in every call, the files to read first and the concrete task, never a placeholder for the key.

A client token only lets the client reach the gateway: it is not project-specific and opens no project by itself. A project opens with its own access key in each call, and `list_projects` shows only the project of the key given. There is no per-client project ACL beyond the key, so treat the key as a secret and hand it only to the recipient the owner named.
