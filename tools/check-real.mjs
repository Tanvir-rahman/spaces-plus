// Check: the real extension, in a throwaway Brave profile, stays responsive through every feature.
// Run: node tools/check-real.mjs   (add --headed to watch). "ALIVE ... NO" or anything under PROBLEMS is a failure.
import { spawn } from "node:child_process";
import { rmSync, mkdirSync } from "node:fs";
const BR = "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser";
const EXT = new URL("../extension", import.meta.url).pathname;
const PROF = (await import("node:os")).tmpdir() + "/spaces-plus-check-profile";
const PORT = 9333, HEADLESS = !process.argv.includes("--headed");
rmSync(PROF, { recursive: true, force: true }); mkdirSync(PROF, { recursive: true });
const proc = spawn(BR, [`--user-data-dir=${PROF}`, `--remote-debugging-port=${PORT}`, `--load-extension=${EXT}`,
  "--disable-features=DisableLoadExtensionCommandLineSwitch", "--no-first-run", "--no-default-browser-check",
  ...(HEADLESS ? ["--headless=new"] : []), "--window-size=1200,800", "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ver;
for (let i = 0; i < 60 && !ver; i++) { await sleep(500); ver = await fetch(`http://127.0.0.1:${PORT}/json/version`).then((r) => r.json()).catch(() => null); }
if (!ver) { console.log("browser did not start"); proc.kill(); process.exit(1); }
const ws = new WebSocket(ver.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let nid = 0; const waits = new Map(); const problems = []; const names = new Map();
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id && waits.has(d.id)) { waits.get(d.id)(d); waits.delete(d.id); return; }
  const who = names.get(d.sessionId) || "?";
  if (d.method === "Runtime.exceptionThrown") problems.push(`[${who}] EXCEPTION ${d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text} @${d.params.exceptionDetails.url || ""}:${d.params.exceptionDetails.lineNumber + 1}`);
  if (d.method === "Runtime.consoleAPICalled" && ["error", "warning"].includes(d.params.type)) problems.push(`[${who}] console.${d.params.type} ${d.params.args.map((a) => a.description || a.value).join(" ")}`);
};
const send = (method, params = {}, sessionId) => new Promise((res) => { const id = ++nid; waits.set(id, res); ws.send(JSON.stringify({ id, method, params, sessionId })); });
const targets = async () => (await send("Target.getTargets")).result.targetInfos;
async function attach(t, name) {
  const s = (await send("Target.attachToTarget", { targetId: t.targetId, flatten: true })).result.sessionId;
  names.set(s, name); await send("Runtime.enable", {}, s); return s;
}
async function ev(s, expression) {
  const r = await send("Runtime.evaluate", { expression: `(async () => { ${expression} })()`, awaitPromise: true, returnByValue: true }, s);
  if (r.result?.exceptionDetails) return { ERR: r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text };
  return r.result?.result?.value;
}
const find = async (pred, tries = 40) => { for (let i = 0; i < tries; i++) { const t = (await targets()).find(pred); if (t) return t; await sleep(250); } };
const out = (k, v) => console.log(k, typeof v === "string" ? v : JSON.stringify(v));

const swT = await find((t) => t.type === "service_worker" && t.url.endsWith("/background.js"));
if (!swT) { out("no service worker; targets", (await targets()).map((t) => [t.type, t.url])); proc.kill(); process.exit(1); }
const sw = await attach(swT, "bg");
out("browser", ver.Browser);
const panelT = await find((t) => t.url.includes("panel.html?dock=1"));
if (!panelT) { out("no floating sidebar; targets", (await targets()).map((t) => [t.type, t.url])); }
const panel = panelT && await attach(panelT, "panel");
await sleep(1500);

// what the sidebar shows vs what the browser has
const shown = () => ev(panel, `const d=document; return { url: d.querySelector('#urltext')?.textContent, space: d.querySelector('#spacename')?.textContent, today: [...d.querySelectorAll('#today .row:not(.new) .label')].map(x=>x.textContent), on: d.querySelector('#today .row.on .label, #pins .row.on .label')?.textContent, pins: [...d.querySelectorAll('#pins .row .label')].map(x=>x.textContent), dupes: d.querySelector('#dupes').hidden ? null : d.querySelector('#dupes').textContent, tour: !d.querySelector('#tour').hidden, dialog: !d.querySelector('#dialog').hidden, media: !d.querySelector('#media').hidden };`);
const real = () => ev(sw, `const w=await chrome.windows.getAll({populate:true}); return w.map(x=>({id:x.id,type:x.type,focused:x.focused,tabs:x.tabs.map(t=>[t.id,t.groupId,t.active?'*':'',t.title.slice(0,24)])}));`);
// is the sidebar still alive? make a tab from the background and see if it shows up
let probeN = 0;
async function alive(label) {
  const tag = "probe" + ++probeN;
  await ev(sw, `const w=(await chrome.windows.getAll({windowTypes:['normal']}))[0]; await chrome.tabs.create({windowId:w.id,url:'http://127.0.0.1:${PORT}/json/version?${tag}',active:false});`);
  await sleep(1800);
  const s = await shown();
  const ok = (s?.today || []).some((t) => t.includes(tag)) || JSON.stringify(s).includes(tag);
  out(`ALIVE after ${label}:`, ok ? "yes" : "NO  <<<<<< " + JSON.stringify(s));
  return ok;
}
const click = (sel, opts = "") => ev(panel, `const n=document.querySelector(${JSON.stringify(sel)}); if(!n) return 'missing ${sel.replace(/'/g, "")}'; n.dispatchEvent(new MouseEvent('click',{bubbles:true,${opts}})); return 'ok';`);
const menuPick = async (sel, text) => ev(panel, `const n=document.querySelector(${JSON.stringify(sel)}); if(!n) return 'missing target'; const r=n.getBoundingClientRect(); n.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:r.left+5,clientY:r.top+5})); await new Promise(r=>setTimeout(r,100)); const items=[...document.querySelectorAll('#menu button')]; const b=items.find(b=>b.textContent.includes(${JSON.stringify(text)})); if(!b) return 'no item; have: '+items.map(b=>b.textContent).join(' | '); b.click(); return 'ok';`);

if (panel) {
  out("start", await shown());
  if ((await shown()).tour) { out("tour skip", await ev(panel, `[...document.querySelectorAll('#tourcard button')].find(b=>b.textContent==='Skip')?.click(); return 'ok'`)); await sleep(400); }
  out("windows", await real());
  await alive("start");
  // open several tabs incl. two with the same address
  await ev(sw, `const w=(await chrome.windows.getAll({windowTypes:['normal']}))[0]; for (const q of ['a','b','b','c']) await chrome.tabs.create({windowId:w.id,url:'http://127.0.0.1:${PORT}/json/version?'+q,active:false});`);
  await sleep(2500);
  out("after tabs", await shown());
  out("click 2nd tab", await click("#today .row:not(.new):nth-of-type(3)")); await sleep(900);
  out("shown", await shown()); await alive("clicking a tab");
  out("new tab row", await click("#today .row.new")); await sleep(1200); await alive("New Tab");
  out("dupes chip", await click("#dupes")); await sleep(1200); out("shown", await shown()); await alive("close duplicates");
  out("pin via menu", await menuPick("#today .row:not(.new):nth-of-type(2)", "Pin to")); await sleep(1200); out("shown", await shown()); await alive("pin tab");
  out("new folder", await menuPick("#pins .row", "New folder")); await sleep(1500);
  out("typing name", await ev(panel, `const i=document.querySelector('input.rename'); if(!i) return 'no inline box'; i.value='Work stuff'; i.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})); return 'ok'`)); await sleep(1200);
  out("shown", await shown()); await alive("new folder");
  out("fold folder", await click("#pins .row.folder")); await sleep(800); await alive("fold folder");
  out("fav via menu", await menuPick("#today .row:not(.new):nth-of-type(2)", "Add to Favorites")); await sleep(1500); await alive("favorite");
  out("fav rename", await menuPick("#favs .tile", "Rename")); await sleep(700);
  out("dialog", await ev(panel, `const d=document.querySelector('#dialog'); if(d.hidden) return 'no dialog'; d.querySelector('input').value='Fav X'; [...d.querySelectorAll('button')].find(b=>b.textContent==='Save').click(); return 'saved'`)); await sleep(900); await alive("rename favorite");
  out("library", await click("#library")); await sleep(900);
  out("lib nav", await ev(panel, `return [...document.querySelectorAll('#libnav button')].map(b=>b.title||b.textContent)`));
  out("archive view", await ev(panel, `const b=[...document.querySelectorAll('#libnav button')].find(b=>/Archiv/i.test(b.title+b.textContent)); if(!b) return 'none'; b.click(); await new Promise(r=>setTimeout(r,700)); return document.querySelector('#liblist').innerText.slice(0,200)`));
  out("back", await click("#libback")); await sleep(600); await alive("library");
  // auto-archive on, with everything "old"
  out("archive now", await ev(sw, `const s=(await chrome.storage.local.get('settings')).settings||{}; await chrome.storage.local.set({settings:{...s,archiveAfter:12}}); return 'set'`)); await sleep(6000);
  out("shown", await shown()); await alive("auto-archive on");
  // switch spaces: add one and go back and forth
  out("add space", await click("#addspace")); await sleep(600);
  out("name it", await ev(panel, `const d=document.querySelector('#dialog'); if(d.hidden) return 'no dialog'; d.querySelector('input').value='Second'; [...d.querySelectorAll('button')].find(b=>b.textContent!=='Cancel').click(); return 'ok'`)); await sleep(1500);
  out("shown", await shown()); await alive("new space");
  out("chip 1", await click("#chips > :first-child")); await sleep(1500); out("shown", await shown()); await alive("switch space");
  // a second browser window, then back
  out("2nd window", await ev(sw, `const w=await chrome.windows.create({url:'http://127.0.0.1:${PORT}/json/version?w2',focused:true}); return w.id`)); await sleep(2500);
  out("shown", await shown()); out("windows", await real());
  out("close 2nd", await ev(sw, `const ws=await chrome.windows.getAll({windowTypes:['normal']}); await chrome.windows.remove(ws.at(-1).id); return ws.length`)); await sleep(2500);
  out("shown", await shown()); await alive("second window closed");
}
out("PROBLEMS", problems.length ? "\n" + problems.join("\n") : "none");
ws.close(); proc.kill();
await sleep(500); process.exit(0);
