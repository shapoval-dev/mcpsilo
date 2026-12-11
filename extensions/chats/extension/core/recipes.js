(() => {
  if (globalThis.__recipes) { return; }
  const dom = () => globalThis.__webchat.dom;

  const composer = (ctx) => dom().last(ctx.selectors.composer);

  const needsLogin = (ctx) => dom().pick(ctx.selectors.login_marker).length > 0;

  const awaitComposer = async (ctx, limitMs = 60000) => {
    const field = await dom().waitFor(() => composer(ctx), limitMs);
    if (field) { return field; }
    if (needsLogin(ctx)) { ctx.refuse("failed", `${ctx.site.title}: you are not logged in - log in in the browser`); }
    const broken = dom().holds(dom().label(document.body), "Try again")
      || dom().holds(dom().label(document.body), "Something went wrong");
    ctx.refuse("failed", broken
      ? `the service did not render the page (${location.href}) - its own error screen instead`
      : "the input field did not appear");
    return null;
  };

  const answers = (ctx) => dom().all(ctx.selectors.response);

  const requests = (ctx) => (ctx.selectors.request ? dom().all(ctx.selectors.request) : []);

  const markOf = (node, index) => {
    const own = node.getAttribute && (node.getAttribute("data-message-id")
      || node.getAttribute("data-chatgpt-selection-message-id") || node.getAttribute("data-testid"));
    if (own) { return own; }
    const text = (node.innerText || "").replace(/\s+/g, " ").trim();
    return `${index}:${text.length}:${text.slice(0, 80)}`;
  };

  const marks = (nodes) => new Set(nodes.map((node, index) => markOf(node, index)));

  const afterLastRequest = (ctx) => {
    const asked = requests(ctx);
    if (!asked.length) { return null; }
    const last = asked[asked.length - 1];
    const nodes = answers(ctx);
    for (let index = nodes.length - 1; index >= 0; index -= 1) {
      const where = last.compareDocumentPosition(nodes[index]);
      if (where & Node.DOCUMENT_POSITION_FOLLOWING) { return nodes[index]; }
    }
    return null;
  };

  const freshAnswer = (ctx, known) => {
    if (!known.size) { return afterLastRequest(ctx) || (requests(ctx).length ? null : answers(ctx).slice(-1)[0] || null); }
    const nodes = answers(ctx);
    for (let index = nodes.length - 1; index >= 0; index -= 1) {
      if (!known.has(markOf(nodes[index], index))) { return nodes[index]; }
    }
    return null;
  };

  const copyButtonFor = (ctx, node) => {
    if (!node) { return null; }
    const siblings = answers(ctx);
    const elsewhere = (button) => siblings.some((other) => other !== node && other.contains(button));
    let scope = node;
    for (let step = 0; step < 5 && scope; step += 1) {
      for (const selector of dom().asList(ctx.selectors.copy_button)) {
        const found = Array.from(scope.querySelectorAll(selector)).filter(dom().visible).filter((button) => !elsewhere(button));
        if (found.length) { return found[found.length - 1]; }
      }
      scope = scope.parentElement;
    }
    return null;
  };

  const generating = (ctx) => dom().pick(ctx.selectors.stop_button).length > 0;

  const follows = (anchor, node) => !!(anchor.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING);

  const errorMarks = (ctx, keep) => {
    for (const selector of dom().asList(ctx.selectors.delivery_error)) {
      const found = Array.from(document.querySelectorAll(selector)).filter(dom().visible).filter(keep);
      if (found.length) { return found; }
    }
    return [];
  };

  const noticeOf = (node) => {
    let scope = node;
    let notice = "";
    for (let step = 0; step < 4 && scope; step += 1) {
      notice = dom().clean(scope.innerText || "");
      if (notice.length > 12) { break; }
      scope = scope.parentElement;
    }
    return { notice: notice.slice(0, 160) || dom().label(node) };
  };

  // Only an error after our question belongs to this turn: an old
  // failed turn higher in the feed does not cancel the answer to our question.
  const deliveryError = (ctx) => {
    const asked = requests(ctx);
    const last = asked[asked.length - 1];
    const found = errorMarks(ctx, (node) => !last || follows(last, node));
    return found.length ? noticeOf(found[found.length - 1]) : null;
  };

  const rateLimit = (ctx) => {
    const found = dom().pick(ctx.selectors.rate_limit);
    if (!found.length) { return null; }
    let scope = found[found.length - 1];
    let notice = "";
    for (let step = 0; step < 6 && scope; step += 1) {
      notice = dom().clean(scope.innerText || "");
      if (notice.length > 40) { break; }
      scope = scope.parentElement;
    }
    return notice.slice(0, 240) || "the service reports that the limit is used up";
  };

  const refuseOnLimit = (ctx) => {
    const notice = rateLimit(ctx);
    if (!notice) { return; }
    ctx.refuse("limited", `the service limit is used up, the question was not sent: "${notice}"`);
  };

  // The attachment upload markers are in the service file (attachment_area, upload_busy,
  // upload_error, upload_toast, upload_failed_words); here is a common fallback
  // set for a service that did not declare them.
  const UPLOAD_SETTLE_MS = 5000;
  const UPLOAD_DONE_SETTLE_MS = 2000;
  const UPLOAD_MARKLESS_MS = 15000;
  const UPLOAD_LIMIT_MS = 120000;
  const UPLOAD_DEFAULTS = {
    attachment_area: ["[data-composer-attachments]"],
    upload_busy: ["[role='progressbar']", "[class*='spin' i]", "[class*='progress' i]"],
    upload_error: ["[class*='rror' i]", "[aria-label*='шибк' i]", "[title*='шибк' i]", "button[aria-label*='овторить' i]"],
    upload_toast: [],
    upload_failed_words: ["Загрузка не удалась", "Upload failed", "Failed to upload", "Не удалось загрузить файл"],
  };
  const uploadMarks = (ctx, name) => dom().asList(ctx.selectors[name] || UPLOAD_DEFAULTS[name]);

  const attachmentArea = (ctx) => dom().one(uploadMarks(ctx, "attachment_area"));

  const inArea = (ctx, name) => {
    const scope = attachmentArea(ctx);
    if (!scope) { return null; }
    for (const selector of uploadMarks(ctx, name)) {
      const found = Array.from(scope.querySelectorAll(selector)).find(dom().visible);
      if (found) { return found; }
    }
    return null;
  };

  const uploadBusy = (ctx) => !!inArea(ctx, "upload_busy");

  // true - the tile of this file has a marker of a finished upload (in ChatGPT
  // a view button with the file name: a failed tile has none); false - not yet;
  // null - the service declared no such marker.
  const uploadDone = (ctx, needle) => {
    const marks = dom().asList(ctx.selectors.upload_done);
    if (!marks.length) { return null; }
    const scope = attachmentArea(ctx);
    if (!scope) { return false; }
    return marks.some((selector) => Array.from(scope.querySelectorAll(selector))
      .some((node) => dom().holds(dom().label(node), needle)));
  };

  const uploadToasts = (ctx) => uploadMarks(ctx, "upload_toast")
    .flatMap((selector) => Array.from(document.querySelectorAll(selector)))
    .filter(dom().visible)
    .map((node) => dom().clean(node.innerText || ""))
    .filter((text) => dom().holdsAny(text, uploadMarks(ctx, "upload_failed_words")));

  // An error on the attachment tile or a pop-up message about a failed upload.
  const uploadTrouble = (ctx) => {
    const mark = inArea(ctx, "upload_error");
    if (mark) {
      return dom().clean(mark.getAttribute("aria-label") || mark.getAttribute("title") || mark.innerText || "") || "the service shows an error on the attachment";
    }
    return uploadToasts(ctx)[0] || "";
  };

  // A question does not go without its attachment: if the upload into the input field is still running -
  // we wait for it to end, if it failed - a refusal, not sending the text without the file.
  const awaitUploads = async (ctx) => {
    if (!attachmentArea(ctx)) { return; }
    await dom().waitFor(() => (uploadBusy(ctx) ? null : true), UPLOAD_LIMIT_MS);
    const failure = uploadTrouble(ctx);
    if (failure) {
      ctx.refuse("failed", `the attachment in the input field did not upload ("${failure}") - not sending the question without it`);
    }
    if (uploadBusy(ctx)) {
      ctx.refuse("failed", `the attachment in the input field is uploading for longer than ${Math.round(UPLOAD_LIMIT_MS / 1000)} s - not sending the question without it`);
    }
  };

  const TURN_END_WAIT_MS = 90000;

  // The composer of a continued chat may be busy with the previous turn: the stop button
  // is still visible, the upload field is not ready for a new question. We wait for the end of the turn,
  // and do not send over it - otherwise an unfinished answer is cut off.
  const awaitTurnEnd = async (ctx) => {
    if (!generating(ctx)) { return; }
    const clear = await dom().waitFor(() => (generating(ctx) ? null : true), TURN_END_WAIT_MS);
    if (!clear) {
      ctx.refuse("failed", `the chat is still answering the previous question for longer than ${Math.round(TURN_END_WAIT_MS / 1000)} s - not sending over it`);
    }
  };

  // ChatGPT itself turns a long paste into the input field into a file attachment
  // ("pasted text"): the field is emptied, a tile appears next to the field, and on the network
  // goes POST /backend-api/files (trace of 22 305 characters: the request 100 ms
  // after typing). Typing that did not tell this from a failure repeated the way and
  // sent the question in three copies. So after each typing it is decided what
  // the text became: it landed in the field ("text"), became an attachment ("attachment") or did not land
  // at all ("empty" - only then the typing is repeated).
  const PASTE_SETTLE_MS = 2000;
  const PASTE_CLEAR_MS = 1500;
  // Same text in app/delivery.py ATTACHED_TEXT - change both.
  const ANSWER_IMAGE_PX = 100;
  const ATTACHED_TEXT = "Answer the questions in the attached file: read it in full and do everything it says. Answer in the language of the file.";

  const tileLabels = (ctx) => {
    const scope = attachmentArea(ctx);
    return scope ? Array.from(scope.querySelectorAll("button")).map((node) => dom().label(node)) : [];
  };

  const filesPosted = (ctx, net) => {
    const pattern = ctx.site.pastedTextUpload;
    if (!pattern) { return 0; }
    return net.seen.filter((one) => one.type === "request" && one.method.toUpperCase() === "POST"
      && pattern.test(one.url.split("?")[0])).length;
  };

  const composerState = (ctx, net) => ({ tiles: tileLabels(ctx), files: filesPosted(ctx, net) });

  // A non-empty reason - since the snapshot an attachment has appeared at the field.
  const attachedSince = (ctx, net, base) => {
    const now = composerState(ctx, net);
    if (now.files > base.files) {
      return `the service accepted a file (POST ${ctx.site.pastedTextUpload}: ${now.files - base.files})`;
    }
    if (now.tiles.length > base.tiles.length) {
      return `an attachment tile appeared at the field (${now.tiles.slice(base.tiles.length).join(" | ")})`;
    }
    return "";
  };

  const settleFill = async (ctx, net, base, node, text) => {
    const began = Date.now();
    let reason = "";
    while (Date.now() - began < PASTE_SETTLE_MS) {
      reason = attachedSince(ctx, net, base);
      if (reason) { break; }
      await dom().sleep(100);
    }
    const field = () => composer(ctx) || node;
    if (reason) {
      await dom().waitFor(() => (dom().holdsWhole(field(), text) ? null : true), PASTE_CLEAR_MS);
    }
    const holds = dom().holdsWhole(field(), text);
    const files = filesPosted(ctx, net) - base.files;
    let kind;
    if (reason && !holds) { kind = "attachment"; }
    else if (!reason && holds) { kind = "text"; }
    else if (!reason) { kind = "empty"; }
    else {
      ctx.refuse("failed", `cannot tell what would go to the chat: the text stayed in the field and an attachment appeared at once (${reason}); not sending, to avoid duplicating the question`);
    }
    if (kind === "attachment" && files > 1) {
      ctx.refuse("failed", `the service created ${files} files from one paste - the question would be duplicated; not sending`);
    }
    if (kind === "text" && files > 0) {
      ctx.refuse("failed", "the text landed in the field, but the service also accepted a file - not sending, to avoid duplicating the question");
    }
    dom().trace("send.fill_kind", {
      kind, chars: text.length, field_chars: dom().clean(dom().readField(field())).length,
      files, tiles: tileLabels(ctx).join(" | ").slice(0, 200), reason,
    });
    return kind;
  };

  // Typing text into the field: repeated only on a real failure (the text did not land and
  // there is no attachment). The guard stops repeating as soon as an attachment appears.
  const enterText = async (ctx, net, text, field) => {
    const base = composerState(ctx, net);
    let target = field;
    for (const attempt of [0, 1, 2, 3]) {
      if (attempt) { await dom().sleep(1200); }
      target = composer(ctx) || target;
      await dom().fill(target, text, () => attachedSince(ctx, net, base));
      const kind = await settleFill(ctx, net, base, target, text);
      if (kind !== "empty") { return { kind, target }; }
    }
    ctx.refuse("failed", `the text was not typed into the input field in full: typed ${dom().readField(composer(ctx) || target).length} of ${text.length} characters, no attachment`);
    return null;
  };

  const sendEnabled = (ctx) => dom().pick(ctx.selectors.send_button)
    .some((node) => !node.disabled && node.getAttribute("aria-disabled") !== "true");

  // A paste attachment is uploaded as a file: until it is accepted, the send button
  // is unusable, and Enter goes nowhere. The end of the upload - no spinner and the send
  // button available for UPLOAD_DONE_SETTLE_MS in a row; an error on the tile - refuse at once.
  const awaitPastedUpload = async (ctx) => {
    const limit = Date.now() + UPLOAD_LIMIT_MS;
    let quietSince = 0;
    for (;;) {
      const failure = uploadTrouble(ctx);
      if (failure) {
        ctx.refuse("failed", `the attachment with the pasted text did not upload ("${failure}") - not sending the question without it`);
      }
      if (!uploadBusy(ctx) && sendEnabled(ctx)) {
        quietSince = quietSince || Date.now();
        if (Date.now() - quietSince >= UPLOAD_DONE_SETTLE_MS) { return; }
      } else {
        quietSince = 0;
      }
      if (Date.now() > limit) {
        ctx.refuse("failed", `the attachment with the pasted text did not finish uploading within ${Math.round(UPLOAD_LIMIT_MS / 1000)} s (the send button never became available) - not sending the question without it`);
      }
      await dom().sleep(300);
    }
  };

  // The question was not sent: we do not leave the typed text in the field, otherwise the page
  // remembers it as a draft of a new chat (this is how the owner saw the typed text on 23.11).
  // Runs from finally over the real refusal: its own failure must not replace it.
  const abandonDraft = async (ctx) => {
    try {
      const field = composer(ctx);
      const held = field ? dom().readField(field).trim().length : 0;
      dom().trace("send.draft", { stage: "abandoned", sent: false, field_chars: held, visibility: document.visibilityState });
      if (held) {
        dom().wipe(field);
        await dom().sleep(300);
      }
    } catch (error) {
      const why = `the input field was not cleared after an unsent question: ${error && error.message ? error.message : error}`;
      dom().trace("send.draft", { stage: "wipe_error", sent: false, error: why });
      await ctx.log(why);
    }
  };

  const EMPTY_HOLD_MS = 1500;
  const EMPTY_TRIES = 4;
  const emptyComposer = async (ctx, field) => {
    let target = field;
    for (let attempt = 0; attempt < EMPTY_TRIES; attempt += 1) {
      target = composer(ctx) || target;
      const held = dom().clean(dom().readField(target)).length;
      if (held) { dom().wipe(target); }
      const kept = await dom().waitFor(() => (dom().clean(dom().readField(composer(ctx) || target)) ? true : null), EMPTY_HOLD_MS);
      dom().trace("send.empty", { attempt, held_before: held, came_back: !!kept });
      if (!kept) { return; }
    }
    ctx.refuse("failed", `the input field does not clear: ${dom().clean(dom().readField(composer(ctx) || target)).length} characters stay in it - not writing over them`);
  };

  const REMOVE_WORDS = /удал|убра|remove|delete|clear/i;
  const TILE_TRIES = 10;
  const removers = (ctx) => {
    const scope = attachmentArea(ctx);
    return scope ? Array.from(scope.querySelectorAll("button")).filter((node) => REMOVE_WORDS.test(dom().label(node))) : [];
  };
  const emptyAttachments = async (ctx) => {
    for (let attempt = 0; attempt < TILE_TRIES; attempt += 1) {
      const left = removers(ctx);
      if (!left.length) { return; }
      dom().trace("clear.tile", { attempt, left: left.length, label: dom().label(left[0]) });
      dom().click(left[0]);
      await dom().waitFor(() => (removers(ctx).length < left.length ? true : null), 3000);
    }
    ctx.refuse("failed", `the attachments at the field are not removed: ${removers(ctx).length} left - not writing over them`);
  };

  const clearComposer = async (ctx) => {
    const field = await awaitComposer(ctx);
    await emptyAttachments(ctx);
    await emptyComposer(ctx, field);
    return { cleared: true };
  };

  const OWN_TILES_QUIET_MS = 2000;
  const ownTiles = (ctx) => {
    const scope = attachmentArea(ctx);
    if (!scope) { return 0; }
    const marks = dom().asList(ctx.selectors.attachment_tile || ctx.selectors.upload_done);
    return marks.reduce((total, selector) => total + scope.querySelectorAll(selector).length, 0);
  };
  const awaitOwnTiles = async (ctx, expected) => {
    if (!expected || !dom().asList(ctx.selectors.attachment_tile || ctx.selectors.upload_done).length) { return; }
    await dom().waitFor(() => (uploadBusy(ctx) ? null : true), UPLOAD_LIMIT_MS);
    if (uploadBusy(ctx)) {
      ctx.refuse("failed", `the attachment in the input field is uploading for longer than ${Math.round(UPLOAD_LIMIT_MS / 1000)} s - not typing the text`);
    }
    await dom().sleep(OWN_TILES_QUIET_MS);
    const seen = ownTiles(ctx);
    if (seen < expected) {
      ctx.refuse("failed", `the field has ${seen} of ${expected} own attachments, no upload is running - not typing the text`);
    }
    dom().trace("send.own_tiles", { expected, seen });
  };

  const sendText = async (ctx, text, options = {}) => {
    const field = await awaitComposer(ctx);
    await awaitTurnEnd(ctx);
    refuseOnLimit(ctx);
    await awaitOwnTiles(ctx, Number(options.attachments) || 0);
    await awaitUploads(ctx);
    await emptyComposer(ctx, field);
    const known = marks(answers(ctx));
    const askedBefore = requests(ctx).length;
    const net = watchNetwork();
    let completed = false;
    try {
      let delivery = "text";
      let said = text;
      let entered = await enterText(ctx, net, text, field);
      let target = entered.target;
      if (entered.kind === "attachment") {
        delivery = "attachment";
        said = ATTACHED_TEXT;
        await ctx.log(`the service turned the paste of ${text.length} characters into an attachment: clearing the field, typing a short line`);
        dom().wipe(composer(ctx) || target);
        await dom().sleep(400);
        entered = await enterText(ctx, net, said, field);
        target = entered.target;
        if (entered.kind !== "text") {
          ctx.refuse("failed", "the short line next to the attachment also became an attachment - not sending");
        }
        await awaitPastedUpload(ctx);
        await awaitUploads(ctx);
      }
      dom().trace("send.delivery", { delivery, chars: text.length, sent_chars: said.length });
      await ctx.log(`the question goes as: ${delivery === "attachment" ? `attachment (${text.length} characters as a file, a short line in the field)` : `text (${text.length} characters in the field)`}`);
      await ctx.report({ stage: "text typed", delivery });
      if (ctx.site.beforeSend) {
        await ctx.site.beforeSend(ctx, options);
        if (dom().readField(composer(ctx) || target).length < said.length * 0.9) {
          ctx.refuse("failed", "the typed text vanished from the field while research was being set");
        }
      }

      const clickSend = () => {
        const buttons = dom().pick(ctx.selectors.send_button)
          .filter((node) => !node.disabled && node.getAttribute("aria-disabled") !== "true");
        if (!buttons.length) { return false; }
        dom().click(buttons[buttons.length - 1]);
        return true;
      };
      const head = dom().clean(said).slice(0, 60);
      const holdsHead = (node) => dom().clean(node.innerText || "").includes(head);
      // Our own message is only a new one, with our text, that did not exist before the press:
      // the same text, already asked earlier in this chat, must be appended to the feed last.
      const repeated = requests(ctx).some(holdsHead);
      const mine = () => {
        const asked = requests(ctx);
        if (!asked.length) { return false; }
        if (repeated) { return asked.length > askedBefore && holdsHead(asked[asked.length - 1]); }
        return asked.some(holdsHead);
      };
      const emptied = () => !dom().readField(composer(ctx) || target).trim();
      // ChatGPT draws the message in the feed right on the press, even before the send request:
      // by the feed alone it turned out "sent" when the request never went.
      // For a service with a send request marker (sendRequest) the proof is
      // the page request itself and the service answer to it, which the observer sees.
      const watched = ctx.site.sendRequest ? net : null;
      const posted = () => (watched ? watched.sendOf(ctx.site.sendRequest) : null);
      const wentOut = () => (posted()
        || (ctx.selectors.request && !ctx.site.emptyFieldIsSent ? mine() : mine() || emptied()));
      for (const attempt of [0, 1, 2]) {
        const active = composer(ctx) || target;
        if (attempt === 1 || !clickSend()) { await dom().pressKey(active, "Enter"); }
        for (let tick = 0; tick < 16; tick += 1) {
          await dom().sleep(400);
          if (wentOut()) { break; }
        }
        if (wentOut()) { break; }
        // The field is empty, but the message is not visible in the feed: a repeat would ask the question
        // a second time (this is how one question once went to ChatGPT three times). We wait, but do not send.
        if (emptied()) {
          if (await dom().waitFor(() => wentOut() || null, 20000)) { break; }
          if (!watched) {
            ctx.refuse("failed", `the input field is empty, and our message is not visible in the feed - the question was most likely sent, and it is not sent again; check the chat conversation: ${location.href}`);
          }
          break;
        }
      }
      if (!wentOut()) {
        refuseOnLimit(ctx);
        ctx.refuse("failed", "the message was not sent: our message did not appear in the feed and there was no send request");
      }
      if (watched) { await confirmPosted(ctx, watched, mine()); }
      await ctx.report({ stage: "question sent", delivery });
      completed = true;
      return { known, delivery };
    } finally {
      net.stop();
      if (!completed) { await abandonDraft(ctx); }
    }
  };

  // The network observer (page/observer.js, the page world) sends events to the window;
  // the operation script hears them here, without a single request of its own to the service.
  const WIRE_MARK = "webchat-wire";

  // The conversation as the page itself loaded it (page/observer.js keeps it): no request
  // of ours. Empty when the page has not loaded it within the wait.
  const PAGE_COPY_WAIT_MS = 8000;
  const pageCopy = async (id, wait = PAGE_COPY_WAIT_MS) => {
    const deadline = Date.now() + wait;
    for (;;) {
      const text = await new Promise((resolve) => {
        const key = Math.random().toString(36).slice(2);
        const timer = setTimeout(() => { window.removeEventListener("message", on); resolve(""); }, 400);
        const on = (event) => {
          const reply = event.data;
          if (event.source !== window || !reply || reply.mark !== "webchat-held-reply" || reply.key !== key) { return; }
          clearTimeout(timer);
          window.removeEventListener("message", on);
          resolve(String(reply.text || ""));
        };
        window.addEventListener("message", on);
        window.postMessage({ mark: "webchat-held-ask", key, id }, location.origin);
      });
      if (text || Date.now() >= deadline) { return text; }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  };


  const watchNetwork = () => {
    const seen = [];
    const listen = (event) => {
      const body = event.data;
      if (event.source !== window || !body || body.mark !== WIRE_MARK || !Array.isArray(body.batch)) { return; }
      for (const item of body.batch) {
        if (["request", "response", "response.failed", "stream.chunk"].includes(item.type)) {
          seen.push({ type: item.type, id: item.id, url: String(item.url || ""), method: String(item.method || ""), status: item.status, note: item.note });
        }
      }
    };
    window.addEventListener("message", listen);
    return {
      seen,
      stop: () => window.removeEventListener("message", listen),
      sendOf: (pattern) => seen.find((one) => one.type === "request" && one.method.toUpperCase() === "POST"
        && pattern.test(one.url.split("?")[0])) || null,
      after: (request, types) => seen.find((one) => one.id === request.id && types.includes(one.type)) || null,
      asked: () => seen.filter((one) => one.type === "request")
        .map((one) => `${one.method} ${one.url.split("?")[0].replace(/^https:\/\/[^/]+/, "")}`),
    };
  };

  // The tab is not closed until the send request has gone and the service has
  // answered it: closing earlier cuts off the send (this is how a nudge was "sent" without a request).
  const SEND_REQUEST_MS = 60000;
  const SEND_ANSWER_MS = 60000;
  const SEND_STREAM_MS = 15000;

  const confirmPosted = async (ctx, net, inFeed) => {
    const pattern = ctx.site.sendRequest;
    const request = await dom().waitFor(() => net.sendOf(pattern), SEND_REQUEST_MS);
    if (!request) {
      refuseOnLimit(ctx);
      const asked = net.asked();
      ctx.refuse("failed", `not sent: pressed the button${inFeed ? ", the message was drawn in the feed" : ""}, but the send request (${pattern}) never went within ${SEND_REQUEST_MS / 1000} s; page requests after the press: ${asked.length ? asked.slice(-12).join(", ") : "none"}`);
    }
    await ctx.log(`send request went: ${request.method} ${request.url.split("?")[0]}`);
    const answer = await dom().waitFor(() => net.after(request, ["response", "response.failed"]), SEND_ANSWER_MS);
    if (!answer) {
      ctx.refuse("failed", `the send request went, and the service did not answer within ${SEND_ANSWER_MS / 1000} s - the question was most likely sent, and it is not sent again; check the chat: ${location.href}`);
    }
    if (answer.type === "response.failed" || !(Number(answer.status) >= 200 && Number(answer.status) < 300)) {
      refuseOnLimit(ctx);
      ctx.refuse("failed", `not sent: the service answered the send request ${answer.type === "response.failed" ? `with a failure (${answer.note || "network"})` : `with code ${answer.status}`}`);
    }
    const streamed = await dom().waitFor(() => net.after(request, ["stream.chunk"]), SEND_STREAM_MS);
    await ctx.log(`the service accepted the question: answer ${answer.status}${streamed ? ", the answer stream started" : `, the stream did not start within ${SEND_STREAM_MS / 1000} s`}`);
  };

  // Banners and pop-up messages of the page, verbatim: the screen "Не удалось
  // загрузить этот разговор", toasts about the network and limits.
  const ALERT_MARKS = ["[role='alert']", "[data-sonner-toast]"];

  const alerts = (ctx) => {
    const found = [];
    for (const selector of dom().asList(ctx.selectors.page_alert || ALERT_MARKS)) {
      for (const node of Array.from(document.querySelectorAll(selector)).filter(dom().visible)) {
        const text = dom().clean(node.innerText || "").slice(0, 240);
        if (text.length > 3 && !found.includes(text)) { found.push(text); }
      }
    }
    return found;
  };

  // One look at the chat: the page loads once (the tab was opened by
  // the service process), we wait only for rendering - the feed or a banner - and take
  // the conversation from the service at most once. Nothing is reloaded,
  // nothing is repeated, the stream is not awaited: the caller decides.
  const CHECK_SETTLE_MS = 2000;

  // An invitation link to someone else's conversation (ChatGPT /share/<id>): read only,
  // the page opens without login. The conversation is taken from the service in one request
  // at its own address, no need to wait for the feed: the response body is the conversation.
  const shareCheck = async (ctx, id) => {
    const look = { url: location.href, feed: true, busy: false, limit: "", alerts: [], notice: "", share: true };
    const got = await ctx.site.shareTranscript(ctx, id);
    if (got.body) { return { ...look, history: got.body, http: got.http || 0, history_note: got.note || "" }; }
    return { ...look, feed: false, screen: "", http: got.http || 0, history_note: got.note || "", retry_after: got.retry_after || "" };
  };

  const check = async (ctx, args) => {
    const mark = ctx.site.chatMark;
    const asked = String(((args.ref || {}).url) || "");
    const shareMark = ctx.site.shareMark;
    if (shareMark && asked.includes(shareMark) && typeof ctx.site.shareTranscript === "function") {
      const shareId = asked.split(shareMark).pop().split(/[?#]/)[0];
      if (shareId) { return shareCheck(ctx, shareId); }
    }
    const id = mark && asked.includes(mark) ? asked.split(mark).pop().split(/[?#]/)[0] : "";
    if (!id) { ctx.refuse("failed", `this is not a chat address: ${asked}`); }
    if (ctx.site.needsVisibleTab) {
      await ctx.focus();
      await dom().sleep(1500);
    }
    const feed = () => answers(ctx).length + requests(ctx).length;
    const moved = () => !location.href.includes(id);
    await dom().waitFor(() => feed() || rateLimit(ctx) || alerts(ctx).length || moved() || null, ctx.site.feedGrace || 25000);
    if (!feed()) {
      await dom().sleep(CHECK_SETTLE_MS);
    }
    const shown = feed() > 0;
    const look = {
      url: location.href,
      feed: shown,
      busy: generating(ctx),
      limit: rateLimit(ctx) || "",
      alerts: alerts(ctx),
      notice: shown ? ((deliveryError(ctx) || {}).notice || "") : "",
    };
    if (!shown) {
      const screen = dom().clean((document.querySelector("main") || document.body).innerText || "").slice(0, 400);
      // 07.10: loading the address of a heavy chat directly showed "Не
      // удалось загрузить этот разговор" for an hour, while the conversation request to the API from the same
      // tab returned it whole (history at 15:03), and in the owner's browser
      // the chat opened. The feed did not show, but the address is ours - the conversation is taken
      // from the API, and the check judges by it.
      if (!moved() && typeof ctx.site.transcript === "function") {
        // The page did not show the chat: the page copy if it has one, our own request never -
        // the service limits requests, and one more of ours only prolongs the limit.
        const got = await ctx.site.transcript(ctx, id, false);
        if (got.body) {
          return { ...look, screen, feed_api: true, history: got.body, http: got.http || 0, history_note: got.note || "" };
        }
        return { ...look, screen, http: got.http || 0, history_note: got.note || "", retry_after: got.retry_after || "" };
      }
      return { ...look, screen };
    }
    // A drawn picture is not inside the text node of the answer: every large image after our question counts.
    const pictureCount = (ctx) => {
      const asks = requests(ctx);
      const ask = asks[asks.length - 1];
      return dom().all("main img").filter((image) => image.getBoundingClientRect().width >= ANSWER_IMAGE_PX
        && (!ask || (ask.compareDocumentPosition(image) & Node.DOCUMENT_POSITION_FOLLOWING))).length;
    };
    const onPage = () => {
      const asks = requests(ctx);
      const node = afterLastRequest(ctx);
      return {
        asked: asks.length ? dom().clean(asks[asks.length - 1].innerText || "").slice(0, 400) : "",
        text: node ? String(node.innerText || "").trim() : "",
        // A drawn picture is an answer too: it has no text at all.
        images: pictureCount(ctx),
        copy_ready: copyButtonFor(ctx, node) !== null,
      };
    };
    // The conversation comes from the page's own load of it: no request of ours. Our own
    // request is made only when files (--files) or a deep research report need it and
    // the page has no copy.
    // A service whose page does not load the conversation by a request we can keep
    // (Claude loads it by an RPC stream) gets our one request per visit.
    const needsHistory = !!(args && (args.download || args.history)) || !ctx.site.pageLoadsConversation;
    if (typeof ctx.site.transcript === "function") {
      const got = await ctx.site.transcript(ctx, id, needsHistory);
      if (got.body) {
        const started = typeof ctx.site.startResearch === "function" ? await ctx.site.startResearch(ctx, got.body) : "";
        return { ...look, history: got.body, from_page: !!got.from_page, http: got.http || 0, history_note: got.note || "", research_started: started };
      }
      // 07.10 at 15:32: the feed of a heavy chat showed on the page (the page
      // got its own load of the conversation), while our second request of the same
      // conversation got 429 at once. The answer is already on the screen - we judge by the page.
      return { ...look, page: onPage(), http: got.http || 0, history_note: got.note || "", retry_after: got.retry_after || "" };
    }
    return { ...look, page: onPage() };
  };

  const probeReport = (ctx) => {
    const groups = {};
    for (const [name, list] of Object.entries(ctx.selectors)) {
      if (!Array.isArray(list)) { continue; }
      groups[name] = list.map((selector) => {
        let found;
        try { found = Array.from(document.querySelectorAll(selector)); } catch (error) { return { selector, words: true }; }
        return { selector, total: found.length, visible: found.filter(dom().visible).length };
      });
    }
    const buttons = dom().all("button, div[role='button']")
      .map((node) => ({
        label: dom().label(node).slice(0, 48),
        testid: node.getAttribute("data-testid") || null,
        disabled: !!node.disabled || node.getAttribute("aria-disabled") === "true",
      }))
      .filter((item) => item.label || item.testid)
      .slice(0, 50);
    const marks = dom().asList(ctx.selectors.link_marks);
    const links = dom().all("a[href]")
      .map((node) => ({ href: node.getAttribute("href"), label: dom().label(node).slice(0, 48) }))
      .filter((item) => marks.some((mark) => String(item.href || "").includes(mark)))
      .slice(0, 40);
    return { url: location.href, title: document.title, ready: document.readyState, groups, buttons, links };
  };

  // Where the page keeps the unsent text of the input field: key names and the SHAPE
  // of values (strings replaced by their length), so that reconnaissance does not carry out other people's text.
  const STORAGE_KEY_WORDS = /draft|composer|prompt|unsent/i;
  const SHAPE_DEPTH = 8;
  const shapeOf = (value, depth = 0) => {
    if (typeof value === "string") {
      const text = value.trim();
      if (depth < SHAPE_DEPTH && /^[[{]/.test(text)) {
        try { return { "<json in a string>": shapeOf(JSON.parse(text), depth + 1) }; } catch (error) { /* a plain string */ }
      }
      return `<str:${value.length}>`;
    }
    if (value === null || typeof value !== "object") { return value; }
    if (depth >= SHAPE_DEPTH) { return "<deeper>"; }
    if (Array.isArray(value)) { return value.length ? [`<items:${value.length}>`, shapeOf(value[0], depth + 1)] : []; }
    return Object.fromEntries(Object.entries(value).slice(0, 40).map(([key, item]) => [key.slice(0, 60), shapeOf(item, depth + 1)]));
  };

  const storageReport = async (ctx) => {
    const areas = {};
    for (const [name, area] of [["localStorage", localStorage], ["sessionStorage", sessionStorage]]) {
      const keys = Array.from({ length: area.length }, (_, index) => area.key(index));
      areas[name] = {
        total: keys.length,
        names: keys.slice(0, 80).map((key) => key.slice(0, 80)),
        suspicious: keys.filter((key) => STORAGE_KEY_WORDS.test(key)).map((key) => {
          const value = area.getItem(key) || "";
          let shape;
          try { shape = shapeOf(JSON.parse(value)); } catch (error) { shape = `<not json, ${value.length} chars>`; }
          return { key, chars: value.length, shape };
        }),
      };
    }
    const listed = typeof indexedDB.databases === "function" ? await indexedDB.databases().catch(() => []) : [];
    const databases = {};
    for (const one of listed) {
      databases[`${one.name} v${one.version}`] = await storeCounts(one.name);
    }
    const others = {
      cookies: document.cookie.split(";").map((part) => part.trim().split("=")[0]).filter(Boolean).map((name) => `${name.slice(0, 40)}`),
      history_state: shapeOf(history.state),
      window_name: String(window.name || "").length,
      cache_storage: typeof caches !== "undefined" ? await caches.keys().catch(() => []) : "caches unavailable",
      service_workers: navigator.serviceWorker ? (await navigator.serviceWorker.getRegistrations().catch(() => [])).length : "unavailable",
    };
    return { ...areas, indexedDB: databases, others };
  };

  // Names of the database stores and the number of records in each; the database is opened for reading without
  // changing the version, records are not edited.
  const storeCounts = (name) => new Promise((resolve) => {
    const opened = indexedDB.open(name);
    const failed = (why) => resolve(`did not open: ${why}`);
    opened.onerror = () => failed(opened.error && opened.error.name);
    opened.onblocked = () => failed("blocked");
    opened.onupgradeneeded = () => { opened.transaction.abort(); failed("creation was required"); };
    opened.onsuccess = () => {
      const db = opened.result;
      const names = Array.from(db.objectStoreNames);
      if (!names.length) { db.close(); resolve({}); return; }
      const counts = {};
      const tx = db.transaction(names, "readonly");
      for (const store of names) {
        const asked = tx.objectStore(store).count();
        asked.onsuccess = () => { counts[store] = asked.result; };
      }
      tx.oncomplete = () => { db.close(); resolve(counts); };
      tx.onerror = () => { db.close(); failed("reading"); };
    };
  });

  const sample = (selector) => Array.from(document.querySelectorAll(selector)).slice(0, 30).map((node) => ({
    tag: node.tagName.toLowerCase(),
    id: node.id || null,
    testid: node.getAttribute("data-testid") || null,
    href: node.getAttribute("href") || null,
    cls: String(node.className || "").slice(0, 90),
    label: dom().label(node).slice(0, 60),
    shown: dom().visible(node),
    html: String(node.outerHTML || "").slice(0, 400),
    role: node.getAttribute("role"),
    aria: Object.fromEntries(
      ["checked", "valuenow", "valuemin", "valuemax", "valuetext", "expanded", "selected", "disabled"]
        .map((name) => [name, node.getAttribute(`aria-${name}`)])
        .filter((pair) => pair[1] !== null)
    ),
  }));

  const inspect = async (ctx, steps) => {
    const trace = [];
    // afterFill - the step runs only if a fill worked before it in this run
    // (including fill with ifHolds): dependent actions do not touch what is not ours.
    let filled = false;
    for (const step of steps || []) {
      try {
        if (step.afterFill && !filled) { trace.push({ skipped: Object.keys(step)[0], reason: "fill did not work" }); continue; }
        if (step.wait !== undefined) { await dom().sleep(Number(step.wait) || 500); trace.push({ wait: step.wait }); }
        if (step.url !== undefined) {
          trace.push({
            url: location.href,
            title: document.title,
            visibility: document.visibilityState,
            focused: document.hasFocus(),
          });
        }
        if (step.storage !== undefined) { trace.push({ storage: await storageReport(ctx) }); }
        if (step.waitFor !== undefined) {
          const found = await dom().waitFor(() => dom().one(step.waitFor), Number(step.limit) || 10000);
          trace.push({ waitFor: step.waitFor, found: !!found });
        }
        if (step.click !== undefined || step.clickText !== undefined) {
          const wanted = step.click !== undefined ? step.click : step.clickText;
          const among = step.among || "button, div[role='button'], a, [role='menuitem'], [role='menuitemradio'], [role='option']";
          const node = await dom().waitFor(
            () => (step.click !== undefined ? dom().one(wanted) : dom().byLabel(among, wanted)[0]),
            Number(step.limit) || 8000
          );
          trace.push({ clicked: wanted, done: !!node, label: node ? dom().label(node).slice(0, 60) : "" });
          if (node) { dom().click(node); await dom().sleep(Number(step.after) || 900); }
        }
        if (step.press !== undefined) {
          const node = step.on ? dom().one(step.on) : (document.activeElement || document.body);
          const times = Number(step.times) || 1;
          for (let hit = 0; hit < times; hit += 1) { await dom().pressKey(node, step.press); }
          trace.push({ press: step.press, times, on: node ? node.tagName.toLowerCase() : "" });
          await dom().sleep(Number(step.after) || 600);
        }
        if (step.focus !== undefined) {
          const node = dom().one(step.focus);
          if (node) { node.focus(); }
          trace.push({ focus: step.focus, done: !!node });
        }
        if (step.events !== undefined) {
          const node = step.on ? dom().one(step.on) : null;
          if (!node) { trace.push({ events: step.events, done: false }); } else {
            node.scrollIntoView({ block: "center" });
            const box = node.getBoundingClientRect();
            const spot = {
              bubbles: true, cancelable: true, composed: true, view: window,
              button: 0, detail: 1, pointerId: 1, pointerType: "mouse", isPrimary: true,
              clientX: Math.round(box.left + box.width / 2),
              clientY: Math.round(box.top + box.height / 2),
            };
            const aim = step.deepest ? (document.elementFromPoint(spot.clientX, spot.clientY) || node) : node;
            for (const kind of step.events) {
              const Kind = kind.startsWith("pointer") && window.PointerEvent ? PointerEvent : MouseEvent;
              aim.dispatchEvent(new Kind(kind, spot));
            }
            trace.push({ events: step.events, done: true, aim: aim.tagName.toLowerCase(), label: dom().label(aim).slice(0, 40) });
            await dom().sleep(Number(step.after) || 900);
          }
        }
        if (step.fill !== undefined) {
          const node = dom().one(step.fill);
          // ifHolds - write only if this text is in the field now: this is how
          // our forgotten draft is cleared, while what the owner is typing is left untouched.
          const held = node ? dom().readField(node) : "";
          const skip = step.ifHolds !== undefined && !dom().clean(held).includes(dom().clean(step.ifHolds));
          if (node && !skip) { await dom().fill(node, String(step.text || "")); filled = true; }
          trace.push({
            fill: step.fill, done: !!node && !skip, skipped: skip, held_before: dom().clean(held).length,
            value: node ? dom().readField(node).slice(0, 40) : "",
          });
        }
        if (step.sample !== undefined) { trace.push({ sample: step.sample, nodes: sample(step.sample) }); }
        if (step.xpath !== undefined) {
          const result = document.evaluate(step.xpath, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null);
          const node = result.singleNodeValue;
          trace.push({
            xpath: step.xpath,
            found: !!node,
            tag: node ? node.tagName.toLowerCase() : "",
            html: node ? String(node.outerHTML || "").slice(0, 600) : "",
          });
        }
        if (step.call !== undefined) {
          const node = dom().one(step.call);
          const ok = !!(node && typeof node[step.method] === "function");
          if (ok) { node[step.method](); }
          trace.push({ call: step.call, method: step.method, done: ok });
          await dom().sleep(Number(step.after) || 600);
        }
      } catch (error) {
        trace.push({ step, error: String((error && error.message) || error) });
      }
    }
    return trace;
  };

  const chooseInDialog = async (ctx, spec, name) => {
    const dialog = await dom().waitFor(() => dom().one(spec.dialog), 8000);
    if (!dialog) { ctx.refuse("failed", "the project creation window did not open"); }
    const inside = (selectors) => {
      for (const selector of dom().asList(selectors)) {
        const found = Array.from(dialog.querySelectorAll(selector)).filter(dom().visible);
        if (found.length) { return found[0]; }
      }
      return null;
    };
    const input = await dom().waitFor(() => inside(spec.name_input), 5000);
    if (!input) { ctx.refuse("failed", "the project name field was not found"); }
    await dom().fill(input, name);
    const typed = await dom().waitFor(() => dom().readField(input).trim(), 3000);
    if (!typed) { ctx.refuse("failed", "the project name was not typed into the field"); }
    const enabled = (node) => !node.disabled && node.getAttribute("aria-disabled") !== "true";
    const inDialog = () => Array.from(dialog.querySelectorAll("button, div[role='button']")).filter(dom().visible);
    const confirm = await dom().waitFor(
      () => inDialog().filter((node) => dom().holdsAny(dom().label(node), spec.confirm_button)).filter(enabled).pop(),
      6000
    );
    if (!confirm) {
      const seen = inDialog().map((node) => [
        dom().label(node).slice(0, 30),
        `disabled=${!!node.disabled}`,
        `aria=${node.getAttribute("aria-disabled")}`,
        `cls=${String(node.className || "").slice(0, 40)}`,
      ].join(" "));
      const fields = Array.from(dialog.querySelectorAll("input, textarea, [contenteditable='true']")).map((node) => [
        node.tagName.toLowerCase(),
        `placeholder=${node.getAttribute("placeholder")}`,
        `value=${String(dom().readField(node)).slice(0, 20)}`,
      ].join(" "));
      ctx.refuse("failed", `the confirm button did not come alive. Fields: ${fields.join(" || ")}. Buttons: ${seen.join(" || ")}`);
    }
    dom().click(confirm);
  };

  const rowTitle = (ctx, node) => {
    if (!node) { return ""; }
    let scope = node;
    for (const selector of dom().asList(ctx.selectors.project_title)) {
      const found = node.querySelector(selector);
      if (found) { scope = found; break; }
    }
    const lines = String(scope.innerText || dom().label(scope) || "").split("\n");
    const first = lines.map(dom().clean).find((line) => line.length);
    return first || "";
  };

  const projectBase = (site, href) => (site.urlOf ? site.urlOf(String(href || "")) : "");

  // Leaving a project for the main page does not mean a deleted project: ChatGPT sometimes itself
  // moves a live project to the main page in the first second of loading. A project
  // counts as deleted only by the word of the service (projectState); the scenario reads "project did not
  // open" as "forget the address and look up by name", so
  // these words are not written without confirmation of the deletion.
  const standIn = async (ctx, wanted, when = "") => {
    const need = projectBase(ctx.site, wanted);
    if (!need) { return; }
    const here = projectBase(ctx.site, location.href);
    if (here === need) { return; }
    if (here) { ctx.refuse("failed", `another project opened: expected ${need}, we are at ${here}`); }
    if (typeof ctx.site.projectState !== "function") {
      ctx.refuse("failed", `project did not open: expected ${need}, but we are at ${location.href} - it looks deleted`);
    }
    const state = await ctx.site.projectState(need).catch(() => ({ isGone: false, status: 0 }));
    if (state.isGone) {
      ctx.refuse("failed", `project did not open: expected ${need}, but we are at ${location.href}, the service answered ${state.status} - the project is deleted`);
    }
    ctx.refuse("failed", state.status === 200
      ? `the service itself moved the page from project ${need} to ${location.href}${when}, and the project is alive (the service answered 200) - not forgetting the project address, not creating a chat; repeat send in a few minutes`
      : `the page left project ${need} for ${location.href}${when}, and the project could not be checked with the service (${state.status || "network"}) - not forgetting the project address, not creating a chat`);
  };

  // The service moves the page away from a project not at once: on 12.10, 0.3-0.9 s after
  // the end of loading, already after the address check. So the opening is counted
  // only when the address has stayed in the project for a few more seconds.
  const PROJECT_HOLD_MS = 3000;
  const PROJECT_RETRIES = 2;
  const holdProject = async (ctx, wanted) => {
    const need = projectBase(ctx.site, wanted);
    if (!need) { return; }
    const until = Date.now() + PROJECT_HOLD_MS;
    while (Date.now() < until) {
      await dom().sleep(250);
      if (projectBase(ctx.site, location.href) !== need) { await standIn(ctx, wanted, " after opening"); }
    }
  };

  const ownHref = (node) => String((node && node.getAttribute && node.getAttribute("href")) || "");

  const neighbours = (ctx, scope, anchor) => {
    const mark = ctx.site.chatMark || "/";
    const mine = ownHref(anchor);
    return Array.from(scope.querySelectorAll("a[href]"))
      .map(ownHref)
      .filter((href) => href.includes(mark) && href !== mine).length;
  };

  const isRecordMenu = (ctx, node) => !!node && !!node.matches
    && dom().asList(ctx.selectors.record_menu).some((selector) => node.matches(selector));

  const optionsButton = (ctx, anchor, title) => {
    const inside = (scope, selectors) => dom().asList(selectors)
      .flatMap((selector) => Array.from(scope.querySelectorAll(selector)));
    let scope = anchor;
    for (let step = 0; step < 5 && scope; step += 1) {
      if (step && neighbours(ctx, scope, anchor)) { return null; }
      const named = inside(scope, ctx.selectors.record_menu);
      if (named.length) { return named.find((node) => dom().holds(dom().label(node), title)) || named[0]; }
      const guessed = Array.from(scope.querySelectorAll("button, div[role='button']"))
        .filter((node) => /options|параметр|настрой|ещё|more/i.test(dom().label(node)));
      if (guessed.length) { return guessed[0]; }
      scope = scope.parentElement;
    }
    return null;
  };

  const removeRecord = async (ctx, anchor, gone, title) => {
    if (!anchor) { ctx.refuse("failed", `"${title}" was not found on the page`); }
    await dom().hover(anchor);
    const opener = isRecordMenu(ctx, anchor)
      ? anchor
      : await dom().waitFor(() => optionsButton(ctx, anchor, title), 5000);
    if (!opener) { ctx.refuse("failed", `the menu button of "${title}" was not found - it appears when hovering over the row`); }
    dom().click(opener);
    const item = await dom().waitFor(
      () => dom().byLabel(ctx.selectors.menu_items, ctx.selectors.delete_words)[0], 6000
    );
    if (!item) {
      const offered = dom().all(ctx.selectors.menu_items).map(dom().label).join(" | ");
      ctx.refuse("failed", `the menu of "${title}" has no delete; menu button: "${dom().label(opener)}"; the menu had: ${offered || "empty"}`);
    }
    dom().click(item);
    const outcome = await dom().waitFor(
      () => (dom().one(ctx.selectors.dialog) ? "dialog" : (gone() ? "gone" : null)), 10000
    );
    if (outcome === "gone") {
      await ctx.log(`"${title}" deleted without confirmation`);
      return;
    }
    if (!outcome) { ctx.refuse("failed", `"${title}" was not deleted: neither a confirmation window nor the record disappearing`); }
    const dialog = dom().one(ctx.selectors.dialog);
    const buttons = Array.from(dialog.querySelectorAll("button, div[role='button']")).filter(dom().visible);
    const confirm = buttons
      .filter((node) => dom().holdsAny(dom().label(node), ctx.selectors.delete_words))
      .filter((node) => !node.disabled && node.getAttribute("aria-disabled") !== "true")
      .pop();
    if (!confirm) {
      ctx.refuse("failed", `the confirmation window has no delete; it had: ${buttons.map(dom().label).join(" | ")}`);
    }
    dom().click(confirm);
    const vanished = await dom().waitFor(() => gone(), 12000);
    if (!vanished) { ctx.refuse("failed", `"${title}" was confirmed, but the record stayed in place`); }
  };

  // ChatGPT does not return an error for a deleted chat: the address stays, the page is empty,
  // and the input field and file upload work. So liveness is checked by every
  // operation that first enters an existing chat by address; with
  // attachments the attach goes first, not the send. Without this check
  // attaching to a deleted chat refused with the words "neither a
  // mention nor a preview appeared", the scenario did not recognise a deleted
  // chat in that and did not create a new one.
  const chatAlive = async (ctx, args) => {
    const mark = ctx.site.chatMark;
    const asked = String(((args.ref || {}).url) || "");
    const id = mark && asked.includes(mark) ? asked.split(mark).pop().split(/[?#]/)[0] : "";
    if (!id) { return; }
    // Deletion is confirmed only by the service: under 429 ChatGPT moves a live
    // chat to the main page or to the library and shows "разговор не найден".
    const judge = async (seen) => {
      if (typeof ctx.site.chatState !== "function") {
        ctx.refuse("failed", `chat ${id} did not open: ${seen} - it looks deleted`);
      }
      const state = await ctx.site.chatState(id);
      if (!state.isGone) {
        ctx.refuse("failed", `chat ${id} did not load: ${seen}, and the service answered ${state.status || "a network error"} - the chat is not deleted, repeat later`);
      }
      ctx.refuse("failed", `chat ${id} did not open: ${seen}, the service answered ${state.status} - it looks deleted`);
    };
    if (!location.href.includes(id)) { await judge(`we are at ${location.href}`); }
    const seen = await dom().waitFor(() => (answers(ctx).length + requests(ctx).length) || null, ctx.site.feedGrace || 25000);
    if (seen) { return; }
    await judge("the address is right, but there is no conversation on the page");
  };

  const confirmAttached = async (ctx, args) => {
    await chatAlive(ctx, args);
    await awaitComposer(ctx);
    const name = String(args.path || "").split("/").pop();
    if (!name) { ctx.refuse("failed", "the file path is empty - nothing to check"); }
    const needle = name.slice(0, 24);
    const before = Number(args.before) || 0;
    const count = () => dom().clean(document.body.innerText || "").split(needle).length - 1;
    // The service shows a picture as a thumbnail WITHOUT a caption, so the file name
    // does not appear on the page at all and the count of mentions proves nothing.
    // For such attachments the sign is the tile with a preview in the input field itself.
    const tiles = () => Array.from(document.querySelectorAll(
      "[class*='file-tile'] img, [class*='file-tile'] canvas, [data-composer-attachments] img, [data-composer-attachments] canvas"
    )).length;
    const tilesBefore = Number(args.tiles_before) || 0;
    const landed = await dom().waitFor(
      () => (count() > before || tiles() > tilesBefore ? true : null),
      15000,
    );
    if (!landed) {
      ctx.refuse("failed", `file "${name}" was set into the field, but neither a mention nor a preview appeared on the page`);
    }
    // The tile appears as soon as the upload starts, not when it ends:
    // this is how large attachments were lost (payment.txt, pay.txt, connect.txt) -
    // the name had already flashed, but the bytes had not yet arrived or had arrived with an error.
    // The end of the upload is a tile with no spinner and no error that stayed so for
    // UPLOAD_SETTLE_MS in a row: ChatGPT draws the error not at once (the red
    // "Загрузка не удалась" on the tile and the pop-up "Загрузка не удалась из-за
    // проблем с сетью"), and confirming by the first tile without a spinner
    // counted a file that then failed to upload.
    const began = Date.now();
    let quietSince = 0;
    let shown = "";
    let told = 0;
    let lastBusy = "";
    for (;;) {
      const failure = uploadTrouble(ctx);
      if (failure) { ctx.refuse("failed", `file "${name}" did not upload: the service shows "${failure}"`); }
      const tile = dom().clean((attachmentArea(ctx) || {}).innerText || "");
      if (tile !== shown && told < 6) {
        shown = tile;
        told += 1;
        await ctx.log(`attachment tile: "${tile.slice(0, 80)}"`);
      }
      // A service with a finished-tile marker (upload_done) waits for it and a short
      // rest; without the marker - a longer rest, during which an error has time to show.
      // A tile of another kind (a picture) may do without this marker: with no
      // spinner and no error for UPLOAD_MARKLESS_MS in a row - also the end of the upload.
      // The service renames a repeated name ("selftest-small(3).txt"):
      // the tile is matched by the name without the extension.
      const done = uploadDone(ctx, name.replace(/\.[^.]+$/, "").slice(0, 24));
      const busyNode = inArea(ctx, "upload_busy");
      const busy = !!busyNode;
      if (busy) {
        const busyShown = `${busyNode.tagName.toLowerCase()} class="${String(busyNode.className || "").slice(0, 120)}" role="${busyNode.getAttribute("role") || ""}" aria="${busyNode.getAttribute("aria-label") || ""}"`;
        if (busyShown !== lastBusy) {
          lastBusy = busyShown;
          await ctx.log(`tile "${name}" is busy: ${busyShown}`);
        }
        quietSince = 0;
      } else {
        quietSince = quietSince || Date.now();
        const settle = done === true ? UPLOAD_DONE_SETTLE_MS : done === false ? UPLOAD_MARKLESS_MS : UPLOAD_SETTLE_MS;
        if (Date.now() - quietSince >= settle) {
          if (done === false) { await ctx.log(`tile "${name}" has no finished-upload marker, but no spinner and no error for ${UPLOAD_MARKLESS_MS / 1000} s - counting it as uploaded`); }
          break;
        }
      }
      if (Date.now() - began > UPLOAD_LIMIT_MS) {
        ctx.refuse("failed", `file "${name}" still looks like uploading after ${Math.round(UPLOAD_LIMIT_MS / 1000)} s - not counting the attachment as finished`);
      }
      await dom().sleep(400);
    }
    await ctx.report({ stage: `file "${name}" attached` });
    return { attached: true };
  };

  const ops = {
    async probe(ctx, args) {
      await dom().sleep(4000);
      const report = probeReport(ctx);
      report.storage = await storageReport(ctx);
      if (args.pick) { report.picked = sample(args.pick); }
      return { report };
    },

    async open(ctx, args) {
      const wanted = (args && args.project && args.project.url) || "";
      if (wanted) {
        const words = ctx.selectors.no_access || [];
        // Left the project - straight to the check with the service, instead of waiting a minute for the input
        // field on the main page, which on 12.10 never appeared.
        const need = projectBase(ctx.site, wanted);
        const left = () => typeof ctx.site.projectState === "function" && projectBase(ctx.site, location.href) !== need;
        if (need && typeof ctx.site.projectState === "function") {
          const state = await ctx.site.projectState(need).catch(() => ({ isGone: false, status: 0 }));
          if (state.isGone) {
            ctx.refuse("failed", `project did not open: expected ${need}, the service answered ${state.status} - the project is deleted`);
          }
        }
        const unavailable = ctx.selectors.project_unavailable_words || [];
        const settle = () => dom().waitFor(() => {
          if (left()) { return "left"; }
          if (composer(ctx)) { return "open"; }
          const text = dom().label(document.body);
          if (dom().holdsAny(text, unavailable)) { return "unavailable"; }
          return words.some((word) => dom().holds(text, word)) ? "closed" : null;
        }, 60000);
        let closed = await settle();
        for (let attempt = 1; closed === "unavailable" && attempt <= PROJECT_RETRIES; attempt += 1) {
          const retry = dom().byLabel(["button", "[role='button']"], ctx.selectors.project_retry_words || []).find(dom().visible);
          if (!retry) { break; }
          await ctx.report({ stage: `the service showed "project unavailable" - pressing retry, attempt ${attempt} of ${PROJECT_RETRIES}` });
          dom().click(retry);
          await dom().sleep(1000);
          closed = await settle();
        }
        if (closed === "unavailable") {
          ctx.refuse("failed", `project did not open: the service shows "project unavailable" for ${wanted} even after ${PROJECT_RETRIES} retries - a failure on the service side, not forgetting the project address; repeat send in a few minutes`);
        }
        if (closed === "closed") {
          ctx.refuse("failed", `project did not open: this account has no access to it (${wanted})`);
        }
        if (closed === "left") { await standIn(ctx, wanted, " during loading"); }
      }
      await awaitComposer(ctx);
      await standIn(ctx, wanted);
      await holdProject(ctx, wanted);
      return { url: location.href, project: projectBase(ctx.site, location.href) };
    },

    async send(ctx, args) {
      const mark = ctx.site.chatMark;
      await chatAlive(ctx, args);
      const { delivery } = await sendText(ctx, args.text, { research: !!args.research, attachments: Number(args.attachments) || 0 });
      // The service creates the chat address optimistically, before the server answers: in ChatGPT
      // it was "/c/WEB:<uuid>", then it became
      // "/c/local-chatgpt:<uuid>" - the placeholder name changes, but the form of a real id
      // does not: it is always a plain uuid. We check that, not list the placeholders
      // by name, otherwise a change of the placeholder name will repeat the same loss of the address.
      const idOf = (href) => (href.includes(mark) ? href.split(mark).pop().split(/[?#]/)[0] : "");
      const settled = (href) => /^[0-9a-f-]{8,}$/i.test(idOf(href));
      const url = await dom().waitFor(() => (settled(location.href) ? location.href : null), 30000);
      const started = args.research && typeof ctx.site.pressResearchStart === "function" ? await ctx.site.pressResearchStart(ctx, 150000) : "";
      return { url: url || "", raw_url: location.href, research_started: started, delivery };
    },

    check,

    clear: clearComposer,

    // A turn the owner cancelled is stopped in the chat itself: otherwise
    // the model finishes an unneeded answer and spends the limit, and the next question
    // to this chat waits for the end of that turn.
    // A turn counts as stopped only when the stop button on the page
    // is gone AND the service itself says the turn is finished (turnState in the
    // service file); a page without the button while the service is still writing is a refusal,
    // not "nothing was being written": otherwise the scenario would leave a live chat.
    async stop(ctx, args) {
      const STOP_SETTLE_MS = 5000;
      await chatAlive(ctx, args || {});
      await awaitComposer(ctx);
      const mark = ctx.site.chatMark;
      const id = mark && location.href.includes(mark) ? location.href.split(mark).pop().split(/[?#]/)[0] : "";
      const asService = async () => (id && typeof ctx.site.turnState === "function" ? ctx.site.turnState(id) : null);
      let running = await dom().waitFor(() => (generating(ctx) ? true : null), 8000);
      if (!running) {
        const told = await asService();
        // A fresh tab in the middle of a turn does not draw the button at once.
        running = told && told.open === true ? await dom().waitFor(() => (generating(ctx) ? true : null), 20000) : null;
        if (!running && told && told.open === true) {
          ctx.refuse("failed", `the service considers the turn running (${told.detail}), but there is no stop button on the page - nothing to stop with; a stalled turn is a reason to check the chat (check) and send a nudge to the same chat, not to create a new one: ${location.href}`);
        }
        if (!running) { return { stopped: false, service: told ? told.detail : "not asked", url: location.href }; }
      }
      dom().click(dom().pick(ctx.selectors.stop_button)[0]);
      const quiet = await dom().waitFor(() => (generating(ctx) ? null : true), 15000);
      if (!quiet) { ctx.refuse("failed", `pressed the stop button, but the answer is still being written: ${location.href}`); }
      // The service does not finish the end of the turn instantly: one pause and one question, no polling.
      await dom().sleep(STOP_SETTLE_MS);
      const told = await asService();
      if (told && told.open === true) {
        ctx.refuse("failed", `the stop button vanished, but the service still considers the turn running (${told.detail}): ${location.href}`);
      }
      await ctx.log(`answer stopped: no stop button, service: ${told ? told.detail : "not asked"}`);
      return { stopped: true, service: told ? told.detail : "not asked", url: location.href };
    },

    async fromMenu(ctx, wanted, field) {
      await awaitComposer(ctx);
      const outcome = await dom().menu.choose(ctx.selectors.model_opener, ctx.selectors.menu_items, [wanted]);
      if (!outcome.ok) {
        ctx.refuse("failed", `${field} "${wanted}" was not chosen; the menu had: ${outcome.offered.join(" | ") || "empty"}`);
      }
      return { [field]: outcome.chosen, offered: outcome.offered };
    },
  };

  globalThis.__recipes = {
    ops,
    composer, awaitComposer, needsLogin, answers, freshAnswer, copyButtonFor, generating,
    sendText, watchNetwork, confirmPosted, check, alerts, confirmAttached, rateLimit, probeReport, sample, inspect, chooseInDialog, optionsButton, removeRecord, chatAlive,
    rowTitle, projectBase, standIn, pageCopy,
  };
})();
