import {OwnedTabs,control,pageTool,sleep} from "./owned_tabs.js";
import {UPLOAD_MAX_BYTES,UPLOAD_PART_CHARS,WAIT_FOR_SECONDS,problem,tools} from "./schema.js";
import {answerDialog,openDialog,watchDialogs,withDebugger} from "./debugger.js";
import * as input from "./input.js";
import {captureGrantedTab} from "./screenshot.js";
import {resetRules} from "./tab_policy.js";

const nativeName = "com.mcpsilo.browser";
const retryAlarm = "reconnect";
const sessions = new Map();
const closing = new Set();
let enabled = false;
let discovering = false;

function text(value) {
  return {result:{content:[{type:"text",text:value}],isError:false}};
}
function failure(value) {
  return {result:{content:[{type:"text",text:value}],isError:true}};
}
const ICON_SIZES = [16,32,48,128];

function icon(state) {
  return Object.fromEntries(ICON_SIZES.map(size => [size,`icons/${state}-${size}.png`]));
}

function showState() {
  chrome.action.setIcon({path:icon(enabled ? "on" : "off")}).catch(() => {});
}

function close(session) {
  if (sessions.get(session.project) === session) {
    if (links.get(session.project)?.phase === "ready") links.set(session.project,{phase:"lost",error:"connection_lost"});
    sessions.delete(session.project);
  }
  try { session.port.disconnect(); } catch {}
  const tabs = session.tabs;
  session.tabs = null;
  showState();
  if (!tabs) return Promise.resolve();
  const cleanup = tabs.dispose();
  closing.add(cleanup);
  void cleanup.finally(() => closing.delete(cleanup));
  return cleanup;
}

function closeAll() {
  for (const session of [...sessions.values()]) void close(session);
  return Promise.all([...closing]);
}

const DISCOVERY_MS = 15000;
const LINK_MS = 20000;
const bridge = {phase:"connecting",error:"",projects:null};
const links = new Map();

function lastErrorText() {
  return String(chrome.runtime.lastError?.message || "");
}

function bridgeFailed(code) {
  bridge.phase = "failed";
  bridge.error = code;
}

function linkFailed(project,phase,code) {
  if (bridge.projects && !bridge.projects.includes(project)) return;
  links.set(project,{phase,error:code});
}

function hostCode(text) {
  return /not found|forbidden|not installed/i.test(text) ? "native_host_missing" : "bridge_closed";
}

