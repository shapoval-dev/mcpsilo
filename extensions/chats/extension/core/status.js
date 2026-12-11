const STATUS_KEY = "status_snapshot";
const STATUS_TIMEOUT_MS = 2000;
const STATUS_OPS_READ = 200;

class BadReply extends Error {}

async function readBroker(broker, path) {
  const response = await fetch(`${broker}${path}`, { signal: AbortSignal.timeout(STATUS_TIMEOUT_MS) });
  if (!response.ok) throw new BadReply(`HTTP ${response.status}`);
  return response.json().catch(() => { throw new BadReply("not JSON"); });
}

// One look at the broker: health, chats and recent errors. downs counts
// unreachable looks in a row, so one slow answer is not called a failure.
async function gatherStatus(broker, previous) {
  const snapshot = { downs: 0 };
  try {
    const health = await readBroker(broker, "/health");
    if (!health || health.ok !== true || typeof health.worker_seen_at !== "number") throw new BadReply("unexpected /health reply");
    if (typeof health.now !== "number") health.now = Date.now() / 1000;
    snapshot.health = health;
  } catch (error) {
    snapshot.fault = error instanceof BadReply ? "bad" : "down";
    snapshot.downs = snapshot.fault === "down" ? ((previous && previous.downs) || 0) + 1 : 0;
    return snapshot;
  }
  try {
    const [ops, waits, problems] = await Promise.all([
      readBroker(broker, `/ops?limit=${STATUS_OPS_READ}`),
      readBroker(broker, "/waits"),
      readBroker(broker, "/problems").catch(() => ({ ops: [] })),
    ]);
    if (!Array.isArray(ops.ops) || !Array.isArray(waits.waits) || !Array.isArray(problems.ops)) throw new BadReply("unexpected list reply");
    snapshot.ops = ops.ops;
    snapshot.waits = waits.waits;
    snapshot.problems = problems.ops;
  } catch {
    snapshot.listsFailed = true;
  }
  return snapshot;
}
