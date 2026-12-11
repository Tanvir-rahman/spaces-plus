// Makes the store screenshots and the promo film from stage.html, in a hidden Brave window.
//   node tools/promo/make.mjs shots        -> store/screenshots/*.png (1280x800)
//   node tools/promo/make.mjs tiles        -> store/promo/*.png and store/youtube/thumbnail.jpg
//   node tools/promo/make.mjs video        -> store/youtube/spaces-plus-promo.mp4 (1920x1080, with the voice in tools/promo/audio)
// Needs Brave and ffmpeg. The voice was made with ElevenLabs (Jessica, model v4, a [long pause] between lines);
// its nine lines are cut apart at those pauses.
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { rmSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const BR = "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser";
const WEB = 8795, CDP = 9344, what = process.argv[2] || "shots";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const prof = tmpdir() + "/spaces-plus-promo-profile";
rmSync(prof, { recursive: true, force: true }); mkdirSync(prof, { recursive: true });
const server = spawn("python3", ["-m", "http.server", String(WEB), "--bind", "127.0.0.1"], { cwd: ROOT, stdio: "ignore" });
const browser = spawn(BR, [`--user-data-dir=${prof}`, `--remote-debugging-port=${CDP}`, "--headless=new", "--no-first-run", "--hide-scrollbars",
  "--force-color-profile=srgb", "--window-size=1280,800", "about:blank"], { stdio: "ignore" });
const stop = () => { server.kill(); browser.kill(); };
process.on("exit", stop);
let ver;
for (let i = 0; i < 60 && !ver; i++) { await sleep(400); ver = await fetch(`http://127.0.0.1:${CDP}/json/version`).then((r) => r.json()).catch(() => null); }
if (!ver) throw new Error("Brave did not start");
const ws = new WebSocket(ver.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let nid = 0; const waits = new Map(); let onFrame = null, sid;
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id && waits.has(d.id)) { waits.get(d.id)(d); waits.delete(d.id); return; }
  if (d.method === "Page.screencastFrame") onFrame?.(d.params);
  if (d.method === "Runtime.exceptionThrown") console.log("PAGE ERROR", d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
  if (d.method === "Runtime.consoleAPICalled" && d.params.type === "error") console.log("PAGE console.error", d.params.args.map((a) => a.description || a.value).join(" "));
};
const send = (method, params = {}) => new Promise((res) => { const id = ++nid; waits.set(id, res); ws.send(JSON.stringify({ id, method, params, sessionId: sid })); });
const page = (await send("Target.getTargets")).result.targetInfos.find((t) => t.type === "page");
sid = (await send("Target.attachToTarget", { targetId: page.targetId, flatten: true })).result.sessionId;
await send("Page.enable"); await send("Runtime.enable");
const ev = async (expression) => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
async function open(query, w, h, scale) {
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: scale, mobile: false });
  await send("Page.navigate", { url: `http://127.0.0.1:${WEB}/tools/promo/stage.html?${query}` });
  for (let i = 0; i < 200; i++) { await sleep(150); if (await ev("window.ready === true")) return; }
  throw new Error("stage never became ready: " + query);
}

if (what === "shots") {
  const names = { 1: "1-hero", 2: "2-folders", 3: "3-tidy", 4: "4-split-view", 5: "5-everything-else" };
  const only = process.argv[3];
  for (const [n, name] of Object.entries(names)) {
    if (only && only !== n) continue;
    await open("shot=" + n, 1280, 800, 1);
    await sleep(500);
    const png = (await send("Page.captureScreenshot", { format: "png" })).result.data;
    writeFileSync(`${ROOT}store/screenshots/${name}.png`, Buffer.from(png, "base64"));
    console.log("wrote store/screenshots/" + name + ".png");
  }
}

if (what === "tiles") {
  const T = { thumb: [1280, 720, "store/youtube/thumbnail.jpg"], marquee: [1400, 560, "store/promo/marquee-1400x560.png"], small: [440, 280, "store/promo/small-tile-440x280.png"] };
  for (const [name, [w, h, file]] of Object.entries(T)) {
    await open("tile=" + name, w, h, 1);
    await sleep(500);
    const jpg = file.endsWith(".jpg");
    const img = (await send("Page.captureScreenshot", jpg ? { format: "jpeg", quality: 92 } : { format: "png" })).result.data;
    writeFileSync(ROOT + file, Buffer.from(img, "base64"));
    console.log("wrote " + file);
  }
}

