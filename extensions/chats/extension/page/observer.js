(() => {
  if (window.__wireObserver) { return; }
  const MARK = "webchat-wire";
  const nonce = Math.random().toString(36).slice(2) + Date.now().toString(36);
  const installedAt = performance.now();
  let seq = 0;
  let streamCounter = 0;

  const outbox = [];
  let flushTimer = null;

  const post = (event) => {
    event.seq = seq += 1;
    event.at = Date.now();
    outbox.push(event);
    if (flushTimer !== null) { return; }
    flushTimer = setTimeout(() => {
      flushTimer = null;
      const batch = outbox.splice(0, outbox.length);
      window.postMessage({ mark: MARK, nonce, batch }, window.location.origin);
    }, 24);
  };

  const streamId = () => `${nonce.slice(0, 6)}-w${streamCounter += 1}`;

  const interesting = (url) => {
    const text = String(url || "");
    if (/\.(png|jpe?g|gif|webp|svg|ico|woff2?|ttf|css|mp4|webm)(\?|$)/i.test(text)) { return false; }
    return /\/(api|backend-api|ces|f)\//.test(text) || /completion|conversation|chat_requirements|message/i.test(text);
  };

  const cap = (text, limit = 200000) => (text.length > limit ? text.slice(0, limit) + "…[truncated]" : text);

  const readBody = async (input, init) => {
    try {
      if (init && init.body !== undefined && typeof init.body === "string") { return cap(init.body, 40000); }
      if (input instanceof Request) { return cap(await input.clone().text(), 40000); }
    } catch (error) { return `[body could not be read: ${error}]`; }
    return "";
  };

  const drain = async (response, id, url) => {
    const kind = String(response.headers.get("content-type") || "");
    let clone;
    try { clone = response.clone(); } catch (error) {
      post({ type: "stream.skip", id, url, note: String(error) });
      return;
    }
    if (!clone.body) {
      post({ type: "stream.body", id, url, kind, text: cap(await clone.text().catch(() => "")) });
      post({ type: "stream.end", id, url, reason: "no stream" });
      return;
    }
    const reader = clone.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let total = 0;
    try {
      for (;;) {
        const step = await reader.read();
        if (step.done) { break; }
        const piece = decoder.decode(step.value, { stream: true });
        total += piece.length;
        post({ type: "stream.chunk", id, url, kind, text: cap(piece, 20000) });
      }
      post({ type: "stream.end", id, url, kind, chars: total, reason: "stream closed" });
    } catch (error) {
      post({ type: "stream.end", id, url, kind, chars: total, reason: `broke off: ${error}` });
    }
  };

  // The page's own load of a conversation, kept whole: the extension reads the answer from it
  // instead of asking the service a second time (a second request ran into 429).
  const CONVERSATION = /\/(?:backend-api\/conversations?|chat_conversations)\/([0-9a-f-]{36})(?:\?|$)/i;
  const held = new Map();
  const HELD_LIMIT = 4;
  const keep = (url, response) => {
    const found = String(url || "").match(CONVERSATION);
    if (!found || !response.ok) { return; }
    let copy;
    try { copy = response.clone(); } catch (error) { return; }
    copy.text().then((text) => {
      held.delete(found[1]);
      held.set(found[1], text);
      while (held.size > HELD_LIMIT) { held.delete(held.keys().next().value); }
    }).catch(() => {});
  };
  window.addEventListener("message", (event) => {
    const ask = event.data;
    if (event.source !== window || !ask || ask.mark !== "webchat-held-ask") { return; }
    window.postMessage({ mark: "webchat-held-reply", key: ask.key, text: held.get(String(ask.id)) || "" }, window.location.origin);
  });

  const originalFetch = window.fetch;
  window.fetch = function (input, init) {
    const url = typeof input === "string" ? input : (input && input.url) || "";
    const method = (init && init.method) || (input instanceof Request ? input.method : "GET");
    if (!interesting(url)) { return originalFetch.apply(this, arguments); }
    const id = streamId();
    const started = Date.now();
    readBody(input, init).then((body) => post({ type: "request", id, url, method, body, transport: "fetch" }));
    return originalFetch.apply(this, arguments).then((response) => {
      post({
        type: "response", id, url, method, status: response.status,
        kind: String(response.headers.get("content-type") || ""), waited: Date.now() - started,
      });
      drain(response, id, url);
      if (method.toUpperCase() === "GET") { keep(url, response); }
      return response;
    }, (error) => {
      post({ type: "response.failed", id, url, method, note: String(error) });
      throw error;
    });
  };

  const OriginalXHR = window.XMLHttpRequest;
  const openOf = OriginalXHR.prototype.open;
  const sendOf = OriginalXHR.prototype.send;
  OriginalXHR.prototype.open = function (method, url) {
    this.__wire = { id: streamId(), url: String(url), method: String(method), read: 0 };
    return openOf.apply(this, arguments);
  };
  OriginalXHR.prototype.send = function (body) {
    const own = this.__wire;
    if (own && interesting(own.url)) {
      post({ type: "request", id: own.id, url: own.url, method: own.method, transport: "xhr", body: cap(String(body || ""), 40000) });
      this.addEventListener("readystatechange", () => {
        if (this.readyState < 3) { return; }
        let text = "";
        try { text = this.responseText || ""; } catch (error) { return; }
        if (text.length > own.read) {
          post({ type: "stream.chunk", id: own.id, url: own.url, text: cap(text.slice(own.read), 20000) });
          own.read = text.length;
        }
        if (this.readyState === 4) {
          post({ type: "stream.end", id: own.id, url: own.url, status: this.status, chars: own.read, reason: "xhr closed" });
        }
      });
    }
    return sendOf.apply(this, arguments);
  };

  const OriginalWS = window.WebSocket;
  window.WebSocket = function (url, protocols) {
    const socket = protocols === undefined ? new OriginalWS(url) : new OriginalWS(url, protocols);
    const id = streamId();
    post({ type: "socket.open", id, url: String(url) });
    socket.addEventListener("message", (event) => {
      const data = event.data;
      if (typeof data === "string") {
        post({ type: "stream.chunk", id, url: String(url), transport: "ws", text: cap(data, 20000) });
        return;
      }
      if (data && typeof data.text === "function") {
        data.text().then((text) => post({ type: "stream.chunk", id, url: String(url), transport: "ws", text: cap(text, 20000) }));
      }
    });
    socket.addEventListener("close", () => post({ type: "stream.end", id, url: String(url), transport: "ws", reason: "socket closed" }));
    const sendOfSocket = socket.send.bind(socket);
    socket.send = (payload) => {
      if (typeof payload === "string") { post({ type: "socket.send", id, url: String(url), text: cap(payload, 8000) }); }
      return sendOfSocket(payload);
    };
    return socket;
  };
  window.WebSocket.prototype = OriginalWS.prototype;
  Object.assign(window.WebSocket, OriginalWS);

  const OriginalES = window.EventSource;
  if (OriginalES) {
    window.EventSource = function (url, config) {
      const source = config === undefined ? new OriginalES(url) : new OriginalES(url, config);
      const id = streamId();
      post({ type: "socket.open", id, url: String(url), transport: "sse" });
      source.addEventListener("message", (event) => {
        post({ type: "stream.chunk", id, url: String(url), transport: "sse", text: cap(String(event.data || ""), 20000) });
      });
      source.addEventListener("error", () => post({ type: "stream.end", id, url: String(url), transport: "sse", reason: "event source failed" }));
      return source;
    };
    window.EventSource.prototype = OriginalES.prototype;
    Object.assign(window.EventSource, OriginalES);
  }

  const earlier = () => {
    try {
      return performance.getEntriesByType("resource")
        .filter((entry) => (entry.initiatorType === "fetch" || entry.initiatorType === "xmlhttprequest") && interesting(entry.name))
        .filter((entry) => entry.startTime < installedAt)
        .map((entry) => ({ url: entry.name, at: Math.round(entry.startTime) }));
    } catch (error) { return []; }
  };

  window.__wireObserver = { nonce, installedAt };
  post({ type: "installed", url: location.href, readyState: document.readyState, missed: earlier() });

  // freeze and resume fire at the document without bubbling: window hears them only in capture.
  addEventListener("freeze", () => post({ type: "lifecycle", state: "freeze" }), { capture: true });
  addEventListener("resume", () => post({ type: "lifecycle", state: "resume" }), { capture: true });
})();
