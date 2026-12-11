const enabled = document.getElementById("enabled");
const list = document.getElementById("ops");
const opsNote = document.getElementById("ops-note");
const status = document.getElementById("status");
const alertBox = document.getElementById("alert");
const alertTitle = document.getElementById("alert-title");
const alertHint = document.getElementById("alert-hint");
const pendingNote = document.getElementById("pending");
const problemsBox = document.getElementById("problems-box");
const problemsList = document.getElementById("problems");
const REFRESH_MS = 2000;
const WORKER_SILENT_S = 90;
const FAILS_TO_CONFIRM = 2;
const NOTE_CHARS = 120;
const LOG_HINT = "See webchat.py log.";
const SITES = { chatgpt: "ChatGPT", claude: "Claude", deepseek: "DeepSeek" };
const CAUSES = {
  page_load_failed: "Page failed to load",
  tab_unresponsive: "Tab not responding",
  tab_closed: "Chat tab closed",
  start_failed: "Could not start",
  extension_error: "Extension error",
  attach_failed: "File not attached",
  operation_lost: "Lost - check the chat",
  send_unconfirmed: "Send not confirmed - check the chat",
};
let broker = BROKER_DEFAULT;
let refused = "";
let taking = null;
let busy = false;
let last = null;

function showStatus(text, level = "") {
  status.textContent = text;
  status.className = `status ${level}`;
}

function showAlert(title = "", hint = "", level = "error") {
  alertBox.hidden = !title;
  alertBox.className = `alert ${level}`;
  alertTitle.textContent = title;
  alertHint.textContent = hint;
}

function chatUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.href : "";
  } catch {
    return "";
  }
}

function tasksOf(ops, waits) {
  const tasks = new Map();
  for (const wait of waits) {
    const key = `${wait.task || wait.run_id}/${wait.site}`;
    const task = tasks.get(key) || { name: wait.task || "untitled", task: wait.task, site: wait.site, ops: [], wait, url: chatUrl(wait.url) };
    if (wait.next_at < task.wait.next_at) task.wait = wait;
    tasks.set(key, task);
  }
  for (const op of ops) {
    if (op.op.startsWith("system.")) continue;
    const key = `${op.task || op.run_id}/${op.site}`;
    const task = tasks.get(key) || { name: op.task || "untitled", task: op.task, site: op.site, ops: [], wait: null };
    task.ops.push(op);
    task.url = task.url || chatUrl(op.args?.ref?.url);
    tasks.set(key, task);
  }
  return [...tasks.values()].map((task) => {
    const waiting = task.ops.filter((op) => op.waiting);
    if (waiting.some((op) => op.status !== "queued")) task.state = "working";
    else if (waiting.length) task.state = "waiting";
    else task.state = task.wait ? "answer" : "finished";
    task.waiting = waiting;
    return task;
  });
}

function row(task) {
  const item = document.createElement("li");
  const text = document.createElement("div");
  text.className = "op";
  const title = document.createElement(task.url ? "a" : "b");
  title.textContent = task.name;
  if (task.url) {
    title.href = task.url;
    title.title = "Open this chat in a new tab";
    title.addEventListener("click", (event) => {
      event.preventDefault();
      chrome.tabs.create({ url: task.url });
    });
  }
  const site = document.createElement("small");
  site.textContent = [SITES[task.site] || task.site, task.state === "answer" ? `next check ${nextCheck(task.wait)}` : ""].filter(Boolean).join(" · ");
  text.append(title, site);
  const state = document.createElement("span");
  state.className = `state ${task.state === "working" ? "running" : ""}`;
  state.textContent = task.state === "answer" ? "waiting" : task.state;
  item.append(text);
  if (task.state !== "answer") item.append(state);
  if (task.waiting.length || task.wait) {
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.textContent = "Cancel";
    cancel.addEventListener("click", () => cancelTask(task, cancel));
    item.append(cancel);
  }
  return item;
}

function nextCheck(wait) {
  const seconds = Math.round(wait.next_at - Date.now() / 1000);
  return seconds > 0 ? `in ${seconds} s` : "now";
}

async function post(path, body) {
  const response = await fetch(`${broker}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(STATUS_TIMEOUT_MS),
  });
  if (!response.ok) throw new BadReply(`HTTP ${response.status}`);
}

async function cancelTask(task, button) {
  button.disabled = true;
  const stops = task.waiting.map((op) => post(`/op/${op.op_id}/cancel`, { note: "cancelled from the extension popup" }));
  if (task.task || task.wait) stops.push(post("/wait/cancel", { task: task.task, wait_id: task.wait?.wait_id, site: task.site }));
  const outcomes = await Promise.allSettled(stops);
  button.disabled = false;
  if (outcomes.some((outcome) => outcome.status === "rejected")) {
    showAlert("Cancel did not reach the broker", `The task may still be running. ${LOG_HINT}`);
    return;
  }
  refresh();
}

function workerState(health) {
  const seen = health.worker_seen_at;
  const age = health.now - seen;
  if (!seen) {
    return !(health.now - health.started_at >= WORKER_SILENT_S)
      ? { text: "On · Waiting for the extension worker…" }
      : { text: "On · Extension worker not connected", level: "error", hint: `Reload mcpsilo Chats in chrome://extensions. ${LOG_HINT}` };
  }
  if (!(age >= 0)) return { text: "On · Connection not confirmed", level: "warn" };
  if (age > WORKER_SILENT_S) {
    return { text: "On · Extension worker not responding", level: "error", hint: `Reload mcpsilo Chats in chrome://extensions. ${LOG_HINT}` };
  }
  return { text: "On · Connected" };
}