if (what === "video") {
  const out = tmpdir() + "/spaces-plus-promo-frames";
  rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
  await open("video", 1280, 720, 1.5);
  const marks = await ev("window.MARKS");
  const frames = [];
  onFrame = (p) => {
    send("Page.screencastFrameAck", { sessionId: p.sessionId });
    const f = `${out}/f${String(frames.length).padStart(5, "0")}.jpg`;
    writeFileSync(f, Buffer.from(p.data, "base64"));
    frames.push({ f, t: p.metadata.timestamp });
  };
  await send("Page.startScreencast", { format: "jpeg", quality: 95, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });
  await sleep(400);
  await ev("window.play()");
  await sleep(300);
  await send("Page.stopScreencast");
  const t0 = await ev("window.t0wall"), end = marks.at(-1);
  // each frame is shown until the next one arrives
  const list = [];
  let first = frames.findLastIndex((x) => x.t <= t0); if (first < 0) first = 0;
  for (let i = first; i < frames.length; i++) {
    const from = Math.max(frames[i].t - t0, 0), to = Math.min((frames[i + 1]?.t ?? t0 + end) - t0, end);
    if (to > from) list.push(`file '${frames[i].f}'\nduration ${(to - from).toFixed(4)}`);
  }
  list.push(`file '${frames.at(-1).f}'`);
  writeFileSync(`${out}/list.txt`, list.join("\n"));
  console.log(`frames: ${frames.length} over ${end}s (${(frames.length / end).toFixed(1)} per second)`);
  // voice: cut the nine lines apart at the long pauses, lay each on its scene's mark
  const full = `${ROOT}tools/promo/audio/voiceover-full.mp3`;
  const log = spawnSyncText("ffmpeg", ["-hide_banner", "-i", full, "-af", "silencedetect=noise=-35dB:d=0.45", "-f", "null", "-"]);
  const starts = [...log.matchAll(/silence_start: ([\d.]+)/g)].map((m) => +m[1]), ends = [...log.matchAll(/silence_end: ([\d.]+)/g)].map((m) => +m[1]);
  const total = +execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", full]).toString();
  const lines = starts.map((s, i) => [i ? ends[i - 1] - 0.08 : 0, s + 0.12]).concat([[ends.at(-1) - 0.08, total]]);
  if (lines.length !== marks.length - 1) throw new Error(`voice has ${lines.length} lines, film has ${marks.length - 1} scenes`);
  const LEAD = 0.35; // the voice starts a beat after the picture changes
  const mute = (process.env.MUTE_LINES || "").split(",").filter(Boolean).map((n) => n - 1); // MUTE_LINES=8 leaves line 8 out (for a draft)
  const keep = lines.map((_, i) => i).filter((i) => !mute.includes(i));
  const parts = keep.map((i) => `[1:a]atrim=${lines[i][0].toFixed(3)}:${lines[i][1].toFixed(3)},asetpts=PTS-STARTPTS,adelay=${Math.round((marks[i] + LEAD) * 1000)}:all=1[v${i}]`);
  lines.forEach(([a, b], i) => { if (marks[i] + LEAD + (b - a) > marks[i + 1] + 0.25) console.log(`WARNING: line ${i + 1} runs ${(marks[i] + LEAD + b - a - marks[i + 1]).toFixed(2)}s into the next scene`); });
  // music: the bed is stretched to the film's length, and dips while the voice speaks
  const music = `${ROOT}tools/promo/audio/music-bed.m4a`;
  const mlen = +execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", music]).toString();
  const mix = parts.join(";") + ";" + keep.map((i) => `[v${i}]`).join("") + `amix=inputs=${keep.length}:normalize=0,apad,atrim=0:${end},loudnorm=I=-16:TP=-1.5,aresample=48000,asplit[vo][key];`
    + `[2:a]atempo=${(mlen / end).toFixed(4)},aresample=48000,volume=0.5,afade=t=in:d=0.8,afade=t=out:st=${end - 1.8}:d=1.8[bed];`
    + `[bed][key]sidechaincompress=threshold=0.02:ratio=5:attack=30:release=600[duck];[vo][duck]amix=inputs=2:normalize=0,alimiter=limit=0.9[a]`;
  const mp4 = `${ROOT}store/youtube/spaces-plus-promo.mp4`;
  execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", `${out}/list.txt`, "-i", full, "-i", music, "-filter_complex", mix,
    "-map", "0:v", "-map", "[a]", "-vf", "fps=30,scale=1920:1080:flags=lanczos,format=yuv420p", "-c:v", "libx264", "-preset", "slow", "-crf", "17",
    "-c:a", "aac", "-b:a", "192k", "-t", String(end), "-movflags", "+faststart", mp4], { stdio: "inherit" });
  console.log("wrote store/youtube/spaces-plus-promo.mp4");
}
function spawnSyncText(cmd, args) { const r = spawnSync(cmd, args, { encoding: "utf8" }); return r.stdout + r.stderr; }
ws.close(); stop(); await sleep(300); process.exit(0);
