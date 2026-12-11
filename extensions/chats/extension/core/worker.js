importScripts("transport.js", "status.js", "tabs.js", "page.js", "recipes.js", "../sites/claude.js", "../sites/chatgpt.js", "../sites/deepseek.js");

const ACTIVE_KEY = "active";
const POLL_ALARM = "poll";
const ALARM_MINUTES = 0.5;
const WAIT_SECONDS = 25;
const CONCURRENCY = 4;

const registry = globalThis.__webchat.sites;
let polling = false;
let brokerReached = null;
let handsFull = false;
let reloading = false;

// Operations this service worker is executing itself right now (tab lookup,
// file placement). They run detached from the poll loop, and
// recover() must not mistake them for work abandoned by a sleeping worker.
const working = new Set();

// Operations running inside a page hold a port here for as long as they run
// (core/page.js, tether): an open port is the page's own word that the op is
// alive, and its beats keep this worker from being unloaded meanwhile.
const tethered = new Map();

// When the page of a tethered op last spoke (connect or beat, every 20 s). A
// stalled renderer keeps its port open and stops beating: 25.10 ChatGPT pages
// resuming a live answer in a hidden tab stood still for 3-10 minutes, timers too.
const heardAt = new Map();
const PAGE_SILENT_MS = 90000;
// Shared with UNREACHABLE_MARKS in app/checking.py.
const PAGE_SILENT_MARK = "page went silent mid-operation";

// When this worker instance started: an op begun before it was cut off by an
// unload, and its page needs a moment to reconnect before anything is judged.
const BORN_AT = Date.now();
const RETETHER_GRACE_MS = 15000;

const opFields = (record) => ({
  op_id: record.op_id, op: record.op, site: record.site, run: record.run_id, tab: record.tab_id,
});
const traceOp = (record, ev, fields = {}) => transport.trace(ev, { ...opFields(record), ...fields });
const sayFor = (record, text) => transport.say(record.broker, record.site, text, opFields(record));

async function active() {
  const stored = await chrome.storage.local.get({ [ACTIVE_KEY]: {} });
  return stored[ACTIVE_KEY] || {};
}

async function putActive(record) {
  return lock(async () => {
    const current = await active();
    current[record.op_id] = record;
    await chrome.storage.local.set({ [ACTIVE_KEY]: current });
  });
}

async function dropActive(opId) {
  return lock(async () => {
    const current = await active();
    delete current[opId];
    await chrome.storage.local.set({ [ACTIVE_KEY]: current });
    return current;
  });
}

const BUSY_STALE_MS = 600000;

/**
 * A second operation on the same tab is not let in: a page cannot be shared by two.
 * A record of work started too long ago does not count as busy: the extension
 * falls asleep mid-operation, and such a record would otherwise hold the tab forever.
 */
async function guardBusy(tabId, record) {
  const busy = Object.values(await active()).find((held) => held.op_id !== record.op_id
    && held.tab_id === tabId
    && Date.now() - (held.started_at || 0) < BUSY_STALE_MS);
  if (busy) { throw new Error(`the tab is busy with operation ${busy.op} - wait for it to finish`); }
}

function errorPageNote(url) {
  return `instead of the chat the browser shows its own network error page${url ? ` (${url})` : ""} - the network or the service is unavailable`;
}

// Chrome's own error page (the chat failed to load at all) runs no scripts,
// so every page operation fails there with "Frame ... is showing error page".
function explain(reason) {
  return /showing error page/i.test(reason) ? errorPageNote("") : reason;
}

// A long chat opened in a background tab takes ChatGPT more than 20 s to
// render; a shorter probe called a live page hung twice in a row.
const PROBE_MS = 45000;
const INJECT_MS = 60000;

async function within(promise, ms, reason) {
  let timer = null;
  const silent = new Promise((resolve, reject) => {
    timer = setTimeout(() => {
      const failure = new Error(reason);
      failure.hung = true;
      reject(failure);
    }, ms);
  });
  try {
    return await Promise.race([promise, silent]);
  } finally {
    clearTimeout(timer);
  }
}

async function reachable(tabId) {
  return within(chrome.scripting.executeScript({ target: { tabId }, func: () => true }), PROBE_MS, "hung")
    .then(() => "ok")
    .catch((error) => {
      if (error && error.hung) { return "hung"; }
      return /showing error page/i.test(String((error && error.message) || error)) ? "error-page" : "other";
    });
}

// How long the tab took to answer - always into the log, not only when it went silent:
// a live page answers within seconds, and this number shows that the browser
// froze the tab, even before the operation hits the waiting ceiling.
const SLOW_PROBE_MS = 10000;

async function probed(tabId, record) {
  const started = Date.now();
  const verdict = await reachable(tabId);
  const spent = Math.round((Date.now() - started) / 100) / 10;
  traceOp(record, "tab.probe", { tab: tabId, verdict, ms: Date.now() - started });
  if (verdict === "ok" && spent * 1000 < SLOW_PROBE_MS) { return verdict; }
  const how = verdict === "ok" ? `answered in ${spent} s` : `went silent for ${spent} s (${verdict})`;
  await sayFor(record,
    `tab ${tabId} ${how}: ${await tabState(tabId)}`).catch(() => {});
  return verdict;
}

async function tabState(tabId) {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab) { return "the tab is already gone"; }
  const host = await chrome.windows.get(tab.windowId).catch(() => null);
  return [
    `status=${tab.status}`,
    `frozen=${!!tab.frozen}`,
    `discarded=${!!tab.discarded}`,
    `active=${!!tab.active}`,
    `window=${host ? host.state : "?"}`,
    tab.url || tab.pendingUrl || "",
  ].join(", ");
}

function deafNote(tabId, state) {
  return `tab ${tabId} does not respond to the extension for ${PROBE_MS / 1000} s: Chrome does not let the script into the page (${state})`;
}

async function onErrorPage(tabId) {
  return (await reachable(tabId)) === "error-page";
}

// The page is gone for good: re-reading or repeating the op will not help.
async function errorPageFailure(tabId) {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  const failure = new Error(errorPageNote(tab && tab.url));
  failure.final = true;
  return failure;
}

// The broker requeues an op it has not heard of for a while; a slow page load
// must not look like a worker that went silent.
function touch(record) {
  return transport.post(record.broker, `/op/${record.op_id}/ack`, {}).catch(() => {});
}

