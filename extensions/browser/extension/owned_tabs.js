import {pageAction} from "./page.js";
import {checkedUrl,permitted,installRules,removeRules} from "./tab_policy.js";
import {openDialog,release as releaseDebugger} from "./debugger.js";
import {forget as forgetPointer} from "./input.js";

const PAGE_LOAD_MS = 15000;
const NAVIGATION_START_MS = 3000;

export const sleep = ms=>new Promise(resolve=>setTimeout(resolve,ms));

function run(scope,kind,name,args) {
  return chrome.scripting.executeScript({
    target:{tabId:scope.tabId,documentIds:[scope.documentId]},
    func:pageAction,args:[scope.session,kind,name,args],
  }).then(results=>results[0]?.result || {ok:false,error:"Document unavailable"});
}

export function control(scope,name,args={}) {
  return run(scope,"control",name,args);
}

export function pageTool(scope,name,args) {
  return run(scope,"tool",name,args);
}

// Closing the last tab of a window closes the window, and with it the whole browser when
// it is the only one: the window gets a new tab first.
async function removeTab(id) {
  const tab = await chrome.tabs.get(id).catch(() => null);
  if (tab) {
    const siblings = await chrome.tabs.query({windowId:tab.windowId}).catch(() => []);
    if (siblings.length === 1) await chrome.tabs.create({windowId:tab.windowId,active:true}).catch(() => {});
  }
  await chrome.tabs.remove(id);
}

export class OwnedTabs {
  constructor(project,origins,isLive) {
    this.project = project;
    this.origins = origins;
    this.isLive = isLive;
    this.tabs = new Map();
    this.cleanups = new Set();
  }

  removed(id) {
    const tab = this.tabs.get(id);
    return tab ? this.release(tab) : Promise.resolve();
  }

  check() {
    if (!this.isLive()) throw new Error("Browser session closed");
  }

  release(tab) {
    if (tab.cleanup) return tab.cleanup;
    if (this.tabs.get(tab.id) === tab) this.tabs.delete(tab.id);
    const scope = tab.scope;
    tab.scope = null;
    tab.cleanup = (async()=>{
      forgetPointer(tab.id);
      await releaseDebugger(tab.id).catch(()=>{});
      if (scope) await control(scope,"revoke").catch(()=>{});
      await removeRules(tab).catch(()=>{});
    })();
    this.cleanups.add(tab.cleanup);
    void tab.cleanup.finally(()=>this.cleanups.delete(tab.cleanup));
    return tab.cleanup;
  }

  async dispose() {
    for (const tab of [...this.tabs.values()]) void this.release(tab);
    await Promise.all([...this.cleanups]);
  }

  changed(id,change) {
    const tab = this.tabs.get(id);
    if (!tab) return;
    if (change.status === "loading") {
      const old = tab.scope;
      tab.scope = null;
      if (old) control(old,"revoke").catch(()=>{});
    }
    if (!tab.opening && change.groupId !== undefined && change.groupId !== tab.groupId) {
      void this.release(tab);
    }
    if (!tab.opening && change.url && !permitted(change.url,this.origins)) void this.release(tab);
  }

  async owned(id) {
    this.check();
    const tab = this.tabs.get(id);
    if (!tab || tab.opening) throw new Error("Tab is not owned by this project");
    const actual = await chrome.tabs.get(id);
    this.check();
    if (this.tabs.get(id) !== tab) throw new Error("Tab access expired");
    if (actual.incognito || actual.groupId !== tab.groupId) {
      await this.release(tab);
      throw new Error("Tab was removed from its project group");
    }
    return {tab,actual};
  }

  async list() {
    const lines = [];
    for (const id of this.tabs.keys()) {
      try {
        const {tab,actual} = await this.owned(id);
        if (permitted(actual.url,this.origins)) lines.push(id+": "+new URL(actual.url).origin+" · "+tab.task);
      } catch {}
    }
    this.check();
    return "## Pages\n"+(lines.join("\n") || "No project-owned tabs. Use new_page.");
  }

  async newPage(value,task) {
    const url = checkedUrl(value,this.origins);
    const name = task.replace(/[\u0000-\u001f\u007f]/g," ").trim();
    if (!name) throw new Error("Task name is required");
    this.check();
    for (const candidate of this.tabs.values()) {
      if (candidate.task !== name || candidate.opening) continue;
      try { await this.owned(candidate.id); } catch { continue; }
      if (openDialog(candidate.id)) throw new Error("The open tab of this task (pageId="+candidate.id+") is blocked by a browser dialog; answer it with handle_dialog first");
      return (await this.navigate(candidate.id,url.href)) + " · reused the open tab of this task";
    }
    const window = await chrome.windows.getLastFocused({windowTypes:["normal"]});
    this.check();
    if (window.incognito || window.type !== "normal") throw new Error("Normal browser window required");
    const created = await chrome.tabs.create({windowId:window.id,url:"about:blank",active:false});
    const tab = {id:created.id,task:name,groupId:null,scope:null,ruleIds:[],opening:true};
    this.tabs.set(tab.id,tab);
    try {
      this.check();
      await installRules(tab,this.origins);
      this.check();
      tab.groupId = await this.joinGroup(tab.id,window.id);
      this.check();
      tab.opening = false;
      await chrome.tabs.update(tab.id,{url:url.href});
      await this.document(tab.id);
      return "pageId="+tab.id+" · "+url.origin;
    } catch (error) {
      const stillOwned = this.tabs.get(tab.id) === tab;
      await this.release(tab);
      if (stillOwned) {
        const actual = await chrome.tabs.get(tab.id).catch(()=>null);
        if (actual && (tab.groupId===null ? actual.url==="about:blank" : actual.groupId===tab.groupId))
          await removeTab(tab.id).catch(()=>{});
      }
      throw error;
    }
  }