function discover() {
  if (!enabled || discovering) return;
  discovering = true;
  if (bridge.phase !== "failed") bridge.phase = "connecting";
  let port;
  try {
    port = chrome.runtime.connectNative(nativeName);
  } catch (error) {
    discovering = false;
    bridgeFailed(hostCode(String(error?.message || error)));
    return;
  }
  const session = {project:null,port,tabs:null,listed:false,error:"",timer:null};
  session.timer = setTimeout(() => {
    if (session.project === null && !session.listed) {
      discovering = false;
      bridgeFailed("bridge_timeout");
      try { port.disconnect(); } catch {}
    } else if (session.project !== null && !session.tabs && sessions.get(session.project) === session) {
      linkFailed(session.project,"failed","link_timeout");
      void close(session);
    }
  },DISCOVERY_MS);
  port.onDisconnect.addListener(() => {
    const reason = lastErrorText();
    clearTimeout(session.timer);
    if (session.project === null) {
      discovering = false;
      if (!session.listed && enabled) bridgeFailed(session.error || hostCode(reason));
    } else if (sessions.get(session.project) === session && enabled) {
      if (session.tabs) {
        linkFailed(session.project,"lost",session.error || "connection_lost");
        void close(session);
        discover();
        return;
      }
      linkFailed(session.project,"failed",session.error || "bridge_closed");
    }
    void close(session);
  });
  port.onMessage.addListener(message => {
    if (message?.kind === "reload") {
      enabled = false;
      void closeAll().finally(() => chrome.runtime.reload());
      return;
    }
    if (message?.kind === "error") {
      session.error = typeof message.code === "string" && message.code ? message.code : "bridge_error";
      return;
    }
    if (session.project === null) {
      discovering = false;
      clearTimeout(session.timer);
      const names = message?.kind === "projects" && Array.isArray(message.projects)
        && message.projects.every(name => typeof name === "string") ? message.projects : null;
      if (names === null) {
        bridgeFailed("protocol_error");
        try { port.disconnect(); } catch {}
        return;
      }
      session.listed = true;
      bridge.phase = "ok";
      bridge.error = "";
      bridge.projects = names;
      for (const project of [...links.keys()]) if (!names.includes(project)) links.delete(project);
      const project = names.find(name => !sessions.has(name));
      if (!enabled || project === undefined) {
        try { port.disconnect(); } catch {}
        return;
      }
      session.project = project;
      sessions.set(project,session);
      links.set(project,{phase:"connecting",error:links.get(project)?.error || ""});
      session.timer = setTimeout(() => {
        if (!session.tabs && sessions.get(project) === session) {
          linkFailed(project,"failed","link_timeout");
          void close(session);
        }
      },LINK_MS);
      port.postMessage({kind:"connect",project});
      discover();
    } else if (message?.kind === "ready" && message.project === session.project && !session.tabs
      && Array.isArray(message.browser_origins)) {
      clearTimeout(session.timer);
      session.tabs = new OwnedTabs(session.project,message.browser_origins,() => sessions.get(session.project) === session && enabled);
      links.set(session.project,{phase:"ready",error:""});
      showState();
    } else if (message?.kind === "request" && session.tabs) {
      void respond(session,message.request);
    } else {
      linkFailed(session.project,session.tabs ? "lost" : "failed","protocol_error");
      void close(session);
    }
  });
}

function pageResult(result) {
  return result.ok ? text(result.text || "Completed") : failure(result.error || "Operation failed");
}

const SETTLE_MS = 2500;
const QUIET_MS = 300;
const POLL_MS = 100;
const OPEN_MS = 2500;
const uploads = new WeakMap();
const UPLOADS_AT_ONCE = 2;
const MAX_PARTS = Math.ceil(UPLOAD_MAX_BYTES*4/3/UPLOAD_PART_CHARS);
const DIALOG_CHECK = Symbol("dialog check");
const INFOBAR_MS = 300;
const CURSOR_MS = 500;
const FREE_TOOLS = new Set(["list_pages","new_page","close_page","handle_dialog","upload_part"]);

async function inPage(tabs,tool,args) {
  return pageResult(await pageTool(await tabs.document(args.pageId),tool,args));
}

async function waitFor(tabs,tool,args) {
  const deadline = Date.now()+WAIT_FOR_SECONDS*1000;
  for (;;) {
    const scope = await tabs.document(args.pageId);
    const result = await pageTool(scope,tool,args);
    if (!result.ok) return pageResult(result);
    if (result.found) return text("Found visible text "+JSON.stringify(args.text));
    if (Date.now() >= deadline) return failure("Text not found within "+WAIT_FOR_SECONDS+" seconds: "+JSON.stringify(args.text));
    await sleep(250);
  }
}

async function steady(scope) {
  if (await watchDialogs(scope.tabId).catch(() => false)) await sleep(INFOBAR_MS);
}

async function where(scope,slot="main",exact=false) {
  const point = await pageTool(scope,"where",{slot,exact});
  if (!point.ok) throw new Error(point.error);
  return point;
}

async function aimed(scope,tool,args) {
  await steady(scope);
  const aim = await pageTool(scope,tool,args);
  if (!aim.ok) throw new Error(aim.error || "Element unavailable");
  await sleep(CURSOR_MS);
  return aim;
}

class DialogOpened extends Error {}

function dialogNote(tabId) {
  const dialog = openDialog(tabId);
  if (!dialog) return "";
  if (dialog.type === "beforeunload") return "The page asks whether to leave it: changes you made may not be saved."
    +" The page is blocked until you answer with handle_dialog: accept true leaves the page, false stays on it.";
  return "A browser "+dialog.type+" dialog is open: "+JSON.stringify(dialog.message)
    +". The page is blocked until you answer it with handle_dialog (accept true or false).";
}