const OWN_PAGE_OPS = ["chat.open"];

async function entryInSession(record, site, tabId) {
  if (!OWN_PAGE_OPS.includes(record.op) && !record.op.startsWith("project.")) { return ""; }
  const target = site.entry(record.op, record.args || {});
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  return tab && target && (tab.url || "") !== target ? target : "";
}

async function tabFor(record) {
  const site = registry[record.site];
  const ref = (record.args || {}).ref || null;
  if (ref && ref.session) {
    const tabId = await workspace.tabOf(ref.session);
    traceOp(record, "tab.session", { session: ref.session, tab: tabId });
    if (tabId === null) { throw new Error("this chat is already closed - open a new one"); }
    await guardBusy(tabId, record);
    const looked = Date.now();
    const reach = await reachable(tabId);
    traceOp(record, "tab.probe", { tab: tabId, verdict: reach, ms: Date.now() - looked });
    if (reach === "hung") { throw new Error(deafNote(tabId, await tabState(tabId))); }
    // A tab on the browser's error page is never reloaded: a reload is one
    // more request to the service that nobody asked for.
    if (reach === "error-page") { throw await errorPageFailure(tabId); }
    // Another page in the SAME tab: the session tab is led to the address the op
    // names, and the tab is not closed and reopened in between.
    // project.* and chat.open inside a visit use the visit's tab too: it is led to
    // the page the service names for the op (project list, project page, home).
    const asked = String((record.args || {}).navigate || "");
    const goTo = asked || await entryInSession(record, site, tabId);
    if (goTo) {
      traceOp(record, "tab.navigate", { tab: tabId, to: goTo });
      await chrome.tabs.update(tabId, { url: goTo });
      await pause(600);
      const loaded = await workspace.waitForLoad(tabId);
      if (loaded && loaded.url) { await lock(() => workspace.register(chatKey(loaded.url), tabId)); }
    } else if (ref.url && !OWN_PAGE_OPS.includes(record.op) && !record.op.startsWith("project.")) {
      // The owner may have led the tab to another chat between the steps of a visit:
      // clearing the field or attaching a file there would touch the wrong chat.
      const now = await chrome.tabs.get(tabId).catch(() => null);
      if (!now || chatKey(now.url || "") !== chatKey(ref.url)) {
        throw new Error(`the tab left this chat (now at ${(now && now.url) || "an unknown page"}) - not touching it`);
      }
    }
    return tabId;
  }
  const url = site.entry(record.op, record.args || {}) || (ref && ref.url);
  if (!url) { throw new Error("did not understand which page to open"); }
  const open = async () => {
    // Shared pages (project, main page for exporting the conversation) are opened
    // anew for each operation: tasks that arrive at once would otherwise run into "tab busy".
    // chat.check gets a fresh tab too: one look is exactly one page load.
    const ownTab = ["chat.open", "chat.history", "chat.delete", "chat.check"].includes(record.op) || record.op.startsWith("project.");
    const opened = await workspace.acquire(url, record.run_id, record.project || "", ownTab).catch((trouble) => {
      traceOp(record, "tab.acquire_failed", { url, tab: trouble && trouble.tabId, error: String((trouble && trouble.message) || trouble) });
      // The page never loaded, yet the tab is open: it is closed like one opened for nothing.
      if (trouble && trouble.tabId !== undefined) {
        record.tab_id = trouble.tabId;
        record.fresh_tab = !!trouble.fresh;
      }
      throw trouble;
    });
    // Known before anything below can fail: a tab opened for nothing is closed after it.
    record.tab_id = opened.tabId;
    record.fresh_tab = opened.fresh;
    traceOp(record, "tab.acquired", {
      url, fresh: opened.fresh, own_tab: ownTab, mine: opened.mine, grouped: opened.grouped,
      dropped: opened.dropped, windows: opened.windows,
    });
    await touch(record);
    await guardBusy(opened.tabId, record);
    return opened;
  };
  const opened = await open();
  // A tab Chrome lets no script into is closed and the op refused: opening the
  // page once more would be a second load nobody asked for.
  const verdict = await probed(opened.tabId, record);
  if (verdict === "hung") {
    const stuck = opened.tabId;
    const state = await tabState(stuck);
    const closed = await workspace.close(stuck);
    if (!closed) {
      throw new Error(`${deafNote(stuck, state)} - could not close the tab (tab.close_failed), not reopening`);
    }
    record.tab_id = null;
    throw new Error(`${deafNote(stuck, state)} - closed the tab, not reopening`);
  }
  if (verdict === "error-page") { throw await errorPageFailure(opened.tabId); }
  record.opened_where = opened.mine
    ? `${opened.fresh ? "in its own window" : "in the previous conversation tab"} (regular Chrome windows seen: ${opened.windows})`
    : `${opened.fresh ? "in the user window" : "in the previous conversation tab"}${opened.grouped ? `, group "${record.project}"` : ", no group"}`;
  return opened.tabId;
}

function bootstrap(opId, siteKey, opName, args, overrides, limit) {
  globalThis.__webchat.run(opId, siteKey, opName, args, overrides, limit);
}

const ATTACHMENT_FIELD_WAIT_MS = 15000;

async function occurrences(tabId, needle) {
  if (!needle) { return 0; }
  const expression = `document.body.innerText.split(${JSON.stringify(needle)}).length - 1`;
  const evaluated = await chrome.debugger.sendCommand(
    { tabId }, "Runtime.evaluate", { expression, returnByValue: true }
  ).catch(() => null);
  return (evaluated && evaluated.result && typeof evaluated.result.value === "number") ? evaluated.result.value : 0;
}

// Text typed in the input field also lands in the page innerText: in chats
// it is a contenteditable, not a textarea. So when checking a send the draft
// is subtracted - otherwise an unsent message reads as sent.
async function occurrencesOutsideDraft(tabId, needle) {
  if (!needle) { return 0; }
  const expression = `(() => {
    const needle = ${JSON.stringify(needle)};
    const count = (text) => (text ? text.split(needle).length - 1 : 0);
    let draft = 0;
    for (const field of document.querySelectorAll('textarea, [contenteditable=""], [contenteditable="true"]')) {
      draft += count(field.tagName === "TEXTAREA" ? field.value : field.innerText);
    }
    return count(document.body.innerText) - draft;
  })()`;
  const evaluated = await chrome.debugger.sendCommand(
    { tabId }, "Runtime.evaluate", { expression, returnByValue: true }
  ).catch(() => null);
  return (evaluated && evaluated.result && typeof evaluated.result.value === "number") ? evaluated.result.value : 0;
}

