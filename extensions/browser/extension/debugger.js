const PROTOCOL = "1.3";
const LEASE_MS = 5000;
const DIALOG_MS = 60000;
const ALLOWED = new Set([
  "Input.dispatchMouseEvent",
  "Input.dispatchKeyEvent",
  "Page.getFrameTree",
  "Page.captureScreenshot",
]);
const leases = new Map();
const dialogs = new Map();

function forgetDialog(tabId) {
  clearTimeout(dialogs.get(tabId)?.timer);
  dialogs.delete(tabId);
}

chrome.debugger.onDetach.addListener(source => {
  forgetDialog(source.tabId);
  const lease = leases.get(source.tabId);
  if (!lease) return;
  clearTimeout(lease.timer);
  leases.delete(source.tabId);
});

chrome.debugger.onEvent.addListener((source,method,params) => {
  if (!leases.has(source.tabId)) return;
  if (method === "Page.javascriptDialogOpening") {
    forgetDialog(source.tabId);
    const timer = setTimeout(() => void answerDialog(source.tabId,false,"",true),DIALOG_MS);
    dialogs.set(source.tabId,{type:params.type,message:String(params.message || "").slice(0,500),timer});
  } else if (method === "Page.javascriptDialogClosed") {
    forgetDialog(source.tabId);
    const current = leases.get(source.tabId);
    if (current) {
      clearTimeout(current.timer);
      current.timer = setTimeout(() => void release(source.tabId,current),LEASE_MS);
    }
  }
});

export function openDialog(tabId) {
  const dialog = dialogs.get(tabId);
  return dialog ? {type:dialog.type,message:dialog.message} : null;
}

export async function answerDialog(tabId,accept,text="",automatic=false) {
  const dialog = dialogs.get(tabId);
  if (!dialog) throw new Error("No browser dialog is open on this page");
  await chrome.debugger.sendCommand({tabId},"Page.handleJavaScriptDialog",{accept,...(dialog.type === "prompt" ? {promptText:text} : {})});
  forgetDialog(tabId);
  if (automatic) console.warn("mcpsilo: dismissed an unanswered "+dialog.type+" dialog after "+DIALOG_MS/1000+" s");
  return dialog;
}

export async function watchDialogs(tabId) {
  const fresh = !leases.has(tabId);
  await withDebugger(tabId,async () => {});
  return fresh;
}

function lease(tabId) {
  let current = leases.get(tabId);
  if (!current) {
    let attached = false;
    const ready = chrome.debugger.attach({tabId},PROTOCOL)
      .then(() => { attached = true; return chrome.debugger.sendCommand({tabId},"Page.enable"); })
      .catch(async error => {
        if (attached) await chrome.debugger.detach({tabId}).catch(() => {});
        throw error;
      });
    current = {tabId,ready,chain:Promise.resolve(),timer:null};
    leases.set(tabId,current);
    current.ready.catch(() => { if (leases.get(tabId) === current) leases.delete(tabId); });
  }
  clearTimeout(current.timer);
  return current;
}

export async function withDebugger(tabId,work) {
  const current = lease(tabId);
  const command = (method,params={}) => {
    if (!ALLOWED.has(method)) throw new Error("Debugger command not allowed: "+method);
    if (leases.get(tabId) !== current) throw new Error("Debugger connection closed");
    return chrome.debugger.sendCommand({tabId},method,params);
  };
  const run = current.chain.then(async () => {
    await current.ready;
    return work(command);
  });
  current.chain = run.catch(() => {});
  try {
    return await run;
  } finally {
    if (leases.get(tabId) === current && !dialogs.has(tabId)) {
      clearTimeout(current.timer);
      current.timer = setTimeout(() => void release(tabId,current),LEASE_MS);
    }
  }
}

export async function release(tabId,only=null) {
  const current = leases.get(tabId);
  if (!current || (only && current !== only) || (only && dialogs.has(tabId))) return;
  leases.delete(tabId);
  clearTimeout(current.timer);
  await current.chain;
  const attached = await current.ready.then(() => true,() => false);
  if (attached) await chrome.debugger.detach({tabId}).catch(() => {});
}
