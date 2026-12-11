const WINDOW_KEY = "work_window";
const OWN_WINDOW_KEY = "work_window_is_mine";
const GROUPS_KEY = "tab_groups";
const GIVE_BACK_KEY = "tab_to_give_back";
const OWNERS_KEY = "tab_owners";
const CHATS_KEY = "chat_tabs";
const SESSIONS_KEY = "sessions";
const TAB_LOAD_MS = 90000;

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A conversation is recognised by its own number in the address, not by the whole address:
// the service appends to and changes the address right on the page, without a reload.
const chatKey = (address) => {
  let parsed = null;
  try {
    parsed = new URL(address);
  } catch (trouble) {
    return address;
  }
  for (const mark of ["/c/", "/chat/", "/s/"]) {
    const at = parsed.pathname.lastIndexOf(mark);
    if (at < 0) { continue; }
    const tail = parsed.pathname.slice(at + mark.length).split("/")[0];
    if (tail) { return `${parsed.host}:${tail}`; }
  }
  return `${parsed.host}${parsed.pathname.replace(/\/+$/, "")}`;
};

const CLOSE_TRIES = 3;
const CLOSE_RETRY_MS = 700;

const reason = (trouble) => String((trouble && trouble.message) || trouble);

const looked = async (read, missing) => {
  try {
    return { state: "open", item: await read() };
  } catch (trouble) {
    const error = reason(trouble);
    return { state: missing.test(error) ? "gone" : "unknown", error };
  }
};

// Chrome answers "No tab with id" / "No window with id" for what is gone; any other refusal leaves its fate unknown.
const lookTab = (tabId) => looked(() => chrome.tabs.get(tabId), /no tab with id/i);
const lookWindow = (windowId) => looked(() => chrome.windows.get(windowId), /no window with id/i);

// Closing the last tab of a window closes the window, and with it the whole browser when
// it is the only one: the owner's window gets a new tab first. Our own work window may close.
const keepWindowOpen = async (tab) => {
  if (!tab || tab.windowId === undefined) { return; }
  const stored = await chrome.storage.local.get({ [WINDOW_KEY]: null, [OWN_WINDOW_KEY]: true });
  if (stored[WINDOW_KEY] === tab.windowId && stored[OWN_WINDOW_KEY] !== false) { return; }
  const siblings = await chrome.tabs.query({ windowId: tab.windowId }).catch(() => []);
  if (siblings.length !== 1) { return; }
  const placed = await chrome.tabs.create({ windowId: tab.windowId, active: true }).catch((trouble) => ({ error: reason(trouble) }));
  transport.trace("tab.window_kept", { tab: tab.id, window: tab.windowId, new_tab: placed.id, error: placed.error || "" });
};

const removeTab = async (tabId, why) => {
  const before = await lookTab(tabId);
  if (before.state === "gone") {
    transport.trace("tab.close_skipped", { tab: tabId, why, reason: "the tab is already gone" });
    return "absent";
  }
  transport.trace("tab.close_requested", { tab: tabId, why, url: (before.item && before.item.url) || "", check_error: before.error || "" });
  await keepWindowOpen(before.item);
  let removeError = "";
  let last = before;
  for (let attempt = 1; attempt <= CLOSE_TRIES; attempt += 1) {
    removeError = "";
    await chrome.tabs.remove(tabId).catch((trouble) => { removeError = reason(trouble); });
    last = await lookTab(tabId);
    if (last.state === "gone") {
      transport.trace("tab.closed", { tab: tabId, why, attempt, remove_error: removeError });
      return "closed";
    }
    transport.trace("tab.close_retry", {
      tab: tabId, why, attempt, state: last.state,
      remove_error: removeError, check_error: last.error || "",
      url: (last.item && last.item.url) || "",
    });
    await pause(CLOSE_RETRY_MS);
  }
  transport.trace("tab.close_failed", {
    tab: tabId, why, tries: CLOSE_TRIES, state: last.state,
    remove_error: removeError,
    check_error: last.error || "",
    reason: last.state === "open" ? "the tab stayed open" : "could not check whether the tab closed",
    url: (last.item && last.item.url) || "",
  });
  return "failed";
};

const gone = (outcome) => outcome !== "failed";

let queue = Promise.resolve();