// Checking against the page goes through the debugging protocol, which requires attaching
// to the tab: without attach any sendCommand refuses, and the check silently gives zero.
async function withDebugger(tabId, use) {
  let attachedByMe = false;
  try {
    await chrome.debugger.attach({ tabId }, "1.3");
    attachedByMe = true;
    await chrome.debugger.sendCommand({ tabId }, "Runtime.enable");
    return await use();
  } catch (error) {
    return null;
  } finally {
    if (attachedByMe) { await chrome.debugger.detach({ tabId }).catch(() => {}); }
  }
}

async function findFileInput(tabId, selectors) {
  const deadline = Date.now() + ATTACHMENT_FIELD_WAIT_MS;
  for (;;) {
    const doc = await chrome.debugger.sendCommand({ tabId }, "DOM.getDocument", { depth: 0 });
    for (const selector of selectors) {
      const found = await chrome.debugger.sendCommand(
        { tabId }, "DOM.querySelector", { nodeId: doc.root.nodeId, selector }
      ).catch(() => null);
      if (found && found.nodeId) { return found.nodeId; }
    }
    if (Date.now() >= deadline) { return null; }
    await new Promise((done) => setTimeout(done, 500));
  }
}

async function tileCount(tabId) {
  try {
    const answer = await chrome.debugger.sendCommand({ tabId }, "Runtime.evaluate", {
      expression: "document.querySelectorAll(\"[class*='file-tile'] img, [class*='file-tile'] canvas, [data-composer-attachments] img, [data-composer-attachments] canvas\").length",
      returnByValue: true,
    });
    return Number((answer && answer.result && answer.result.value) || 0);
  } catch (error) {
    return 0;
  }
}

const TURN_END_WAIT_MS = 90000;

// While the "Остановить" of the previous turn is visible, the composer is still busy: in ChatGPT the attachment
// used to get lost this way - the field was not always found, and when it
// was found, the file was sometimes put into a form from which the previous
// question was already about to be sent. We wait for the end of the turn before looking for the upload field at all.
async function stillGenerating(tabId, stopSelectors) {
  if (!stopSelectors || !stopSelectors.length) { return false; }
  const expression = `(() => {
    const sel = ${JSON.stringify(stopSelectors)};
    const shown = (n) => n.offsetParent !== null || n.getClientRects().length > 0;
    return sel.some((s) => Array.from(document.querySelectorAll(s)).some(shown));
  })()`;
  const evaluated = await chrome.debugger.sendCommand(
    { tabId }, "Runtime.evaluate", { expression, returnByValue: true }
  ).catch(() => null);
  return !!(evaluated && evaluated.result && evaluated.result.value);
}

const PAGE_SETTLE_MS = 30000;

// The upload field is in the markup before the page comes alive: on 07.10 at 13:56:49.96
// a file was set into the field of an existing ChatGPT chat, the tab finished loading
// only at 13:56:50.56, the interface re-rendered the form on startup, and the file
// vanished ("set into the field, but neither a mention nor a
// preview appeared on the page"). So before setting we wait for the tab to finish loading, and in an
// existing chat - also for the conversation to be rendered.
// Loads of a conversation the page itself makes, per tab, from the wire events
// of page/observer.js: a reused chat tab shows the feed of its previous load
// while the page is about to fetch the conversation again and re-render it.
// 07.10 18:27 a file placed 70 ms before that fetch was dropped by the
// re-render ("set into the field, but neither a mention nor a preview ...").
const CONVERSATION_LOAD = /\/backend-api\/conversations?\/[0-9a-f-]{36}/;
const CONVERSATION_QUIET_MS = 1500;
const conversationLoads = new Map();

function noteConversationLoads(tabId, batch) {
  if (tabId === undefined || tabId === null || !Array.isArray(batch)) { return; }
  const state = conversationLoads.get(tabId) || { pending: new Set(), done: new Set(), last: 0 };
  for (const event of batch) {
    if (!event || !CONVERSATION_LOAD.test(String(event.url || ""))) { continue; }
    // The page posts a request after reading its body, so its answer may come first.
    if (event.type === "request" && !state.done.has(event.id)) { state.pending.add(event.id); }
    if (event.type === "response" || event.type === "response.failed") {
      state.pending.delete(event.id);
      state.done.add(event.id);
    }
    state.last = Date.now();
  }
  conversationLoads.set(tabId, state);
}

async function pageSettled(tabId, site, args) {
  const started = Date.now();
  const deadline = started + PAGE_SETTLE_MS;
  while (Date.now() < deadline) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (tab && tab.status === "complete") { break; }
    await new Promise((done) => setTimeout(done, 300));
  }
  const asked = String(((args.ref || {}).url) || "");
  const feed = [...((site.selectors && site.selectors.response) || []), ...((site.selectors && site.selectors.request) || [])];
  if (!site.chatMark || !asked.includes(site.chatMark) || !feed.length) { return; }
  const expression = `(() => ${JSON.stringify(feed)}.some((s) => document.querySelector(s) !== null))()`;
  const quiet = () => {
    const state = conversationLoads.get(tabId) || { pending: new Set(), done: new Set(), last: 0 };
    const since = Math.max(started, state.last);
    return state.pending.size === 0 && Date.now() - since >= CONVERSATION_QUIET_MS;
  };
  while (Date.now() < deadline) {
    const evaluated = await chrome.debugger.sendCommand({ tabId }, "Runtime.evaluate", { expression, returnByValue: true }).catch(() => null);
    if (evaluated && evaluated.result && evaluated.result.value && quiet()) { return; }
    await new Promise((done) => setTimeout(done, 300));
  }
}

