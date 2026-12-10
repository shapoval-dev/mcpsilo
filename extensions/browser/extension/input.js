const MOVE_STEPS = 6;
const DRAG_HOLD_MS = 50;
const CTRL = 2;
const KEYS = {
  Enter:{code:"Enter",keyCode:13,text:"\r"},
  Escape:{code:"Escape",keyCode:27},
  Tab:{code:"Tab",keyCode:9},
  Backspace:{code:"Backspace",keyCode:8},
  Delete:{code:"Delete",keyCode:46},
  Space:{key:" ",code:"Space",keyCode:32,text:" "},
  ArrowUp:{code:"ArrowUp",keyCode:38},
  ArrowDown:{code:"ArrowDown",keyCode:40},
  ArrowLeft:{code:"ArrowLeft",keyCode:37},
  ArrowRight:{code:"ArrowRight",keyCode:39},
  Home:{code:"Home",keyCode:36},
  End:{code:"End",keyCode:35},
  PageUp:{code:"PageUp",keyCode:33},
  PageDown:{code:"PageDown",keyCode:34},
};
export const KEY_NAMES = Object.keys(KEYS);

const pointers = new Map();
const pause = ms => new Promise(resolve => setTimeout(resolve,ms));

async function moveTo(command,tabId,x,y,buttons=0) {
  const from = pointers.get(tabId) || {x:Math.max(0,x-40),y:Math.max(0,y-40)};
  for (let step = 1; step <= MOVE_STEPS; step += 1) {
    const at = {x:from.x+(x-from.x)*step/MOVE_STEPS,y:from.y+(y-from.y)*step/MOVE_STEPS};
    await command("Input.dispatchMouseEvent",{type:"mouseMoved",...at,buttons,button:buttons ? "left" : "none"});
  }
  pointers.set(tabId,{x,y});
}

export async function click(command,tabId,{x,y}) {
  await moveTo(command,tabId,x,y);
  await command("Input.dispatchMouseEvent",{type:"mousePressed",x,y,button:"left",buttons:1,clickCount:1});
  await command("Input.dispatchMouseEvent",{type:"mouseReleased",x,y,button:"left",buttons:0,clickCount:1});
}

export async function hover(command,tabId,{x,y}) {
  await moveTo(command,tabId,x,y);
}

export async function drag(command,tabId,from,to) {
  await moveTo(command,tabId,from.x,from.y);
  await command("Input.dispatchMouseEvent",{type:"mousePressed",...from,button:"left",buttons:1,clickCount:1});
  await pause(DRAG_HOLD_MS);
  await moveTo(command,tabId,to.x,to.y,1);
  await command("Input.dispatchMouseEvent",{type:"mouseReleased",...to,button:"left",buttons:0,clickCount:1});
}

export async function wheel(command,tabId,{x,y},deltaX,deltaY,ctrl) {
  await moveTo(command,tabId,x,y);
  await command("Input.dispatchMouseEvent",{type:"mouseWheel",x,y,deltaX,deltaY,modifiers:ctrl ? CTRL : 0});
}

export async function press(command,name) {
  const key = KEYS[name];
  if (!key) throw new Error("Unsupported key "+JSON.stringify(name)+"; supported: "+KEY_NAMES.join(", "));
  const base = {key:key.key ?? name,code:key.code,windowsVirtualKeyCode:key.keyCode,nativeVirtualKeyCode:key.keyCode};
  await command("Input.dispatchKeyEvent",{type:key.text ? "keyDown" : "rawKeyDown",...base,...(key.text ? {text:key.text} : {})});
  await command("Input.dispatchKeyEvent",{type:"keyUp",...base});
}

export function forget(tabId) {
  pointers.delete(tabId);
}
