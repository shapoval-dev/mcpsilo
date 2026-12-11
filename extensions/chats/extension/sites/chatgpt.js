__webchat.register({
  key: "chatgpt",
  title: "ChatGPT",
  home: "https://chatgpt.com/",
  chatMark: "/c/",
  shareMark: "/share/",
  // The page loads the conversation itself (backend-api/conversations/<id>): check reads that copy.
  pageLoadsConversation: true,
  projects: "https://chatgpt.com/projects",
  // The page request that carries the question: chat.send confirms
  // the send by it (prepare and resume do not fit).
  sendRequest: /\/backend-api\/f?\/?conversation$/,
  // The request by which the service accepts a file. A long paste into the input field it
  // turns into a file attachment itself and sends with this request (after typing, in ~100 ms).
  pastedTextUpload: /\/backend-api\/files$/,
  caps: [
    "probe", "project.find", "project.create", "project.delete",
    "chat.open", "chat.mode", "chat.model", "chat.effort", "chat.send", "chat.clear", "chat.attach", "chat.check", "chat.history", "chat.delete",
    "chat.images", "chat.files", "chat.stop",
  ],

  entry(op, args) {
    if (op.startsWith("project.")) { return this.projects; }
    if (op === "chat.open") { return (args.project && args.project.url) || this.home; }
    // The chat page itself loads the conversation once more, before our request:
    // the export goes from the main page, where this conversation is absent.
    if (op === "chat.history" || op === "chat.delete" || op === "chat.files" || op === "chat.images") { return this.home; }
    return (args.ref && args.ref.url) || this.home;
  },

  selectors: {
    composer: ["#prompt-textarea", "div.ProseMirror[contenteditable='true']", "textarea"],
    send_button: ["[data-testid='send-button']", "button[aria-label*='Send']", "button[aria-label*='Отправить']"],
    stop_button: [
      "[data-chatgpt-composer] button[aria-label^='Остановить']",
      "[data-chatgpt-composer] button[aria-label^='Stop']",
      "#composer-submit-button[aria-label*='станов']",
      "#composer-submit-button[aria-label*='Stop']",
      "button[data-testid='stop-button']",
    ],
    response: [
      "[data-message-author-role='assistant']",
      "[data-chatgpt-search-unit-key$=':assistant'] [data-chatgpt-selection-message-id]",
    ],
    request: ["[data-message-author-role='user']", "[data-chatgpt-search-unit-key$=':user']"],
    login_marker: ["[data-testid='login-button']", "a[href*='/auth/login']", "textarea#mobile-composer-prompt"],
    copy_button: [
      "[data-testid='copy-turn-action-button'][aria-label*='ответ']",
      "[data-testid='copy-turn-action-button'][aria-label*='response']",
      "[data-testid='copy-turn-action-button']",
      "button[aria-label='Копировать']",
      "button[aria-label='Copy']",
    ],
    model_opener: [
      "button[aria-label*='Выбрать модель']",
      "button[aria-label*='hoose model']",
      ".__composer-pill[aria-haspopup='menu']",
    ],
    model_items: ["[role='menuitemradio']"],
    model_view: ["[role='menuitem'][aria-label*='Выбрать модель']", "[role='menuitem'][aria-label*='hoose model']"],
    model_retired: ["Доступна до", "Available until", "Устаревш", "Legacy"],
    mode_switch: ["Чат", "Chat", "Работа", "Work"],
    mode_toggle: ["[data-tpp-toggle-value]", "[role='radiogroup'] [role='radio']"],
    menu_items: ["[role='menuitemradio']", "[role='menuitem']", "[role='option']"],
    // Scoped to the menu: an answer in the feed can carry sliders of its own.
    effort_slider: ["[data-reasoning-slider='true'] [role='slider']", "[role='menu'] [role='slider']", "[role='menu'] input[type='range']"],
    // The slider thumb is aria-hidden; the arrow keys go to the "Мощность" menu row.
    effort_keys: ["[data-reasoning-slider='true']"],
    project_row: ["[data-project-row]"],
    project_title: ["[role='gridcell']"],
    dialog: ["[role='dialog']", "[role='alertdialog']", "dialog"],
    create_button: ["Новый проект", "New project", "Создать проект", "Создать", "Create project", "Create"],
    name_input: ["input[placeholder*='азвание']", "input[placeholder*='ame']", "input[type='text']", "textarea", "input"],
    confirm_button: ["Создать проект", "Create project", "Создать", "Create"],
    record_menu: [
      "button[data-testid$='-options']",
      "button[data-testid='conversation-options-button']",
      "button[aria-label*='настройки диалога']",
      "button[aria-label*='параметр']",
      "button[aria-label*='options']",
    ],
    delete_words: ["Удалить", "Delete"],
    service_words: ["thought for", "thinking", "reasoning", "размышля", "думаю"],
    link_marks: ["/g/g-p-", "/c/"],
    // A page of a chat that the service did not return (429 on the conversation): instead of the feed and
    // the input field - this text and the button "Попробовать снова".
    conversation_failed_words: ["Не удалось загрузить этот разговор", "Unable to load conversation", "Из-за временного ограничения не удалось загрузить этот чат", "temporary limit"],
    attachment_input: [
      "#upload-files",
      "input[type='file'][aria-label='Прикрепить файлы']",
      "input[type='file'][aria-label='Attach files']",
    ],
    // An attachment tile above the input field. A failed upload is a red text
    // "Загрузка не удалась" on the tile (span.text-chart-red) and the pop-up
    // "Загрузка не удалась из-за проблем с сетью. Проверьте подключение и
    // попробуйте снова" (li[data-sonner-toast]). A finished one has on the tile
    // a view button with the file name (aria-label), a failed one has none.
    attachment_area: ["[data-composer-attachments]"],
    upload_done: ["button.composer-attachment-surface[aria-label]"],
    // Any attachment tile, a file or a picture: each has a remove button.
    attachment_tile: ["button[aria-label^='Удалить']", "button[aria-label^='Remove']"],
    upload_busy: ["[role='progressbar']", "[class*='spin' i]", "[class*='progress' i]", "[aria-busy='true']"],
    upload_error: [".text-chart-red", "[class*='text-token-text-error']", "[class*='rror' i]", "button[aria-label*='овторить' i]"],
    upload_toast: ["[data-sonner-toast]"],
    upload_failed_words: ["Загрузка не удалась", "Upload failed", "Failed to upload", "Не удалось загрузить файл", "Unable to upload"],
    no_access: ["don't have access", "do not have access", "request access", "нет доступа", "запросить доступ"],
    project_unavailable_words: ["Этот проект недоступен", "This project is unavailable", "Project unavailable"],
    project_retry_words: ["Попробовать снова", "Try again"],
    delivery_error: [
      "[data-testid='regenerate-thread-error-button']",
      "[data-message-author-role='assistant'] [class*='text-token-text-error']",
      "[data-chatgpt-search-unit-key$=':assistant'] [class*='text-token-text-error']",
      "[class*='bg-token-surface-error']",
      "[data-message-author-role='assistant'] > [class*='mask-shimmer'][class*='rounded-2xl'][class*='border']",
    ],
    rate_limit: ["[data-testid='rate-limit-attached-banner-ctas']", "[data-testid*='rate-limit']"],
    research_opener: ["[data-testid='composer-plus-btn']", "form button[aria-label='Добавить файлы и другое']", "form button[aria-label='Add files and more']"],
    research_items: ["[data-composer-overlay-floating-ui] button", "[role='group'] .__menu-item", "[role='menuitem']"],
    research_words: ["Глубокое исследование", "Deep research"],
    research_start: ["Начать", "Start"],
    research_chip: ["form span[app-mention-path='app://connector_openai_deep_research']", "#prompt-textarea span[contenteditable='false']"],
  },

  // Deep research in ChatGPT is a chip inside the input field, not a
  // toggle: typing text clears the field and erases it, so the chip
  // is set after typing, right before sending.
  async pressResearchStart(ctx, limit) {
    const words = ctx.dom.asList(ctx.selectors.research_start);
    const button = await ctx.dom.waitFor(() => ctx.dom.all("main button").find((node) => ctx.dom.visible(node) && words.includes(ctx.dom.label(node))) || null, limit);
    if (!button) { return "no_plan_button"; }
    ctx.dom.click(button);
    await ctx.dom.sleep(1500);
    return "clicked";
  },

  async startResearch(ctx, body) {
    if (!body || !body.research || !body.research.waiting) { return ""; }
    const pressed = await this.pressResearchStart(ctx, 8000);
    return pressed === "clicked" ? pressed : "plan_without_button";
  },

  async beforeSend(ctx, options) {
    const words = ctx.dom.asList(ctx.selectors.research_words);
    const chip = () => ctx.dom.all(ctx.selectors.research_chip).find((node) => ctx.dom.holdsAny(ctx.dom.label(node), words));
    if (!options.research) {
      if (chip()) { ctx.refuse("failed", "a deep research chip is left in the input field, but it was not ordered"); }
      return;
    }
    if (chip()) { return; }
    ctx.dom.escape();
    await ctx.dom.sleep(300);
    const opener = await ctx.dom.waitFor(() => ctx.dom.one(ctx.selectors.research_opener), 5000);
    if (!opener) { ctx.refuse("failed", "there is no \"+\" button next to the input field"); }
    ctx.dom.click(opener);
    const pick = () => ctx.dom.all(ctx.selectors.research_items).find((node) => ctx.dom.holdsAny(ctx.dom.label(node), words));
    const wanted = await ctx.dom.waitFor(pick, 5000);
    if (!wanted) {
      const offered = ctx.dom.all(ctx.selectors.research_items).map(ctx.dom.label).join(" | ");
      ctx.dom.escape();
      ctx.refuse("failed", `the "+" menu has no deep research; it had: ${offered || "empty"}`);
    }
    ctx.dom.click(wanted);
    if (!await ctx.dom.waitFor(chip, 5000)) { ctx.refuse("failed", "deep research was not set: there is no chip in the input field"); }
  },

  urlOf(href) {
    const found = String(href || "").match(/^(https:\/\/chatgpt\.com\/g\/g-p-[0-9a-zA-Z]+)/);
    return found ? found[1] : "";
  },

  // Cookies alone are not enough: backend-api requires a session token, the same one the
  // page itself takes from /api/auth/session. The session token lives shorter than the
  // session itself and expires in the middle of a night run (401 on chat.history for
  // several chats in a row with a live login) -
  // so the token request bypasses the browser cache, and a 401 on backend-api
  // gives one chance to reissue the token and retry before giving a refusal.
  async session() {
    const got = await fetch("/api/auth/session", { credentials: "include", cache: "no-store" }).catch(() => null);
    return got && got.ok ? ((await got.json().catch(() => ({}))) || {}).accessToken || "" : "";
  },

  // "Failed to fetch" in the first second of a fresh tab is a network failure, not
  // a service answer (about every twentieth export): two retries with a pause.
  // once - exactly one request, without retries and without reissuing the token: this is how
  // check looks, which has no right to load the service beyond one request.
  async backend(path, once = false) {
    const fetchWith = (token) => fetch(path, {
      credentials: "include",
      cache: "no-store",
      headers: { accept: "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    });
    // The token is asked once per page and kept: one session request, not one per call.
    let token = this.token || (this.token = await this.session());
    if (once) { return { answer: await fetchWith(token), token }; }
    const ask = async (bearer) => {
      for (const pause of [1500, 4000]) {
        try { return await fetchWith(bearer); } catch (error) {
          if (!(error instanceof TypeError)) { throw error; }
          await new Promise((resolve) => setTimeout(resolve, pause));
        }
      }
      return fetchWith(bearer);
    };
    let answer = await ask(token);
    if (answer.status === 401) {
      token = this.token = await this.session();
      answer = await ask(token);
    }
    return { answer, token };
  },

  // An empty feed does not tell a deleted chat from a chat that the service did not
  // load: for frequent loads of a long conversation ChatGPT answers 429 and
  // shows "Не удалось загрузить этот разговор". A chat
  // counts as deleted only by the answer of the service itself.
  async chatState(id) {
    const reply = await this.backend(`/backend-api/conversations/${id}`, true).catch(() => null);
    const status = reply ? reply.answer.status : 0;
    if (status === 404 || status === 410) { return { isGone: true, status }; }
    const body = status === 200 ? await reply.answer.json().catch(() => ({})) : {};
    return { isGone: (body || {}).is_visible === false || (body || {}).is_deleted === true, status };
  },

  // The same for a project: the page of a deleted project leads to the main page, but
  // on 12.10 the page of a live project also went to the main page. A project
  // counts as deleted only by the service answer to its card.
  async projectState(base) {
    const id = String(base || "").split("/g/").pop();
    const reply = await this.backend(`/backend-api/gizmos/${id}`).catch(() => null);
    const status = reply ? reply.answer.status : 0;
    return { isGone: status === 404 || status === 410, status };
  },

  // Whether the turn is running - by the word of the service itself: the last assistant message in
  // the conversation is still "in_progress" - the turn is open. open=null - the service did not answer.
  async turnState(id) {
    const reply = await this.backend(`/backend-api/conversations/${id}`, true).catch(() => null);
    const status = reply ? reply.answer.status : 0;
    if (status !== 200) { return { open: null, detail: `the conversation was not returned (${status || "network"})` }; }
    const body = (await reply.answer.json().catch(() => ({}))) || {};
    const nodes = Array.isArray(body.messages) ? body.messages : Object.values(body.mapping || {}).map((node) => node && node.message);
    const said = nodes.filter((message) => message && (message.author || {}).role === "assistant")
      .sort((left, right) => (left.create_time || 0) - (right.create_time || 0));
    const tail = said[said.length - 1];
    if (!tail) { return { open: false, detail: "no answers in the conversation" }; }
    const state = String(tail.status || "");
    return { open: state === "in_progress", detail: `last answer: ${state || "no state"}, end_turn=${tail.end_turn}` };
  },

  // Files from the model answers (sandbox:/mnt/data/...): the download address is issued by
  // the service, the content is taken from inside the tab, in base64. The conversation body
  // is given by the caller: chat.files - with its own request, chat.check --download - with the one
  // already received for the check, without a second request.
  async collectFiles(ctx, id, body, args) {
    const links = [];
    const seen = new Set();
    const visit = (node) => {
      if (!node || typeof node !== "object") { return; }
      if (Array.isArray(node)) { node.forEach(visit); return; }
      const isMessage = node.author && node.content && typeof node.id === "string";
      if (isMessage && node.author.role === "assistant") {
        const text = JSON.stringify(node.content);
        for (const match of text.matchAll(/sandbox:(\/mnt\/data\/[^\s)"'\]\\]+)/g)) {
          const path = decodeURI(match[1]);
          const key = `${node.id}|${path}`;
          if (seen.has(key)) { continue; }
          seen.add(key);
          links.push({ messageId: node.id, path, at: Number(node.create_time || 0) });
        }
      }
      Object.values(node).forEach(visit);
    };
    visit(body);
    links.sort((first, second) => first.at - second.at);
    const since = Number((args && args.since) || 0);
    const until = Number((args && args.until) || 0);
    const ours = links.filter((link) => (!since || link.at >= since) && (!until || link.at < until));
    const named = args && args.name ? ours.filter((link) => link.path.includes(String(args.name))) : ours;
    // The model mentions the same path in several answers: the
    // last mention is taken - it points to the last version of the file.
    const latest = new Map();
    for (const link of named) { latest.set(link.path, link); }
    const wanted = Array.from(latest.values()).slice(-Number((args && args.last) || latest.size || 1));
    if (!wanted.length) {
      ctx.refuse("failed", ours.length
        ? `no file links with "${args.name}"; the answers have: ${ours.map((link) => link.path).join(", ")}`
        : links.length
          ? "no file links in the answer to our question; the other files in this chat belong to other questions"
          : "no file links in the answers (sandbox:/mnt/data/...)");
    }
    const toBase64 = (blob) => new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
    const files = [];
    for (const link of wanted) {
      const query = `message_id=${encodeURIComponent(link.messageId)}&sandbox_path=${encodeURIComponent(link.path)}`;
      const granted = await ctx.site.backend(`/backend-api/conversation/${id}/interpreter/download?${query}`).catch(() => null);
      const grant = granted && granted.answer.ok ? await granted.answer.json().catch(() => null) : null;
      if (!grant || !grant.download_url) {
        const said = granted ? (await granted.answer.text().catch(() => "")).slice(0, 300) : "";
        ctx.refuse("failed", `the service did not give a download address for ${link.path}: answer ${granted ? granted.answer.status : "no network"} ${said}`.trim());
      }
      const source = new URL(grant.download_url, location.href);
      // Its own host serves the file by cookies and the session token, a foreign CDN - only
      // without them: the signature in the address replaces authorisation.
      const sameHost = source.host === location.host;
      const token = sameHost ? (ctx.site.token || await ctx.site.session()) : "";
      const fetched = await fetch(source.href, {
        credentials: sameHost ? "include" : "omit",
        headers: token ? { authorization: `Bearer ${token}` } : {},
      }).catch(() => null);
      if (!fetched || !fetched.ok) {
        ctx.refuse("failed", `file ${link.path} was not returned: answer ${fetched ? fetched.status : "no network"}`);
      }
      const blob = await fetched.blob();
      files.push({
        name: grant.file_name || link.path.split("/").pop(),
        path: link.path,
        message_id: link.messageId,
        mime: blob.type || "application/octet-stream",
        bytes: blob.size,
        data: await toBase64(blob),
      });
    }
    return { files, count: files.length };
  },

  // The conversation for check: exactly one request, without retries; a service refusal is
  // not an exception but an answer with its code.
  // The conversation for check: the page's own copy first; our own request (exactly one,
  // without retries) only when history is required and the page has no copy.
  async transcript(ctx, id, ownRequest = true) {
    const copied = await __recipes.pageCopy(id);
    if (copied) {
      const body = (() => { try { return JSON.parse(copied); } catch (error) { return null; } })();
      if (body) {
        this.lastRaw = body;
        return { body: this.parse(body), from_page: true };
      }
    }
    if (!ownRequest) { return { http: 0, note: "the page did not load the conversation, and no request of ours was made" }; }
    let reply;
    try {
      reply = await this.backend(`/backend-api/conversations/${id}`, true);
    } catch (error) {
      return { http: 0, note: `the request did not go: ${String((error && error.message) || error)}` };
    }
    if (!reply.answer.ok) {
      return {
        http: reply.answer.status,
        note: `the service did not return the conversation: answer ${reply.answer.status}${reply.token ? "" : " (no session token obtained)"}`,
        retry_after: reply.answer.headers.get("retry-after") || "",
      };
    }
    const body = await reply.answer.json().catch(() => null);
    if (!body) { return { http: reply.answer.status, note: "the conversation came as not JSON" }; }
    this.lastRaw = body;
    return { body: this.parse(body) };
  },

  // An invitation link: the conversation is at the service under the link id, not the chat id
  // (one cannot be derived from the other). One request without retries, as in transcript.
  async shareTranscript(ctx, id) {
    let reply;
    try {
      reply = await this.backend(`/backend-api/share/${id}`, true);
    } catch (error) {
      return { http: 0, note: `the request did not go: ${String((error && error.message) || error)}` };
    }
    if (!reply.answer.ok) {
      return {
        http: reply.answer.status,
        note: `the service did not return the conversation by link: answer ${reply.answer.status}`,
        retry_after: reply.answer.headers.get("retry-after") || "",
      };
    }
    const body = await reply.answer.json().catch(() => null);
    if (!body) { return { http: reply.answer.status, note: "the conversation by link came as not JSON" }; }
    return { body: this.parse(body) };
  },

  // The service returns the conversation in two ways: a flat list messages
  // and a tree mapping, where an edited message starts a branch.
  // The tree is read from the current node up through the parents - this is the branch
  // that is visible on the screen.
  chain(body) {
    const mapping = (body && body.mapping) || {};
    if (Array.isArray(body && body.messages)) { return body.messages.slice(); }
    const chain = [];
    let cursor = body && body.current_node;
    const guard = new Set();
    while (cursor && mapping[cursor] && !guard.has(cursor)) {
      guard.add(cursor);
      if (mapping[cursor].message) { chain.push(mapping[cursor].message); }
      cursor = mapping[cursor].parent;
    }
    return chain.reverse();
  },

  parse(body) {
    const chain = this.chain(body);
    const spoken = ["text", "multimodal_text", "code"];
    const messages = [];
    // Deep research is a separate application: the turn ends with a stub
    // "исследование запущено", and the report lives in the state of its widget
    // (metadata.chatgpt_sdk.widget_state of the tool answer) and is appended
    // there later. Citation marks are Unicode private use characters.
    let research = null;
    const reportOf = (message) => {
      const raw = ((message.metadata || {}).chatgpt_sdk || {}).widget_state;
      if (typeof raw !== "string" || !raw.includes("report_message") && !raw.includes("research_started_at")) { return null; }
      let state;
      try { state = JSON.parse(raw); } catch (error) { return null; }
      const report = state.report_message || null;
      const text = report ? ((report.content || {}).parts || []).filter((part) => typeof part === "string").join("\n\n") : "";
      const sources = [];
      const seen = new Set();
      for (const reference of ((report || {}).metadata || {}).content_references || []) {
        for (const source of reference.sources || reference.items || []) {
          if (source && source.url && !seen.has(source.url)) {
            seen.add(source.url);
            sources.push(`- [${source.title || source.url}](${source.url})`);
          }
        }
      }
      const clean = text.replace(/[^]*/g, "").replace(/[ \t]+\n/g, "\n").trim();
      return {
        status: state.status || "",
        waiting: !!state.waiting_for_user_response_on_plan_until,
        text: clean && sources.length ? `${clean}\n\n## Sources\n\n${sources.join("\n")}` : clean,
        model: ((report || {}).metadata || {}).resolved_model_slug || "",
        at: (report || {}).create_time || message.create_time || 0,
      };
    };
    // A drawn picture arrives as a tool message with parts that are
    // pointers to a file: in the conversation it is marked with the string "[image]".
    const picturesOf = (message) => ((message.content || {}).parts || [])
      .filter((part) => part && typeof part === "object" && /image/.test(String(part.content_type || ""))).length;
    // The service moderation hides a blocked answer: the message arrives
    // empty, and the sign of blocking lies separately, in moderation_results.
    const blocked = new Set(((body && body.moderation_results) || [])
      .filter((result) => result && result.blocked && result.message_id).map((result) => result.message_id));
    for (const message of chain) {
      if (!message) { continue; }
      const role = (message.author || {}).role || "";
      const meta = message.metadata || {};
      const found = role === "tool" ? reportOf(message) : null;
      if (found) {
        research = { status: found.status, waiting: found.waiting, ready: !!found.text };
        if (found.text) {
          messages.push({ role: "assistant", model: found.model, at: found.at, text: found.text, kind: "research" });
        }
        continue;
      }
      if (role === "tool" && picturesOf(message)) {
        messages.push({
          role: "assistant", kind: "image", model: meta.model_slug || "", at: message.create_time || 0,
          text: Array(picturesOf(message)).fill("[image]").join("\n"),
          status: message.status || "", end_turn: message.end_turn === true,
        });
        continue;
      }
      if (role === "assistant" && blocked.has(message.id)) {
        messages.push({
          role, kind: "blocked", model: meta.model_slug || "", at: message.create_time || 0, text: "",
          status: message.status || "", end_turn: message.end_turn === true,
        });
        continue;
      }
      if (role !== "user" && role !== "assistant") { continue; }
      if (meta.is_visually_hidden_from_conversation) { continue; }
      const content = message.content || {};
      if (!spoken.includes(content.content_type || "")) { continue; }
      const parts = (content.parts || []).map((part) => {
        if (typeof part === "string") { return part; }
        const kind = (part && part.content_type) || "attachment";
        return `[${kind}]`;
      }).filter((part) => part.trim());
      if (!parts.length) { continue; }
      messages.push({
        role,
        model: meta.model_slug || "",
        at: message.create_time || 0,
        text: parts.join("\n\n"),
        status: message.status || "",
        end_turn: message.end_turn === true,
      });
    }
    if (research) { messages.sort((left, right) => (left.at || 0) - (right.at || 0)); }
    const kinds = {};
    for (const message of chain) {
      const mark = `${((message || {}).author || {}).role || "?"}/${((message || {}).content || {}).content_type || "?"}`;
      kinds[mark] = (kinds[mark] || 0) + 1;
    }
    const seen = Object.entries(kinds).map(([mark, count]) => `${mark}:${count}`).join(" ") || "empty";
    return {
      title: (body && body.title) || "",
      created: (body && body.create_time) || 0,
      count: messages.length,
      messages,
      research,
      empty: messages.length ? "" : `no messages found in the conversation; nodes ${chain.length}, seen: ${seen}; the answer contains: ${Object.keys(body || {}).join(", ")}`,
    };
  },

  // The list of projects is taken from the service, not from the page: a list row does not
  // carry a link or a project address, and there may be several projects
  // with the same name, and the row does not show which one is ours.
  async projectList(ctx) {
    const found = [];
    let cursor = "";
    for (let page = 0; page < 25; page += 1) {
      const query = `conversations_per_gizmo=1&limit=20&owned_only=false${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
      let reply;
      let body;
      try {
        reply = await this.backend(`/backend-api/gizmos/snorlax/sidebar?${query}`);
        body = reply.answer.ok ? await reply.answer.json() : null;
      } catch (error) {
        ctx.refuse("failed", `could not request the list of projects: ${String((error && error.message) || error)}`);
      }
      if (!reply.answer.ok) {
        ctx.refuse("failed", `the service did not return the list of projects: answer ${reply.answer.status}${reply.token ? "" : " (no session token obtained)"}`);
      }
      for (const item of (body && body.items) || []) {
        const project = ((item || {}).gizmo || {}).gizmo || {};
        if (!String(project.id || "").startsWith("g-p-") || project.is_archived) { continue; }
        found.push({
          id: project.id,
          name: (project.display || {}).name || "",
          created: project.created_at || "",
          chats: (((item.conversations || {}).items) || []).length,
        });
      }
      cursor = (body && body.cursor) || "";
      if (!cursor) { break; }
    }
    return found;
  },

  // A word from the ban list matches a whole word of the name: "Pro" does not
  // touch "Prompt", and "Mini" does not touch "Gemini".
  barred(name, words) {
    const parts = String(name || "").toLowerCase().split(/[^a-z0-9а-яё.]+/);
    return [].concat(words || []).some((word) => parts.includes(String(word).trim().toLowerCase()));
  },

  versionOf(name) {
    const found = String(name || "").match(/\d+(?:\.\d+)*/);
    return found ? found[0].split(".").map(Number) : [];
  },

  newer(left, right) {
    for (let place = 0; place < Math.max(left.length, right.length); place += 1) {
      const step = (left[place] || 0) - (right[place] || 0);
      if (step) { return step > 0; }
    }
    return false;
  },

  /**
   * The latest main model of the regular chat. From the list of models in the menu
   * the banned ones (never: Instant, Pro), the lightweight and working ones
   * (skip: Mini, Terra, Luna, Astra) and the retiring ones - with a note like "Доступна
   * до 14 октября" - are dropped. From the rest the model with the highest number
   * of version is taken, with equal numbers - the one higher in the menu.
   */
  async pickNewest(ctx, never, skip) {
    const rows = () => ctx.dom.all(ctx.selectors.model_items);
    const nameOf = (node) => String(node.innerText || "").split("\n").map(ctx.dom.clean).filter(Boolean);
    if (!await ctx.dom.menu.open(ctx.selectors.model_opener, ctx.selectors.menu_items)) {
      ctx.refuse("failed", "the model menu next to the input field did not open");
    }
    if (!rows().length) {
      const view = ctx.dom.one(ctx.selectors.model_view);
      if (view) { ctx.dom.click(view); }
      await ctx.dom.waitFor(() => rows().length || null, 3000);
    }
    const entries = rows().map((node) => {
      const lines = nameOf(node);
      return { node, name: lines[0] || ctx.dom.label(node), note: lines.slice(1).join(" "), checked: node.getAttribute("aria-checked") === "true" };
    });
    const offered = entries.map((one) => (one.note ? `${one.name} (${one.note})` : one.name));
    const fit = entries.filter((one) => !this.barred(one.name, never) && !this.barred(one.name, skip)
      && !ctx.dom.holdsAny(one.note, ctx.selectors.model_retired));
    if (!fit.length) {
      ctx.dom.escape();
      ctx.refuse("failed", `the menu has no main model of the regular chat; it had: ${offered.join(" | ") || "empty"}`);
    }
    const best = fit.reduce((top, one) => (this.newer(this.versionOf(one.name), this.versionOf(top.name)) ? one : top));
    const was = (entries.find((one) => one.checked) || {}).name || "nothing";
    if (!best.checked) {
      ctx.dom.click(best.node);
      await ctx.dom.sleep(600);
      ctx.dom.escape();
      await ctx.dom.sleep(400);
      await ctx.dom.menu.open(ctx.selectors.model_opener, ctx.selectors.menu_items);
      const again = rows().find((node) => nameOf(node)[0] === best.name);
      if (!again || again.getAttribute("aria-checked") !== "true") {
        ctx.dom.escape();
        ctx.refuse("failed", `model "${best.name}" was not set: another one is marked in the menu`);
      }
    }
    ctx.dom.escape();
    const rule = "the latest main chat model";
    await ctx.log(`model chosen automatically (${rule}): ${best.name}, before that ${was} was marked; the menu had: ${offered.join(" | ")}`);
    return { model: best.name, rule, offered };
  },

  ops: {
    probe: __recipes.ops.probe,

    // There are several projects with the same name - ours is the one with chats, and among such
    // the oldest. The others are only named in the answer, not deleted.
    async "project.find"(ctx, args) {
      const name = ctx.dom.clean(args.name).toLowerCase();
      const same = (await ctx.site.projectList(ctx)).filter((one) => ctx.dom.clean(one.name).toLowerCase() === name);
      if (!same.length) { return { ref: null }; }
      const born = (one) => Date.parse(one.created) || 0;
      const [chosen, ...twins] = same.sort((left, right) => (right.chats > 0) - (left.chats > 0) || born(left) - born(right));
      const address = (one) => `https://chatgpt.com/g/${one.id}/project`;
      const others = twins.map((one) => ({ url: address(one), empty: !one.chats, created: one.created }));
      if (others.length) {
        await ctx.log(`projects named "${args.name}": ${same.length}; taking ${address(chosen)}, set aside: ${others.map((one) => `${one.url}${one.empty ? " (empty)" : ""}`).join(", ")}`);
      }
      return { ref: { url: address(chosen), name: args.name }, twins: others };
    },

    async "project.create"(ctx, args) {
      const opener = ctx.dom.byLabel("button, div[role='button'], a", ctx.selectors.create_button);
      if (!opener.length) { ctx.refuse("failed", "the create project button was not found"); }
      ctx.dom.click(opener[0]);
      await __recipes.chooseInDialog(ctx, ctx.selectors, args.name);
      const base = await ctx.dom.waitFor(() => ctx.site.urlOf(location.href), 20000);
      if (base) { return { ref: { url: `${base}/project`, name: args.name } }; }
      await ctx.report({ stage: "project created, but we stayed on the list - looking for the row" });
      return ctx.site.ops["project.find"](ctx, args);
    },

    async "project.delete"(ctx, args) {
      const name = String((args.ref && args.ref.name) || "").trim();
      if (!name) { ctx.refuse("failed", "deletion needs a project with a name - project.find returns it"); }
      const named = () => ctx.dom.all(ctx.selectors.project_row)
        .filter((node) => __recipes.rowTitle(ctx, node).toLowerCase() === name.toLowerCase());
      const row = await ctx.dom.waitFor(() => named()[0], 15000);
      const before = named().length;
      if (before > 1) {
        ctx.refuse("failed", `there are ${before} projects named "${name}" in the list, and the row does not show which one is ${args.ref.url || "the needed one"} - not deleting by name`);
      }
      const gone = () => named().length < before;
      await __recipes.removeRecord(ctx, row, gone, name);
      return {};
    },

    // A project is opened right by address: a row in the project list carries no
    // address, and there may be several projects with the same name, and a click on the name leads
    // to the wrong one. That exactly that project opened is checked by the opening recipe itself.
    "chat.open": __recipes.ops.open,

    async pickMode(ctx, wanted) {
      const asked = ctx.dom.clean(String(wanted || "")).toLowerCase();
      const controls = "button, [role='button'], [role='tab'], [role='radio']";
      const words = ctx.dom.asList(ctx.selectors.mode_switch).map((word) => ctx.dom.clean(word).toLowerCase());
      const labelled = (root) => Array.from(root.querySelectorAll(controls))
        .filter((node) => ctx.dom.visible(node))
        .filter((node) => words.includes(ctx.dom.clean(ctx.dom.label(node)).toLowerCase()));
      const nearComposer = () => {
        const field = ctx.dom.last(ctx.selectors.composer);
        let scope = field && field.parentElement;
        for (let step = 0; scope && step < 8; step += 1) {
          const found = labelled(scope);
          if (found.length) { return found; }
          scope = scope.parentElement;
        }
        return [];
      };
      const switches = () => {
        const own = ctx.dom.pick(ctx.selectors.mode_toggle);
        if (own.length) { return own; }
        const near = nearComposer();
        return near.length ? near : labelled(document);
      };
      const named = (node) => ctx.dom.clean(ctx.dom.label(node));
      const flags = ["aria-checked", "aria-selected", "aria-pressed"];
      const marked = (node) => flags.some((flag) => node.getAttribute(flag) === "true");
      await ctx.dom.waitFor(() => (switches().length ? true : null), 15000);
      const buttons = switches();
      const node = buttons.find((one) => named(one).toLowerCase() === asked)
        || buttons.find((one) => named(one).toLowerCase().includes(asked));
      if (!asked || !node) { return { ok: false, offered: buttons.map(named) }; }
      const mode = named(node);
      const flagged = flags.some((flag) => node.hasAttribute(flag));
      if (marked(node)) { return { ok: true, mode, flagged, marked: true, changed: false }; }
      ctx.dom.click(node);
      await ctx.dom.sleep(700);
      const again = switches().find((one) => named(one) === mode) || node;
      return { ok: true, mode, flagged, marked: marked(again), changed: true };
    },

    async "chat.mode"(ctx, args) {
      await __recipes.awaitComposer(ctx);
      const outcome = await ctx.site.ops.pickMode(ctx, args.mode);
      if (!outcome.ok) {
        ctx.refuse("failed", `mode "${args.mode}" is not next to the input field; it had: ${(outcome.offered || []).join(" | ") || "empty"}`);
      }
      if (outcome.flagged && !outcome.marked) {
        ctx.refuse("failed", `mode "${outcome.mode}" was not set: the switch stayed on the previous one`);
      }
      return { mode: outcome.mode };
    },

    // model=auto - the latest main model of the regular chat (pickNewest);
    // otherwise the model named in words. A banned one (never) is not chosen in any way.
    async "chat.model"(ctx, args) {
      await __recipes.awaitComposer(ctx);
      if (String(args.model).trim().toLowerCase() === "auto") {
        return ctx.site.pickNewest(ctx, args.never, args.skip);
      }
      if (ctx.site.barred(args.model, args.never)) {
        ctx.refuse("failed", `model "${args.model}" is banned: ${[].concat(args.never).join(", ")} are never taken`);
      }
      return __recipes.ops.fromMenu(ctx, args.model, "model");
    },

    async "chat.effort"(ctx, args) {
      const LEVEL_READ_ATTEMPTS = 4;
      await __recipes.awaitComposer(ctx);
      const wanted = String(args.effort).trim();
      const items = await ctx.dom.menu.open(ctx.selectors.model_opener, ctx.selectors.menu_items);
      if (!items) { ctx.refuse("failed", "the switch next to the input field did not open"); }
      let slider = ctx.dom.one(ctx.selectors.effort_slider);
      if (!slider) {
        ctx.dom.escape();
        ctx.refuse("failed", `there is no effort slider in the menu; it had: ${items.map(ctx.dom.label).join(" | ")}`);
      }
      const at = () => Number(slider.getAttribute("aria-valuenow"));
      const top = Number(slider.getAttribute("aria-valuemax"));
      const bottom = Number(slider.getAttribute("aria-valuemin"));
      await ctx.log(`model menu: ${items.map(ctx.dom.label).join(" | ")}; effort slider ${bottom}..${top}, stands at ${at()}`);
      const described = (node) => (node.getAttribute("aria-describedby") || "").split(/\s+/).filter(Boolean)
        .map((id) => document.getElementById(id)?.textContent || "").join("\n");
      const levelName = () => {
        let scope = slider;
        for (let step = 0; step < 8 && scope; step += 1) {
          const found = `${ctx.dom.label(scope)}\n${described(scope)}`.match(/([^,\n]+),\s*\d+\s*(?:из|of)\s*\d+/i);
          if (found) {
            const words = found[1].trim().split(/\s+/);
            const tail = words.slice(-2);
            return tail.length === 2 && /^[a-zа-я]/.test(tail[1]) ? tail.join(" ") : words[words.length - 1];
          }
          scope = scope.parentElement;
        }
        return "";
      };
      const nudge = async (target) => {
        const keys = ctx.dom.one(ctx.selectors.effort_keys) || slider;
        keys.focus();
        const before = at();
        await ctx.dom.pressKey(keys, before < target ? "ArrowRight" : "ArrowLeft");
        await ctx.dom.sleep(120);
        return at() !== before;
      };
      const stepTo = async (target) => {
        for (let guard = 0; guard < (top - bottom) * 2 + 4 && at() !== target; guard += 1) {
          if (await nudge(target)) { continue; }
          const reopened = await ctx.dom.menu.open(ctx.selectors.model_opener, ctx.selectors.menu_items);
          if (!reopened) { break; }
          slider = ctx.dom.one(ctx.selectors.effort_slider) || slider;
          if (!(await nudge(target))) { break; }
        }
        return at() === target;
      };
      const readLevel = async (level) => {
        for (let attempt = 0; attempt < LEVEL_READ_ATTEMPTS; attempt += 1) {
          if (!slider.isConnected) {
            await ctx.dom.menu.open(ctx.selectors.model_opener, ctx.selectors.menu_items);
            slider = ctx.dom.one(ctx.selectors.effort_slider) || slider;
          }
          await stepTo(level);
          await ctx.dom.sleep(250);
          const name = at() === level ? levelName() : "";
          if (name) { return name; }
          await ctx.log(`step ${level}, attempt ${attempt + 1}: slider at ${at()}, ${slider.isConnected ? "on the page" : "removed from the page"}, `
            + `label "${ctx.dom.label(slider)}", description "${described(slider)}"`);
        }
        return "";
      };
      const direct = /макс|max/i.test(wanted) ? top
        : /мин|min/i.test(wanted) ? bottom
        : Number.isFinite(Number(wanted)) ? Number(wanted)
        : null;
      const scale = [];
      if (direct === null) {
        await stepTo(bottom);
        for (let level = bottom; level <= top; level += 1) {
          scale[level] = await readLevel(level);
        }
        await ctx.log(`effort scale: ${scale.map((text, level) => `${level}=${text || "(not read)"}${ctx.site.barred(text, args.never) ? " (banned)" : ""}`).join(" | ")}`);
      }
      const synonyms = { "высокий": "high", "средний": "medium", "низкий": "low", "мгновенный": "instant" };
      const spoken = synonyms[wanted.toLowerCase()] || wanted;
      const asked = direct !== null ? direct
        : scale.findIndex((text) => ctx.dom.holds(text, wanted) || ctx.dom.holds(text, spoken));
      if (asked < 0) {
        await stepTo(top);
        ctx.dom.escape();
        ctx.refuse("failed", `level "${wanted}" is not on the scale: ${scale.join(" | ")}`);
      }
      const target = Math.min(top, Math.max(bottom, asked));
      if (ctx.site.barred(scale[target], args.never)) {
        ctx.dom.escape();
        ctx.refuse("failed", `level "${scale[target]}" is banned: ${[].concat(args.never).join(", ")} are never taken`);
      }
      await stepTo(target);
      await ctx.dom.sleep(400);
      const shown = levelName();
      await ctx.log(`effort: asked "${wanted}", step ${target} chosen, on the screen "${shown}", slider at ${at()}`);
      if (direct !== null && ctx.site.barred(shown, args.never)) {
        await stepTo(top);
        ctx.dom.escape();
        ctx.refuse("failed", `level "${shown}" is banned: ${[].concat(args.never).join(", ")} are never taken`);
      }
      ctx.dom.escape();
      if (at() !== target) {
        ctx.refuse("failed", `the slider stopped at ${at()} instead of ${target} (scale ${bottom}..${top})`);
      }
      return { effort: shown, level: target, top, scale };
    },

    "chat.send": __recipes.ops.send,
    "chat.clear": __recipes.ops.clear,

    "chat.attach": __recipes.confirmAttached,

    "chat.stop": __recipes.ops.stop,

    // One visit: the check and, if the turn is finished and --download was asked, the files
    // from the same loaded conversation in the same tab.
    async "chat.check"(ctx, args) {
      const value = await __recipes.ops.check(ctx, args);
      const raw = ctx.site.lastRaw;
      if (!(args && args.download) || !raw || !value || !value.history) { return value; }
      const messages = Array.isArray(value.history.messages) ? value.history.messages : [];
      const tail = messages[messages.length - 1] || {};
      if (value.busy || tail.role !== "assistant" || tail.status === "in_progress" || tail.end_turn === false) { return value; }
      const id = (String(((args || {}).ref || {}).url || "").match(/\/c\/([0-9a-f-]{8,})/i) || [])[1];
      // Files only from our turn: a question asked later in the same chat ends it.
      const since = Number(args.since || 0);
      const asked = messages.filter((message) => message.role === "user" && Number(message.at || 0) >= since);
      const until = since && asked.length > 1 ? Number(asked[1].at || 0) : 0;
      try {
        const got = await ctx.site.collectFiles(ctx, id, raw, { ...args, until });
        value.files = got.files;
      } catch (error) {
        value.files_error = String((error && error.message) || error);
      }
      return value;
    },

    // The whole conversation is not in the markup but at the service itself: the feed
    // is virtual, old messages are dropped from it, and the text in it is already
    // rendered into HTML. The request returns the original markdown as it was written.
    async "chat.history"(ctx, args) {
      const address = String(((args || {}).ref || {}).url || location.href);
      const id = (address.match(/\/c\/([0-9a-f-]{8,})/i) || [])[1];
      if (!id) { ctx.refuse("failed", `this is not a chat address: ${address}`); }
      let reply;
      let body;
      try {
        reply = await ctx.site.backend(`/backend-api/conversations/${id}`);
        body = reply.answer.ok ? await reply.answer.json() : null;
      } catch (error) {
        ctx.refuse("failed", `could not request the conversation: ${String((error && error.message) || error)}`);
      }
      if (!reply.answer.ok) {
        ctx.refuse("failed", `the service did not return the conversation: answer ${reply.answer.status}${reply.token ? "" : " (no session token obtained)"}`,
          { http: reply.answer.status });
      }
      if (args && args.raw) { return { raw: body, url: address }; }
      const parsed = ctx.site.parse(body);
      if (!parsed.count) { ctx.refuse("failed", parsed.empty); }
      return { ...parsed, url: address };
    },

    // A drawn picture is taken from the service conversation, not from the feed:
    // the page now downloads it itself with fetch and shows it through blob:,
    // there is no service address in the markup, and a search by <img> answered "no pictures in
    // the answer" with a ready picture. In the conversation it is a part
    // image_asset_pointer in the tool message ("sediment://file_..."),
    // the download address is issued by /backend-api/files/download/<file>, as for
    // the page. Entry from the main page: one load of the conversation is our request.
    async "chat.images"(ctx, args) {
      const address = String(((args || {}).ref || {}).url || location.href);
      const id = (address.match(/\/c\/([0-9a-f-]{8,})/i) || [])[1];
      if (!id) { ctx.refuse("failed", `this is not a chat address: ${address}`); }
      // Pictures already collected are named by the caller: without this the operation on
      // the second frame honestly returns the first.
      const known = new Set(String((args && args.known) || "").split(",").map((one) => one.trim()).filter(Boolean));
      // The page's own load of the conversation first, our request only without it.
      const copied = await __recipes.pageCopy(id, 3000);
      let body = (() => { try { return copied ? JSON.parse(copied) : null; } catch (error) { return null; } })();
      if (!body) {
        const reply = await ctx.site.backend(`/backend-api/conversations/${id}`).catch(() => null);
        if (!reply || !reply.answer.ok) {
          ctx.refuse("failed", `the service did not return the conversation: answer ${reply ? reply.answer.status : "no network"}`,
            { http: reply ? reply.answer.status : 0 });
        }
        body = await reply.answer.json().catch(() => null);
      }
      if (!body) { ctx.refuse("failed", "the conversation came as not JSON"); }
      const chain = ctx.site.chain(body);
      // A picture is counted ONLY from the answer: an attached reference lies in
      // the user message with the same pointer and once already passed for
      // an answer, shifting the whole series of frames.
      const pictures = [];
      for (const message of chain) {
        const role = ((message || {}).author || {}).role || "";
        if (role !== "tool" && role !== "assistant") { continue; }
        for (const part of ((message.content || {}).parts || [])) {
          const pointer = part && typeof part === "object" ? String(part.asset_pointer || "") : "";
          if (part && part.content_type === "image_asset_pointer" && pointer) {
            const file = pointer.replace(/^[a-z-]+:\/\//, "");
            if (!known.has(file) && !pictures.includes(file)) { pictures.push(file); }
          }
        }
      }
      if (args && args.list_only) { return { images: [], ids: pictures, count: 0 }; }
      if (!pictures.length) {
        // The model answers with text even when it was asked for a picture:
        // a refusal, a counter-question, a request to send the source.
        const parsed = ctx.site.parse(body);
        const tail = parsed.messages[parsed.messages.length - 1] || {};
        if (tail.role === "assistant" && tail.status === "in_progress") { ctx.refuse("failed", "the answer is still being written"); }
        const answer = tail.role === "assistant" ? String(tail.text || "").replace(/\s+/g, " ").trim().slice(0, 300) : "";
        ctx.refuse("failed", answer ? `no picture, the model answered with text: "${answer}"` : "no pictures in the answer");
      }
      const wanted = args && args.last ? pictures.slice(-Number(args.last)) : pictures;
      const images = [];
      for (const file of wanted) {
        const query = `conversation_id=${encodeURIComponent(id)}&inline=false${body.gizmo_id ? `&gizmo_id=${encodeURIComponent(body.gizmo_id)}` : ""}`;
        const granted = await ctx.site.backend(`/backend-api/files/download/${file}?${query}`).catch(() => null);
        const grant = granted && granted.answer.ok ? await granted.answer.json().catch(() => null) : null;
        if (!grant || !grant.download_url) {
          const said = granted ? (await granted.answer.text().catch(() => "")).slice(0, 300) : "";
          ctx.refuse("failed", `the service did not give a download address for ${file}: answer ${granted ? granted.answer.status : "no network"} ${said}`.trim());
        }
        // Its own host serves the picture by cookies and the token, a foreign CDN - only WITHOUT
        // them: the signature in the link itself replaces authorisation.
        const source = new URL(grant.download_url, location.href);
        const sameHost = source.host === location.host;
        const token = sameHost ? (ctx.site.token || await ctx.site.session()) : "";
        const response = await fetch(source.href, {
          credentials: sameHost ? "include" : "omit",
          headers: token ? { authorization: `Bearer ${token}` } : {},
        }).catch(() => null);
        if (!response || !response.ok) { ctx.refuse("failed", `picture ${file} was not returned: ${response ? response.status : "no network"}`); }
        const blob = await response.blob();
        const data = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(blob);
        });
        images.push({ id: file, url: source.href, mime: blob.type || "image/png", bytes: blob.size, data });
      }
      return { images, count: images.length };
    },

    // A file that the model assembled on its side comes in the answer as a link
    // sandbox:/mnt/data/<name>: it cannot be opened outside the chat page. The
    // download address is issued by the service for the pair "message - path in the sandbox", and the file
    // is taken from inside the tab, with its session, as content in base64.
    async "chat.files"(ctx, args) {
      const address = String(((args || {}).ref || {}).url || location.href);
      const id = (address.match(/\/c\/([0-9a-f-]{8,})/i) || [])[1];
      if (!id) { ctx.refuse("failed", `this is not a chat address: ${address}`); }
      const reply = await ctx.site.backend(`/backend-api/conversations/${id}`).catch(() => null);
      if (!reply || !reply.answer.ok) {
        ctx.refuse("failed", `the service did not return the conversation: answer ${reply ? reply.answer.status : "no network"}`,
          { http: reply ? reply.answer.status : 0 });
      }
      const body = await reply.answer.json().catch(() => null);
      return ctx.site.collectFiles(ctx, id, body, args);
    },

    // A row menu in the chat list is drawn only on hover and has more than once
    // changed its markup, and sometimes was not found at all: the chat is hidden by the same
    // request that the page uses, and the success is confirmed by the service itself.
    async "chat.delete"(ctx, args) {
      const address = String(((args || {}).ref || {}).url || location.href);
      const id = (address.match(/\/c\/([0-9a-f-]{8,})/i) || [])[1];
      if (!id) { ctx.refuse("failed", `this is not a chat address: ${address}`); }
      const token = await ctx.site.session();
      // One hide request and one check with the service - without retries.
      const patched = await fetch(`/backend-api/conversation/${id}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ is_visible: false }),
      }).catch(() => null);
      const accepted = patched && patched.ok ? ((await patched.json().catch(() => ({}))) || {}).success === true : false;
      if (accepted) {
        const state = await ctx.site.chatState(id);
        if (state.isGone) { return { via: "backend-api", checked: true }; }
        // 429 on the check is a rate limit on the conversation, not a refusal of the deletion:
        // the success is the service answer to the request itself.
        if (state.status === 429 || state.status === 0) { return { via: "backend-api", checked: false }; }
        ctx.refuse("failed", `the service accepted the deletion, but chat ${id} stayed visible (answer ${state.status})`);
      }
      // The answer to the delete request was lost (network) or came as a refusal, and the service
      // might have already hidden the chat: this is how "the deletion failed (network)" once came for
      // a chat that was in fact deleted. The result is decided by the service itself by the chat address:
      // 404, 410 or "hidden" - deleted; visible - not deleted; silent - not checked.
      const failure = patched ? `answer ${patched.status}` : "network";
      const state = await ctx.site.chatState(id);
      if (state.isGone) {
        await ctx.log(`the delete request of chat ${id} ended like this: ${failure}, but the service no longer returns the chat (${state.status}) - deleted`);
        return { via: "backend-api", checked: true, already: !!patched && patched.status === 404, after: failure };
      }
      if (state.status === 200) {
        if (location.href.indexOf(id) < 0) {
          ctx.refuse("failed", `chat ${id} is not deleted: the delete request ended like this: ${failure}, and the service returns the chat as visible`);
        }
      } else {
        ctx.refuse("failed", `deletion of chat ${id} is not checked: the delete request ended like this: ${failure}, and the check with the service answered ${state.status || "a network error"} - the chat may already be deleted, repeat drop later`, { unchecked: true });
      }
      await ctx.log(`deletion through the service failed (${patched ? patched.status : "network"}) - trying the row menu`);
      const link = await ctx.dom.waitFor(() => ctx.dom.one(`a[href*='${id}']`), 12000);
      const gone = () => !ctx.dom.hidden(`a[href*='${id}']`).length;
      await __recipes.removeRecord(ctx, link, gone, link ? ctx.dom.label(link) : id);
      return {};
    },
  },
});
