import {KEY_NAMES} from "./input.js";

export const WAIT_FOR_SECONDS = 10;
export const UPLOAD_PART_CHARS = 600000;
// UPLOAD_MAX_BYTES, UPLOAD_PART_CHARS and uid maxLength mirror services/gateway/src/mcpsilo_gateway/upload.py - change both.
export const UPLOAD_MAX_BYTES = 10*1024*1024;

const pageId = {type:"integer",minimum:1};
const uid = {type:"string",maxLength:100};
const text = {type:"string",maxLength:10000};
const url = {type:"string",maxLength:4000};
const task = {type:"string",maxLength:100};
const delta = {type:"number",minimum:-10000,maximum:10000};
const key = {type:"string",enum:KEY_NAMES};
const path = {type:"string",maxLength:1000};
const name = {type:"string",maxLength:255};
const mime = {type:"string",maxLength:100};
const upload = {type:"string",maxLength:64};

function tool(name,description,properties,required) {
  return {name,description,inputSchema:{type:"object",properties,required,additionalProperties:false}};
}
export const tools = [
  tool("list_pages","List only tabs created by this project. Takes no arguments.",{},[]),
  tool("new_page","Open an allowed URL for the named task: reuses the task's open tab, otherwise opens a new background tab in the project's tab group; the owner's active tab stays active. When the task is finished, close its tabs with close_page unless the owner asked to keep them open.",{url,task},["url","task"]),
  tool("navigate_page","Navigate a project-owned tab to an allowed URL; answers with the address the tab ended on.",{pageId,url},["pageId","url"]),
  tool("close_page","Close a project-owned tab. Close every tab you opened when the task is finished, unless the owner asked to keep it open.",{pageId},["pageId"]),
  tool("take_screenshot","Capture a project-owned tab as PNG.",{pageId},["pageId"]),
  tool("take_snapshot","Read semantic element labels, states and temporary UIDs.",{pageId},["pageId"]),
  tool("click","Click an element by its snapshot UID with a real mouse; answers with what changed on the page.",{pageId,uid},["pageId","uid"]),
  tool("hover","Move a real mouse over an element by its snapshot UID; answers with what changed.",{pageId,uid},["pageId","uid"]),
  tool("fill","Fill a supported non-secret text field or native select.",{pageId,uid,value:text},["pageId","uid","value"]),
  tool("select_option","Choose an option by its visible text: opens the list by its snapshot UID, clicks the option and checks the choice.",{pageId,uid,option:text},["pageId","uid","option"]),
  tool("set_checked","Make a checkbox, switch or radio checked or unchecked and check the result.",{pageId,uid,checked:{type:"boolean"}},["pageId","uid","checked"]),
  tool("press_key","Press one key with a real keyboard, in the element by its snapshot UID or in the focused element.",{pageId,key,uid},["pageId","key"]),
  tool("drag","Drag an element onto another element with a real mouse; both by snapshot UID.",{pageId,uid,toUid:uid},["pageId","uid","toUid"]),
  tool("upload_file",`Put a file from the project sandbox (at most ${UPLOAD_MAX_BYTES/1024/1024} MB) into the file field at or around the snapshot UID.`,{pageId,uid,path},["pageId","uid","path"]),
  tool("handle_dialog","Answer a browser dialog (leave page, confirm, alert, prompt) that blocks a project-owned tab: accept true or false, text only for a prompt. An unanswered dialog is dismissed after a minute.",{pageId,accept:{type:"boolean"},text:{type:"string",maxLength:1000}},["pageId","accept"]),
  tool("scroll","Scroll with a real mouse wheel. Without uid it turns the wheel over the middle of the page, which scrolls whatever scrolls there: the page or an inner panel. With a snapshot uid it turns a real wheel over that element: a scrollable list, a dialog body, a table, or an image or map that zooms on the wheel; ctrl holds Ctrl, which many pages treat as zoom. The answer says what scrolled and by how much, or what else changed, so judge from it whether you scrolled or zoomed. Positive deltaY scrolls down.",{pageId,deltaX:delta,deltaY:delta,uid,ctrl:{type:"boolean"}},["pageId","deltaX","deltaY"]),
  tool("wait_for",`Wait up to ${WAIT_FOR_SECONDS} seconds for visible text.`,{pageId,text},["pageId","text"]),
];

const internal = [
  tool("upload_part","",{upload,index:{type:"integer",minimum:0,maximum:1000},data:{type:"string",maxLength:UPLOAD_PART_CHARS}},["upload","index","data"]),
  tool("upload_file","",{pageId,uid,upload,name,type:mime},["pageId","uid","upload","name","type"]),
];

function fieldProblem(key,rule,value) {
  if (rule.type === "string") {
    if (typeof value !== "string") return key+" must be a string";
    if (value.length > rule.maxLength) return key+" is longer than "+rule.maxLength+" characters";
    if (rule.enum && !rule.enum.includes(value)) return key+" must be one of: "+rule.enum.join(", ");
    return "";
  }
  if (rule.type === "boolean") return typeof value === "boolean" ? "" : key+" must be true or false";
  if (rule.type === "integer" && !Number.isSafeInteger(value)) return key+" must be an integer";
  if (typeof value !== "number" || !Number.isFinite(value)) return key+" must be a number";
  if (value < rule.minimum || value > (rule.maximum ?? Number.MAX_SAFE_INTEGER)) return key+" must be from "+rule.minimum+(rule.maximum === undefined ? "" : " to "+rule.maximum);
  return "";
}

export function problem(name,args) {
  const schema = internal.concat(tools).find(tool => tool.name === name)?.inputSchema;
  if (!schema) return "Unknown browser tool "+JSON.stringify(name)+"; tools: "+tools.map(tool => tool.name).join(", ");
  if (!args || typeof args !== "object" || Array.isArray(args)) return name+" takes an object of arguments";
  const known = Object.keys(schema.properties);
  const extra = Object.keys(args).filter(key => !known.includes(key));
  if (extra.length) return name+" does not take "+extra.join(", ")+(known.length ? "; it takes "+known.join(", ") : "; it takes no arguments");
  const missing = schema.required.filter(key => !Object.hasOwn(args,key));
  if (missing.length) return name+" needs "+missing.join(", ");
  for (const key of known) {
    if (!Object.hasOwn(args,key)) continue;
    const found = fieldProblem(key,schema.properties[key],args[key]);
    if (found) return name+": "+found;
  }
  return "";
}
