(() => {
  if (globalThis.__webchat && globalThis.__webchat.dom) { return; }

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const asList = (value) => (value === undefined || value === null ? [] : [].concat(value));
  const clean = (value) => String(value || "")
    .replace(/[\u200B-\u200D\uFEFF\u00AD\uE000-\uF8FF]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const visible = (node) => !!node && (node.offsetParent !== null || node.getClientRects().length > 0);

  // core/worker.js importScripts this file too: only a real page records its steps.
  const inPage = typeof document !== "undefined";
  const TRACE_FLUSH_MS = 300;
  const TRACE_BATCH = 60;
  const traceBox = [];
  let traceTimer = null;

  const flushTrace = async () => {
    clearTimeout(traceTimer);
    traceTimer = null;
    if (!traceBox.length) { return; }
    const events = traceBox.splice(0);
    try {
      await chrome.runtime.sendMessage({ type: "trace", payload: { events } });
    } catch (error) {
      // The extension was reloaded under this page: nobody is left to hear it.
    }
  };

  const emit = (ev, fields = {}) => {
    if (!inPage) { return; }
    traceBox.push({ at: Date.now(), ev, op_id: (globalThis.__webchat && globalThis.__webchat.busy) || "", ...fields });
    if (traceBox.length >= TRACE_BATCH) { flushTrace(); return; }
    if (traceTimer === null) { traceTimer = setTimeout(flushTrace, TRACE_FLUSH_MS); }
  };

  const caller = () => {
    for (const line of String(new Error().stack || "").split("\n").slice(2)) {
      const found = line.match(/\/((?:core|sites)\/[\w.-]+\.js):(\d+)/);
      if (found && found[1] !== "core/page.js") { return `${found[1]}:${found[2]}`; }
    }
    return "";
  };

  const describe = (node, withText = true) => {
    if (!node || !node.tagName) { return String(node); }
    const attribute = (name) => (node.getAttribute(name) || "").slice(0, 60);
    const text = withText ? clean(node.innerText || node.textContent || "").slice(0, 50) : "";
    return [
      `${node.tagName.toLowerCase()}${node.id ? `#${node.id}` : ""}`,
      attribute("data-testid") && `[data-testid=${attribute("data-testid")}]`,
      attribute("aria-label") && `[aria-label="${attribute("aria-label")}"]`,
      attribute("role") && `[role=${attribute("role")}]`,
      text && `"${text}"`,
      visible(node) ? "" : "(invisible)",
    ].filter(Boolean).join(" ");
  };

  if (inPage && !globalThis.__webchatFetch) {
    const nativeFetch = globalThis.fetch.bind(globalThis);
    globalThis.__webchatFetch = nativeFetch;
    globalThis.fetch = async (input, init) => {
      const url = typeof input === "string" ? input : (input && input.url) || String(input);
      const method = (init && init.method) || (input && input.method) || "GET";
      const started = Date.now();
      const from = caller();
      try {
        const response = await nativeFetch(input, init);
        emit("net.fetch", {
          from, method, url, status: response.status, ms: Date.now() - started,
          type: response.headers.get("content-type") || "", length: response.headers.get("content-length") || "",
        });
        return response;
      } catch (error) {
        emit("net.fetch_failed", { from, method, url, ms: Date.now() - started, error: String((error && error.message) || error) });
        throw error;
      }
    };
  }

  const collect = (selectors, keep) => {
    const found = [];
    for (const selector of asList(selectors)) {
      for (const node of Array.from(document.querySelectorAll(selector))) {
        if (keep(node) && !found.includes(node)) { found.push(node); }
      }
    }
    return found;
  };

  const all = (selectors) => collect(selectors, visible);

  const pick = (selectors) => {
    for (const selector of asList(selectors)) {
      const found = Array.from(document.querySelectorAll(selector)).filter(visible);
      if (found.length) { return found; }
    }
    return [];
  };

  const one = (selectors) => pick(selectors)[0] || null;
  const last = (selectors) => { const found = pick(selectors); return found.length ? found[found.length - 1] : null; };

  const label = (node) => clean(
    (node && (node.getAttribute("aria-label") || node.getAttribute("title") || node.innerText || node.textContent)) || ""
  );

  const holds = (haystack, needle) => !!needle && clean(haystack).toLowerCase().includes(clean(needle).toLowerCase());
  const holdsAny = (haystack, needles) => asList(needles).some((needle) => holds(haystack, needle));

  const byLabel = (selectors, words) => all(selectors).filter((node) => holdsAny(label(node), words));

  const hidden = (selectors) => collect(selectors, () => true);

  const waitFor = async (probe, limitMs) => {
    const from = caller();
    const started = Date.now();
    const until = started + limitMs;
    for (;;) {
      const value = await probe();
      if (value) {
        emit("dom.wait", { from, found: true, ms: Date.now() - started, limit_ms: limitMs });
        return value;
      }
      if (Date.now() >= until) {
        emit("dom.wait", { from, found: false, ms: Date.now() - started, limit_ms: limitMs });
        return null;
      }
      await sleep(200);
    }
  };

  const click = (node, rich) => {
    node.scrollIntoView({ block: "center" });
    const box = node.getBoundingClientRect();
    const x = Math.round(box.left + box.width / 2);
    const y = Math.round(box.top + box.height / 2);
    const under = document.elementFromPoint(x, y);
    const target = under && (node === under || node.contains(under)) ? under : node;
    emit("dom.click", {
      from: caller(), node: describe(node), x, y, rich: !!rich,
      hit: target === node ? "the node itself" : target === under ? `nested ${describe(under, false)}` : "the node is covered, the event goes to the node itself",
      covered_by: under && target !== under ? describe(under, false) : "",
    });
    const options = rich
      ? {
        bubbles: true, cancelable: true, composed: true, view: window,
        button: 0, detail: 1, pointerId: 1, pointerType: "mouse", isPrimary: true, clientX: x, clientY: y,
      }
      : { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y };
    for (const kind of ["pointerover", "pointermove", "mouseover", "mousemove",
      "pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
      const Kind = kind.startsWith("pointer") && window.PointerEvent ? PointerEvent : MouseEvent;
      target.dispatchEvent(new Kind(kind, options));
    }
  };

  const hover = async (node) => {
    emit("dom.hover", { from: caller(), node: describe(node) });
    node.scrollIntoView({ block: "center" });
    const box = node.getBoundingClientRect();
    const options = {
      bubbles: true, cancelable: true, composed: true, view: window,
      pointerId: 1, pointerType: "mouse", isPrimary: true,
      clientX: Math.round(box.left + box.width / 2), clientY: Math.round(box.top + box.height / 2),
    };
    for (const kind of ["pointerover", "pointerenter", "mouseover", "mouseenter", "pointermove", "mousemove"]) {
      const Kind = kind.startsWith("pointer") && window.PointerEvent ? PointerEvent : MouseEvent;
      node.dispatchEvent(new Kind(kind, options));
    }
    await sleep(300);
  };

  const pressKey = async (node, key) => {
    emit("dom.key", { from: caller(), key, node: describe(node, false) });
    for (const kind of ["keydown", "keypress", "keyup"]) {
      node.dispatchEvent(new KeyboardEvent(kind, {
        key, code: key, keyCode: key === "Enter" ? 13 : 0, which: key === "Enter" ? 13 : 0,
        bubbles: true, cancelable: true,
      }));
    }
    await sleep(150);
  };

  const valueSetter = (node) => {
    let proto = Object.getPrototypeOf(node);
    while (proto) {
      const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
      if (descriptor && descriptor.set) { return descriptor.set; }
      proto = Object.getPrototypeOf(proto);
    }
    return null;
  };

  const readField = (node) => (node && (node.value !== undefined ? node.value : node.innerText)) || "";

  const selectAll = (node) => {
    const range = document.createRange();
    range.selectNodeContents(node);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  };

  const wipe = (node) => {
    if (node.value !== undefined) {
      const setter = valueSetter(node);
      if (setter) { setter.call(node, ""); } else { node.value = ""; }
      node.dispatchEvent(new Event("input", { bubbles: true }));
      return;
    }
    selectAll(node);
    document.execCommand("delete", false);
  };

  const paste = (node, value) => {
    const transfer = new DataTransfer();
    transfer.setData("text/plain", value);
    node.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
  };


  const holdsWhole = (node, value) => {
    const written = clean(readField(node));
    const wanted = clean(value);
    if (!wanted) { return true; }
    return written.length >= Math.floor(wanted.length * 0.98)
      && written.length <= Math.ceil(wanted.length * 1.02) + 2
      && written.includes(wanted.slice(0, 60));
  };

  // guard - an optional check "the service has already turned the paste into an attachment":
  // it returned a non-empty reason - there will be no second way and no repeat, otherwise
  // the text would land in the field on top of the already created attachment (a duplicate question).
  // The result is then false, and the caller decides what happened.
  const fill = async (node, value, guard) => {
    const from = caller();
    const started = Date.now();
    const kind = node.value !== undefined ? "value field" : "contenteditable";
    const told = (way, ok) => emit("dom.fill", {
      from, node: describe(node, false), kind, chars: String(value).length, way, ok,
      written: clean(readField(node)).length, ms: Date.now() - started,
    });
    node.scrollIntoView({ block: "center" });
    node.click();
    node.focus();
    const ways = node.value !== undefined
      ? [
        () => {
          const setter = valueSetter(node);
          if (setter) { setter.call(node, value); } else { node.value = value; }
          node.dispatchEvent(new Event("input", { bubbles: true }));
          node.dispatchEvent(new Event("change", { bubbles: true }));
        },
        () => { node.focus(); document.execCommand("insertText", false, value); },
        () => paste(node, value),
      ]
      : [
        () => { selectAll(node); paste(node, value); },
        () => { node.focus(); document.execCommand("insertText", false, value); },
      ];
    const stopped = () => (typeof guard === "function" ? String(guard() || "") : "");
    for (const [index, way] of ways.entries()) {
      const before = stopped();
      if (before) { told(`interrupted before way ${index + 1}: ${before}`, false); return false; }
      wipe(node);
      await sleep(60);
      way();
      for (let tick = 0; tick < 12; tick += 1) {
        await sleep(120);
        if (holdsWhole(node, value)) {
          told(`${index + 1} of ${ways.length}`, true);
          return true;
        }
        const reason = stopped();
        if (reason) { told(`interrupted at way ${index + 1}: ${reason}`, false); return false; }
      }
    }
    const whole = holdsWhole(node, value);
    told(`all ${ways.length} ways`, whole);
    return whole;
  };

  const escape = () => {
    emit("dom.escape", { from: caller(), focused: document.activeElement ? describe(document.activeElement, false) : "" });
    const event = () => new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true });
    if (document.activeElement) { document.activeElement.dispatchEvent(event()); }
    document.body.dispatchEvent(event());
  };

  const menu = {
    async open(openerSelectors, itemSelectors) {
      if (all(itemSelectors).length) { return all(itemSelectors); }
      const opener = await waitFor(() => one(openerSelectors), 10000);
      if (!opener) { return null; }
      for (let attempt = 0; attempt < 3; attempt += 1) {
        click(one(openerSelectors) || opener);
        const found = await waitFor(() => {
          const items = all(itemSelectors);
          return items.length ? items : null;
        }, 2500);
        if (found) { return found; }
        await sleep(800);
      }
      return null;
    },
    async choose(openerSelectors, itemSelectors, words) {
      const from = caller();
      const items = await menu.open(openerSelectors, itemSelectors);
      if (!items) {
        emit("dom.menu", { from, wanted: asList(words), opened: false, ok: false });
        return { ok: false, offered: [], chosen: "" };
      }
      const offered = items.map(label);
      const wanted = items.find((node) => holdsAny(label(node), words));
      emit("dom.menu", { from, wanted: asList(words), opened: true, offered, chosen: wanted ? label(wanted) : "", ok: !!wanted });
      if (!wanted) { escape(); return { ok: false, offered, chosen: "" }; }
      const chosen = label(wanted);
      click(wanted);
      await sleep(600);
      escape();
      return { ok: true, offered, chosen };
    },
  };

  const dom = {
    sleep, asList, clean, visible, all, hidden, pick, one, last, label, holds, holdsAny, byLabel,
    waitFor, click, hover, pressKey, fill, readField, holdsWhole, wipe, escape, menu,
    trace: (ev, fields) => emit(ev, { from: caller(), ...(fields || {}) }),
  };

  class Refusal extends Error {
    constructor(status, note, value) { super(note || status); this.status = status; this.note = note || ""; this.value = value || {}; }
  }

  const talk = async (type, opId, payload) => {
    const attempts = type === "result" ? 6 : 1;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      try {
        return await chrome.runtime.sendMessage({ type, op_id: opId, payload });
      } catch (error) {
        if (attempt + 1 === attempts) { return null; }
        await sleep(1500 * (attempt + 1));
      }
    }
    return null;
  };

  // While an operation runs on the page, it keeps an open port to the service
  // process and sends a mark through it every 20 s: a message on a long-lived port does not let
  // Chrome unload an idle process (Chrome 114+), and the open port itself
  // tells the process that the operation is alive. If the process is unloaded anyway - the port
  // breaks, and the page reconnects: the connection wakes the process.
  const BEAT_MS = 20000;
  const RETETHER_LIMIT = 20;

  const tether = (opId) => {
    let port = null;
    let released = false;
    let broken = 0;
    const connect = () => {
      if (released) { return; }
      try {
        port = chrome.runtime.connect({ name: `op:${opId}` });
      } catch (error) {
        port = null;
        return;
      }
      port.onDisconnect.addListener(() => {
        void chrome.runtime.lastError;
        port = null;
        if (released || broken >= RETETHER_LIMIT) { return; }
        broken += 1;
        setTimeout(connect, 1000);
      });
    };
    connect();
    const beat = setInterval(() => {
      if (!port) { return; }
      try { port.postMessage({ beat: Date.now() }); } catch (error) { port = null; }
    }, BEAT_MS);
    return {
      release() {
        released = true;
        clearInterval(beat);
        if (port) { try { port.disconnect(); } catch (error) { /* already gone */ } }
      },
    };
  };

  globalThis.__webchat = {
    dom,
    busy: "",
    running: [],
    sites: {},
    register(site) { this.sites[site.key] = site; },
    async run(opId, siteKey, opName, args, overrides, limit) {
      const site = this.sites[siteKey];
      if (!site) {
        talk("result", opId, { status: "failed", note: `the service file ${siteKey} did not load` });
        return;
      }
      const builtin = opName === "inspect";
      const spec = builtin ? null : site.ops[opName];
      if (!builtin && !spec) {
        talk("result", opId, { status: "unsupported", note: `${site.title} cannot do ${opName}` });
        return;
      }
      const context = {
        site,
        dom,
        selectors: { ...(site.selectors || {}), ...(overrides || {}) },
        limit: Number(limit) || 0,
        log: (text) => talk("log", opId, String(text)),
        report: (payload) => talk("progress", opId, payload),
        focus: () => chrome.runtime.sendMessage({ type: "focus-tab" }).catch(() => {}),
        refuse: (status, note, value) => { throw new Refusal(status, note, value); },
      };
      this.busy = opId;
      this.running.push(opId);
      const held = tether(opId);
      const started = Date.now();
      emit("op.start", {
        op: opName, args: args || {}, url: location.href, title: document.title, ready: document.readyState,
        visibility: document.visibilityState, focused: document.hasFocus(), overrides: Object.keys(overrides || {}),
        running: [...this.running],
      });
      let outcome;
      try {
        // Login is checked with the service itself before any operation except
        // reconnaissance: a page without login draws a lightweight layout with its own
        // input field, and by markup it looked like "the input field did not
        // appear", or even as a usable field for an anonymous question.
        // Login is judged by the page itself, without a request to the service: a login
        // button or the lightweight logged-out layout means "not logged in".
        const signedIn = builtin ? null : (dom.pick(context.selectors.login_marker || []).length ? false : null);
        if (signedIn !== null) { emit("auth.check", { signed_in: signedIn }); }
        if (signedIn === false && opName !== "probe") {
          context.refuse("failed", `${site.title}: you are not logged in - log in in the browser (the service gives a session without login)`);
        }
        // The steps of a new chat (mode, model, effort, attachments, send) carry
        // the project address: a page that the service moved away from the project after
        // chat.open would otherwise create a chat outside the project or wait a minute for the input
        // field on the main page.
        const project = (args && args.project && args.project.url) || "";
        if (project && !builtin && opName !== "chat.open" && !opName.startsWith("project.")) {
          await __recipes.standIn(context, project, " between the steps of the new chat");
        }
        const value = builtin
          ? { trace: await __recipes.inspect(context, (args || {}).steps) }
          : (await spec(context, args || {})) || {};
        if (opName === "probe" && value && typeof value === "object") { value.signed_in = signedIn; }
        outcome = { status: "done", value };
      } catch (error) {
        outcome = error instanceof Refusal
          ? { status: error.status, note: error.note, value: error.value }
          : { status: "failed", note: `operation failed: ${String((error && error.message) || error)}` };
        if (!(error instanceof Refusal)) {
          emit("op.crashed", { error: String((error && error.stack) || error).slice(0, 1500) });
        }
      }
      const answer = outcome.value && typeof outcome.value.text === "string" ? outcome.value.text : null;
      emit("op.end", {
        op: opName, status: outcome.status, note: outcome.note, ms: Date.now() - started, url: location.href,
        value_keys: Object.keys(outcome.value || {}), chars: answer === null ? undefined : answer.length,
      });
      await flushTrace();
      // An operation counts as alive until its result is accepted: otherwise in the gap between
      // the end of work and the delivery of the result the service process sees the page
      // as free and declares the operation abandoned.
      try {
        await talk("result", opId, outcome);
      } finally {
        held.release();
        this.running = this.running.filter((one) => one !== opId);
        if (this.busy === opId) { this.busy = this.running[this.running.length - 1] || ""; }
      }
    },
  };
})();
