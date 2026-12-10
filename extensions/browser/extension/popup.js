const toggle = document.getElementById("enabled");
const status = document.getElementById("status");
const icon = document.getElementById("icon");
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

function show(state) {
  const enabled = state.enabled === true;
  const projects = Array.isArray(state.projects) ? state.projects : [];
  toggle.checked = enabled;
  toggle.disabled = false;
  icon.src = enabled ? "icons/on-48.png" : "icons/off-48.png";
  if (!enabled) status.textContent = "Off";
  else if (!projects.length) status.textContent = "On · no project allows the browser";
  else {
    const count = projects.reduce((sum,entry) => sum + entry.tasks.length,0);
    status.textContent = count ? "On · " + (count === 1 ? "1 agent task" : count + " agent tasks") : "On · waiting for agents";
  }
  work.hidden = !enabled;
  list.replaceChildren(...projects.flatMap(entry => entry.tasks.map(task => row(entry.project,task))));
  empty.textContent = list.children.length ? "" : "No open agent tabs";
}

async function send(message) {
  show(await chrome.runtime.sendMessage(message));
}

toggle.addEventListener("change",async () => {
  toggle.disabled = true;
  try { await send({action:"set_enabled",enabled:toggle.checked}); }
  catch { await send({action:"status"}).catch(() => {}); }
});
send({action:"status"}).catch(() => {});
setInterval(() => send({action:"status"}).catch(() => {}),REFRESH_MS);
