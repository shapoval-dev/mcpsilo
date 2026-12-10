# mcpsilo Browser: usage

[Back to MCP Silo](../../README.md)

An agent of an mcpsilo project works in the owner's Chrome only in its own tabs and only on origins the owner allowed for the project (`mcpsilo up --browser-origin <origin>`, see [cli.md](../cli.md)). Without a connected project and its access key there is no browser access: from a session on the host, first follow "Browser work from a host session" in [Running sandboxes](../assistant-guide.md). The session works in the Chrome profile where the owner installed the extension and turned it on; do not start the browser yourself, and when a call says the extension or the browser is not reachable, report that to the owner.

## Calls

Before the first browser action of a session in a project, the MCP start must be done: `list_projects(access_key)` and the files its instructions name ([clients.md](../clients.md#mcp-tools)). Once per session, not before every click; when the session already did it, go on.

`chrome_list_tools(project, access_key)` lists the browser tools; `chrome_call_tool(project, access_key, tool, arguments)` calls one. The project name and key come from `mcpsilo prompt`.

- `new_page` (arguments `url`, `task`) opens a tab in the project's tab group; a task reuses its open tab. `list_pages` lists the project's tabs; `navigate_page` and `close_page` take a `pageId`.
- `take_snapshot` gives element `uid`s, which are temporary: take a fresh snapshot after a change and after every navigation. Act with `click`, `hover`, `fill`, `select_option`, `set_checked`, `press_key`, `drag`, `upload_file` (at most 10 MB from the sandbox), `scroll` (with a `uid` - the wheel over that element: an inner list, a zoomable image), `wait_for`. `take_screenshot` returns the tab as an image.
- Every action answers with what changed on the page or says nothing changed. Check the actual result in that answer or in a snapshot before reporting that a step worked.
- An action that opens a browser dialog (confirm, alert, prompt, leave page) says so; answer it with `handle_dialog`. An unanswered dialog is dismissed after a minute. `handle_dialog` never accepts a payment, a deletion or any other action beyond the agent's own permission: dismiss it, or leave it to the owner as in "the owner's part" below. A confirm is accepted only when the action it confirms is one the agent may take.
- Password fields cannot be filled. A tab that leaves the allowed origins is no longer yours.

## Visits and the owner's part

- **About 10 visits per task is a guide, not a hard limit** (a visit is a session of calls on one page of the task): past it another visit rarely adds information, so first conclude from what you already captured; visit again only when something still cannot be settled without it, and mark anything unproven in the report. The `webchat.py` commands of [mcpsilo Chats](../browser-chats/usage.md) are not visits.
- **When the owner must act on a page** (sign in, confirm a payment, solve a check, press a button you may not press): open exactly the page where the action is performed, tell the owner what to do there, and wait for the owner's word. Keep that tab open then; it is not closed with the rest.
- Close your other tabs with `close_page` when the task is finished, unless the owner asked to keep them open. Never touch tabs that are not yours.
