__webchat.register({
  key: "claude",
  title: "Claude",
  home: "https://claude.ai/new",
  chatMark: "/chat/",
  projects: "https://claude.ai/projects",
  // Claude sends either by the old completion request or by the RPC ConversationService/PerformAction.
  sendRequest: /(\/chat_conversations\/[^/]+\/completion|ConversationService\/PerformAction)$/,
  caps: [
    "probe", "project.find", "project.create", "project.delete",
    "chat.open", "chat.model", "chat.effort", "chat.send", "chat.clear", "chat.attach", "chat.check", "chat.history", "chat.delete",
    "chat.stop",
  ],

  entry(op, args) {
    if (op === "project.find" || op === "project.create" || op === "project.delete") { return this.projects; }
    if (op === "chat.open") { return (args.project && args.project.url) || this.home; }
    return (args.ref && args.ref.url) || this.home;
  },

  selectors: {
    composer: ["div.ProseMirror[contenteditable='true']", "[contenteditable='true']"],
    send_button: ["button[aria-label*='Send']", "[data-testid='send-button']", "button[aria-label*='Отправить']"],
    stop_button: ["button[aria-label*='Stop response']", "button[aria-label*='Stop']", "button[aria-label*='Останов']"],
    response: ["div.font-claude-response.relative", "div[data-testid='transcript-row'] div.font-claude-response"],
    request: ["[data-testid='user-message']"],
    login_marker: ["input[name='email']", "a[href*='/login']"],
    copy_button: ["button[data-testid='action-bar-copy']", "button[aria-label*='Copy']", "button[aria-label*='Копировать']"],
    model_opener: ["[data-testid='model-selector-dropdown']"],
    menu_items: ["[role='menuitemradio']", "[role='menuitem']", "[role='option']"],
    effort_menu: ["Effort", "Усилия", "Уровень усилий"],
    effort_items: ["[role='menuitemradio'][data-effort-id]"],
    project_item: ["a[href*='/project/']"],
    project_title: ["div.truncate", "div"],
    record_menu: ["button[aria-label^='More options for']", "button[aria-label*='More options']", "button[aria-label*='параметр']"],
    dialog: ["[role='dialog']", "[role='alertdialog']", "dialog"],
    create_button: ["New project", "Новый проект", "Create project", "Создать проект"],
    name_input: ["input[placeholder*='Name your project']", "input[placeholder*='азвание']", "input[type='text']", "input"],
    confirm_button: ["Create project", "Создать проект", "Create", "Создать"],
    delete_words: ["Delete", "Удалить"],
    service_words: ["thought for", "thinking", "reasoning", "размышля", "думаю"],
    link_marks: ["/project/", "/chat/"],
    attachment_input: ["#chat-input-file-upload-onpage"],
    research_opener: ["[data-testid='chat-input-attach']"],
    research_toggle: ["[data-testid='add-menu-research']"],
    no_access: ["don't have access", "do not have access", "request access", "нет доступа", "запросить доступ"],
  },

  urlOf(href) {
    const found = String(href || "").match(/^(https:\/\/claude\.ai\/project\/[^/?#]+)/);
    return found ? found[1] : "";
  },

  async byId(ctx, id) {
    await ctx.focus();
    await ctx.dom.sleep(1200);
    const link = await ctx.dom.waitFor(() => ctx.dom.one(`a[href*='${id}']`), 12000);
    if (link) {
      return { anchor: link, title: ctx.dom.label(link), gone: () => !ctx.dom.hidden(`a[href*='${id}']`).length };
    }
    const title = ctx.dom.clean(String(document.title).replace(/\s*[-–—]\s*Claude\s*$/i, ""));
    if (!title) { return { anchor: null, title: id, gone: () => false }; }
    const byTitle = () => ctx.dom.all(ctx.selectors.record_menu).find((node) => ctx.dom.holds(ctx.dom.label(node), title));
    const button = await ctx.dom.waitFor(byTitle, 8000);
    return { anchor: button, title, gone: () => !byTitle() };
  },

  // Research in Claude is a toggle in the "+" menu, and it is sticky: once turned
  // on, it stays on for the following questions. So the position is set
  // on every send, to the off position too.
  async beforeSend(ctx, options) {
    const want = !!options.research;
    const toggle = () => ctx.dom.one(ctx.selectors.research_toggle);
    const openMenu = async () => {
      ctx.dom.escape();
      await ctx.dom.sleep(300);
      const opener = await ctx.dom.waitFor(() => ctx.dom.one(ctx.selectors.research_opener), 5000);
      if (opener) { ctx.dom.click(opener); }
      return ctx.dom.waitFor(toggle, 5000);
    };
    if (!await openMenu()) {
      ctx.dom.escape();
      if (want) { ctx.refuse("failed", "the Research toggle in the \"+\" menu was not found"); }
      return;
    }
    const isOn = () => (toggle() || { getAttribute: () => "" }).getAttribute("aria-checked") === "true";
    if (isOn() !== want) {
      ctx.dom.click(toggle());
      await ctx.dom.waitFor(() => (toggle() && isOn() === want) || null, 4000);
      if (!toggle()) { await openMenu(); }
    }
    const settled = !!toggle() && isOn() === want;
    ctx.dom.escape();
    if (!settled) { ctx.refuse("failed", `Research did not turn ${want ? "on" : "off"}`); }
  },

  async orgId() {
    const cookie = (document.cookie.match(/(?:^|;\s*)lastActiveOrg=([^;]+)/) || [])[1];
    if (cookie) { return decodeURIComponent(cookie); }
    const answer = await fetch("/api/organizations", { credentials: "include", headers: { accept: "application/json" } });
    if (!answer.ok) { return ""; }
    const orgs = (await answer.json().catch(() => [])) || [];
    const chatting = orgs.find((one) => (one.capabilities || []).includes("chat")) || orgs[0];
    return (chatting && chatting.uuid) || "";
  },

  // An empty feed does not prove deletion: a long chat in a background tab
  // loads longer than the check waits. Only the service counts a chat as deleted.
  async chatState(id) {
    const org = await this.orgId().catch(() => "");
    if (!org) { return { isGone: false, status: 0 }; }
    const answer = await fetch(`/api/organizations/${org}/chat_conversations/${id}`, {
      credentials: "include", headers: { accept: "application/json" },
    }).catch(() => null);
    const status = answer ? answer.status : 0;
    return { isGone: status === 404 || status === 410, status };
  },

  // Whether the turn is finished - by the service conversation: Claude records the answer in it
  // when the turn ended (including a stopped one). If the last item is the question -
  // there is no answer there yet, and the conversation alone cannot tell a running turn from
  // a failed one: open=null, the button on the page decides.
  async turnState(id) {
    const org = await this.orgId().catch(() => "");
    if (!org) { return { open: null, detail: "the account organization was not determined" }; }
    const answer = await fetch(`/api/organizations/${org}/chat_conversations/${id}?tree=True&rendering_mode=messages`, {
      credentials: "include", headers: { accept: "application/json" },
    }).catch(() => null);
    if (!answer || !answer.ok) { return { open: null, detail: `the conversation was not returned (${answer ? answer.status : "network"})` }; }
    const body = (await answer.json().catch(() => ({}))) || {};
    const all = Array.isArray(body.chat_messages) ? body.chat_messages : [];
    const leaf = all.find((message) => message.uuid === body.current_leaf_message_uuid)
      || [...all].sort((left, right) => (left.index || 0) - (right.index || 0)).pop();
    if (!leaf) { return { open: false, detail: "no messages in the conversation" }; }
    if (leaf.sender === "assistant") {
      return { open: false, detail: `the last answer is recorded${leaf.stop_reason ? `, stop_reason=${leaf.stop_reason}` : ""}` };
    }
    return { open: null, detail: "the last item in the conversation is the question, there is no answer yet" };
  },

  // One conversation request (the organization comes from a cookie, otherwise one more request
  // for the list of organizations), without repeats; a refusal is a response with a code, not an exception.
  async conversation(id) {
    let org = "";
    try {
      org = await this.orgId();
    } catch (error) {
      return { http: 0, note: `could not request the account organization: ${String((error && error.message) || error)}` };
    }
    if (!org) { return { http: 0, note: "the account organization was not determined: no lastActiveOrg cookie and an empty /api/organizations" }; }
    const path = `/api/organizations/${org}/chat_conversations/${id}?tree=True&rendering_mode=messages&render_all_tools=true`;
    const answer = await fetch(path, { credentials: "include", headers: { accept: "application/json" } }).catch(() => null);
    if (!answer) { return { http: 0, note: "could not request the conversation: network" }; }
    if (!answer.ok) {
      return { http: answer.status, note: `the service did not return the conversation: answer ${answer.status}`, retry_after: answer.headers.get("retry-after") || "" };
    }
    const body = await answer.json().catch(() => null);
    return body ? { body } : { http: answer.status, note: "the conversation came as not JSON" };
  },

  // The page's own load of the conversation first; our request only when history is
  // required and the page has no copy.
  async transcript(ctx, id, ownRequest = true) {
    const copied = await __recipes.pageCopy(id);
    const body = (() => { try { return copied ? JSON.parse(copied) : null; } catch (error) { return null; } })();
    if (body) { return { body: this.parse(body), from_page: true }; }
    if (!ownRequest) { return { http: 0, note: "the page did not load the conversation, and no request of ours was made" }; }
    const got = await this.conversation(id);
    return got.body ? { body: this.parse(got.body) } : got;
  },

  // The tree (tree=True) keeps all edit branches - the visible one is read: from
  // the current leaf up through the parents.
  parse(body) {
    const all = Array.isArray(body && body.chat_messages) ? body.chat_messages : [];
    const byId = new Map(all.map((message) => [message.uuid, message]));
    let chain = [];
    if (body.current_leaf_message_uuid && byId.has(body.current_leaf_message_uuid)) {
      const guard = new Set();
      let cursor = body.current_leaf_message_uuid;
      while (cursor && byId.has(cursor) && !guard.has(cursor)) {
        guard.add(cursor);
        chain.push(byId.get(cursor));
        cursor = byId.get(cursor).parent_message_uuid;
      }
      chain.reverse();
    } else {
      chain = [...all].sort((left, right) => (left.index || 0) - (right.index || 0));
    }
    const roles = { human: "user", assistant: "assistant" };
    // Claude puts documents (a Research report, a long text, code) not into the text
    // of the answer but through calls of the artifacts tool: create/rewrite set the text
    // whole, update replaces a piece. We assemble the final version of each document.
    const documentsOf = (blocks) => {
      const byArtifact = new Map();
      for (const block of blocks) {
        if (!block || block.type !== "tool_use" || block.name !== "artifacts" || !block.input) { continue; }
        const input = block.input;
        const key = input.id || input.title || `doc-${byArtifact.size}`;
        const known = byArtifact.get(key) || { title: input.title || "", content: "" };
        if (input.title) { known.title = input.title; }
        if (typeof input.content === "string" && (input.command === "create" || input.command === "rewrite" || !known.content)) {
          known.content = input.content;
        } else if (input.command === "update" && typeof input.old_str === "string" && typeof input.new_str === "string") {
          known.content = known.content.replace(input.old_str, input.new_str);
        }
        byArtifact.set(key, known);
      }
      return [...byArtifact.values()].filter((doc) => doc.content.trim());
    };
    const messages = [];
    for (const message of chain) {
      const role = roles[message.sender];
      if (!role) { continue; }
      const blocks = Array.isArray(message.content) ? message.content : [];
      const spoken = blocks.filter((block) => block && block.type === "text" && String(block.text || "").trim())
        .map((block) => block.text);
      const text = spoken.length ? spoken.join("\n\n") : String(message.text || "");
      const documents = role === "assistant" ? documentsOf(blocks) : [];
      const shown = documents.map((doc) => `[document: ${doc.title || "untitled"}]\n\n${doc.content.trim()}`);
      const files = [...(message.attachments || []), ...(message.files || []), ...(message.files_v2 || [])]
        .map((file) => `[attachment: ${file.file_name || file.name || "file"}]`);
      const whole = [text.trim(), ...shown, ...files].filter(Boolean).join("\n\n");
      if (!whole) { continue; }
      messages.push({
        role,
        model: role === "assistant" ? (body.model || "") : "",
        at: Date.parse(message.created_at || "") / 1000 || 0,
        text: whole,
        documents,
      });
    }
    return {
      title: body.name || "",
      created: Date.parse(body.created_at || "") / 1000 || 0,
      count: messages.length,
      messages,
      empty: messages.length ? "" : `no messages found in the conversation; records ${all.length}, the answer contains: ${Object.keys(body || {}).join(", ")}`,
    };
  },

  ops: {
    probe: __recipes.ops.probe,

    async "project.find"(ctx, args) {
      await ctx.dom.waitFor(() => ctx.dom.all(ctx.selectors.project_item).length, 15000);
      const name = ctx.dom.clean(args.name).toLowerCase();
      const rows = ctx.dom.all(ctx.selectors.project_item);
      const titleOf = (node) => __recipes.rowTitle(ctx, node).toLowerCase();
      const wanted = rows.find((node) => titleOf(node) === name);
      if (!wanted) { return { ref: null }; }
      const url = ctx.site.urlOf(new URL(wanted.getAttribute("href"), location.origin).href);
      if (!url) { ctx.refuse("failed", `the project row "${args.name}" has no project address`); }
      return { ref: { url, name: args.name } };
    },

    async "project.create"(ctx, args) {
      const opener = ctx.dom.byLabel("button, div[role='button'], a", ctx.selectors.create_button);
      if (!opener.length) { ctx.refuse("failed", "the create project button was not found"); }
      ctx.dom.click(opener[0]);
      await __recipes.chooseInDialog(ctx, ctx.selectors, args.name);
      const url = await ctx.dom.waitFor(() => ctx.site.urlOf(location.href), 20000);
      if (!url) { ctx.refuse("failed", "the project was not created: the address did not become a project address"); }
      return { ref: { url, name: args.name } };
    },

    async "project.delete"(ctx, args) {
      const name = String((args.ref && args.ref.name) || "").trim();
      if (!name) { ctx.refuse("failed", "deletion needs a project with a name - project.find returns it"); }
      const wanted = name.toLowerCase();
      const titleOf = (node) => ctx.dom.clean(__recipes.rowTitle(ctx, node)).toLowerCase();
      const named = () => ctx.dom.all(ctx.selectors.project_item).filter((node) => titleOf(node) === wanted);
      const row = await ctx.dom.waitFor(() => named()[0], 15000);
      const before = named().length;
      const gone = () => named().length < before;
      await __recipes.removeRecord(ctx, row, gone, name);
      return {};
    },

    "chat.open": __recipes.ops.open,

    "chat.model": (ctx, args) => __recipes.ops.fromMenu(ctx, args.model, "model"),

    // The effort level lives in a submenu of the model menu: the item
    // "Effort <current>" opens Low / Medium / High / Extra / Max.
    async "chat.effort"(ctx, args) {
      const dom = ctx.dom;
      const wanted = String(args.effort || "").trim();
      await __recipes.awaitComposer(ctx);
      const levels = () => dom.all(ctx.selectors.effort_items);
      const fits = (node) => (node.getAttribute("data-effort-id") || "").toLowerCase() === wanted.toLowerCase()
        || dom.holds(dom.label(node), wanted);
      const close = () => { dom.escape(); dom.escape(); };
      const openLevels = async () => {
        const items = await dom.menu.open(ctx.selectors.model_opener, ctx.selectors.menu_items);
        if (!items) { return { items: null, offered: [] }; }
        const offered = items.map(dom.label);
        if (levels().length) { return { items: levels(), offered }; }
        const opener = items.find((node) => dom.holdsAny(dom.label(node), ctx.selectors.effort_menu));
        if (!opener) { return { items: null, offered }; }
        dom.click(opener);
        let found = await dom.waitFor(() => (levels().length ? levels() : null), 3000);
        if (!found) {
          await dom.hover(opener);
          found = await dom.waitFor(() => (levels().length ? levels() : null), 3000);
        }
        return { items: found, offered };
      };
      const first = await openLevels();
      if (!first.items) {
        close();
        ctx.refuse("failed", `the effort submenu did not open; the model menu had: ${first.offered.join(" | ") || "empty"}`);
      }
      const offered = first.items.map(dom.label);
      const target = first.items.find(fits);
      if (!target) {
        close();
        ctx.refuse("failed", `effort "${wanted}" was not chosen; levels in the menu: ${offered.join(" | ")}`);
      }
      const chosen = dom.label(target);
      dom.click(target);
      await dom.sleep(600);
      close();
      await dom.sleep(400);
      const check = await openLevels();
      const marked = (check.items || []).find((node) => node.getAttribute("aria-checked") === "true");
      close();
      if (!marked || !fits(marked)) {
        ctx.refuse("failed", `effort "${wanted}" was pressed, but the menu marks ${marked ? `"${dom.label(marked)}"` : "no level"}`);
      }
      return { effort: chosen, offered };
    },

    "chat.send": __recipes.ops.send,
    "chat.clear": __recipes.ops.clear,

    "chat.attach": __recipes.confirmAttached,

    "chat.check": __recipes.ops.check,

    "chat.stop": __recipes.ops.stop,

    // The conversation is taken from the service, not from the screen: the page request returns
    // the original markdown.
    async "chat.history"(ctx, args) {
      const id = (location.href.match(/\/chat\/([0-9a-f-]{8,})/i) || [])[1];
      if (!id) { ctx.refuse("failed", `this is not a chat page: ${location.href}`); }
      const got = await ctx.site.conversation(id);
      if (!got.body) { ctx.refuse("failed", got.note, { http: got.http }); }
      if (args && args.raw) { return { raw: got.body, url: location.href }; }
      const parsed = ctx.site.parse(got.body);
      if (!parsed.count) { ctx.refuse("failed", parsed.empty); }
      return { ...parsed, url: location.href };
    },

    async "chat.delete"(ctx) {
      const id = (location.href.match(/\/chat\/([^/?#]+)/) || [])[1];
      if (!id) { ctx.refuse("failed", "this is not a chat page"); }
      const found = await ctx.site.byId(ctx, id);
      await __recipes.removeRecord(ctx, found.anchor, found.gone, found.title);
      return {};
    },
  },
});
