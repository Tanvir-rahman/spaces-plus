// Check: auto-archive closes only tabs that are old and safe to close, and pinned folders survive export -> import.
const L = {}; const ev = (n) => ({ addListener: (f) => (L[n] ||= []).push(f), removeListener: () => {} });
const store = { local: {}, session: {} };
const area = (a) => ({ get: async (k) => (k == null ? { ...store[a] } : { [k]: store[a][k] }), set: async (o) => Object.assign(store[a], structuredClone(o)), remove: async (k) => [].concat(k).forEach((x) => delete store[a][x]) });
let tabs = [], groups = [], nid = 50, bid = 10;
const bm = new Map([["0", { id: "0" }], ["2", { id: "2", parentId: "0", title: "Other" }]]);
const mk = (o) => { const b = { id: String(bid++), ...o }; bm.set(b.id, b); return b; };
const kids = (id) => [...bm.values()].filter((b) => b.parentId === id);
const deep = (b) => ({ ...b, ...(b.url ? {} : { children: kids(b.id).map(deep) }) });
globalThis.chrome = {
  storage: { local: area("local"), session: area("session"), onChanged: ev("storage") },
  sidePanel: { setPanelBehavior: async () => {} },
  action: { onClicked: ev("action") }, commands: { onCommand: ev("cmd") },
  runtime: { getPlatformInfo: async () => ({ os: "mac" }), onInstalled: ev("inst"), onStartup: ev("start"), onMessage: ev("msg") },
  permissions: { contains: async () => false, onRemoved: ev("pr") },
  scripting: { getRegisteredContentScripts: async () => [], registerContentScripts: async () => {}, unregisterContentScripts: async () => {}, executeScript: async () => [] },
  system: { display: { getInfo: async () => [] } },
  bookmarks: { getTree: async () => [deep(bm.get("0"))], getSubTree: async (id) => [deep(bm.get(id))], getChildren: async (id) => kids(id).map((b) => ({ ...b })),
    get: async (ids) => [].concat(ids).map((id) => { if (!bm.has(id)) throw new Error("gone"); return bm.get(id); }), create: async (o) => mk(o), update: async () => {} },
  windows: { get: async () => ({ id: 1, type: "normal", state: "normal" }), getLastFocused: async () => ({ id: 1 }), getAll: async () => [], update: async () => {},
    onBoundsChanged: ev("b"), onFocusChanged: ev("f"), onRemoved: ev("wr"), onCreated: ev("wc") },
  tabs: { query: async () => tabs.map((t) => ({ ...t })), get: async (id) => tabs.find((t) => t.id === id),
    create: async (o) => { const t = { id: nid++, url: o.url, groupId: -1, windowId: 1 }; tabs.push(t); return t; },
    group: async ({ tabIds, groupId }) => { const g = groupId ?? (groups.push({ id: 100 + groups.length, title: "" }), groups.at(-1).id); tabs.forEach((t) => tabIds.includes(t.id) && (t.groupId = g)); return g; },
    remove: async (ids) => { tabs = tabs.filter((t) => ![].concat(ids).includes(t.id)); }, update: async () => {}, discard: async () => {},
    onCreated: ev("tc"), onMoved: ev("tm"), onAttached: ev("ta"), onDetached: ev("td"), onUpdated: ev("tu"), onRemoved: ev("tr"), onActivated: ev("tact") },
  tabGroups: { query: async () => groups.map((g) => ({ ...g })), get: async (id) => groups.find((g) => g.id === id), update: async (id, o) => Object.assign(groups.find((g) => g.id === id), o), onUpdated: ev("gu") },
};
const assert = (c, m) => { if (!c) { console.log("FAIL", m); process.exit(1); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
globalThis.setTimeout = ((st) => (f, ms) => st(f, Math.min(ms, 20)))(setTimeout);

// Work has one loose pin and a folder "Design" with one pin inside.
const root = mk({ parentId: "2", title: "Spaces Plus" }), favs = mk({ parentId: root.id, title: "★ Favorites" }), work = mk({ parentId: root.id, title: "Work" });
const loose = mk({ parentId: work.id, title: "Mail", url: "https://mail.com/" });
const design = mk({ parentId: work.id, title: "Design" });
mk({ parentId: design.id, title: "Figma", url: "https://figma.com/" });
store.local.spaces = [{ id: "a", name: "Work", color: "blue", folderId: work.id }];
store.local.settings = { look: 4, modeV: 1, mode: "panel", archiveAfter: 0 };
store.local.greyFixed = true;
groups = [{ id: 100, title: "Work" }];
const old = Date.now() - 48 * 36e5, T = (id, o) => ({ id, windowId: 1, groupId: 100, url: `https://site${id}.com/`, lastAccessed: old, ...o });
tabs = [
  T(1),                                   // old, nothing special: archived
  T(2, { active: true }),                 // the tab you're on
  T(3, { audible: true }),                // playing sound
  T(4),                                   // linked to a pin by the sidebar
  T(5, { url: "https://figma.com/" }),    // shows a pinned page (inside a folder), not linked yet
  T(6, { lastAccessed: Date.now() }),     // used recently
  T(7, { groupId: -1 }),                  // not in any space
  T(8, { url: "chrome://newtab/" }),      // empty new tab: closes, isn't listed
  T(9, { lastAccessed: undefined }),      // age unknown
  T(10, { splitViewId: 5 }),              // half of a split view
  T(11, { pinned: true }),                // a Favorite
];
store.session.links = { [loose.id]: 4 };
await import("../extension/background.js");
const ids = () => tabs.map((t) => t.id).join();

// Off: nothing closes.
L.tact.forEach((f) => f({ tabId: 2, windowId: 1 })); await wait(120);
assert(tabs.length === 11 && !store.local.archive, "off but closed something: " + ids());

// Turned on (Customize or the welcome tour): only tabs 1 and 8 go.
store.local.settings.archiveAfter = 24;
L.storage.forEach((f) => f({ settings: { oldValue: { archiveAfter: 0 }, newValue: { archiveAfter: 24 } } }, "local")); await wait(120);
assert(ids() === "2,3,4,5,6,7,9,10,11", "wrong tabs closed: " + ids());
assert(store.local.archive.length === 1 && store.local.archive[0].url === "https://site1.com/" && store.local.archive[0].space === "a", "archive " + JSON.stringify(store.local.archive));
assert(store.session.archived.n === 2, "count for the toast");

// Export -> empty browser -> import: the folder and the pin inside it come back.
const core = await import("../extension/core.js");
const file = JSON.parse(JSON.stringify(await core.exportAll()));
const pinned = file.spaces[0].pinned;
assert(pinned.length === 2 && pinned[1].title === "Design" && pinned[1].children[0].url === "https://figma.com/", "export " + JSON.stringify(pinned));
for (const b of [...bm.values()]) if (b.parentId === work.id || b.parentId === design.id) bm.delete(b.id);
await core.importAll(file, 1);
const back = deep(bm.get(work.id)).children;
assert(back.length === 2 && back.find((b) => b.title === "Design")?.children[0]?.url === "https://figma.com/", "import " + JSON.stringify(back));
await core.importAll(file, 1); // again: nothing is added twice
assert(deep(bm.get(work.id)).children.length === 2 && kids(deep(bm.get(work.id)).children.find((b) => !b.url).id).length === 1, "import twice duplicated pins");
console.log("PASS", store.local.archive.length, "archived,", back.length, "pinned items restored");
process.exit(0);
