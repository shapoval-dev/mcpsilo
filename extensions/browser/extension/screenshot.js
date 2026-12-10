import {control} from "./owned_tabs.js";
import {withDebugger} from "./debugger.js";

const MAX_SCREENSHOT_CHARS = 28*1024*1024;

export async function captureGrantedTab(scope,isLive) {
  try {
    const check = await control(scope,"hide_overlay");
    if (!check.ok || !isLive()) throw new Error("Document unavailable");
    return await withDebugger(scope.tabId,async command => {
      const before = await command("Page.getFrameTree");
      if (!isLive() || !(await control(scope,"check")).ok) throw new Error("Document changed");
      const frame = before.frameTree.frame;
      if (!/^https?:\/\//.test(frame.url) || new URL(frame.url).origin !== scope.origin) throw new Error("Origin changed");
      const result = await command("Page.captureScreenshot",{format:"png",fromSurface:true});
      const after = await command("Page.getFrameTree");
      if (!isLive() || after.frameTree.frame.loaderId !== frame.loaderId || after.frameTree.frame.url !== frame.url
        || !(await control(scope,"check")).ok) throw new Error("Document changed");
      if (typeof result.data !== "string" || result.data.length > MAX_SCREENSHOT_CHARS) throw new Error("Screenshot too large");
      return {result:{content:[{type:"image",mimeType:"image/png",data:result.data}],isError:false}};
    });
  } finally {
    if (isLive()) await control(scope,"show_overlay").catch(() => {});
  }
}