async function placeFile(tabId, site, args, record) {
  const selectors = (site.selectors && site.selectors.attachment_input) || [];
  if (!selectors.length) { return { error: `${site.title} has no file upload field set`, before: 0 }; }
  const needle = String(args.path || "").split("/").pop().slice(0, 24);
  let attachedByMe = false;
  try {
    await chrome.debugger.attach({ tabId }, "1.3");
    attachedByMe = true;
    traceOp(record, "cdp.attached", { tab: tabId });
    await chrome.debugger.sendCommand({ tabId }, "DOM.enable");
    await chrome.debugger.sendCommand({ tabId }, "Runtime.enable");
    const settling = Date.now();
    await pageSettled(tabId, site, args);
    traceOp(record, "attach.page_settled", { ms: Date.now() - settling });
    const stopSelectors = (site.selectors && site.selectors.stop_button) || [];
    const turnStarted = Date.now();
    const turnDeadline = turnStarted + TURN_END_WAIT_MS;
    while (await stillGenerating(tabId, stopSelectors)) {
      if (Date.now() > turnDeadline) {
        traceOp(record, "attach.turn_busy", { ms: Date.now() - turnStarted });
        return { error: `the chat is still answering the previous question for longer than ${Math.round(TURN_END_WAIT_MS / 1000)} s - not attaching the file`, before: 0, tilesBefore: 0 };
      }
      await new Promise((done) => setTimeout(done, 2000));
    }
    if (Date.now() - turnStarted > 100) { traceOp(record, "attach.turn_waited", { ms: Date.now() - turnStarted }); }
    const before = await occurrences(tabId, needle);
    const tilesBefore = await tileCount(tabId);
    const searched = Date.now();
    const nodeId = await findFileInput(tabId, selectors);
    traceOp(record, "attach.input", { found: !!nodeId, ms: Date.now() - searched, selectors, name_seen_before: before, tiles_before: tilesBefore });
    if (!nodeId) {
      const failedWords = (site.selectors && site.selectors.conversation_failed_words) || [];
      const probe = `(() => { const text = document.body ? document.body.innerText : ""; return ${JSON.stringify(failedWords)}.find((word) => text.includes(word)) || ""; })()`;
      const evaluated = failedWords.length ? await chrome.debugger.sendCommand({ tabId }, "Runtime.evaluate", { expression: probe, returnByValue: true }).catch(() => null) : null;
      const failed = evaluated && evaluated.result ? String(evaluated.result.value || "") : "";
      traceOp(record, "attach.conversation_failed", { words: failed });
      if (failed) { return { error: `the service did not load this conversation ("${failed}") - this is a rate limit (429), there is no input field on the page: run webchat.py collect again in 90 seconds, the file is not attached`, before, tilesBefore }; }
      return { error: `file upload field not found (${selectors.join(", ")})`, before, tilesBefore };
    }
    await chrome.debugger.sendCommand({ tabId }, "DOM.setFileInputFiles", { files: [args.path], nodeId });
    traceOp(record, "attach.placed", { file: String(args.path || "").split("/").pop() });
    return { error: null, before, tilesBefore };
  } catch (error) {
    traceOp(record, "cdp.failed", { error: String((error && error.message) || error) });
    return { error: `debugging protocol refused: ${String((error && error.message) || error)}`, before: 0, tilesBefore: 0 };
  } finally {
    if (attachedByMe) { await chrome.debugger.detach({ tabId }).catch(() => {}); }
  }
}

function closeTrouble(swept) {
  const parts = [];
  if (swept.failed.length) { parts.push(`tabs did not close: ${swept.failed.join(", ")} (tab.close_failed)`); }
  if (swept.window === "failed") { parts.push("the working window did not close (window.close_failed)"); }
  if (swept.storageError) { parts.push(`tab bookkeeping was not saved: ${swept.storageError}`); }
  return parts.join("; ");
}

async function reportClose(broker, op, swept, doneText) {
  const value = { kept: swept.kept, failed: swept.failed, closed: swept.closed, absent: swept.absent, window: swept.window };
  const trouble = closeTrouble(swept);
  if (trouble) {
    await transport.say(broker, "core", trouble, opFields(op));
    await transport.result(broker, op.op_id, { status: "failed", note: trouble, value });
    return;
  }
  await transport.say(broker, "core", doneText, opFields(op));
  await transport.result(broker, op.op_id, { status: "done", value });
}

