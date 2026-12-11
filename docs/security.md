# Security and architecture

[Back to MCP Silo](../README.md)

## Components

- **Host CLI:** registers project folders, validates mount paths, manages rootless Podman containers, obtains gVisor and reconciles configuration.
- **Shared edge:** runs the MCP gateway and Squid proxy, listens on the host loopback port 8100, and connects to the separate project networks.
- **Project executor:** receives authorized commands from the gateway and runs them inside that project's gVisor sandbox.
- **Project files:** selected host paths are mounted directly at `/workspace`, writable by default. Extra host mounts (`--mount`) are read-only unless the mount ends with `:rw`; excluded paths appear empty and read-only.

![Architecture](../media/brand/architecture.svg)

## Isolation

Each project receives its own rootless Podman container and internal network. gVisor supplies the container runtime. The gateway routes requests to the selected running project. The host CLI rejects overlapping project roots and protects its own state paths from configured mounts.

Network access is configured through the shared HTTP proxy. The Squid configuration permits ports 80 and 443 and denies configured private, loopback, link-local and other reserved destination ranges. This is not an application-layer allowlist of public services. The sandbox's proxy environment variables are set automatically.

Each sandbox starts within a systemd scope configured with:

| Limit | Value |
|---|---|
| Memory | 2 GiB |
| Swap | 0 |
| CPU quota | 200% |
| Tasks | 512 |

## Trust boundaries and limitations

- The agent is intentionally authorized to read and write its visible project files. It can delete files or introduce malicious code. Use version control and backups.
- A read-only host mount prevents ordinary writes through that mount, not reading or copying its contents. A `:rw` mount lets the agent change or delete those host files, including rules and tools it is expected to follow: use it only on the owner's decision. Do not mount credentials or unrelated project data.
- Two keys are needed to work in a project: a client token (or an authenticated Cloudflare Access identity) lets a client reach the gateway, and the project's access key opens exactly that project in each tool call. `list_projects` returns only the project of the given key, and a call without the matching key is refused. A client token is not project-specific, and there is no per-client project ACL: the access key is the only separation between projects, so anyone who holds a project's key can run commands in that sandbox while it runs, and the key is a secret. `mcpsilo ls` and `mcpsilo prompt` show keys; the call log, when on, hides the key, every field named like a secret, values typed into browser pages and the query part of addresses, but records commands and their output in full.
- Public HTTP/HTTPS egress remains available, so a sandbox is not a data-loss prevention boundary. A command can transmit visible data to public services.
- Commands run as root inside the sandbox. Rootless Podman and gVisor reduce exposure to the host, but are not proof against all kernel, runtime, proxy or configuration vulnerabilities.
- The shared edge, host configuration and authorized clients are part of the trusted environment. The project is in early development and no independent security audit is claimed.

The intended model is constrained agent access to explicitly registered project folders, not unconditional containment of a determined malicious actor. Keep dependencies up to date and give each agent the smallest set of visible files it needs.

## Project lifecycle

Stopping a sandbox retains its container and installed packages. Changes to image or mount specifications may recreate the container; the mounted project files remain on the host. The systemd user service reconciles enabled projects on boot when lingering is configured.

See [CLI and configuration](cli.md) for the mount rules and [connecting clients](clients.md) for authentication.