const lock = (job) => {
  const run = queue.then(job, job);
  queue = run.then(() => {}, () => {});
  return run;
};

const workspace = {
  async window(firstUrl) {
    const stored = await chrome.storage.local.get({ [WINDOW_KEY]: null, [OWN_WINDOW_KEY]: true });
    const known = stored[WINDOW_KEY];
    const mine = stored[OWN_WINDOW_KEY] !== false;
    const theirs = await this.windowOfUser(mine ? known : null);
    if (theirs !== null) {
      await chrome.storage.local.set({ [WINDOW_KEY]: theirs, [OWN_WINDOW_KEY]: false });
      transport.trace("window.chosen", { window: theirs, mine: false });
      return theirs;
    }
    if (known !== null && await chrome.windows.get(known).catch(() => null)) {
      transport.trace("window.chosen", { window: known, mine });
      return known;
    }
    const created = await chrome.windows.create({
      url: "about:blank",
      focused: false,
      state: "minimized",
    }).catch((error) => {
      transport.trace("window.create_failed", { error: String((error && error.message) || error) });
      return null;
    });
    if (!created) { return null; }
    const owners = await this.owners();
    for (const tab of created.tabs || []) { owners[tab.id] = ""; }
    await chrome.storage.local.set({ [WINDOW_KEY]: created.id, [OWN_WINDOW_KEY]: true, [OWNERS_KEY]: owners });
    transport.trace("window.created", { window: created.id, for_url: firstUrl || "", tabs: (created.tabs || []).map((tab) => tab.id) });
    return created.id;
  },

  async windowOfUser(skipId) {
    const suits = (one) => one && one.type === "normal" && !one.incognito && one.id !== skipId;
    const last = await chrome.windows.getLastFocused({ windowTypes: ["normal"] }).catch(() => null);
    if (suits(last)) { return last.id; }
    const all = await chrome.windows.getAll({ windowTypes: ["normal"] }).catch(() => []);
    const usable = all.filter(suits);
    return usable.length ? usable[0].id : null;
  },

  async isMyWindow() {
    const stored = await chrome.storage.local.get({ [OWN_WINDOW_KEY]: true });
    return stored[OWN_WINDOW_KEY] !== false;
  },

  async groups() {
    const stored = await chrome.storage.local.get({ [GROUPS_KEY]: {} });
    return stored[GROUPS_KEY] || {};
  },

  // Operations run side by side: two tabs gathered at once must not each make a group.
  async gather(tabId, windowId, title) {
    if (!chrome.tabGroups || !title) { return false; }
    return lock(async () => {
      const groups = await this.groups();
      const known = groups[title];
      const alive = known !== undefined && await chrome.tabGroups.get(known).catch(() => null);
      const joined = alive
        ? await chrome.tabs.group({ tabIds: [tabId], groupId: known }).catch(() => null)
        : null;
      const groupId = joined !== null && joined !== undefined
        ? joined
        : await chrome.tabs.group({ tabIds: [tabId], createProperties: { windowId } }).catch(() => null);
      if (groupId === null || groupId === undefined) {
        transport.trace("tab.group_failed", { tab: tabId, window: windowId, group_name: title });
        return false;
      }
      await chrome.tabGroups.update(groupId, { title, color: "blue" }).catch(() => {});
      transport.trace("tab.grouped", { tab: tabId, group: groupId, group_name: title, joined: joined !== null && joined !== undefined });
      groups[title] = groupId;
      await chrome.storage.local.set({ [GROUPS_KEY]: groups });
      return true;
    });
  },

  async raise(tabId) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) { return; }
    const stored = await chrome.storage.local.get({ [GIVE_BACK_KEY]: null });
    if (stored[GIVE_BACK_KEY] === null) {
      const [current] = await chrome.tabs.query({ active: true, windowId: tab.windowId }).catch(() => []);
      if (current && current.id !== tabId) {
        await chrome.storage.local.set({ [GIVE_BACK_KEY]: { tab: current.id, window: tab.windowId } });
      }
    }
    await chrome.tabs.update(tabId, { active: true }).catch(() => {});
    const host = await chrome.windows.get(tab.windowId).catch(() => null);
    transport.trace("tab.raised", { tab: tabId, window: tab.windowId, window_state: host ? host.state : "no window" });
    if (!host) { return; }
    const wake = host.state === "minimized" ? { state: "normal", focused: true } : { focused: true };
    await chrome.windows.update(tab.windowId, wake).catch(() => {});
  },

  async giveBack() {
    const stored = await chrome.storage.local.get({ [GIVE_BACK_KEY]: null });
    const held = stored[GIVE_BACK_KEY];
    if (!held) { return; }
    await chrome.storage.local.remove(GIVE_BACK_KEY);
    const alive = await chrome.tabs.get(held.tab).catch(() => null);
    transport.trace("tab.given_back", { tab: held.tab, alive: !!alive });
    if (alive) { await chrome.tabs.update(held.tab, { active: true }).catch(() => {}); }
  },

  async owners() {
    const stored = await chrome.storage.local.get({ [OWNERS_KEY]: {} });
    return stored[OWNERS_KEY] || {};
  },

  async disown(tabId) {
    return lock(async () => {
      const owners = await this.owners();
      delete owners[tabId];
      await chrome.storage.local.set({ [OWNERS_KEY]: owners });
    });
  },

  async closeWindowIfIdle(active) {
    if (Object.keys(active || {}).length) { return; }
    const stored = await chrome.storage.local.get({ [WINDOW_KEY]: null, [SESSIONS_KEY]: {} });
    if (stored[WINDOW_KEY] === null) { return; }
    if (Object.keys(stored[SESSIONS_KEY] || {}).length) { return; }
    await this.closeWorkWindow(stored[WINDOW_KEY]);
  },

  async closeWorkWindow(windowId) {
    await this.giveBack();
    if (!(await this.isMyWindow())) {
      await chrome.storage.local.remove([WINDOW_KEY, GROUPS_KEY]);
      return "not_mine";
    }
    let queryError = "";
    const tabs = await chrome.tabs.query({ windowId }).catch((trouble) => { queryError = reason(trouble); return null; });
    if (!tabs) {
      const seen = await lookWindow(windowId);
      if (seen.state === "gone") {
        await chrome.storage.local.remove(WINDOW_KEY);
        transport.trace("window.close_skipped", { window: windowId, reason: "the window is already gone" });
        return "absent";
      }
      transport.trace("window.close_failed", { window: windowId, stage: "query", state: seen.state, query_error: queryError, check_error: seen.error || "" });
      return "failed";
    }
    const owners = await this.owners();
    const strangers = tabs.filter((tab) => owners[tab.id] === undefined);
    if (strangers.length) {
      transport.trace("window.kept", { window: windowId, strangers: strangers.length });
      return "kept";
    }
    let removeError = "";
    await chrome.windows.remove(windowId).catch((trouble) => { removeError = reason(trouble); });
    const after = await lookWindow(windowId);
    if (after.state !== "gone") {
      transport.trace("window.close_failed", {
        window: windowId, stage: "remove", state: after.state, remove_error: removeError, check_error: after.error || "",
        reason: after.state === "open" ? "the window stayed open" : "could not check whether the window closed",
      });
      return "failed";
    }
    transport.trace("window.closed", { window: windowId, remove_error: removeError });
    await chrome.storage.local.remove(WINDOW_KEY);
    return "closed";
  },

  async closeEverythingMine(runId, spare = [], everyRun = false) {
    const kept = new Set(spare);
    const failed = [];
    const closed = [];
    const absent = [];
    let stored = "";
    await lock(async () => {
      const owners = await this.owners();
      const mine = Object.keys(owners).filter((tabId) => everyRun || owners[tabId] === runId).map(Number);
      for (const tabId of mine) {
        if (kept.has(tabId)) { continue; }
        const outcome = await removeTab(tabId, `cleanup of run ${runId || "-"}`);
        if (!gone(outcome)) {
          failed.push(tabId);
          continue;
        }
        (outcome === "closed" ? closed : absent).push(tabId);
        await this.forgetChatsOf(tabId);
        delete owners[tabId];
      }
      await chrome.storage.local.set({ [OWNERS_KEY]: owners }).catch((trouble) => { stored = reason(trouble); });
    });
    transport.trace("tabs.run_closed", { run: runId, closed, absent, failed, spared: [...kept], storage_error: stored });
    let windowOutcome = "";
    if (!Object.keys(await this.owners()).length) {
      const saved = await chrome.storage.local.get({ [WINDOW_KEY]: null });
      if (saved[WINDOW_KEY] !== null) { windowOutcome = await this.closeWorkWindow(saved[WINDOW_KEY]); }
    }
    return { kept: [...kept], failed, closed, absent, window: windowOutcome, storageError: stored };
  },

  async waitForLoad(tabId) {
    const started = Date.now();
    const until = started + TAB_LOAD_MS;
    let last = null;
    while (Date.now() < until) {
      const tab = await chrome.tabs.get(tabId).catch(() => null);
      if (!tab) {
        transport.trace("tab.load_failed", { tab: tabId, ms: Date.now() - started, reason: "tab disappeared" });
        throw new Error("tab disappeared");
      }
      last = tab;
      if (tab.status === "complete") {
        transport.trace("tab.loaded", { tab: tabId, ms: Date.now() - started, url: tab.url || "" });
        return tab;
      }
      await pause(400);
    }
    transport.trace("tab.load_failed", {
      tab: tabId, ms: Date.now() - started, reason: "page did not finish loading",
      status: last && last.status, url: last && (last.url || last.pendingUrl), discarded: last && last.discarded, frozen: last && last.frozen,
    });
    throw new Error("page did not finish loading");
  },

  /** Whether the tab is busy with an operation running right now. */
  async isBusy(tabId) {
    const stored = await chrome.storage.local.get({ active: {} });
    return Object.values(stored.active || {}).some((held) => held && held.tab_id === tabId);
  },

  /** The same as forgetTab, but without the lock - for calling from inside a critical section. */
  async dropSessionsOf(tabId) {
    const sessions = await this.sessions();
    let changed = false;
    for (const [id, known] of Object.entries(sessions)) {
      if (known === tabId) { delete sessions[id]; changed = true; }
    }
    if (changed) { await chrome.storage.local.set({ [SESSIONS_KEY]: sessions }); }
  },

  async chats() {
    const stored = await chrome.storage.local.get({ [CHATS_KEY]: {} });
    return stored[CHATS_KEY] || {};
  },

  async register(key, tabId) {
    const chats = await this.chats();
    if (chats[key] === tabId) { return; }
    chats[key] = tabId;
    await chrome.storage.local.set({ [CHATS_KEY]: chats });
  },

  async forgetChatsOf(tabId) {
    const chats = await this.chats();
    let changed = false;
    for (const [key, held] of Object.entries(chats)) {
      if (held === tabId) { delete chats[key]; changed = true; }
    }
    if (changed) { await chrome.storage.local.set({ [CHATS_KEY]: chats }); }
  },

  /** All own live tabs of this conversation: the remembered one and those open on it now. */
  async known(key) {
    const found = [];
    const chats = await this.chats();
    const remembered = chats[key];
    if (remembered !== undefined) {
      if (await chrome.tabs.get(remembered).catch(() => null)) {
        found.push(remembered);
      } else {
        delete chats[key];
        await chrome.storage.local.set({ [CHATS_KEY]: chats });
      }
    }
    const owners = await this.owners();
    for (const tabId of Object.keys(owners).map(Number)) {
      if (found.includes(tabId)) { continue; }
      const tab = await chrome.tabs.get(tabId).catch(() => null);
      if (tab && tab.url && chatKey(tab.url) === key) { found.push(tabId); }
    }
    return found;
  },

  /**
   * One conversation tab is shared by all: found - reused, not found - created.
   * Search and creation run under a shared lock, otherwise two runs each manage to create a tab.
   */
  async acquire(url, runId, groupTitle, alwaysNew = false) {
    const windowId = await lock(() => this.window(url));
    if (windowId === null) { throw new Error("could not open the working window"); }
    const key = chatKey(url);
    const held = await lock(async () => {
      const owners = await this.owners();
      // The project page is shared by all tasks: two tasks that opened it at once
      // would otherwise share one tab, and the second would get "tab busy".
      const found = alwaysNew ? [] : await this.known(key);
      if (found.length) {
        const [keep, ...extra] = found;
        // Duplicates left from earlier runs are collapsed right here:
        // the conversation goes on in one tab, not in four copies.
        const dropped = [];
        for (const doubled of extra) {
          const busy = await this.isBusy(doubled);
          if (busy) { continue; }
          if (!gone(await removeTab(doubled, "duplicate of the conversation tab"))) { continue; }
          dropped.push(doubled);
          await this.dropSessionsOf(doubled);
          delete owners[doubled];
        }
        // A busy tab is not taken by another run: otherwise its cleanup
        // would close it in the middle of the owner's work.
        if (!(await this.isBusy(keep))) { owners[keep] = runId || ""; }
        await chrome.storage.local.set({ [OWNERS_KEY]: owners });
        for (const doubled of dropped) { await this.forgetChatsOf(doubled); }
        await this.register(key, keep);
        transport.trace("tab.reused", { tab: keep, url, chat_key: key, doubles: extra, dropped, run: runId });
        return { tabId: keep, fresh: false, dropped: dropped.length };
      }
      const tabs = await chrome.tabs.query({ windowId });
      const spare = tabs.find((tab) => (tab.url === "about:blank" || tab.url === "chrome://newtab/")
        && owners[tab.id] !== undefined);
      const tab = spare
        ? await chrome.tabs.update(spare.id, { url })
        : await chrome.tabs.create({ windowId, url, active: false });
      // An own tab is always opened in the background, and the browser may put a background tab to sleep
      // to save memory. A sleeping tab does not run scripts: an injection into it
      // never returns, and the operation hits the waiting ceiling.
      await chrome.tabs.update(tab.id, { autoDiscardable: false }).catch(() => {});
      owners[tab.id] = runId || "";
      await chrome.storage.local.set({ [OWNERS_KEY]: owners });
      await this.register(key, tab.id);
      transport.trace(spare ? "tab.navigated" : "tab.created", { tab: tab.id, window: windowId, url, chat_key: key, run: runId });
      return { tabId: tab.id, fresh: true };
    });
    // A reused tab is reloaded in one case: it is unloaded
    // from memory (in the strip, but without content) - this is its only load.
    const standing = await chrome.tabs.get(held.tabId).catch(() => null);
    if (!held.fresh && standing && standing.discarded) {
      transport.trace("tab.reload", { tab: held.tabId, why: "unloaded from memory" });
      await chrome.tabs.reload(held.tabId).catch(() => {});
    }
    const grouped = await this.gather(held.tabId, windowId, groupTitle);
    if (held.fresh) { await pause(900); }
    // The tab is already open: whoever asked for it must know which one to close.
    const loaded = await this.waitForLoad(held.tabId).catch((trouble) => {
      trouble.tabId = held.tabId;
      trouble.fresh = held.fresh;
      throw trouble;
    });
    if (loaded && loaded.url) { await lock(() => this.register(chatKey(loaded.url), held.tabId)); }
    const all = await chrome.windows.getAll({ windowTypes: ["normal"] }).catch(() => []);
    return {
      tabId: held.tabId,
      fresh: held.fresh,
      dropped: held.dropped || 0,
      grouped,
      mine: await this.isMyWindow(),
      windows: all.length,
    };
  },

  async close(tabId) {
    if (!gone(await removeTab(tabId, "end of operation"))) { return false; }
    await this.forgetTab(tabId);
    await lock(() => this.forgetChatsOf(tabId));
    await this.disown(tabId);
    return true;
  },

  async sessions() {
    const stored = await chrome.storage.local.get({ [SESSIONS_KEY]: {} });
    return stored[SESSIONS_KEY] || {};
  },

  async remember(tabId) {
    return lock(async () => {
      const sessions = await this.sessions();
      const known = Object.entries(sessions).find(([, held]) => held === tabId);
      if (known) { return known[0]; }
      const id = `s-${Math.random().toString(36).slice(2, 8)}`;
      sessions[id] = tabId;
      await chrome.storage.local.set({ [SESSIONS_KEY]: sessions });
      return id;
    });
  },

  async tabOf(sessionId) {
    const sessions = await this.sessions();
    const tabId = sessions[sessionId];
    if (tabId === undefined) { return null; }
    const alive = await chrome.tabs.get(tabId).catch(() => null);
    if (!alive) {
      delete sessions[sessionId];
      await chrome.storage.local.set({ [SESSIONS_KEY]: sessions });
      return null;
    }
    return tabId;
  },

  async forgetTab(tabId) {
    return lock(() => this.dropSessionsOf(tabId));
  },
};