async function start(broker, op) {
  if (op.op === "system.close" && (op.args || {}).force) {
    // The owner's order for a stuck tab: every tab of ours goes, of every run, busy or not,
    // and the records of operations that will never finish are dropped with them.
    const swept = await workspace.closeEverythingMine(op.run_id, [], true);
    await chrome.storage.local.set({ [ACTIVE_KEY]: {} });
    await reportClose(broker, op, swept, "closed all own tabs of all runs, forgot the hung operations");
    return;
  }
  if (op.op === "system.close") {
    const busy = Object.values(await active())
      .filter((record) => record.op_id !== op.op_id && record.tab_id !== null)
      .map((record) => record.tab_id);
    const swept = await workspace.closeEverythingMine(op.run_id, busy);
    await reportClose(broker, op, swept, swept.kept.length
      ? `closed own tabs, except those busy with other work: ${swept.kept.join(", ")}`
      : "closed own tabs");
    return;
  }
  if (op.op === "system.reload") {
    const busy = [...new Set([...Object.keys(await active()), ...working])].filter((id) => id !== op.op_id);
    if (busy.length) {
      await transport.say(broker, "core", `not reloading: ${busy.length} operation(s) still running`, opFields(op));
      await transport.result(broker, op.op_id, {
        status: "failed", note: `the extension is busy with ${busy.length} operation(s) - not reloading; repeat when they end`,
      });
      return;
    }
    reloading = true;
    await transport.say(broker, "core", "reloading on command", opFields(op));
    await transport.result(broker, op.op_id, { status: "done", value: { born_at: BORN_AT } });
    await transport.flushTrace();
    chrome.runtime.reload();
    return;
  }
  const site = registry[op.site];
  if (!site) {
    await transport.result(broker, op.op_id, { status: "failed", note: `service ${op.site} is unknown to the extension` });
    return;
  }
  if (op.op !== "inspect" && !site.caps.includes(op.op)) {
    // caps are taken from the copy of the service file loaded at the last
    // extension reload, while the page gets the file from disk: an operation
    // added after the reload would look like "cannot do" although its code is already there.
    const fresh = await fetch(chrome.runtime.getURL(`sites/${site.key}.js`)).then((reply) => reply.text()).catch(() => "");
    if (fresh.includes(`"${op.op}"`)) {
      await transport.result(broker, op.op_id, {
        status: "failed",
        note: `${op.op} is already in the service file of ${site.title}, but the loaded extension does not know it - it was not reloaded after the edit: webchat.py reload`,
      });
      return;
    }
    await transport.result(broker, op.op_id, { status: "unsupported", note: `${site.title} cannot do ${op.op}` });
    return;
  }
  if (op.op === "chat.open" && site.caps.includes("project.find") && !((op.args || {}).project || {}).url) {
    await transport.result(broker, op.op_id, {
      status: "failed",
      note: `${site.title} has projects, and a chat is created only inside a project - pass project`,
    });
    return;
  }
  const record = { ...op, broker, tab_id: null, started_at: Date.now() };
  try {
    const acked = await transport.post(broker, `/op/${op.op_id}/ack`, {});
    // The command withdrew the op and left without closing its tabs: nothing
    // is done behind its back, and its tabs are closed for it.
    if (acked && acked.ok === false) {
      await sayFor(record, `${op.op}: the command is no longer waiting - not executing`);
      await release(broker, op.run_id);
      return;
    }
    await sayFor(record, `took ${op.op} (fields: ${Object.keys(op.args || {}).join(", ") || "-"})`);
    record.tab_id = await tabFor(record);
    await sayFor(record, `tab ${record.tab_id} opened ${record.opened_where || ""}`.trim());
    await putActive(record);
    if (op.op === "chat.attach") {
      if (site.needsVisibleTab) { await workspace.raise(record.tab_id); }
      const overrides = await transport.selectors(broker).catch(() => ({}));
      const patched = (overrides[site.key] || {}).attachment_input;
      const withOverride = patched ? { ...site, selectors: { ...site.selectors, attachment_input: patched } } : site;
      const outcome = await placeFile(record.tab_id, withOverride, op.args || {}, record);
      if (outcome.error) {
        await sayFor(record, `chat.attach: ${outcome.error}`);
        await finish(op.op_id, { status: "failed", note: outcome.error, code: "attach_failed" }, record.tab_id);
        return;
      }
      op.args = { ...(op.args || {}), before: outcome.before, tiles_before: outcome.tilesBefore };
      record.args = op.args;
      await putActive(record);
      await sayFor(record, "file set into the upload field, waiting for confirmation on the page");
    }
    const injecting = Date.now();
    await within(chrome.scripting.executeScript({
      target: { tabId: record.tab_id },
      files: ["core/page.js", "core/recipes.js", `sites/${site.key}.js`],
    }), INJECT_MS, `operation script was not injected into tab ${record.tab_id} within ${INJECT_MS / 1000} s`);
    traceOp(record, "page.injected", { ms: Date.now() - injecting });
    const overrides = await transport.selectors(broker).catch(() => ({}));
    await chrome.scripting.executeScript({
      target: { tabId: record.tab_id },
      func: bootstrap,
      args: [op.op_id, site.key, op.op, op.args || {}, overrides[site.key] || {}, op.timeout || 0],
    });
    traceOp(record, "page.started", { overrides: Object.keys(overrides[site.key] || {}) });
  } catch (error) {
    const left = await dropActive(op.op_id).catch(() => null);
    if (left) {
      // Only a tab this op opened itself goes: a reused one belongs to a session
      // or to another op, and the user's own tabs are never touched.
      const shared = Object.values(left).some((held) => held.tab_id === record.tab_id);
      if (op.close && record.fresh_tab && record.tab_id !== null && !shared) {
        await workspace.close(record.tab_id).catch(() => {});
      }
      if (!Object.keys(left).length) { await workspace.giveBack().catch(() => {}); }
      await workspace.closeWindowIfIdle(left).catch(() => {});
    }
    const raw = String((error && error.message) || error);
    const reason = explain(raw);
    const final = !!(error && error.final) || /showing error page/i.test(raw);
    traceOp(record, "op.start_failed", { reason, raw: raw === reason ? "" : raw, final, ms: Date.now() - record.started_at });
    await sayFor(record, `could not start: ${reason}`);
    const value = final ? { gave_up: true } : {};
    await transport.result(broker, op.op_id, { status: "failed", note: `could not start: ${reason}`, code: final ? "page_load_failed" : "start_failed", value });
  }
}

async function finish(opId, payload, tabId) {
  const current = await active();
  const record = current[opId];
  const broker = (record && record.broker) || (await transport.settings()).broker;
  const value = payload.value || {};
  // The tab stays with its session on a refusal too: the visit goes on in the same tab
  // (a project that did not open is looked up there) and closes it once, at its end.
  const keeps = !!record && !record.close && record.tab_id !== null;
  if (keeps) {
    value.session = await workspace.remember(record.tab_id);
  }
  working.add(opId);
  const left = await dropActive(opId);
  if (record) {
    traceOp(record, "op.done", {
      status: payload.status, note: payload.note, keeps, session: value.session, ms: Date.now() - (record.started_at || Date.now()),
      value_keys: Object.keys(value), chars: typeof value.text === "string" ? value.text.length : undefined,
    });
    await sayFor(record, `${record.op}: ${payload.status}${payload.note ? " - " + payload.note : ""}`);
  } else {
    transport.trace("op.done_unknown", { op_id: opId, tab: tabId, status: payload.status, note: payload.note });
  }
  const reply = await transport.result(broker, opId, { ...payload, value }, keeps ? record.run_id : "").finally(() => working.delete(opId));
  const closing = record && record.close && !keeps ? (record.tab_id !== null ? record.tab_id : tabId) : null;
  // A tab another op still works in stays open.
  const shared = closing !== null && Object.values(left || {}).some((held) => held.tab_id === closing);
  if (closing !== null && !shared) {
    await workspace.close(closing);
  }
  // Nobody will use the kept tab: the command stopped waiting before the result came.
  if (keeps && transport.unclaimed(reply)) { await release(broker, record.run_id); }
  if (!Object.keys(left || {}).length) { await workspace.giveBack(); }
  await workspace.closeWindowIfIdle(left);
  poll();
}

