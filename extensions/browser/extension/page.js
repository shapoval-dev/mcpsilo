// chrome.scripting.executeScript serializes this function alone: it may not use anything declared outside it.
export function pageAction(session, kind, name, args) {
  const key = "__mcpsiloPage";
  const fail = error => ({ok:false,error});
  const IDLE_MS = 15000;

  if (kind === "control" && name === "grant") {
    if (location.href !== args.url || !["http:","https:"].includes(location.protocol)) return fail("Page changed before grant");
    const old = globalThis[key];
    if (old) {
      old.session = session;
      old.nodes = new Map();
      old.baseline?.observer.disconnect();
      old.baseline = null;
      old.aimed = {};
      old.journal.push({at:Date.now(),event:"access renewed in the same document at " + location.href});
      if (old.journal.length > 50) old.journal.shift();
      return {ok:true};
    }
    globalThis[key] = {session,nodes:new Map(),overlay:null,cursor:null,status:null,highlight:null,target:null,watch:null,follow:null,
      journal:[{at:Date.now(),event:"new document " + location.href}]};
    return {ok:true};
  }
  const page = globalThis[key];
  if (!page || page.session !== session) return fail("Document grant expired");

  function note(event) {
    page.journal.push({at:Date.now(),event});
    if (page.journal.length > 50) page.journal.shift();
  }

  function overlay(from) {
    if (page.overlay?.isConnected) return;
    if (page.overlay) {
      note("overlay was missing from the page; put it back");
      document.documentElement.append(page.overlay);
      return;
    }
    note("overlay created; cursor parked");
    const host = document.createElement("div");
    host.style.cssText = "all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647;";
    const root = host.attachShadow({mode:"closed"});
    const cursor = document.createElement("div");
    cursor.style.cssText = "position:fixed;top:0;left:0;width:26px;height:26px;transition:transform .45s ease;pointer-events:none;";
    const svg = document.createElementNS("http://www.w3.org/2000/svg","svg");
    svg.setAttribute("viewBox","-1 -1 26 26");
    svg.setAttribute("width","26");
    svg.setAttribute("height","26");
    svg.style.cssText = "display:block;position:absolute;left:-1px;top:-1px;filter:drop-shadow(1px 1px 2px #0006);";
    const arrow = document.createElementNS(svg.namespaceURI,"path");
    arrow.setAttribute("d","M1 1 L23 9 L13 13 L9 23 Z");
    arrow.setAttribute("fill","#0b2bcc");
    arrow.setAttribute("stroke","#ffffff");
    arrow.setAttribute("stroke-width","1.5");
    arrow.setAttribute("stroke-linejoin","round");
    svg.append(arrow);
    cursor.append(svg);
    const status = document.createElement("div");
    status.style.cssText = "position:fixed;right:12px;top:12px;background:#061faa;color:white;font:13px system-ui;padding:8px 12px;border-radius:8px;pointer-events:none;transition:opacity .4s;";
    const frame = document.createElement("div");
    frame.style.cssText = "position:fixed;inset:0;border:4px solid #0b2bcc;box-shadow:inset 0 0 18px #0b2bcc66;pointer-events:none;transition:opacity .4s;";
    root.append(frame,cursor,status);
    document.documentElement.append(host);
    Object.assign(page,{overlay:host,cursor,status,frame});
    if (from) {
      moveCursor(...from);
      note("cursor continues from where it was on the previous page");
      requestAnimationFrame(() => requestAnimationFrame(() => { if (!page.target) moveCursor(...parking()); }));
    } else {
      moveCursor(...parking());
    }
    page.follow = () => followTarget();
    addEventListener("scroll",page.follow,{capture:true,passive:true});
    addEventListener("resize",page.follow,{passive:true});
    page.watch = setInterval(page.follow,500);
    page.keeper = new MutationObserver(() => {
      if (!host.isConnected) {
        note("the page removed the overlay; put it back");
        document.documentElement.append(host);
      } else if (host !== document.documentElement.lastElementChild) {
        document.documentElement.append(host);
      }
    });
    page.keeper.observe(document.documentElement,{childList:true});
  }

  function parking() {
    return [24, innerHeight - 56];
  }

  function moveCursor(x, y) {
    page.cursorAt = [Math.round(x),Math.round(y)];
    page.cursor.style.transform = "translate(" + x + "px," + y + "px)";
  }

  function onScreen(rect) {
    return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.right > 0 && rect.top < innerHeight && rect.left < innerWidth;
  }

  function followTarget() {
    if (!page.cursor) return;
    const node = page.target;
    const rect = node?.isConnected ? node.getBoundingClientRect() : null;
    if (!rect || !onScreen(rect)) {
      page.target = null;
      page.highlight?.remove();
      page.highlight = null;
      moveCursor(...parking());
      return;
    }
    moveCursor(rect.left + rect.width/2, rect.top + rect.height/2);
    if (page.highlight) Object.assign(page.highlight.style,{left:rect.left+"px",top:rect.top+"px",width:rect.width+"px",height:rect.height+"px"});
  }

  function show(label, node) {
    overlay();
    page.status.textContent = "Agent at work, please do not touch · " + label;
    if (page.frame.style.opacity === "0") note("frame shown again: " + label);
    page.frame.style.opacity = page.status.style.opacity = "1";
    clearTimeout(page.idle);
    page.idle = setTimeout(() => {
      page.frame.style.opacity = page.status.style.opacity = "0";
      note("frame and status faded after " + IDLE_MS/1000 + " s without actions");
    },IDLE_MS);
    if (!node) return;
    page.highlight?.remove();
    page.target = node;
    const rect = node.getBoundingClientRect();
    const x = rect.left + rect.width/2;
    const y = rect.top + rect.height/2;
    moveCursor(x, y);
    const outline = document.createElement("div");
    outline.style.cssText = "position:fixed;pointer-events:none;border:2px solid #0b2bcc;border-radius:4px;box-sizing:border-box;";
    Object.assign(outline.style,{left:rect.left+"px",top:rect.top+"px",width:rect.width+"px",height:rect.height+"px"});
    page.cursor.parentNode.append(outline);
    page.highlight = outline;
    if (label === "Click") {
      const ring = document.createElement("div");
      ring.style.cssText = "position:fixed;pointer-events:none;box-sizing:border-box;width:24px;height:24px;border:3px solid #facc15;border-radius:50%;transform:translate(-50%,-50%);";
      Object.assign(ring.style,{left:x+"px",top:y+"px"});
      page.cursor.parentNode.append(ring);
      setTimeout(() => ring.remove(),450);
    }
  }

  const clean = value => String(value || "").replace(/\s+/g," ").trim().slice(0,160);
  const visible = node => node?.isConnected && node.getClientRects().length > 0
    && !node.closest("[hidden],[aria-hidden=true],[inert]")
    && getComputedStyle(node).visibility === "visible";

  function target(uid) {
    const node = page.nodes.get(uid);
    if (!visible(node)) return {error:"Element is stale or missing; take a new snapshot"};
    if (node.disabled || node.getAttribute("aria-disabled") === "true") return {error:"Element is disabled"};
    if (node instanceof HTMLInputElement && ["password","file","hidden"].includes(node.type)) return {error:"Restricted field"};
    node.scrollIntoView({block:args.scroll === "nearest" ? "nearest" : "center",inline:"nearest",behavior:"instant"});
    return {node};
  }

  function describe(node) {
    if (!node) return "nothing";
    const tag = node.tagName.toLowerCase();
    const role = node.getAttribute("role");
    const name = clean(node.getAttribute("aria-label") || node.getAttribute("title") || node.innerText || node.getAttribute("placeholder")).slice(0,60);
    const states = ["aria-haspopup","aria-expanded","aria-pressed","aria-checked","data-state","type","disabled"]
      .filter(attribute => node.hasAttribute(attribute))
      .map(attribute => attribute + "=" + (node.getAttribute(attribute) || "true"));
    return [tag + (role ? "[role=" + role + "]" : ""), name ? JSON.stringify(name) : "", ...states].filter(Boolean).join(" ");
  }

  const POPUPS = "[role=menu],[role=listbox],[role=dialog],[role=alertdialog],[role=tooltip]";
  const openPopups = () => Array.from(document.querySelectorAll(POPUPS)).filter(visible).length;
  const focusName = () => document.activeElement && document.activeElement !== document.body ? describe(document.activeElement) : "nothing";

  function startWatch(node) {
    page.baseline?.observer.disconnect();
    const baseline = {node,state:describe(node),url:location.href,title:document.title,popups:openPopups(),focus:focusName(),changes:0,lastChange:Date.now(),
      scrolls:scrollers(node).map(box => ({box,top:box.scrollTop,left:box.scrollLeft}))};
    baseline.observer = new MutationObserver(records => {
      baseline.changes += records.length;
      baseline.lastChange = Date.now();
    });
    baseline.observer.observe(document,{subtree:true,childList:true,attributes:true,characterData:true});
    page.baseline = baseline;
  }

  function visibleOptions() {
    return Array.from(document.querySelectorAll("[role=option],[role=menuitem],[role=menuitemradio],[role=menuitemcheckbox]")).filter(visible);
  }

  function scrollers(node) {
    const boxes = [];
    for (let box = node?.parentElement; box && box !== document.body && box !== document.documentElement; box = box.parentElement) {
      const style = getComputedStyle(box);
      if (/(auto|scroll|overlay)/.test(style.overflowY + style.overflowX)
        && (box.scrollHeight > box.clientHeight || box.scrollWidth > box.clientWidth)) boxes.push(box);
    }
    if (node && node !== document.documentElement && /(auto|scroll|overlay)/.test(getComputedStyle(node).overflowY + getComputedStyle(node).overflowX)) boxes.unshift(node);
    boxes.push(document.scrollingElement || document.documentElement);
    return boxes;
  }

  function center(node) {
    const rect = node.getBoundingClientRect();
    return {x:Math.round(rect.left+rect.width/2),y:Math.round(rect.top+rect.height/2)};
  }

  function aimAt(node, label, exact) {
    const point = center(node);
    const hit = document.elementFromPoint(point.x,point.y);
    if (exact && (!hit || (hit !== node && !node.contains(hit)))) return fail("Element is covered by " + describe(hit) + "; close what covers it or scroll");
    show(label,node);
    startWatch(node);
    page.aimed = {...page.aimed,[args.slot || "main"]:node};
    const under = hit && hit !== node ? "; under the pointer: " + describe(hit) : "";
    return {ok:true,x:point.x,y:point.y,text:describe(node) + under};
  }

  const control = {
    revoke() {
      clearInterval(page.watch);
      clearTimeout(page.idle);
      page.keeper?.disconnect();
      page.baseline?.observer.disconnect();
      removeEventListener("scroll",page.follow,{capture:true});
      removeEventListener("resize",page.follow);
      page.overlay?.remove();
      delete globalThis[key];
      return {ok:true};
    },
    check: () => ({ok:true}),
    hide_overlay() {
      if (page.overlay) page.overlay.style.visibility = "hidden";
      return {ok:true};
    },
    show_overlay() {
      if (page.overlay) page.overlay.style.visibility = "visible";
      return {ok:true};
    },
    appear() {
      if (!page.overlay?.isConnected) {
        const from = Array.isArray(args.from) && args.from.every(Number.isFinite) ? args.from : null;
        overlay(from);
        show("ready");
      }
      return {ok:true};
    },
    overlay_report() {
      const events = page.journal.splice(0).map(item => Math.round((item.at - Date.now())/100)/10 + " s: " + item.event);
      const host = page.overlay;
      const modal = document.querySelector(":modal");
      const state = !host ? "no overlay"
        : [host.isConnected ? "attached" : "detached",
          host.style.visibility === "hidden" ? "hidden" : "visible",
          "frame " + (page.frame.style.opacity === "0" ? "faded" : "shown"),
          "cursor " + (page.target ? "on " + describe(page.target) : "parked"),
          ...(modal ? ["a modal dialog in the top layer covers it: " + describe(modal)] : [])].join(", ");
      return {ok:true,events,state,cursor:page.cursorAt || null};
    },
  };

  const tools = {
    take_snapshot() {
      show("Inspecting page");
      page.nodes.clear();
      const prefix = crypto.randomUUID();
      const lines = [];
      const selectors = "h1,h2,h3,h4,h5,h6,a[href],button,input:not([type=hidden]),textarea,select,summary,[role=button],[role=link],[role=heading],[role=menuitem],[role=option],[role=tab],[role=checkbox],[role=switch],[role=radio],[role=combobox],[role=menuitemradio],[role=menuitemcheckbox],[role=listitem],[draggable=true],[role=listbox],[role=dialog],[role=img],img[alt]";
      for (const node of document.querySelectorAll(selectors)) {
        const fileField = node instanceof HTMLInputElement && node.type === "file" && node.isConnected;
        if ((!visible(node) && !fileField) || node.closest("[contenteditable=true]")) continue;
        const tag = node.tagName.toLowerCase();
        const field = ["input","textarea","select"].includes(tag);
        const labels = Array.from(node.labels || [],item => item.textContent).join(" ");
        const role = node.getAttribute("role") || (/^h[1-6]$/.test(tag) ? "heading" : tag === "a" ? "link" : fileField ? "file-field" : field ? "field" : tag);
        const label = clean(node.getAttribute("aria-label") || labels || (field ? node.getAttribute("placeholder") : node.innerText));
        if (!label && !field) continue;
        const uid = prefix + ":" + page.nodes.size;
        page.nodes.set(uid,node);
        const states = ["aria-haspopup","aria-expanded","aria-pressed","aria-checked","aria-selected","disabled"]
          .filter(attribute => node.hasAttribute(attribute))
          .map(attribute => " " + attribute + "=" + (node.getAttribute(attribute) || "true")).join("")
          + (node instanceof HTMLInputElement && ["checkbox","radio"].includes(node.type) ? " checked=" + node.checked : "")
          + (node instanceof HTMLSelectElement ? " value=" + JSON.stringify(clean(node.selectedOptions[0]?.text)) : "")
          + (node.getAttribute("role") === "combobox" && node.hasAttribute("aria-label") && clean(node.innerText) && clean(node.innerText) !== label
            ? " shows=" + JSON.stringify(clean(node.innerText)) : "");
        lines.push("uid=" + uid + " " + role + " " + JSON.stringify(label) + states);
        if (lines.length >= 250) {
          lines.push("(the snapshot stops at 250 elements; scroll or open the part you need and take a new snapshot)");
          break;
        }
      }
      show("Waiting");
      return {ok:true,text:lines.join("\n") || "No visible semantic elements"};
    },
    wait_for() {
      return {ok:true,found:(document.body?.innerText || "").includes(args.text)};
    },
    aim() {
      const {node,error} = target(args.uid);
      if (error) return fail(error);
      if (args.purpose === "Click") {
        if (node.closest("a[download]")) return fail("Downloads are not supported");
        const link = node.closest("a[href]");
        if (link && !["http:","https:"].includes(link.protocol)) return fail("Only HTTP(S) links are supported");
      }
      if (args.purpose === "Key") {
        node.focus?.({preventScroll:true});
        show("Key",node);
        startWatch(node);
        return {ok:true,text:describe(node)};
      }
      return aimAt(node,args.purpose,args.purpose === "Click");
    },
    aim_page() {
      show(args.purpose);
      startWatch(document.activeElement || document.body);
      return {ok:true,text:"focused " + focusName()};
    },
    mark_options() {
      page.knownOptions = new Set(visibleOptions());
      return {ok:true};
    },
    option() {
      const wanted = clean(args.text).toLowerCase();
      const options = visibleOptions().filter(option => !page.knownOptions?.has(option));
      if (!options.length) return fail("The list did not open");
      const name = option => clean(option.innerText).toLowerCase();
      const exact = options.filter(option => name(option) === wanted);
      const found = exact.length ? exact : options.filter(option => name(option).includes(wanted));
      const listed = () => options.map(option => JSON.stringify(clean(option.innerText))).join(", ") || "none";
      if (!found.length) return fail("No visible option " + JSON.stringify(args.text) + "; visible: " + listed());
      if (found.length > 1) return fail("Several visible options match " + JSON.stringify(args.text) + "; give the exact text. Visible: " + listed());
      const node = found[0];
      if (node.getAttribute("aria-disabled") === "true" || node.hasAttribute("data-disabled")) return fail("Option " + JSON.stringify(clean(node.innerText)) + " is disabled");
      node.scrollIntoView({block:"nearest",behavior:"instant"});
      return aimAt(node,"Choose",true);
    },
    native_select() {
      const {node,error} = target(args.uid);
      if (error) return fail(error);
      if (!(node instanceof HTMLSelectElement)) return {ok:true,native:false};
      const option = Array.from(node.options).find(item => !item.disabled && (clean(item.text) === clean(args.text) || item.value === args.text));
      if (!option) return fail("Option not found; options: " + Array.from(node.options).map(item => JSON.stringify(clean(item.text))).join(", "));
      show("Choose",node);
      startWatch(node);
      node.value = option.value;
      node.dispatchEvent(new Event("input",{bubbles:true}));
      node.dispatchEvent(new Event("change",{bubbles:true}));
      return {ok:true,native:true,value:option.value,text:describe(node)};
    },
    middle() {
      const x = Math.round(innerWidth/2), y = Math.round(innerHeight/2);
      const hit = document.elementFromPoint(x,y) || document.body;
      show("Scroll",hit);
      startWatch(hit);
      page.aimed = {...page.aimed,main:hit};
      return {ok:true,x,y,text:"the middle of the page (" + describe(hit) + ")"};
    },
    where() {
      const node = page.aimed?.[args.slot || "main"];
      if (!node?.isConnected || !visible(node)) return fail("Element left the page or got hidden before the input; take a new snapshot");
      const point = center(node);
      if (args.exact) {
        const hit = document.elementFromPoint(point.x,point.y);
        if (!hit || (hit !== node && !node.contains(hit))) return fail("Right before the click the element got covered by " + describe(hit) + "; nothing was clicked");
      }
      return {ok:true,...point};
    },
    value() {
      const node = page.nodes.get(args.uid);
      if (!node?.isConnected) return fail("Element left the page");
      return {ok:true,value:node instanceof HTMLSelectElement ? node.value : String(node.value ?? ""),number:node instanceof HTMLInputElement && node.type === "number"};
    },
    state() {
      const node = page.nodes.get(args.uid);
      if (!node?.isConnected) return fail("Element is stale or missing; take a new snapshot");
      return {ok:true,text:describe(node),shown:clean(node.innerText || node.value || "")};
    },
    checked() {
      const node = page.nodes.get(args.uid);
      if (!visible(node)) return fail("Element is stale or missing; take a new snapshot");
      const native = node instanceof HTMLInputElement && ["checkbox","radio"].includes(node.type);
      const role = node.getAttribute("role");
      if (!native && !["checkbox","switch","radio","menuitemcheckbox","menuitemradio"].includes(role))
        return fail("Element is not a checkbox, switch or radio: " + describe(node));
      if (native ? node.disabled : node.getAttribute("aria-disabled") === "true") return fail("Element is disabled: " + describe(node));
      const value = native ? node.checked : node.getAttribute("aria-checked") === "true" || node.getAttribute("data-state") === "checked";
      return {ok:true,checked:value,radio:native ? node.type === "radio" : /radio/.test(role)};
    },
    changes() {
      const base = page.baseline;
      return base ? {ok:true,changes:base.changes,quietMs:Date.now() - base.lastChange} : fail("Nothing to observe");
    },
    observe() {
      const base = page.baseline;
      if (!base) return fail("Nothing to observe");
      base.observer.disconnect();
      page.baseline = null;
      const seen = [];
      if (location.href !== base.url) seen.push("address is now " + location.href);
      if (document.title !== base.title) seen.push("title is now " + JSON.stringify(document.title));
      if (!base.node.isConnected) seen.push("the element left the page");
      else if (describe(base.node) !== base.state) seen.push("element is now " + describe(base.node));
      const popups = openPopups();
      if (popups !== base.popups) seen.push((popups > base.popups ? "opened " : "closed ") + Math.abs(popups - base.popups) + " popup(s)");
      const focus = focusName();
      if (focus !== base.focus) seen.push("focus moved to " + focus);
      for (const item of base.scrolls) {
        const dy = Math.round(item.box.scrollTop - item.top), dx = Math.round(item.box.scrollLeft - item.left);
        if (!dx && !dy) continue;
        const name = item.box === (document.scrollingElement || document.documentElement) ? "the page" : describe(item.box);
        const room = Math.round(item.box.scrollHeight - item.box.clientHeight - item.box.scrollTop);
        const way = (value,plus,minus) => value && Math.abs(value) + " px " + (value > 0 ? plus : minus);
        seen.push("scrolled " + name + " by " + [way(dy,"down","up"), way(dx,"right","left")].filter(Boolean).join(", ")
          + (room <= 1 ? " (reached the end)" : item.box.scrollTop <= 0 ? " (at the top)" : ""));
      }
      if (args.wheel && !seen.some(line => line.startsWith("scrolled"))) seen.push("nothing scrolled");
      if (base.changes) seen.push(base.changes + " page change(s)");
      return {ok:true,changed:seen.length > 0,text:seen.length ? "Result: " + seen.join("; ") : "Result: nothing changed on the page"};
    },
    put_file() {
      const node = page.nodes.get(args.uid);
      if (!visible(node) && !(node instanceof HTMLInputElement && node.type === "file" && node.isConnected)) return fail("Element is stale or missing; take a new snapshot");
      let input = node instanceof HTMLInputElement && node.type === "file" ? node : null;
      for (let scope = node; !input && scope && scope !== document.body; scope = scope.parentElement) input = scope.querySelector("input[type=file]");
      if (!input) return fail("No file field at this element");
      const bytes = Uint8Array.from(atob(args.data),character => character.charCodeAt(0));
      const transfer = new DataTransfer();
      transfer.items.add(new File([bytes],args.name,{type:args.type}));
      show("Upload",input.isConnected && visible(input) ? input : node);
      startWatch(input);
      input.files = transfer.files;
      input.dispatchEvent(new Event("input",{bubbles:true}));
      input.dispatchEvent(new Event("change",{bubbles:true}));
      return {ok:true,text:"put " + args.name + " (" + bytes.length + " bytes) into " + describe(input)};
    },
    fill() {
      const {node,error} = target(args.uid);
      if (error) return fail(error);
      if (node.readOnly) return fail("Read-only field");
      if (node instanceof HTMLSelectElement) {
        if (!Array.from(node.options).some(option => option.value === args.value && !option.disabled)) return fail("Option not found");
        node.value = args.value;
      } else if (node instanceof HTMLTextAreaElement || (node instanceof HTMLInputElement
        && ["text","email","search","tel","url","number"].includes(node.type))) {
        const prototype = node instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(prototype,"value").set.call(node,args.value);
      } else return fail("Unsupported editable field");
      show("Fill",node);
      startWatch(node);
      node.dispatchEvent(new Event("input",{bubbles:true}));
      node.dispatchEvent(new Event("change",{bubbles:true}));
      return {ok:true};
    },
  };

  const table = kind === "control" ? control : kind === "tool" ? tools : {};
  return Object.hasOwn(table,name) ? table[name]() : fail("Unsupported operation");
}
