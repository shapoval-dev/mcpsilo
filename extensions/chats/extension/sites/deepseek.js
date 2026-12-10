__webchat.register({
  key: "deepseek",
  title: "DeepSeek",
  home: "https://chat.deepseek.com/",
  chatMark: "/chat/s/",
  caps: ["probe", "chat.open", "chat.effort", "chat.send", "chat.clear", "chat.attach", "chat.check"],
  feedGrace: 60000,
  emptyFieldIsSent: true,
  needsVisibleTab: true,

  entry(op, args) {
    if (op === "chat.open") { return this.home; }
    return (args.ref && args.ref.url) || this.home;
  },

  selectors: {
    composer: ["textarea#chat-input", "textarea[placeholder]", "textarea"],
    send_button: ["div.ds-button--primary.ds-button--circle[role='button']"],
    stop_button: [],
    response: ["div.ds-markdown.ds-assistant-message-main-content"],
    request: ["div.ds-collapsible-text"],
    login_marker: ["input[placeholder*='hone number']", "input[type='password']", "a[href*='/sign_in']"],
    copy_button: [],
    service_words: ["thinking", "thought for", "размышля", "думаю"],
    link_marks: ["/a/chat/s/"],
    attachment_input: ["input[type='file']"],
    toggle_button: [".ds-toggle-button", "div[tabindex='0'][aria-pressed]", "div[role='button']", "button"],
    deep_think_words: ["Глубокое мышление", "DeepThink", "Deep Think", "深度思考", "R1"],
  },

  ops: {
    probe: __recipes.ops.probe,
    "chat.open": __recipes.ops.open,
    "chat.send": __recipes.ops.send,
    "chat.clear": __recipes.ops.clear,
    /**
     * In DeepSeek the effort level is not a menu but a toggle button next to the input field.
     * It keeps its state in aria-pressed or in a class, so we read the pressed state
     * by both signs and check that it really changed after the click.
     */
    async "chat.effort"(ctx, args) {
      await ctx.focus();
      await ctx.dom.sleep(1500);
      await __recipes.awaitComposer(ctx);
      const wanted = String(args.effort || "").trim();
      const off = /^(выкл|off|нет|no|обычн|standard)/i.test(wanted);
      const button = await ctx.dom.waitFor(
        () => ctx.dom.byLabel(ctx.selectors.toggle_button, ctx.selectors.deep_think_words)
          .find((node) => ctx.dom.clean(ctx.dom.label(node)).length < 40),
        15000
      );
      if (!button) {
        ctx.refuse("failed", `there is no deep thinking toggle next to the input field; looked for the words: ${ctx.selectors.deep_think_words.join(" | ")}; toggles seen: ${ctx.dom.all(ctx.selectors.toggle_button).map((node) => ctx.dom.clean(ctx.dom.label(node))).join(" | ") || "none"}`);
      }
      const name = ctx.dom.clean(ctx.dom.label(button)) || "Глубокое мышление";
      const pressed = (node) => {
        const flag = node.getAttribute("aria-pressed") || node.getAttribute("aria-checked");
        if (flag === "true" || flag === "false") { return flag === "true"; }
        return /active|checked|selected|--primary|_on\b/i.test(node.className || "");
      };
      const before = pressed(button);
      if (before === !off) { return { effort: off ? "normal" : name, pressed: before, changed: false }; }
      ctx.dom.click(button);
      await ctx.dom.sleep(700);
      const after = pressed(button);
      if (after === before) {
        ctx.refuse("failed", `pressed "${name}", but the state did not change (it stayed ${before ? "on" : "off"})`);
      }
      return { effort: off ? "normal" : name, pressed: after, changed: true };
    },

    async "chat.attach"(ctx, args) {
      await ctx.focus();
      await ctx.dom.sleep(1000);
      return __recipes.confirmAttached(ctx, args);
    },
    "chat.check": __recipes.ops.check,
  },
});