// The command that opened these tabs no longer waits and will not close them:
// they go as its own system.close would take them, sparing tabs other work holds.
async function release(broker, runId) {
  if (!runId) { return; }
  const busy = Object.values(await active())
    .filter((record) => record.tab_id !== null)
    .map((record) => record.tab_id);
  const swept = await workspace.closeEverythingMine(runId, busy);
  const trouble = closeTrouble(swept);
  const failedNote = trouble ? `; ${trouble}` : "";
  await transport.say(broker, "core", busy.length
    ? `command ${runId} is no longer waiting - closed its tabs, except those busy with other work: ${busy.join(", ")}${failedNote}`
    : `command ${runId} is no longer waiting - closed its tabs${failedNote}`);
}

let awake = null;

async function keepAwake() {
  if (awake) { return; }
  awake = setInterval(async () => {
    try {
      const busy = working.size > 0 || tethered.size > 0 || Object.keys(await active()).length > 0;
      if (!busy) {
        clearInterval(awake);
        awake = null;
        return;
      }
      await chrome.runtime.getPlatformInfo().catch(() => {});
      await judgeSilentPages().catch(() => {});
    } catch (error) {
      // A missed keep-alive tick is harmless; the next one tries again.
    }
  }, 20000);
}

// An operation runs detached from the poll loop: the loop keeps taking work
// and keeps the broker's "worker seen" mark fresh however long one page takes,
// and nothing thrown by a page (error page, closed tab, failed injection)
// can stop it.
function launch(broker, op) {
  // The broker handed the op out again while the first copy still runs here:
  // one copy per op, and the broker hears that it is being worked on.
  if (working.has(op.op_id)) {
    transport.post(broker, `/op/${op.op_id}/ack`, {}).catch(() => {});
    return;
  }
  working.add(op.op_id);
  keepAwake();
  const takenAt = Date.now();
  traceOp(op, "op.taken", {
    args: op.args || {}, timeout: op.timeout, close: op.close, repeatable: op.repeatable, project: op.project,
    busy: working.size,
  });
  // A hung browser call must not hold a slot for good: the op gets a ceiling.
  const ceiling = (Math.min(Number(op.timeout) || 1800, 3600) + 300) * 1000;
  let timer = null;
  const hung = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`the operation hung in the extension for longer than ${Math.round(ceiling / 60000)} min`)), ceiling);
  });
  Promise.race([start(broker, op), hung])
    .catch(async (error) => {
      const reason = explain(String((error && error.message) || error));
      await dropActive(op.op_id).catch(() => {});
      traceOp(op, "op.crashed", { reason, ms: Date.now() - takenAt });
      await transport.say(broker, op.site || "core", `${op.op}: failed - ${reason}`, opFields(op));
      await transport.result(broker, op.op_id, { status: "failed", note: `the extension stumbled: ${reason}`, code: "extension_error" });
    })
    .catch(() => {})
    .finally(() => {
      clearTimeout(timer);
      working.delete(op.op_id);
      traceOp(op, "op.released", { ms: Date.now() - takenAt });
    });
}

async function poll() {
  if (polling) { return; }
  polling = true;
  keepAwake();
  try {
    for (;;) {
      try {
        if (reloading) { return; }
        const now = await transport.settings();
        if (now.refused) {
          return;
        }
        if (!now.enabled) { return; }
        await transport.flush(now.broker).catch(() => {});
        for (const runId of transport.released.splice(0)) {
          await release(now.broker, runId).catch(() => {});
        }
        const taken = new Set([...Object.keys(await active()), ...working]);
        if (taken.size >= CONCURRENCY) {
          if (!handsFull) { transport.trace("poll.hands_full", { ops: [...taken] }); }
          handsFull = true;
          // Full hands: take nothing new, but tell the broker the worker is alive.
          await transport.post(now.broker, "/seen", { born_at: BORN_AT }).catch(() => {});
          await pause(2000);
          continue;
        }
        handsFull = false;
        const asked = await transport.next(now.broker, WAIT_SECONDS)
          .then((op) => ({ reached: true, op }))
          .catch((error) => ({ reached: false, op: null, error: String((error && error.message) || error) }));
        if (asked.reached !== brokerReached) {
          transport.trace(asked.reached ? "broker.reached" : "broker.unreachable", { broker: now.broker, error: asked.error });
          brokerReached = asked.reached;
        }
        if (!asked.reached) {
          await pause(3000);
          continue;
        }
        if (!asked.op) { continue; }
        if (reloading) {
          traceOp(asked.op, "op.not_started", { reason: "the extension is reloading - the broker hands it out again" });
          return;
        }
        if (!(await transport.settings()).enabled) {
          traceOp(asked.op, "op.not_started", { reason: "the extension was turned off while waiting - the broker hands it out again" });
          return;
        }
        launch(now.broker, asked.op);
      } catch (error) {
        await pause(3000);
      }
    }
  } finally {
    polling = false;
  }
}

async function brokerOf(opId) {
  const record = (await active())[opId];
  return (record && record.broker) || (await transport.settings()).broker;
}

chrome.runtime.onConnect.addListener((port) => {
  const opId = (String(port.name || "").match(/^op:(.+)$/) || [])[1];
  if (!opId) { return; }
  tethered.set(opId, port);
  heardAt.set(opId, Date.now());
  // Each beat is a message on a long-lived port: Chrome counts it as activity.
  port.onMessage.addListener(() => {
    if (tethered.get(opId) === port) { heardAt.set(opId, Date.now()); }
  });
  port.onDisconnect.addListener(() => {
    if (tethered.get(opId) === port) {
      tethered.delete(opId);
      heardAt.delete(opId);
    }
  });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) { return false; }
  if (message.type === "wire") {
    const tabId = sender.tab && sender.tab.id;
    noteConversationLoads(tabId, message.batch);
    active().then(async (current) => {
      const owner = Object.values(current).find((record) => record.tab_id === tabId);
      const broker = (owner && owner.broker) || (await transport.settings()).broker;
      await transport.wire(broker, {
        tab_id: tabId,
        site: (owner && owner.site) || "",
        op_id: (owner && owner.op_id) || "",
        url: message.url,
        events: message.batch,
      });
    }).catch(() => {});
    return false;
  }
  if (message.type === "focus-tab") {
    if (sender.tab) { workspace.raise(sender.tab.id).catch(() => {}); }
    sendResponse({ ok: true });
    return true;
  }
  if (message.type === "result") {
    finish(message.op_id, message.payload, sender.tab && sender.tab.id)
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }
  if (message.type === "trace") {
    const tabId = sender.tab && sender.tab.id;
    active().then((current) => {
      const byTab = Object.values(current).find((record) => record.tab_id === tabId);
      for (const event of (message.payload && message.payload.events) || []) {
        const owner = current[event.op_id] || (event.op_id ? null : byTab);
        const context = owner ? opFields(owner) : {};
        transport.trace(event.ev, { ...context, tab: tabId, ...event, op_id: event.op_id || context.op_id || "" }, "page");
      }
    }).catch(() => {});
    return false;
  }
  if (message.type === "progress" || message.type === "log") {
    brokerOf(message.op_id)
      .then(async (broker) => {
        if (message.type === "log") {
          const record = (await active())[message.op_id];
          return transport.say(broker, (record && record.site) || "page", message.payload,
            record ? opFields(record) : { op_id: message.op_id });
        }
        return transport.progress(broker, message.op_id, message.payload);
      })
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }
  return false;
});