async function untilDialog(tabId,work) {
  let done = false;
  const finished = work.finally(() => { done = true; });
  for (;;) {
    const result = await Promise.race([finished,sleep(POLL_MS).then(() => DIALOG_CHECK)]);
    if (result !== DIALOG_CHECK) return result;
    if (!done && openDialog(tabId)) {
      finished.catch(() => {});
      throw new DialogOpened(dialogNote(tabId));
    }
  }
}

async function real(scope,work) {
  const alive = await control(scope,"check").catch(() => ({ok:false}));
  if (!alive.ok) throw new Error("The page changed before the action; nothing was done. Take a new snapshot");
  try {
    return await untilDialog(scope.tabId,withDebugger(scope.tabId,command => work(command)));
  } catch (error) {
    if (error instanceof DialogOpened) throw error;
    throw new Error("Real input failed: "+(error instanceof Error ? error.message : String(error)));
  }
}

async function handleDialog(tabs,_,args) {
  await tabs.owned(args.pageId);
  const dialog = await answerDialog(args.pageId,args.accept,args.text ?? "");
  await sleep(OPEN_MS/5);
  const tab = await chrome.tabs.get(args.pageId).catch(() => null);
  const what = dialog.type === "beforeunload" ? (args.accept ? "Left the page" : "Stayed on the page")
    : (args.accept ? "Accepted" : "Dismissed")+" the "+dialog.type+" dialog "+JSON.stringify(dialog.message);
  return text(what
    +"\nResult: the tab is at "+(tab?.url || "an unknown address")+"; take a new snapshot");
}

async function navigateTool(tabs,_,args) {
  await tabs.owned(args.pageId);
  await watchDialogs(args.pageId).catch(() => {});
  return text(await untilDialog(args.pageId,tabs.navigate(args.pageId,args.url)));
}

async function settle(tabs,scope,observe={}) {
  const deadline = Date.now()+SETTLE_MS;
  while (Date.now() < deadline) {
    await sleep(POLL_MS);
    if (openDialog(scope.tabId)) return {ok:true,changed:true,text:"Result: "+dialogNote(scope.tabId)};
    if (!tabs.documentLive(scope)) break;
    const state = await pageTool(scope,"changes",{}).catch(() => ({ok:false}));
    if (!state.ok || state.quietMs >= QUIET_MS) break;
  }
  const seen = tabs.documentLive(scope) ? await pageTool(scope,"observe",observe).catch(() => ({ok:false})) : {ok:false};
  if (seen.ok) return seen;
  const tab = await chrome.tabs.get(scope.tabId).catch(() => null);
  return {ok:true,changed:true,text:"Result: the tab is now at "+(tab?.url || "an unknown address")+"; take a new snapshot"};
}

async function pointerTool(tabs,tool,args) {
  const scope = await tabs.document(args.pageId);
  const aim = await aimed(scope,"aim",{uid:args.uid,purpose:tool === "click" ? "Click" : "Hover"});
  await real(scope,async command => input[tool](command,scope.tabId,await where(scope,"main",tool === "click")));
  const seen = await settle(tabs,scope);
  return text((tool === "click" ? "Clicked " : "Hovered ")+aim.text+"\n"+seen.text);
}

async function scrollTool(tabs,_,args) {
  const scope = await tabs.document(args.pageId);
  const aim = await aimed(scope,args.uid ? "aim" : "middle",args.uid ? {uid:args.uid,purpose:"Scroll"} : {});
  await real(scope,async command => input.wheel(command,scope.tabId,await where(scope),args.deltaX,args.deltaY,args.ctrl === true));
  const seen = await settle(tabs,scope,{wheel:true});
  return text((args.ctrl ? "Turned the wheel with Ctrl over " : "Turned the wheel over ")+aim.text+"\n"+seen.text);
}