function problemRow(op) {
  const item = document.createElement("li");
  const text = document.createElement("div");
  text.className = "op";
  const title = document.createElement("b");
  title.textContent = `${op.task || "untitled"} · ${SITES[op.site] || op.site}`;
  const cause = document.createElement("small");
  cause.textContent = CAUSES[op.code] || (op.status === "lost" ? "Lost" : op.status === "done" ? "Not confirmed - check the chat" : "Failed");
  const note = document.createElement("small");
  const said = String(op.note || "");
  note.textContent = said.length > NOTE_CHARS ? `${said.slice(0, NOTE_CHARS)}…` : said;
  note.title = said;
  text.append(title, cause, note);
  item.append(text);
  return item;
}

function showPending(pending) {
  const count = Array.isArray(pending) ? pending.length : 0;
  pendingNote.hidden = !count;
  pendingNote.textContent = count === 1 ? "1 result waiting for delivery to the broker." : `${count} results waiting for delivery to the broker.`;
}

function clearLists(note = "") {
  list.replaceChildren();
  opsNote.textContent = note;
  problemsBox.hidden = true;
}

function render(snapshot, pending) {
  showPending(pending);
  if (refused) {
    showStatus(taking ? "On · Invalid broker address" : "Off", taking ? "error" : "");
    showAlert("The broker address is not local", "Check mcpsilo Chats configuration: only 127.0.0.1, [::1] or localhost.");
    clearLists();
    return;
  }
  if (!snapshot) {
    showStatus(taking ? "On · Checking connection…" : "Off");
    return;
  }
  if (snapshot.fault) {
    const confirmed = snapshot.fault === "bad" || snapshot.downs >= FAILS_TO_CONFIRM;
    if (!taking) {
      showStatus("Off");
      showAlert();
    } else if (snapshot.fault === "bad") {
      showStatus("On · Broker response error", "error");
      showAlert("The broker answered wrongly", `Restart it with any webchat.py command. ${LOG_HINT}`);
    } else if (!confirmed) {
      showStatus("On · Checking connection…", "warn");
      showAlert();
    } else {
      showStatus("On · Broker unreachable", "error");
      showAlert("The broker is not running", `Any webchat.py command starts it. ${LOG_HINT}`);
    }
    clearLists(confirmed ? "Chats are unknown while the broker is unreachable." : "");
    return;
  }
  const worker = taking ? workerState(snapshot.health) : { text: "Off" };
  if (snapshot.listsFailed) {
    clearLists("Cannot load chats from the broker.");
    showStatus(worker.text, worker.level || "");
    showAlert("Cannot load chats", `The broker is up but its lists did not load. ${LOG_HINT}`, "warn");
    return;
  }
  const tasks = tasksOf(snapshot.ops, snapshot.waits).reverse();
  const working = tasks.filter((task) => task.state === "working").length;
  const waiting = tasks.filter((task) => task.state === "waiting" || task.state === "answer").length;
  const counts = [working && `${working} working`, waiting && `${waiting} waiting`].filter(Boolean).join(" · ");
  const shown = tasks.filter((task) => task.state !== "finished");
  list.replaceChildren(...shown.map(row));
  opsNote.textContent = shown.length ? "" : "No active chats";
  problemsList.replaceChildren(...snapshot.problems.map(problemRow));
  problemsBox.hidden = !snapshot.problems.length;
  showStatus([worker.text, worker.level ? "" : counts].filter(Boolean).join(" · "), worker.level || "");
  showAlert(worker.hint ? worker.text.replace(/^On · /, "") : "", worker.hint || "");
}

async function pending() {
  return (await chrome.storage.local.get({ [PENDING_KEY]: [] }))[PENDING_KEY];
}

async function check() {
  last = refused ? null : await gatherStatus(broker, last);
  render(last, await pending());
}

async function refresh() {
  if (busy) return;
  busy = true;
  try {
    await check();
  } finally {
    busy = false;
  }
}

chrome.storage.local.get({ enabled: true, broker: BROKER_DEFAULT }).then((state) => {
  taking = state.enabled;
  enabled.checked = taking;
  enabled.disabled = false;
  if (transport.local(state.broker)) broker = String(state.broker).replace(/\/$/, "");
  else refused = String(state.broker);
  chrome.storage.session.get({ [STATUS_KEY]: null }).then(async (saved) => {
    if (!last) render(saved[STATUS_KEY], await pending());
  });
  refresh();
  setInterval(refresh, REFRESH_MS);
});

enabled.addEventListener("change", async () => {
  const wanted = enabled.checked;
  enabled.disabled = true;
  try {
    await chrome.storage.local.set({ enabled: wanted });
    taking = wanted;
    showStatus(taking ? "On · Checking connection…" : "Off");
  } catch (error) {
    enabled.checked = taking;
    showAlert("The switch was not saved", String((error && error.message) || error));
  } finally {
    enabled.disabled = false;
  }
  refresh();
});