const WATCHED_TAB_CHANGES = ["status", "url", "discarded", "frozen"];

chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (!WATCHED_TAB_CHANGES.some((key) => key in change)) { return; }
  Promise.all([active(), workspace.owners()]).then(([current, owners]) => {
    const owner = Object.values(current).find((record) => record.tab_id === tabId);
    if (!owner && owners[tabId] === undefined) { return; }
    const shown = {};
    for (const key of WATCHED_TAB_CHANGES) { if (key in change) { shown[key] = change[key]; } }
    transport.trace("tab.changed", { ...(owner ? opFields(owner) : { run: owners[tabId] }), tab: tabId, ...shown });
  }).catch(() => {});
});

chrome.tabs.onRemoved.addListener((tabId) => {
  active().then(async (current) => {
    const holders = Object.values(current).filter((record) => record.tab_id === tabId).map((record) => record.op_id);
    const owners = await workspace.owners();
    if (holders.length || owners[tabId] !== undefined) {
      transport.trace("tab.removed", { tab: tabId, ops: holders, run: owners[tabId] });
    }
    await workspace.forgetTab(tabId);
    await workspace.disown(tabId);
    for (const record of Object.values(current)) {
      if (record.tab_id !== tabId) { continue; }
      await dropActive(record.op_id);
      await transport.result(record.broker, record.op_id, {
        status: "failed",
        note: "the tab was closed before the work ended",
        code: "tab_closed",
      });
    }
  }).catch(() => {});
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.enabled && changes.enabled.newValue !== false) { poll(); }
});

function busyWith(opId) {
  const page = globalThis.__webchat;
  if (!page) { return false; }
  return Array.isArray(page.running) ? page.running.includes(opId) : page.busy === opId;
}

// "yes" / "no" - what the page says; "unknown" - the page did not answer at
// all (a frozen background tab, a failed injection). An unanswered probe is not
// proof that the op is gone.
async function stillWorking(record) {
  if (record.tab_id === null) { return "no"; }
  if (tethered.has(record.op_id)) { return "yes"; }
  const answer = await within(chrome.scripting.executeScript({
    target: { tabId: record.tab_id },
    func: busyWith,
    args: [record.op_id],
  }), PROBE_MS, "hung").catch(() => null);
  if (!answer || !answer.length) { return "unknown"; }
  return answer[0].result === true ? "yes" : "no";
}

const UNSURE_LIMIT = 6;

// What must not be repeated (chat.send, chat.attach) is not replayed blindly after sleep,
// but before giving up it is checked against what is really visible on the page: its own
// message in the feed, the file name in the page text. It matched - the work was done,
// the extension just fell asleep before it could report it.
async function reconcileNonRepeatable(record, tab) {
  if (!tab || tab.id === undefined) { return null; }
  const tabId = tab.id;
  if (record.op === "chat.attach") {
    const needle = String((record.args || {}).path || "").split("/").pop().slice(0, 24);
    if (!needle) { return null; }
    const before = Number((record.args || {}).before || 0);
    const after = await withDebugger(tabId, () => occurrences(tabId, needle));
    if (after === null || after <= before) { return null; }
    return {
      note: `file name "${needle}" occurs more often on the page (was ${before}, now ${after})`,
      payload: { status: "done", value: { attached: true, source: "checked against the page after sleep" } },
    };
  }
  if (record.op === "chat.send") {
    const needle = String((record.args || {}).text || "").trim().slice(0, 40);
    if (!needle) { return null; }
    const after = await withDebugger(tabId, () => occurrencesOutsideDraft(tabId, needle));
    if (!after || after <= 0) { return null; }
    return {
      note: `the text of our message is in the feed ("${needle.slice(0, 24)}…"), but it may also be an earlier identical question - the send is not confirmed`,
      payload: { status: "done", value: { url: tab.url || "", unsure: true, source: "checked against the page after sleep" } },
    };
  }
  return null;
}

async function recover() {
  const settings = await transport.settings();
  if (!settings.enabled || settings.refused) { return; }
  for (const record of Object.values(await active())) {
    // The worker is on it itself (tab lookup, file placement): nothing slept.
    if (working.has(record.op_id)) { continue; }
    // The page runs it and holds its port open: alive.
    if (tethered.has(record.op_id)) { continue; }
    // A fresh worker gives the pages of ops cut off by its unload time to reconnect.
    if (Date.now() - BORN_AT < RETETHER_GRACE_MS) { continue; }
    try {
      await recoverOne(record);
    } catch (error) {
      await sayFor(record, `${record.op}: the check after sleep stumbled - ${explain(String((error && error.message) || error))}`);
    }
  }
}