async function pressKey(tabs,_,args) {
  const scope = await tabs.document(args.pageId);
  const aim = await aimed(scope,args.uid ? "aim" : "aim_page",args.uid ? {uid:args.uid,purpose:"Key"} : {purpose:"Key"});
  await real(scope,command => input.press(command,args.key));
  const seen = await settle(tabs,scope);
  return text("Pressed "+args.key+" in "+aim.text+"\n"+seen.text);
}

async function dragTool(tabs,_,args) {
  const scope = await tabs.document(args.pageId);
  await aimed(scope,"aim",{uid:args.uid,purpose:"Drag"});
  const to = await aimed(scope,"aim",{uid:args.toUid,purpose:"Drop",scroll:"nearest",slot:"to"});
  const from = await aimed(scope,"aim",{uid:args.uid,purpose:"Drag",scroll:"nearest"});
  await real(scope,async command => input.drag(command,scope.tabId,await where(scope),await where(scope,"to")));
  const seen = await settle(tabs,scope);
  return text("Dragged "+from.text+" onto "+to.text+"\n"+seen.text);
}

async function waitOption(tabs,args) {
  let option = {ok:false,error:"List did not open"};
  for (const deadline = Date.now()+OPEN_MS; ;) {
    await sleep(100);
    const scope = await tabs.document(args.pageId);
    option = await pageTool(scope,"option",{text:args.option});
    if (option.ok || option.error !== "The list did not open" || Date.now() >= deadline) return option;
  }
}

