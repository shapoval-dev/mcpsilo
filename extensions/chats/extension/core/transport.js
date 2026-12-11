const BROKER_DEFAULT = "http://127.0.0.1:8766";
const PENDING_KEY = "pending_results";
const PENDING_LIMIT = 20;
// A hung local request would stop the poll loop for good: every call has a ceiling.
const REQUEST_MS = 15000;

const LOOPBACK = /^https?:\/\/(127\.0\.0\.1|\[::1\]|localhost)(:\d+)?$/;
const TRACE_FLUSH_MS = 400;
const TRACE_BATCH = 80;
const TRACE_HELD_LIMIT = 2000;

const transport = {
  local(address) {
    return LOOPBACK.test(String(address || "").replace(/\/$/, ""));
  },

  async settings() {
    const stored = await chrome.storage.local.get({ broker: BROKER_DEFAULT, enabled: true });
    if (!this.local(stored.broker)) {
      return { ...stored, broker: BROKER_DEFAULT, enabled: false, refused: stored.broker };
    }
    return stored;
  },

  async post(broker, path, payload) {
    const response = await fetch(`${broker}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload || {}),
      signal: AbortSignal.timeout(REQUEST_MS),
    });
    if (!response.ok && response.status !== 404) {
      throw new Error(`the broker answered ${response.status}`);
    }
    return response.json().catch(() => ({}));
  },

  async next(broker, waitSeconds) {
    const response = await fetch(`${broker}/next?wait=${waitSeconds}&born_at=${BORN_AT}`, { signal: AbortSignal.timeout((waitSeconds + 10) * 1000) });
    if (!response.ok) { throw new Error(`the broker answered ${response.status}`); }
    const body = await response.json();
    return body && body.op_id ? body : null;
  },

  async selectors(broker) {
    const response = await fetch(`${broker}/selectors`, { signal: AbortSignal.timeout(REQUEST_MS) });
    return response.ok ? response.json() : {};
  },

  say(broker, source, text, context = {}) {
    return this.post(broker, "/log", { source, text, ...context }).catch(() => {});
  },

  traced: [],
  traceTimer: null,

  trace(ev, fields = {}, src = "ext") {
    this.traced.push({ at: Date.now(), src, ev, ...fields });
    if (this.traced.length > TRACE_HELD_LIMIT) { this.traced.splice(0, this.traced.length - TRACE_HELD_LIMIT); }
    if (this.traced.length >= TRACE_BATCH) { this.flushTrace(); return; }
    if (this.traceTimer === null) { this.traceTimer = setTimeout(() => this.flushTrace(), TRACE_FLUSH_MS); }
  },

  async flushTrace() {
    clearTimeout(this.traceTimer);
    this.traceTimer = null;
    const batch = this.traced.splice(0);
    if (!batch.length) { return; }
    const { broker } = await this.settings();
    await this.post(broker, "/trace", { events: batch }).catch(() => {
      this.traced.unshift(...batch.slice(-TRACE_HELD_LIMIT));
    });
  },

  wire(broker, payload) {
    return this.post(broker, "/wire", payload).catch(() => {});
  },

  progress(broker, opId, payload) {
    return this.post(broker, `/op/${opId}/progress`, payload);
  },

  // Runs whose kept tab nobody will use: a held result reached a broker that no longer awaited it.
  released: [],

  unclaimed(reply) {
    return !!reply && (reply.ok === false || reply.outcome === "duplicate");
  },

  // The broker's reply, or null when the result is held until the broker is back.
  // runId goes with a result that keeps its tab open for the command.
  async result(broker, opId, payload, runId = "") {
    const told = { op_id: opId, status: payload.status, note: payload.note };
    let reply = null;
    try {
      reply = await this.post(broker, `/op/${opId}/result`, payload);
    } catch (error) {
      this.trace("result.held", { ...told, error: String((error && error.message) || error) });
      await this.hold(opId, payload, runId).catch((trouble) => {
        this.trace("result.lost", { ...told, error: String((trouble && trouble.message) || trouble) });
      });
      return null;
    }
    this.trace("result.sent", { ...told, outcome: (reply && reply.outcome) || "" });
    await this.flush(broker).catch((error) => this.trace("result.flush_failed", { error: String((error && error.message) || error) }));
    return reply;
  },

  pendingChain: Promise.resolve(),

  changePending(change) {
    const run = this.pendingChain.then(async () => {
      const stored = await chrome.storage.local.get({ [PENDING_KEY]: [] });
      await chrome.storage.local.set({ [PENDING_KEY]: change(stored[PENDING_KEY]) });
    });
    this.pendingChain = run.catch(() => {});
    return run;
  },

  async hold(opId, payload, runId = "") {
    await this.changePending((pending) => {
      const kept = [...pending, { op_id: opId, payload, run_id: runId, held_at: Date.now() }];
      const dropped = kept.splice(0, Math.max(0, kept.length - PENDING_LIMIT));
      if (dropped.length) {
        this.trace("result.lost", { op_ids: dropped.map((item) => item.op_id), error: `more than ${PENDING_LIMIT} results waiting - the oldest dropped` });
      }
      return kept;
    });
  },

  flushing: null,

  flush(broker) {
    if (!this.flushing) {
      this.flushing = this.flushOnce(broker).finally(() => { this.flushing = null; });
    }
    return this.flushing;
  },

  async flushOnce(broker) {
    const stored = await chrome.storage.local.get({ [PENDING_KEY]: [] });
    const pending = stored[PENDING_KEY];
    if (!pending.length) { return; }
    const sent = new Set();
    for (const item of pending) {
      try {
        const reply = await this.post(broker, `/op/${item.op_id}/result`, item.payload);
        this.trace("result.flushed", { op_id: item.op_id, status: item.payload.status, held_ms: Date.now() - item.held_at, outcome: (reply && reply.outcome) || "" });
        if (item.run_id && this.unclaimed(reply)) { this.released.push(item.run_id); }
        sent.add(`${item.op_id}:${item.held_at}`);
      } catch (error) {
        this.trace("result.flush_failed", { op_id: item.op_id, error: String((error && error.message) || error) });
      }
    }
    await this.changePending((current) => current.filter((item) => !sent.has(`${item.op_id}:${item.held_at}`)));
  },
};