// An operation lost while the worker slept is never run again: a repeat would
// reach the service without the caller asking. A non-repeatable one is only
// looked for on the page itself (no request to the service), the rest fail.
async function recoverOne(record) {
  const tab = record.tab_id === null ? null : await chrome.tabs.get(record.tab_id).catch(() => null);
  if (tab) {
    const alive = await stillWorking(record);
    traceOp(record, "recover.check", { alive, unsure: record.unsure || 0 });
    if (alive === "yes") {
      if (record.unsure) { await putActive({ ...record, unsure: 0 }); }
      return;
    }
    if (alive === "unknown") {
      const unsure = (record.unsure || 0) + 1;
      if (unsure < UNSURE_LIMIT) {
        await putActive({ ...record, unsure });
        return;
      }
      await sayFor(record, `${record.op}: tab ${record.tab_id} has not answered the check ${UNSURE_LIMIT} times in a row - counting the operation as lost`);
    }
  }
  // Was this worker unloaded after the op began, or did the page itself lose
  // it (reload, navigation) while the worker stayed up? The log says which.
  const slept = BORN_AT > (record.started_at || 0);
  const lostWhy = slept ? "after the extension slept" : "- the page no longer runs the operation";
  const lead = slept ? "the extension fell asleep mid-work" : "the operation vanished from the page (the page reloaded or left the address)";
  const reconciled = tab && !record.repeatable && !(await onErrorPage(tab.id)) ? await reconcileNonRepeatable(record, tab) : null;
  const left = await dropActive(record.op_id);
  const shared = Object.values(left || {}).some((held) => held.tab_id === record.tab_id);
  if (reconciled) {
    const unsure = Boolean(reconciled.payload.value && reconciled.payload.value.unsure);
    await sayFor(record, `${record.op}: ${reconciled.note} - ${unsure ? "not confirmed" : "counting it as done"}`);
    await transport.result(record.broker, record.op_id, { ...reconciled.payload, note: reconciled.note, code: unsure ? "send_unconfirmed" : "" });
  } else {
    await sayFor(record, `${record.op}: abandoned ${lostWhy} - not repeating`);
    await transport.result(record.broker, record.op_id, {
      status: "failed",
      note: record.repeatable
        ? `${lead} - the operation is not repeated; if it is still needed, run the command again`
        : tab
          ? `${lead}, a repeat would be unsafe, and no traces were found on the page - check the chat: webchat.py collect --task <task>`
          : `${lead}, and the tab is already closed - nothing to check against, check the chat: webchat.py collect --task <task>`,
      code: "operation_lost",
      value: { gave_up: true },
    });
  }
  if (tab && record.close && !shared) { await workspace.close(record.tab_id).catch(() => {}); }
  if (!Object.keys(left || {}).length) { await workspace.giveBack().catch(() => {}); }
  await workspace.closeWindowIfIdle(left).catch(() => {});
}

// A non-repeatable op (chat.send, chat.attach) is left to finish on its own:
// a refusal there would read as "not sent" and invite a second send.
async function judgeSilentPages() {
  for (const [opId, heard] of [...heardAt]) {
    if (Date.now() - heard < PAGE_SILENT_MS || working.has(opId)) { continue; }
    const record = (await active())[opId];
    if (!record) { heardAt.delete(opId); continue; }
    if (!record.repeatable || heardAt.get(opId) !== heard) { continue; }
    heardAt.delete(opId);
    await giveUpSilentPage(record, Date.now() - heard);
  }
}

async function giveUpSilentPage(record, quietMs) {
  const state = await tabState(record.tab_id);
  traceOp(record, "page.silent", { quiet_ms: quietMs, state });
  const left = await dropActive(record.op_id);
  tethered.delete(record.op_id);
  const shared = Object.values(left || {}).some((held) => held.tab_id === record.tab_id);
  const closing = !!record.close && record.tab_id !== null && !shared;
  const note = `${PAGE_SILENT_MARK} ${record.op}: tab ${record.tab_id} gives no signal for ${Math.round(quietMs / 1000)} s (${state})`
    + ` - ${closing ? "closed the tab" : "not touching the tab"}, not repeating the operation; if it is still needed, run the command again`;
  await sayFor(record, note);
  await transport.result(record.broker, record.op_id, { status: "failed", note, code: "tab_unresponsive" });
  if (closing) { await workspace.close(record.tab_id).catch(() => {}); }
  if (!Object.keys(left || {}).length) { await workspace.giveBack().catch(() => {}); }
  await workspace.closeWindowIfIdle(left).catch(() => {});
}

chrome.alarms.create(POLL_ALARM, { periodInMinutes: ALARM_MINUTES });
// A failing recover() must never cost the poll loop its restart.
chrome.alarms.onAlarm.addListener(() => recover().catch(() => {}).then(() => judgeSilentPages()).catch(() => {}).then(poll));
chrome.runtime.onInstalled.addListener(() => poll());
chrome.runtime.onStartup.addListener(() => poll());

// A worker that starts with ops still open was unloaded in the middle of them:
// the log must show that it happened, not leave it to guesswork.
async function announce() {
  const open = Object.values(await active());
  const manifest = chrome.runtime.getManifest();
  transport.trace("worker.start", {
    version: manifest.version, extension: chrome.runtime.id, born_at: BORN_AT,
    open_ops: open.map((record) => ({ op_id: record.op_id, op: record.op, tab: record.tab_id })),
  });
  if (!open.length) { return; }
  const settings = await transport.settings();
  await transport.say(settings.broker, "core", `the extension service process came up again mid-work: open ${open.map((record) => record.op).join(", ")} - waiting ${RETETHER_GRACE_MS / 1000} s for the pages to reconnect`);
}

announce().catch(() => {}).then(() => recover()).catch(() => {}).then(poll);

const ICON_SIZES = [16, 32, 48, 128];

function showEnabled(enabled) {
  const state = enabled ? "on" : "off";
  const path = Object.fromEntries(ICON_SIZES.map((size) => [size, `/icons/${state}-${size}.png`]));
  chrome.action.setIcon({ path }).catch(() => {});
}

chrome.storage.local.get({ enabled: true }).then((state) => showEnabled(state.enabled));
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.enabled) showEnabled(changes.enabled.newValue);
});

// The popup shows this at once when opened instead of waiting for the broker.
const STATUS_EVERY_MS = 10000;
let statusSnapshot = null;

async function saveStatus() {
  const settings = await transport.settings();
  if (settings.refused) return;
  statusSnapshot = await gatherStatus(settings.broker.replace(/\/$/, ""), statusSnapshot);
  await chrome.storage.session.set({ [STATUS_KEY]: statusSnapshot });
}

saveStatus().catch(() => {});
setInterval(() => saveStatus().catch(() => {}), STATUS_EVERY_MS);
