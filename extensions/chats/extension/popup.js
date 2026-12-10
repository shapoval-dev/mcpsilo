const enabled = document.getElementById("enabled");
const list = document.getElementById("ops");
const opsNote = document.getElementById("ops-note");
const status = document.getElementById("status");
const icon = document.getElementById("icon");
const BROKER_DEFAULT = "http://127.0.0.1:8766";
const REFRESH_MS = 2000;
const OPS_READ = 200;
const SITES = { chatgpt: "ChatGPT", claude: "Claude", deepseek: "DeepSeek" };
let broker = BROKER_DEFAULT;
let taking = true;
let counts = "";

function showStatus() {
  icon.src = taking ? "icons/on-48.png" : "icons/off-48.png";
  status.textContent = [taking ? "On" : "Off", counts].filter(Boolean).join(" · ");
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

function post(path, body) {
  return fetch(`${broker}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => {});
}

async function cancelTask(task, button) {
  button.disabled = true;
  const stops = task.waiting.map((op) => post(`/op/${op.op_id}/cancel`, { note: "cancelled from the extension popup" }));
  if (task.task || task.wait) stops.push(post("/wait/cancel", { task: task.task, wait_id: task.wait?.wait_id, site: task.site }));
  await Promise.all(stops);
  refresh();
}

async function refresh() {
  try {
    const read = (path) => fetch(`${broker}${path}`, { signal: AbortSignal.timeout(REFRESH_MS) }).then((response) => response.json());
    const [ops, waits] = await Promise.all([read(`/ops?limit=${OPS_READ}`), read("/waits")]);
    const tasks = tasksOf(ops.ops, waits.waits).reverse();
    const working = tasks.filter((task) => task.state === "working").length;
    const waiting = tasks.filter((task) => task.state === "waiting" || task.state === "answer").length;
    counts = [working && `${working} working`, waiting && `${waiting} waiting`].filter(Boolean).join(" · ");
    const shown = tasks.filter((task) => task.state !== "finished");
    list.replaceChildren(...shown.map(row));
    opsNote.textContent = shown.length ? "" : "All chats are done";
  } catch {
    counts = "";
    list.replaceChildren();
    opsNote.textContent = "Broker is not running";
  }
  showStatus();
}

chrome.storage.local.get({ enabled: true, broker: BROKER_DEFAULT }).then((state) => {
  taking = state.enabled;
  enabled.checked = taking;
  broker = state.broker;
  refresh();
  setInterval(refresh, REFRESH_MS);
});

enabled.addEventListener("change", () => {
  taking = enabled.checked;
  showStatus();
  chrome.storage.local.set({ enabled: taking });
});
