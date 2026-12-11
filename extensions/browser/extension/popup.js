const toggle = document.getElementById("enabled");
const alertBox = document.getElementById("alert");
const alertTitle = document.getElementById("alert-title");
const alertLines = document.getElementById("alert-lines");
const status = document.getElementById("status");
const work = document.getElementById("work");
const list = document.getElementById("tasks");
const empty = document.getElementById("empty");
const REFRESH_MS = 2000;

function tabsText(count) {
  return count === 1 ? "1 tab" : count + " tabs";
}

function row(project,task) {
  const item = document.createElement("li");
  const text = document.createElement("div");
  text.className = "task";
  const title = document.createElement("b");
  title.textContent = task.task;
  const detail = document.createElement("small");
  detail.textContent = project + " · " + tabsText(task.tabs);
  text.append(title,detail);
  const close = document.createElement("button");
  close.type = "button";
  close.textContent = "Close";
  close.addEventListener("click",async () => {
    close.disabled = true;
    await send({action:"close_task",project,task:task.task}).catch(() => {});
  });
  item.append(text,close);
  return item;
}

const STATUS_MS = 3000;
const SERVER_HINT = "Check the server: podman ps (mcpsilo-edge); start it: mcpsilo reconcile.";
const ERRORS = {
  native_host_missing: ["Native host not installed", "In the mcpsilo checkout run: uv run python extensions/browser/install.py"],
  bridge_timeout: ["Browser bridge does not answer", SERVER_HINT],
  bridge_closed: ["Browser bridge stopped", SERVER_HINT],
  bridge_error: ["Browser bridge failed", SERVER_HINT],
  protocol_error: ["Browser bridge answered wrongly", "Reinstall it: uv run python extensions/browser/install.py"],
  registry_error: ["Cannot read mcpsilo projects", "Check the projects: mcpsilo ls."],
  gateway_unreachable: ["mcpsilo server unreachable", SERVER_HINT],
  gateway_refused: ["mcpsilo server refused the session", "Check the project and its browser access: mcpsilo ls."],
  project_unavailable: ["Project stopped", "Start it with mcpsilo up in its folder."],
  link_timeout: ["Project connection timed out", SERVER_HINT],
  connection_lost: ["Connection lost", "Reconnecting by itself. If it stays: podman ps (mcpsilo-edge)."],
};
let asked = 0;
let shown = 0;

function explain(code) {
  return ERRORS[code] || ["Browser bridge failed", SERVER_HINT];
}

function showStatus(text, level = "") {
  status.textContent = text;
  status.className = `status ${level}`;
}

function showAlert(title = "", lines = [], level = "error") {
  alertBox.hidden = !title;
  alertBox.className = `alert ${level}`;
  alertTitle.textContent = title;
  alertLines.replaceChildren(...lines.map(line => {
    const item = document.createElement("span");
    item.textContent = line;
    return item;
  }));
}

function linkState(state, count) {
  const links = Array.isArray(state.links) ? state.links : [];
  const broken = links.filter(link => link.error && link.phase !== "ready");
  const ready = links.filter(link => link.phase === "ready");
  if (broken.length) {
    const lines = broken.flatMap(link => {
      const [title, hint] = explain(link.error);
      return [`${link.project}: ${title}${link.phase === "connecting" ? " - retrying" : ""}`, hint];
    });
    if (ready.length) return {text: "On · Some projects disconnected", level: "warn", title: "Some projects are not connected", lines};
    const [title] = explain(broken[0].error);
    return {text: `On · ${broken.length === 1 ? title : "Project connections failed"}`, level: "error", title: "Projects are not connected", lines};
  }
  if (!ready.length) return {text: "On · Connecting…"};
  return {text: count ? "On · " + (count === 1 ? "1 agent task" : count + " agent tasks") : "On · Waiting for agents"};
}

function show(state) {
  if (!state || typeof state.enabled !== "boolean" || !state.bridge) throw new Error("no extension state");
  const enabled = state.enabled;
  const projects = Array.isArray(state.projects) ? state.projects : [];
  const listed = state.bridge.projects;
  const count = projects.reduce((sum,entry) => sum + entry.tasks.length,0);
  toggle.checked = enabled;
  toggle.disabled = false;
  let view;
  if (!enabled) view = {text: "Off"};
  else if (state.bridge.phase === "failed") {
    const [title, hint] = explain(state.bridge.error);
    view = {text: `On · ${title}`, level: "error", title, lines: [hint]};
  } else if (!Array.isArray(listed)) view = {text: "On · Connecting…"};
  else if (!listed.length) view = {text: "On · No eligible projects", lines: ["No running project allows browser access."], level: "note"};
  else view = linkState(state, count);
  showStatus(view.text, view.level === "note" ? "" : view.level || "");
  if (view.level === "note") showAlert("No eligible projects", view.lines, "note");
  else showAlert(view.title || "", view.lines || [], view.level || "error");
  if (state.actionError) showAlert("The extension did not do that", [state.actionError, "Reopen this window or reload the extension."]);
  work.hidden = !enabled;
  list.replaceChildren(...projects.flatMap(entry => entry.tasks.map(task => row(entry.project,task))));
  empty.textContent = list.children.length ? "" : "No open agent tabs";
}

function unavailable() {
  showStatus("Extension status unavailable", "error");
  showAlert("Extension status unavailable", ["Reopen this window or reload mcpsilo Browser in chrome://extensions."]);
}

async function send(message) {
  const ticket = ++asked;
  try {
    const state = await Promise.race([
      chrome.runtime.sendMessage(message),
      new Promise((_, fail) => setTimeout(() => fail(new Error("timeout")), STATUS_MS)),
    ]);
    if (ticket < shown) return;
    shown = ticket;
    show(state);
  } catch {
    if (ticket < shown) return;
    shown = ticket;
    unavailable();
  }
}

let polling = false;
async function poll() {
  if (polling) return;
  polling = true;
  try { await send({action:"status"}); } finally { polling = false; }
}

toggle.addEventListener("change",async () => {
  toggle.disabled = true;
  await send({action:"set_enabled",enabled:toggle.checked});
  toggle.disabled = false;
});
poll();
setInterval(poll,REFRESH_MS);