async function selectOption(tabs,_,args) {
  let scope = await tabs.document(args.pageId);
  await aimed(scope,"aim",{uid:args.uid,purpose:"Choose"});
  const native = await pageTool(scope,"native_select",{uid:args.uid,text:args.option});
  if (!native.ok) return failure(native.error);
  if (native.native) {
    const seen = await settle(tabs,scope);
    const held = await pageTool(await tabs.document(args.pageId),"value",{uid:args.uid}).catch(() => ({ok:false}));
    if (held.ok && held.value === native.value) return text("Chose "+JSON.stringify(args.option)+" in "+native.text+"\n"+seen.text);
    return failure("Chose "+JSON.stringify(args.option)+", but the list now holds "+(held.ok ? JSON.stringify(held.value) : "nothing readable")+"; the page changed or rejected the choice\n"+seen.text);
  }
  await aimed(scope,"aim",{uid:args.uid,purpose:"Click"});
  await pageTool(scope,"mark_options",{});
  await real(scope,async command => input.click(command,scope.tabId,await where(scope,"main",true)));
  let option = await waitOption(tabs,args);
  if (!option.ok && option.error === "The list did not open") {
    scope = await tabs.document(args.pageId);
    await real(scope,command => input.press(command,"Enter")).catch(() => {});
    option = await waitOption(tabs,args);
    if (option.error === "The list did not open") option.error = "The list did not open after a click and Enter; take a snapshot";
  }
  scope = await tabs.document(args.pageId);
  if (!option.ok) {
    await real(scope,command => input.press(command,"Escape")).catch(() => {});
    return failure(option.error);
  }
  await sleep(CURSOR_MS);
  await real(scope,async command => input.click(command,scope.tabId,await where(scope,"main",true)));
  const seen = await settle(tabs,scope);
  const after = await pageTool(await tabs.document(args.pageId),"state",{uid:args.uid}).catch(() => ({ok:false}));
  const wanted = args.option.toLowerCase();
  const code = /^\s*(\S{2,5})\s+-\s+\S/.test(args.option) ? wanted.split(/\s+-\s+/)[0].trim() : "";
  const shown = after.ok ? (after.shown || after.text).toLowerCase().trim() : "";
  const phrase = new RegExp("(^|[^\\p{L}\\p{N}])"+wanted.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")+"($|[^\\p{L}\\p{N}])","u");
  const confirmed = after.ok && (phrase.test(shown) || (code && shown === code)
    || (!shown && /now [^;]*(aria-selected=true|data-state=checked)/.test(seen.text)));
  return (confirmed ? text : failure)("Clicked option "+option.text+"\n"+seen.text+"\n"
    +(confirmed ? "Confirmed: the control now shows "+JSON.stringify(after.shown || after.text) : "Not confirmed: the control shows "+(after.ok ? JSON.stringify(after.shown || after.text) : "nothing readable")+"; take a snapshot"));
}

async function setChecked(tabs,_,args) {
  const scope = await tabs.document(args.pageId);
  const before = await pageTool(scope,"checked",{uid:args.uid});
  if (!before.ok) return failure(before.error);
  if (before.checked === args.checked) return text("Already "+(args.checked ? "checked" : "unchecked"));
  if (before.radio && !args.checked) return failure("A radio cannot be unchecked by clicking it; choose another radio of the same group");
  const aim = await aimed(scope,"aim",{uid:args.uid,purpose:"Click"});
  await real(scope,async command => input.click(command,scope.tabId,await where(scope,"main",true)));
  const seen = await settle(tabs,scope);
  const after = await pageTool(await tabs.document(args.pageId),"checked",{uid:args.uid}).catch(() => ({ok:false}));
  const confirmed = after.ok && after.checked === args.checked;
  return (confirmed ? text : failure)("Clicked "+aim.text+"\n"+seen.text+"\n"
    +(confirmed ? "Confirmed: now "+(args.checked ? "checked" : "unchecked") : "Not confirmed: the state did not become "+(args.checked ? "checked" : "unchecked")));
}

function uploadsOf(tabs) {
  if (!uploads.has(tabs)) uploads.set(tabs,new Map());
  return uploads.get(tabs);
}

function uploadPart(tabs,_,args) {
  const mine = uploadsOf(tabs);
  if (!mine.has(args.upload) && mine.size >= UPLOADS_AT_ONCE) return failure("Too many unfinished uploads");
  if (args.index > MAX_PARTS) return failure("Upload is larger than "+UPLOAD_MAX_BYTES+" bytes");
  const parts = mine.get(args.upload) || [];
  parts[args.index] = args.data;
  mine.set(args.upload,parts);
  return text("part "+args.index+" stored");
}

async function uploadFile(tabs,_,args) {
  const mine = uploadsOf(tabs);
  const parts = mine.get(args.upload);
  mine.delete(args.upload);
  if (!parts?.length || [...parts].some(part => typeof part !== "string")) return failure("Upload data is incomplete");
  const data = parts.join("");
  const bytes = data.length*3/4 - (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0);
  if (bytes > UPLOAD_MAX_BYTES) return failure("File is larger than "+UPLOAD_MAX_BYTES+" bytes");
  const scope = await tabs.document(args.pageId);
  await aimed(scope,"aim",{uid:args.uid,purpose:"Upload"}).catch(() => {});
  const put = await pageTool(scope,"put_file",{uid:args.uid,name:args.name,type:args.type,data});
  if (!put.ok) return failure(put.error);
  return text(put.text+"\n"+(await settle(tabs,scope)).text);
}

async function fillTool(tabs,tool,args) {
  const scope = await tabs.document(args.pageId);
  await aimed(scope,"aim",{uid:args.uid,purpose:"Fill"});
  const result = await pageTool(scope,tool,args);
  if (!result.ok) return pageResult(result);
  const seen = await settle(tabs,scope);
  const after = await pageTool(await tabs.document(args.pageId),"value",{uid:args.uid}).catch(() => ({ok:false}));
  const numeric = (value) => value.trim() !== "" && Number.isFinite(Number(value));
  const same = after.ok && (after.value === args.value || (after.number && numeric(args.value) && numeric(after.value) && Number(after.value) === Number(args.value)));
  return same ? text("Filled; the field holds the value\n"+seen.text)
    : failure("Filled, but the field now holds "+(after.ok ? JSON.stringify(after.value.slice(0,200)) : "nothing readable")+"; the page changed or rejected the value\n"+seen.text);
}

const handlers = {
  list_pages: async tabs => text(await tabs.list()),
  new_page: async (tabs,_,args) => text(await tabs.newPage(args.url,args.task)),
  navigate_page: navigateTool,
  handle_dialog: handleDialog,
  close_page: async (tabs,_,args) => text(await tabs.close(args.pageId)),
  take_screenshot: async (tabs,_,args) => {
    const scope = await tabs.document(args.pageId);
    return captureGrantedTab(scope,() => tabs.documentLive(scope));
  },
  take_snapshot: inPage,
  click: pointerTool,
  hover: pointerTool,
  fill: fillTool,
  select_option: selectOption,
  set_checked: setChecked,
  press_key: pressKey,
  drag: dragTool,
  upload_file: uploadFile,
  upload_part: uploadPart,
  scroll: scrollTool,
  wait_for: waitFor,
};
const unhandled = tools.map(tool => tool.name).filter(name => !Object.hasOwn(handlers,name));
if (unhandled.length) throw new Error("Browser tools without a handler: "+unhandled.join(", "));

async function respond(session,request) {
  const tabs = session.tabs;
  let response;
  try {
    if (request?.project !== session.project) {
      response = failure("Browser request does not match this session");
    } else if (request.operation === "list") {
      response = {result:{tools}};
    } else if (request.operation === "call") {
      const found = problem(request.tool,request.arguments);
      const blocked = !found && !FREE_TOOLS.has(request.tool) && tabs.tabs.has(request.arguments.pageId)
        ? dialogNote(request.arguments.pageId) : "";
      response = found ? failure(found) : blocked ? failure(blocked)
        : await handlers[request.tool](tabs,request.tool,request.arguments);
    } else {
      response = failure("Unknown browser operation");
    }
  } catch (error) {
    response = error instanceof DialogOpened ? text("The action opened a browser dialog. "+error.message)
      : failure(error instanceof Error ? error.message : "Browser operation failed");
  }
  const pageId = request?.arguments?.pageId;
  if (response.result && tabs.tabs.has(pageId) && session.tabs === tabs) {
    const overlay = openDialog(pageId) ? {state:"a browser dialog blocks the page"}
      : await tabs.overlayReport(pageId).catch(() => ({state:"report failed"}));
    response.result._meta = {...response.result._meta,overlay};
  }
  if (session.tabs === tabs) {
    try { session.port.postMessage({kind:"response",response}); } catch { void close(session); }
  }
}

async function setEnabled(value) {
  enabled = value === true;
  await chrome.storage.local.set({enabled});
  if (enabled) {
    discover();
    await chrome.alarms.create(retryAlarm,{periodInMinutes:1});
  } else {
    await chrome.alarms.clear(retryAlarm);
    await closeAll();
    links.clear();
    bridge.phase = "connecting";
    bridge.error = "";
    bridge.projects = null;
  }
  showState();
  return popupState();
}

function popupState() {
  const projects = [...sessions.values()].filter(session => session.tabs)
    .map(session => ({project:session.project,tasks:session.tabs.tasks()}));
  return {
    enabled,
    bridge:{phase:bridge.phase,error:bridge.error,projects:bridge.projects},
    links:[...links].map(([project,link]) => ({project,...link})),
    projects,
  };
}

async function closeTask(project,task) {
  await sessions.get(project)?.tabs?.closeTask(task);
  return popupState();
}

function popupAction(message) {
  if (message?.action === "set_enabled") return setEnabled(message.enabled);
  if (message?.action === "close_task") return closeTask(message.project,message.task);
  return popupState();
}

async function start() {
  await resetRules().catch(() => {});
  const stored = await chrome.storage.local.get({enabled:true});
  await setEnabled(stored.enabled);
}

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === retryAlarm) discover();
});
chrome.tabs.onUpdated.addListener((id,change) => {
  for (const session of sessions.values()) session.tabs?.changed(id,change);
});
chrome.tabs.onRemoved.addListener(id => {
  for (const session of sessions.values()) void session.tabs?.removed(id);
});
chrome.runtime.onMessage.addListener((message,sender,reply) => {
  if (sender.url !== chrome.runtime.getURL("popup.html")) return false;
  const work = ready.then(() => popupAction(message));
  work.then(reply,error => reply({...popupState(),actionError:String(error?.message || error)}));
  return true;
});

const ready = start();
