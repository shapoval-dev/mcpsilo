let nextRuleId = 1;

export function checkedUrl(value, origins) {
  if (typeof value !== "string" || !/^https?:\/\//i.test(value) || /[\s\\]/.test(value)) throw new Error("Invalid HTTP(S) URL");
  const url = new URL(value);
  if (url.username || url.password || !origins.includes(url.origin)) throw new Error("URL is not permitted for this project");
  return url;
}

export function permitted(value, origins) {
  try { checkedUrl(value,origins); return true; }
  catch { return false; }
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
}

function tabRules(tabId, origins) {
  const condition = {tabIds:[tabId],resourceTypes:["main_frame","sub_frame"]};
  const rules = [{id:nextRuleId++,priority:1,action:{type:"block"},condition}];
  // Origins come canonical from the host's registry; here they are only escaped.
  for (const origin of origins) {
    rules.push({
      id:nextRuleId++,priority:2,action:{type:"allow"},
      condition:{...condition,regexFilter:"^"+escapeRegex(origin)+"/",isUrlFilterCaseSensitive:true},
    });
  }
  return rules;
}

export async function resetRules() {
  const existing = await chrome.declarativeNetRequest.getSessionRules();
  if (existing.length) await chrome.declarativeNetRequest.updateSessionRules({removeRuleIds:existing.map(rule=>rule.id)});
}

export async function installRules(tab,origins) {
  const rules = tabRules(tab.id,origins);
  tab.ruleIds = rules.map(rule=>rule.id);
  await chrome.declarativeNetRequest.updateSessionRules({addRules:rules});
}

export async function removeRules(tab) {
  if (tab.ruleIds.length) await chrome.declarativeNetRequest.updateSessionRules({removeRuleIds:tab.ruleIds});
}