  groupTitle() {
    return ("mcpsilo · "+this.project).slice(0,120);
  }

  async joinGroup(tabId,windowId) {
    const title = this.groupTitle();
    const groups = await chrome.tabGroups.query({windowId,title}).catch(()=>[]);
    for (const group of groups) {
      const joined = await chrome.tabs.group({tabIds:[tabId],groupId:group.id}).catch(()=>null);
      if (joined !== null) return joined;
    }
    const created = await chrome.tabs.group({tabIds:[tabId],createProperties:{windowId}});
    await chrome.tabGroups.update(created,{title,color:"blue"});
    return created;
  }

  async navigate(id,value) {
    const url = checkedUrl(value,this.origins);
    const {tab} = await this.owned(id);
    if (tab.scope) await control(tab.scope,"revoke").catch(()=>{});
    tab.scope = null;
    await this.owned(id);
    this.check();
    const before = (await chrome.tabs.get(id)).url;
    await chrome.tabs.update(id,{url:url.href});
    const started = Date.now();
    for (;;) {
      const now = await chrome.tabs.get(id);
      if (now.status === "loading" || now.pendingUrl || now.url !== before || Date.now()-started > NAVIGATION_START_MS) break;
      await sleep(50);
    }
    const scope = await this.document(id);
    const actual = await chrome.tabs.get(scope.tabId);
    return "pageId="+id+" · now at "+actual.url;
  }

  tasks() {
    const counts = new Map();
    for (const tab of this.tabs.values()) counts.set(tab.task,(counts.get(tab.task) || 0)+1);
    return [...counts].map(([task,tabs]) => ({task,tabs}));
  }

  async closeTask(name) {
    const tabs = [...this.tabs.values()].filter(tab => tab.task === name);
    const kept = [];
    await Promise.all(tabs.map(async tab => {
      await removeTab(tab.id).catch(() => {});
      const gone = await chrome.tabs.get(tab.id).then(() => false, error => /no tab with id/i.test(String(error?.message || error)));
      if (!gone) {
        kept.push(tab.id);
        return;
      }
      await this.release(tab);
    }));
    if (kept.length) throw new Error("Tabs did not close: "+kept.join(", "));
  }

  async close(id) {
    const {tab} = await this.owned(id);
    this.check();
    await removeTab(id);
    await this.release(tab);
    return "Closed";
  }

  async overlayReport(id) {
    const tab = this.tabs.get(id);
    if (!tab?.scope) return {state:"no access to the document yet"};
    const report = await control(tab.scope,"overlay_report").catch(()=>({ok:false}));
    if (report.ok && report.cursor) tab.cursorAt = report.cursor;
    return report.ok ? {state:report.state,events:report.events} : {state:"document unavailable"};
  }

  async document(id) {
    const deadline = Date.now()+PAGE_LOAD_MS;
    let last = "";
    for (;;) {
      const {tab,actual} = await this.owned(id);
      last = "status "+actual.status+(actual.pendingUrl ? ", still opening "+actual.pendingUrl : "")+", address "+actual.url;
      if (!actual.pendingUrl && /^https?:/.test(actual.url)) {
        const url = checkedUrl(actual.url,this.origins);
        if (tab.scope) {
          const scope = tab.scope;
          const alive = await control(scope,"check").catch(()=>({ok:false}));
          await this.owned(id);
          if (alive.ok && tab.scope===scope && scope.origin===url.origin) return scope;
          tab.scope = null;
        }
        const scope = await this.grant(tab,id,actual.url,url.origin);
        if (scope) return scope;
      }
      if (Date.now() >= deadline) throw new Error("Page did not become ready within "+PAGE_LOAD_MS/1000+" s: "+last);
      await sleep(200);
    }
  }

  async grant(tab,id,address,origin) {
    this.check();
    const session = crypto.randomUUID();
    const results = await chrome.scripting.executeScript({
      target:{tabId:id},func:pageAction,args:[session,"control","grant",{url:address}],
    }).catch(()=>[]);
    const item = results[0];
    if (!item?.documentId || !item.result?.ok) return null;
    const scope = {session,tabId:id,documentId:item.documentId,origin};
    const verified = await this.owned(id);
    if (verified.tab !== tab || verified.actual.url !== address) {
      await control(scope,"revoke").catch(()=>{});
      return null;
    }
    this.check();
    tab.scope = scope;
    await control(scope,"appear",{from:tab.cursorAt || null}).catch(()=>{});
    return scope;
  }

  documentLive(scope) {
    return this.isLive() && this.tabs.get(scope.tabId)?.scope === scope;
  }
}
