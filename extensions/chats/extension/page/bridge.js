(() => {
  const MARK = "webchat-wire";
  let held = [];
  let timer = null;

  let orphaned = false;

  const alive = () => {
    try {
      return !orphaned && !!(chrome.runtime && chrome.runtime.id);
    } catch (error) {
      return false;
    }
  };

  const deliver = () => {
    timer = null;
    const batch = held;
    held = [];
    if (!batch.length || !alive()) { return; }
    try {
      const sent = chrome.runtime.sendMessage({ type: "wire", url: location.href, batch });
      if (sent && typeof sent.catch === "function") { sent.catch(() => {}); }
    } catch (error) {
      orphaned = true;
    }
  };

  window.addEventListener("message", (event) => {
    if (event.source !== window || !alive()) { return; }
    const body = event.data;
    if (!body || body.mark !== MARK || !Array.isArray(body.batch)) { return; }
    held.push(...body.batch);
    if (held.length > 400) { deliver(); return; }
    if (timer === null) { timer = setTimeout(deliver, 250); }
  });
})();
