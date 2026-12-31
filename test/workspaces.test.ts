// What a workspace is, read from a file, and sign-ins that stay for the next job, with a real browser.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { registerHooks } from "node:module";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { Duplex } from "node:stream";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { readSaved } from "../src/app/saved.ts";
import { readCookies, type Facts, type View } from "../src/core/guest.ts";
import { Job, type Kept, type Planner } from "../src/core/job.ts";
import type { Login } from "../src/core/logins.ts";
import { DEFAULTS } from "../src/core/models.ts";
import { readTarget } from "../src/core/reach.ts";
import { judge } from "../src/core/rules.ts";
import { granted, jobText, loginsIn, readWorkspace } from "../src/core/workspaces.ts";
import { test } from "./part.ts";
import { PAIRS } from "../src/core/local.ts";

const db = readTarget("db.example.com:443"), whole = { id: "a", name: "Accounting", browser: { mode: "only", only: [db] }, mode: "all", words: ["falcon"], instructions: "Begin at login.example.", logins: { "1": "ask", "2": "alone" }, stay: true, remember: true, hide: false, newSites: true, receivers: ["https://shop.example"], models: null, others: [{ id: "c", agreed: "x", reach: { mode: "only", only: [db] } }] };

test("a saved workspace: whole ones stay as they are, unclear parts get narrower", () => {
  assert.deepEqual(readWorkspace(JSON.parse(JSON.stringify(whole))), whole);
  const w = readWorkspace({ id: "a", name: "A", mode: "alll", browser: "all", words: [], models: null, logins: { "1": "always", "2": true }, stay: "yes", remember: 1, hide: 0, others: [{ id: "c" }, 7] });
  assert.deepEqual(w, { id: "a", name: "A", mode: "ask", browser: { mode: "only", only: [] }, words: [], instructions: "", logins: {}, stay: false, remember: false, hide: true, newSites: false, receivers: [], models: null, others: [] });
  assert.equal(readWorkspace({ id: "a", name: "A", words: [], models: null }).mode, "ask");
  for (const x of [null, 7, {}, { ...whole, id: "../x" }, { ...whole, name: "" }, { ...whole, name: "Browser" }, { ...whole, words: undefined }, { ...whole, words: ["a", 7] }, { ...whole, id: "default" }, { ...whole, instructions: "x".repeat(2001) }]) assert.throws(() => readWorkspace(x));
});
test("a workspace whose models are missing or unknown stays, with an empty choice instead of the general one", () => {
  const providers = [{ id: "p", name: "P", style: "chat", url: "https://p.example", models: ["m", "d"], decides: ["d"] }], m = { provider: "p", model: "m" }, d = { ...m, model: "d" }, gone = { ...m, model: "gone" };
  const read = (models: unknown) => { const r = readSaved(JSON.stringify({ settings: { providers, acts: m, checks: m }, keys: {}, more: { browser: { mode: "internet", only: [] }, mode: "usual", ...Object.fromEntries(["logins", "words", "clients", "released", "links", "opened"].map((k) => [k, []])), token: "", base: { instructions: "", stay: false, remember: false }, spaces: [{ ...whole, models }] } })); return [r.more.spaces[0].models, r.more.spaces[0].stay, r.lost]; };
  assert.deepEqual(read(null), [null, true, []]); assert.deepEqual(read({ acts: m, checks: d }), [{ acts: m, checks: d }, true, []]);
  // Version 0.3.0 could write these by itself, so they are no damage.
  for (const [was, is] of [[{ acts: null, checks: m }, { acts: null, checks: m }], [{ acts: gone, checks: m }, { acts: null, checks: m }], [{ acts: m, checks: { provider: "removed", model: "m" } }, { acts: m, checks: null }], [{ acts: d, checks: d }, { acts: null, checks: d }]]) assert.deepEqual(read(was), [is, true, []], JSON.stringify(was));
  for (const was of [undefined, 7, {}, { acts: m }, { acts: { provider: "p" }, checks: m }]) { const [models, stay, lost] = read(was); assert.ok(models && !((models as any).acts && (models as any).checks), JSON.stringify(was)); assert.deepEqual([stay, lost], [true, ["the models of a workspace"]]); }
});
test("a browser choice that is missing or unreadable is damage; files of 0.1 and 0.2 are whole", () => {
  const web = { mode: "internet", only: [] }, first = { browser: web, logins: [], words: [], clients: [], token: "", mode: "usual", released: [], updates: true, offer: true }, read = (more: object) => { const r = readSaved(JSON.stringify({ settings: DEFAULTS, keys: {}, more })); return [r.more.browser.mode, r.more.mode, r.lost]; };
  for (const more of [first, { ...first, panel: true }]) assert.deepEqual(read(more), ["internet", "usual", []]);
  for (const browser of [undefined, null, "all", { mode: "everything" }]) assert.deepEqual(read({ ...first, browser }), ["only", "ask", ["what the browser reaches"]]);
  // Version 0.3 writes base, spaces, links and opened together. One without the others is damage.
  const newer = { base: { instructions: "", stay: true, remember: false }, spaces: [], links: [], opened: [] }; assert.deepEqual(read({ ...first, ...newer })[2], []);
  assert.deepEqual(read({ ...first, ...newer, base: { instructions: "", stay: "yes" } })[2], ["whether sign-ins are kept"]);
  for (const k of ["base", "spaces", "links", "opened"] as const) assert.deepEqual(read({ ...first, [k]: newer[k] })[2], [...(k === "base" ? [] : ["whether sign-ins are kept"]), ...(k === "spaces" ? [] : ["workspaces"])], k);
});
test("the settings file: workspaces are read one by one, damage makes all of them ask, older files have none", () => {
  const read = (more: object, cut = 0) => { const t = JSON.stringify({ settings: DEFAULTS, keys: {}, more: { browser: { mode: "internet", only: [] }, logins: [], words: [], clients: [], token: "", mode: "usual", released: [], ...more } }); return readSaved(t.slice(0, t.length - cut)); };
  const old = read({}); assert.deepEqual([old.lost, old.more.spaces, old.more.base, old.more.links], [[], [], { instructions: "", stay: false, remember: false, hide: true, newSites: false, receivers: [] }, []]);
  const good = read({ spaces: [whole], base: { instructions: "Hello", stay: true, remember: true, hide: false, newSites: true, receivers: ["https://a.example:8443"] } }); assert.deepEqual([good.lost, good.more.spaces, good.more.base], [[], [whole], { instructions: "Hello", stay: true, remember: true, hide: false, newSites: true, receivers: ["https://a.example:8443"] }]);
  // Version 0.3 knows nothing of hiding numbers. That is no damage, and they are hidden.
  const { hide: _, ...before } = whole, first = read({ spaces: [before], base: { instructions: "", stay: false, remember: false } }); assert.deepEqual([first.lost, first.more.spaces[0].hide, first.more.base.hide], [[], true, true]);
  const bad = read({ base: { instructions: "", stay: false, remember: false }, spaces: [{ id: 7 }, whole] }); assert.deepEqual([bad.lost, bad.more.spaces.map((w) => [w.name, w.mode]), bad.more.mode], [["workspaces"], [["Accounting", "ask"]], "ask"]);
  assert.deepEqual(read({ spaces: [whole, { ...whole, id: "b", name: "accounting" }] }).more.spaces.length, 1);
  for (let cut = 1; cut < 200; cut++) for (const w of read({ spaces: [whole] }, cut).more.spaces) { assert.equal(w.mode, "ask", String(cut)); assert.equal(w.browser.mode, "only"); }
});
test("the question before text goes to a new website: files from before have it off, and damage switches it on with a shorter list", () => {
  const { newSites: _, receivers: __, ...before } = whole, lost: string[] = [], read = (x: object) => { lost.length = 0; const w = readWorkspace({ ...before, ...x }, (l) => lost.push(l)); return [w.newSites, w.receivers, lost.length > 0]; };
  assert.deepEqual(read({}), [false, [], false]); assert.deepEqual(read({ newSites: false, receivers: ["https://a.example"] }), [false, ["https://a.example"], false]);
  for (const newSites of ["no", 0, null, 1]) assert.deepEqual(read({ newSites }), [true, [], true], JSON.stringify(newSites));
  assert.deepEqual(read({ newSites: true, receivers: ["https://a.example", 7, null, "http://b.example", "*.c.example", "https://a.example"] }), [true, ["https://a.example"], true]);
  assert.deepEqual(read({ newSites: true, receivers: "https://a.example" }), [true, [], true]); assert.deepEqual(read({ receivers: ["https://a.example"] }), [true, ["https://a.example"], true], "written together, so one alone is damage"); assert.deepEqual(read({ newSites: false }), [true, [], true]);
  const file = (base: object) => { const r = readSaved(JSON.stringify({ settings: DEFAULTS, keys: {}, more: { browser: { mode: "internet", only: [] }, logins: [], words: [], clients: [], token: "", mode: "usual", released: [], links: [], opened: [], spaces: [], base: { instructions: "", stay: false, remember: false, ...base } } })); return [r.more.base.newSites, r.more.base.receivers, r.lost]; };
  assert.deepEqual(file({}), [false, [], []]); assert.deepEqual(file({ newSites: "x", receivers: ["y z"] }), [true, [], ["which websites may receive text"]]);
});
test("a workspace gives logins only while they are on, and programs only what the person agreed to", () => {
  const logins = ["1", "2", "3"].map((id) => ({ id, name: id, sites: ["https://a.example"], source: "keychain", ref: id }) as Login), w = readWorkspace(whole), ids = (l: Login[]) => l.map((x) => x.id);
  assert.deepEqual(ids(loginsIn(logins, w, w)), ["1", "2"]); assert.deepEqual(ids(loginsIn(logins, w, { ...w, logins: { "2": "ask", "3": "ask" } })), ["2"]); assert.deepEqual(loginsIn(logins, w, undefined), []);
  assert.equal(granted(w, "c", "x"), true);
  for (const [other, id, agreed] of [[w, "d", "x"], [w, "c", "y"], [{ ...w, browser: { mode: "internet", only: [] } }, "c", "x"], [{ ...w, others: [] }, "c", "x"]] as const) assert.equal(granted(other as any, id, agreed), false);
  assert.equal(jobText("Look", null, []), "Look");
  assert.equal(jobText("Look", { instructions: "Begin at a.", remember: true }, ["More"]), "Look\nFrom the person, for every job here: Begin at a.\nFrom the person, for every job here: if a website offers to stay signed in, or to trust or remember this browser or device, accept that and do not skip it. Tick such a box before you sign in, too.\nAdded later: More");
});
test("staying signed in is accepted without a question only where the person wants it, and nothing else is", () => {
  const f = { label: "Yes", role: "button", type: "submit", secret: false, disabled: false, page: "https://a.example/login", query: "", href: "", submits_to: "https://a.example/kmsi", form: [], dialog: "", near: "Stay signed in? Do this to reduce the number of times you are asked to sign in.", same: "", choice: "" } as Facts, quiet = (x: object, own: string[] = [], stay = true) => judge({ ...f, ...x }, { do: "click" }, own, stay).quiet === true;
  const box = { label: "Keep me signed in", type: "checkbox", role: "input", near: "", submits_to: "", form: [["Password", "<secret>"]] };
  // A bare "Yes": no question of the rules, but the second model looks at what it belongs to.
  const yes = (near: string, x: object = {}) => { const v = judge({ ...f, near, ...x }, { do: "click" }, [], true); assert.ok(!v.quiet); return !v.reasons.length; };
  assert.ok(yes(f.near)); assert.ok(yes("Angemeldet bleiben?")); for (const label of ["Yes?", "Yes!!", "Ja …"]) assert.ok(yes(f.near, { label }), label); assert.ok(yes("", { dialog: "Do you want to stay signed in?" }));
  for (const [near, x] of [["Stay signed in? Yes No Show my profile to everybody? Yes No", {}], ["Stay signed in and switch to the yearly plan?", {}], ["Stay signed in?", { href: "https://a.example/plan" }], [`Stay signed in? ${"x".repeat(300)}`, {}], ["Stay signed in", {}]] as const) assert.ok(!yes(near, x), near);
  assert.ok(quiet(box)); assert.ok(quiet({ ...box, label: "Angemeldet bleiben" })); assert.ok(quiet({ ...box, label: "Remember me for 30 days" })); assert.ok(quiet({ label: "Stay signed in", type: "button", submits_to: "" }));
  assert.ok(!quiet({}, [], false)); assert.ok(!quiet(box, [], false)); assert.ok(!quiet(box, ["signed in"]), "own words come first");
  for (const x of [{ near: "Delete everything?" }, { near: "Stay signed in and pay now" }, { submits_to: "https://b.example/x" }, { top: "https://b.example/" }, { form: [["Password", "<secret>"]] }, { label: "Yes, delete it" }, { ...box, label: "Keep me signed in and accept the terms" }, { ...box, label: "Send me offers" }, { dialog: "Close account?" },
    { ...box, dialog: "Delete this account" }, { ...box, form: [["action", "delete"]] }, { ...box, label: "Remember", page: "https://a.example/cards", form: [["Card", ""]] }, { label: "Remember", type: "button", submits_to: "", page: "https://a.example/x", near: "Your card" }]) assert.ok(!quiet(x), JSON.stringify(x));
});

const hits: string[] = [];
const server = createServer(async (q, r) => {
  let b = ""; for await (const c of q) b += c; const inside = /session=ok/.test(q.headers.cookie ?? ""); if (q.url !== "/favicon.ico") hits.push(`${q.method} ${q.url}${b && ` ${b}`}`);
  r.setHeader("content-type", "text/html; charset=utf-8");
  if (q.method === "POST") { r.setHeader("set-cookie", ["session=ok; HttpOnly; Path=/", "theme=dark; Max-Age=9999"]); r.writeHead(303, { location: "/" }); return r.end(); }
  r.end(`<!doctype html><title>Shop</title>${inside ? "<h1>Your orders</h1>" : `<form action="/in" method="post"><label><input type="checkbox" name="stay"> Keep me signed in</label><button>Continue</button></form><a href="/?again">Again</a>`}`);
});
const id = (v: View, label: string) => { const e = v.elements.find((x) => x.label === label); if (!e) throw new Error(`no ${label} in ${JSON.stringify(v.elements)}`); return e.id; };
async function run(plan: Planner, kept: Kept, remember = false, also: (job: Job) => void = () => {}) {
  const p = spawn("python3", ["guest/executor.py", process.env.CHROMIUM!, "--headless=new", "--no-first-run", "--use-mock-keychain", `--user-data-dir=${mkdtempSync(join(tmpdir(), "al-"))}`, `http://127.0.0.1:${(server.address() as any).port}/`], { env: { ...process.env, HANGARDIVE_STDIO: "1" }, stdio: ["pipe", "pipe", "inherit"] });
  const line = Duplex.from({ readable: p.stdout, writable: p.stdin } as any); line.on("error", () => {}); const asked: string[] = [];
  const job = new Job("t", () => ({ line, gone: new Promise<void>((ok) => p.once("exit", () => ok())), end: () => p.kill() }), plan, 1000, undefined, null, false, { kept, remember });
  also(job); let last = ""; job.on("state", (s) => { if (s.ask && s.ask.id !== last) { last = s.ask.id; asked.push(s.ask.facts.label); setImmediate(() => job.reply(last, true, true)); } });
  const t = setTimeout(() => job.stop(), 25000); await job.finished; clearTimeout(t); return { job, asked };
}
test("sign-ins stay for the next job, also those that end with the browser; what cannot be read is left out", async () => {
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok)); let jar = "";
  try {
    const kept: Kept = { load: async () => jar, save: async (c) => { jar = c; } };
    const signIn: Planner = async (v) => (v.text.includes("Your orders") ? { done: "in" } : { id: id(v, v.elements.find((e) => e.type === "checkbox")!.checked ? "Continue" : "Keep me signed in") });
    const first = await run(signIn, kept, true); assert.equal(first.job.state.answer, "in"); assert.deepEqual(first.asked, ["Continue"]); assert.ok(hits.includes("POST /in stay=on"));
    const cookies = JSON.parse(jar); assert.deepEqual(cookies.map((c: any) => c.name).sort(), ["session", "theme"]); assert.equal(cookies.find((c: any) => c.name === "session").expires, undefined);
    hits.length = 0; const look: Planner = async (v) => ({ done: v.text });
    // The first page was there before the sign-ins came. Jobs in the app begin with an empty page.
    const second = await run(async (v, l, sig) => (v.text.includes("Your orders") ? look(v, l, sig) : { id: id(v, "Again") }), { ...kept, save: async () => {} });
    assert.match(second.job.state.answer, /Your orders/); assert.ok(!hits.some((h) => h.startsWith("POST")), "it did not sign in again");
    assert.equal(second.job.state.steps[0].text, "Signed in as after the last job here");
    for (const load of [async () => "no json", async () => "[{}]", async () => { throw new Error("no key"); }]) { let saved = 0; const r = await run(look, { load, save: async () => { saved++; } }); assert.equal(saved, 0, "what was there stays"); assert.equal(r.job.state.status, "done"); assert.ok(r.job.state.steps.some((s) => /could not be used/.test(s.text))); }
    // The browser does not take a cookie that breaks its own rules. If it took none, what was kept stays; one bad one does not stop the others.
    const good = { name: "session", value: "ok", domain: "127.0.0.1", path: "/" }, bad = { ...good, name: "__Host-a", secure: false };
    for (const [jar, says, saves] of [[[bad, bad], /could not be used/, false], [[bad, good], /^Signed in as after the last job here, without 1 of 2 cookies/, true]] as const) { let saved = 0; const r = await run(look, { load: async () => JSON.stringify(jar), save: async () => { saved++; } }); assert.match(r.job.state.steps[0].text, says); assert.equal(saved > 0, saves); }
    // A Keychain that never answers holds up neither the answer nor Stop.
    const never = () => new Promise<never>(() => {}); let began = 0;
    for (const kept of [{ load: never, save: async () => {} }, { load: async () => "", save: never }] as Kept[]) {
      const t = Date.now(), r = await run(look, kept, false, (job) => { job.on("state", () => { if (!began && (job.state.answer || job.state.status === "running")) { began = Date.now(); setTimeout(() => job.stop(), 1500); } }); });
      assert.ok(Date.now() - began < 6000, `${Date.now() - t}`); began = 0; if (kept.load !== never) assert.match(r.job.state.answer, /Shop|signed/i);
    }
    // An instruction while the sign-ins are being saved: the first answer moves into the thread and is not taken for the second one.
    let told = false; const two = await run(look, { load: async () => "", save: () => new Promise((ok) => setTimeout(ok, 400)) }, false, (job) => { job.on("state", () => { if (!told && job.state.answer) { told = true; setTimeout(() => { job.instruct("And more"); assert.equal(job.state.answer, ""); }, 100); } }); });
    assert.ok(told); assert.deepEqual(two.job.state.steps.filter((x) => x.kind === "answer" || x.kind === "person").map((x) => x.kind), ["answer", "person"]); assert.ok(two.job.state.answer);
    const none = await run(look, { load: async () => "", save: async () => {} }); assert.deepEqual(none.job.state.steps, []);
  } finally { server.closeAllConnections(); server.close(); }
});
test("kept cookies are read strictly and fit into one line of the channel", () => {
  const c = { name: "a", value: "b", domain: "a.example", path: "/" }; assert.ok(readCookies(JSON.stringify([c])));
  for (const x of ["7", "[7]", "[null]", JSON.stringify([{ ...c, value: 7 }]), JSON.stringify(Array(200).fill({ ...c, value: "x".repeat(5000) })), JSON.stringify(Array(100).fill({ ...c, value: "€".repeat(4000) }))]) assert.throws(() => readCookies(x));
});

// The real settings with a played Electron. Every start reads the module anew, as a new start of the app does.
const g = globalThis as any, files = mkdtempSync(join(tmpdir(), "al-")), at = (...p: string[]) => join(files, ...p), helper = at("answer");
const soon = <T>(p: Promise<T>) => { let t: ReturnType<typeof setTimeout>; return Promise.race([p, new Promise<never>((_, no) => { t = setTimeout(() => no(new Error("it waits")), 3000); })]).finally(() => clearTimeout(t)); };
const until = async (f: () => unknown) => { for (let n = 0; n < 200; n++) { if (f()) return; await new Promise((r) => setTimeout(r, 25)); } assert.fail(`did not happen: ${f}`); };
/** Touch ID answers as soon as this is written. */
const touch = (yes: boolean | null) => { if (yes === null) rmSync(helper, { force: true }); else writeFileSync(helper, yes ? "0" : "1"); };
/** Starts something that ends up at the sensor, does `meanwhile`, and only then the person confirms. */
const late = async (start: () => Promise<unknown>, meanwhile: () => unknown) => {
  const asks = () => (existsSync(at("asked")) ? readFileSync(at("asked"), "utf8").length : 0), seen = asks(), n = dialogs.length; touch(null); const on = start();
  await until(() => dialogs.length > n); dialogs[n].press(0); await until(() => asks() > seen); await meanwhile(); touch(true); await soon(on);
};
/** The dialogs that are open, each with its answer. */
const dialogs: { message: string; detail: string; press: (n: number) => void }[] = [];
let starts = 0, blocked: (q: { message: string; buttons: string[] }) => number = () => 1;
function playElectron() {
  if (g.electron) return;
  process.env.HANGARDIVE_TEST_PAGE = "1"; process.env.HANGARDIVE_OP = resolve("test/bin/op");
  writeFileSync(at("HangarDive"), `#!/bin/sh\necho "$1" >> "${at("asked")}"\nfor n in $(seq 100); do [ -s "${helper}" ] && exit $(cat "${helper}"); sleep 0.05; done\nexit 1\n`, { mode: 0o755 });
  const handlers = new Map<string, any>(), events = new Map<string, any>(), quiet = () => {};
  /** Takes every call and answers with itself. */
  const anything: any = new Proxy(function () {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => "" : k === "then" || typeof k === "symbol" ? undefined : anything), apply: () => anything, construct: () => anything }), only = (own: object) => new Proxy(own as any, { get: (t, k) => t[k] ?? anything });
  g.electron = { handlers, ...Object.fromEntries(["autoUpdater", "clipboard", "Menu", "nativeImage", "net", "Notification", "powerMonitor", "powerSaveBlocker", "screen", "session", "Tray"].map((n) => [n, anything])),
    app: only({ getPath: () => files, getVersion: () => "0", isPackaged: false, requestSingleInstanceLock: () => true, whenReady: async () => {}, on: (n: string, f: any) => events.set(n, f) }), events, shell: {}, ipcMain: { handle: (n: string, f: any) => handlers.set(n, f) },
    safeStorage: { isAsyncEncryptionAvailable: async () => true, encryptStringAsync: async (s: string) => Buffer.from(s), decryptStringAsync: async (b: Buffer) => ({ result: b.toString() }) },
    dialog: { showMessageBox: (...a: any[]) => new Promise((ok) => dialogs.push({ ...a.at(-1), press: (response) => ok({ response }) })), showMessageBoxSync: (q: any) => blocked(q) },
    BrowserWindow: class { webContents = { setWindowOpenHandler: quiet, on: quiet, once: quiet, send: quiet, isDestroyed: () => false }; on = quiet; once = quiet; loadFile = quiet; show = quiet; focus = quiet; showInactive = quiet; isFocused = () => false; isVisible = () => true; isMinimized = () => false; constructor() { g.electron.window = this; } } };
  const code = `const e = globalThis.electron; ${Object.keys(g.electron).filter((n) => !["handlers", "events", "window"].includes(n)).map((n) => `export const ${n} = e.${n};`).join(" ")}`;
  // The app itself finds the played sensor, too, never the real one.
  const where = `export const placeFor = (root) => ({ root, bin: ${JSON.stringify(files)}, work: ${JSON.stringify(files)} }), scriptEnv = () => ({});`;
  registerHooks({ resolve: (name, context, next) => (name.endsWith("/place.ts") ? { url: `data:text/javascript,${encodeURIComponent(where)}`, shortCircuit: true } : name === "electron" ? { url: `data:text/javascript,${encodeURIComponent(code)}`, shortCircuit: true } : next(name, context)) });
}
async function launch() {
  playElectron(); const s: typeof import("../src/app/settings.ts") = await import(`../src/app/settings.ts?${++starts}`), place = { root: resolve("."), bin: files, work: files };
  const call = async (name: string, ...a: unknown[]) => { const r = await g.electron.handlers.get(`settings:${name}`)({ sender: g.electron.window.webContents, senderFrame: { url: pathToFileURL(resolve("src/app/settings.html")).href } }, ...a); if (r.error) throw new Error(r.error); return r.ok; };
  return { ...s, call, open: () => { s.settingsChannels(place, () => {}); s.machineChannels({ view: () => ({}) } as any); s.openSettings(); } };
}
const one = { provider: "local", model: "one" }, two = { ...one, model: "two" }, file = () => at("settings.json"), onDisk = () => JSON.parse(readFileSync(file(), "utf8")).more, session = (name: string) => at("sessions", name);
/** A file as version 0.3.0 writes it, with sign-ins kept in Default and in the workspace "a". */
function plant(more: object = {}, space: object = {}) {
  touch(null); dialogs.length = 0; for (const f of ["settings.json", "settings.json.broken", "sessions"]) rmSync(at(f), { recursive: true, force: true });
  mkdirSync(at("sessions")); for (const n of ["default", "a"]) writeFileSync(session(n), "[]");
  writeFileSync(file(), JSON.stringify({ settings: { providers: [{ id: "local", name: "Local", style: "chat", url: "http://127.0.0.1:9/v1", models: ["one", "two"] }], acts: one, checks: one }, keys: {}, more: { browser: { mode: "internet", only: [] }, logins: [], words: [], clients: [], token: "", mode: "usual", released: [], updates: true, offer: true, panel: true, base: { instructions: "", stay: true, remember: false }, spaces: [{ ...whole, mode: "usual", logins: {}, others: [], models: { acts: one, checks: two }, ...space }], links: [], opened: [], ...more } }));
}
test("a model that is gone cannot be chosen: the choice before stays, and so do the workspace and its sign-ins", async () => {
  plant(); let s = await launch(); assert.equal(s.loadSettings(), ""); const before = readFileSync(file(), "utf8");
  for (const space of ["a", ""]) await assert.rejects(s.chooseRole("acts", { ...one, model: "gone" }, space), /not available any more/); assert.equal(readFileSync(file(), "utf8"), before);
  await s.chooseRole("acts", two, "a"); assert.deepEqual(onDisk().spaces[0].models, { acts: two, checks: two });
  s = await launch(); assert.equal(s.loadSettings(), ""); assert.equal(s.spacesShown()[0].name, "Accounting"); assert.ok(existsSync(session("a")));
});
test("no job starts in a workspace whose models are missing, until the person chooses them again", async () => {
  plant({}, { models: { acts: null, checks: { ...one, model: "gone" } } }); const s = await launch(); assert.equal(s.loadSettings(), ""); s.open();
  const names = async () => { const r = await s.rolesForJob("a"); return [r.acts.model, r.checks.model]; };
  await assert.rejects(names(), /Choose the models of “Accounting” again/); assert.equal((await s.rolesForJob()).acts.model, "one"); assert.ok(existsSync(session("a")));
  await s.call("space-update", "a", { name: "Books" }); assert.equal(onDisk().spaces[0].name, "Books");      // everything else can still be changed
  await s.chooseRole("acts", two, "a"); await assert.rejects(names(), /“Books” again/); await s.chooseRole("checks", one, "a"); assert.deepEqual(await names(), ["two", "one"]);
  // A choice from the card that comes after it went back to the general models does not change those.
  await s.call("role", "acts", two, "a"); await s.call("space-update", "a", { own: false }); await assert.rejects(s.call("role", "acts", two, "a"), /no models of its own/); assert.equal((await s.rolesForJob()).acts.model, "one");
  await s.chooseRole("acts", two, "a"); assert.equal((await s.rolesForJob()).acts.model, "two", "the main window may");
  await s.call("space-update", "a", { own: true });
  await s.call("remove", "local"); assert.deepEqual(onDisk().spaces[0].models, { acts: null, checks: null }); assert.ok(existsSync(session("a")));
});
test("a model that Ollama passes on under a name of its own stays known, also while Ollama is off", async (t) => {
  let far = true, tells = true; const mine = { mine: "ollama.com" }, tags = createServer((q, r) => { r.setHeader("connection", "close"); if (q.url !== "/api/tags") return r.end(JSON.stringify({ data: [{ id: "mine" }] })); if (!tells) { r.writeHead(500); return r.end(); } r.end(JSON.stringify({ models: [{ name: "mine", capabilities: ["completion"], ...(far ? { remote_host: "https://ollama.com" } : {}) }] })); });
  await new Promise<void>((ok) => tags.listen(0, "127.0.0.1", ok)); t.after(() => tags.close()); const port = (tags.address() as any).port, url = `http://127.0.0.1:${port}/v1`;
  plant(); let s = await launch(); s.loadSettings(); s.open(); const cloud = () => JSON.parse(readFileSync(file(), "utf8")).settings.providers.find((p: any) => p.id === "o").cloud, form = { id: "o", name: "Ollama", style: "chat", url, models: [] };
  await s.call("save", form, ""); assert.deepEqual(cloud(), mine); await s.chooseRole("acts", { provider: "o", model: "mine" });
  await new Promise((ok) => tags.close(ok)); s = await launch(); s.loadSettings(); s.open(); assert.deepEqual((await s.rolesForJob()).acts.provider.cloud, mine);
  await s.call("save", { ...form, name: "Mine" }, ""); assert.deepEqual(cloud(), mine); await s.call("save", { ...form, models: ["mine"] }, ""); assert.deepEqual(cloud(), mine);
  // Its own list fails and only the other one with bare names comes: that says nothing about it.
  await new Promise<void>((ok) => tags.listen(port, "127.0.0.1", ok)); tells = false; await s.call("save", form, ""); assert.deepEqual(cloud(), mine);
  // Ollama runs it itself now, and says so.
  tells = true; far = false; await s.call("save", form, ""); assert.equal(cloud(), undefined);
});
test("settings that cannot be read just now: nothing is deleted or written, and the person can try again", async () => {
  plant(); const s = await launch(), before = readFileSync(file(), "utf8"); chmodSync(file(), 0);
  try {
    assert.throws(() => s.loadSettings(), /EACCES/); blocked = () => 1; assert.equal(s.startSettings(), null);
    assert.ok(existsSync(session("default")) && existsSync(session("a"))); assert.ok(!existsSync(`${file()}.broken`));
    let tries = 0; blocked = () => { if (++tries === 2) chmodSync(file(), 0o600); return 0; }; assert.equal(s.startSettings(), ""); assert.equal(tries, 2);
  } finally { chmodSync(file(), 0o600); }
  assert.equal(readFileSync(file(), "utf8"), before); assert.equal(s.spacesShown().length, 1); assert.ok(existsSync(session("a")));
});
test("damage deletes no kept sign-ins, as long as the damaged file is there", async () => {
  plant({}, { words: undefined }); assert.match((await launch()).loadSettings(), /workspaces/); assert.ok(existsSync(session("a")));
  assert.equal((await launch()).loadSettings(), ""); assert.ok(existsSync(session("a")), "also at the start after that");
  rmSync(`${file()}.broken`); assert.equal((await launch()).loadSettings(), ""); assert.ok(!existsSync(session("a"))); assert.ok(existsSync(session("default")));
});
test("two workspaces with one name are damage: the sign-ins of the one that is left out stay", async () => {
  plant(); const x = JSON.parse(readFileSync(file(), "utf8")); x.more.spaces.push({ ...x.more.spaces[0], id: "b", name: "ACCOUNTING" }); writeFileSync(file(), JSON.stringify(x)); writeFileSync(session("b"), "[]");
  assert.match((await launch()).loadSettings(), /workspaces/); assert.ok(existsSync(session("b"))); assert.equal((await launch()).loadSettings(), ""); assert.ok(existsSync(session("b")), "also at the start after that");
});
test("without a settings file kept sign-ins go, so that switching it on later brings none back", async () => {
  plant(); rmSync(file()); assert.equal((await launch()).loadSettings(), ""); assert.ok(!existsSync(session("default")) && !existsSync(session("a")));
});
test("a copy from earlier damage does not save sign-ins that could not be deleted when the settings were gone; folders are left alone", async () => {
  plant(); rmSync(file()); writeFileSync(`${file()}.broken`, "old"); mkdirSync(at("sessions", "mine")); writeFileSync(at("sessions", "mine", "note"), "x"); chmodSync(at("sessions"), 0o300);
  try { const s = await launch(); blocked = () => 2; assert.equal(s.startSettings(), ""); s.open(); await s.call("words", ["x"]); } finally { chmodSync(at("sessions"), 0o700); blocked = () => 1; }
  assert.equal((await launch()).loadSettings(), ""); assert.ok(!existsSync(session("default"))); const kept = readdirSync(files).filter((f) => /^settings\.json\.broken\.\d+$/.test(f)); assert.deepEqual(kept.map((f) => readFileSync(at(f), "utf8")), ["old"]); rmSync(at(kept[0])); assert.equal(readFileSync(at("sessions", "mine", "note"), "utf8"), "x");
});
test("a file of 0.3 without its workspaces or its Default settings is damaged, and its sign-ins stay", async () => {
  for (const [k, name] of [["base", "default"], ["spaces", "a"]] as const) {
    plant({ [k]: undefined }); const s = await launch(); assert.match(s.loadSettings(), /settings\.json\.broken/); assert.ok(existsSync(session(name)), k); assert.equal((await launch()).loadSettings(), ""); assert.ok(existsSync(session(name)), k);
  }
  // What stayed is there to see, and counts again when the person wants it.
  plant({ base: { instructions: "", stay: "yes" } }); touch(true); const s = await launch(); s.loadSettings(); s.open(); assert.deepEqual((({ stay, kept }) => [stay, kept])((await s.call("get")).base), [false, true]);
  await s.call("space-update", "", { stay: true }); assert.equal(readFileSync(session("default"), "utf8"), "[]");
  // Without a copy the message promises none, and the damaged file is not written over.
  plant({ mode: "alll" }); mkdirSync(`${file()}.broken`); const before = readFileSync(file(), "utf8"), said = (await launch()).loadSettings(); assert.match(said, /could not be copied/); assert.doesNotMatch(said, /is kept as/); assert.equal(readFileSync(file(), "utf8"), before);
});
test("old sign-ins that cannot be deleted at the start are told, the app opens anyway, and nothing uses them later", async () => {
  plant(); rmSync(file()); const asked: string[] = [], s = await launch(); chmodSync(at("sessions"), 0o300);
  try {
    blocked = (q) => { asked.push(q.message, ...q.buttons); return 1; }; assert.equal(s.startSettings(), null); assert.deepEqual(asked, ["Old sign-ins could not be deleted", "Try Again", "Quit", "Open Anyway"]);
    blocked = () => 2; assert.equal(s.startSettings(), ""); assert.ok(existsSync(session("default")));
    s.open(); touch(true); await s.call("space-update", "", { stay: true }); assert.equal(await s.extra().kept!.load(), "");
    writeFileSync(session("default"), "[]"); await s.call("space-update", "", { stay: false }); writeFileSync(session("default"), "[]"); chmodSync(at("sessions"), 0o500);
    await assert.rejects(s.call("space-update", "", { stay: true }), /EACCES/); assert.equal((await s.call("get")).base.stay, false);
    let tries = 0; blocked = () => { if (++tries === 2) chmodSync(at("sessions"), 0o700); return 0; }; rmSync(file(), { force: true }); assert.equal(s.startSettings(), ""); assert.equal(tries, 2); assert.ok(!existsSync(session("default")));
  } finally { chmodSync(at("sessions"), 0o700); }
  rmSync(at("sessions"), { recursive: true }); assert.equal((await launch()).startSettings(), "", "without the folder there is nothing to delete");
});
test("models that changed while the last job makes room: the next one does not start, from the window or from another program", { skip: process.platform !== "darwin" }, async (t) => {
  const url = "http://127.0.0.1:8/v1", away = { provider: "other", model: "x" }, agreed = JSON.stringify([["two", "local", "chat", "http://127.0.0.1:9/v1"], ["one", "local", "chat", "http://127.0.0.1:9/v1"]]);
  const web = { mode: "internet" as const, only: [] };
  plant({ clients: [{ name: "Tester", agreed, reach: web }, { name: "Claude Code", id: "c", agreed, reach: web }], links: [{ id: "c", program: "claude", hash: createHash("sha256").update("right").digest("hex") }], base: { instructions: "", stay: false, remember: false } }, { stay: false });
  const saved = JSON.parse(readFileSync(file(), "utf8")); saved.settings.providers.push({ id: "other", name: "Other", style: "chat", url, models: ["x"] }); saved.settings.acts = away; writeFileSync(file(), JSON.stringify(saved));
  // A machine whose jobs answer at once and make room only when the test says so.
  mkdirSync(at("machines", "m", "state-1"), { recursive: true }); writeFileSync(at("machines", "m", "state-1", "disk.raw"), "disk"); writeFileSync(at("machines", "m", "machine.json"), JSON.stringify({ name: "Linux", state: "state-1", ready: true, others: true }));
  mkdirSync(at("machines", "n", "state-1"), { recursive: true }); writeFileSync(at("machines", "n", "state-1", "disk.raw"), "disk"); writeFileSync(at("machines", "n", "machine.json"), JSON.stringify({ name: "Private", state: "state-1" }));
  writeFileSync(at("jobs.mjs"), `import { EventEmitter } from "node:events"; const made = globalThis.madeJobs = [];
    export const loopWith = () => () => {}, startReader = () => ({}); export class DesktopJob extends EventEmitter { constructor(title, ...rest) { super(); made.push(this); this.state = { id: String(made.length), title, status: "open", client: rest[6].client, mode: "usual", steps: [], added: [], hosts: [] }; this.finished = new Promise((ok) => (this.leave = () => { this.state.status = "stopped"; ok(); })); } setMode(mode) { this.state.mode = mode; } listed() { return { ...this.state }; } stop() { this.stopping = true; } }`);
  Object.assign(process.env, { HANGARDIVE_TEST_DESKTOP: at("jobs.mjs"), HANGARDIVE_TEST_FEED: "http://127.0.0.1:9/", HANGARDIVE_WORK: files }); playElectron();
  t.after(() => g.electron.events.get("will-quit")()); // the stand-ins stay: the app looks for its text recognition a few seconds later
  (process as any).getSystemVersion = () => "26.0";
  const ollama = playOllama(); await ollama.start(); ollama.there = false; process.env.HANGARDIVE_OLLAMA = ollama.url; t.after(() => { delete process.env.HANGARDIVE_OLLAMA; PAIRS.length = 0; ollama.close(); });
  await import("../src/app/main.ts"); await until(() => g.electron.handlers.has("instruct")); const main = g.electron.window, jobs = () => g.madeJobs as any[];
  const from = (w: any, page: string) => (name: string, ...a: unknown[]) => g.electron.handlers.get(name)({ sender: w.webContents, senderFrame: { url: pathToFileURL(resolve(page)).href } }, ...a), window = from(main, "src/app/window.html");
  window("settings"); const settings = from(g.electron.window, "src/app/settings.html"), job = async (what: string) => window("job", what, (await window("models", true, "m")).agreed, "m");
  await t.test("a machine: what the person takes back while they are asked stays taken back, and they are asked about what it reaches now", async () => {
    const set = async (x: object) => { const r = await settings("settings:machine-update", "m", x); assert.equal(r.error, undefined); }, spec = () => JSON.parse(readFileSync(at("machines", "m", "machine.json"), "utf8"));
    await late(() => set({ mode: "all" }), () => set({ mode: "usual" })); assert.equal(spec().mode, "usual");
    const n = dialogs.length, all = set({ mode: "all" }); await until(() => dialogs.length > n); assert.match(dialogs[n].detail, /has no network/); await soon(set({ network: "all" })); touch(true);
    dialogs[n].press(0); await until(() => dialogs.length > n + 1 || spec().mode === "all"); assert.equal(spec().mode, "usual"); assert.match(dialogs[n + 1].detail, /your internal network/); dialogs[n + 1].press(0); await soon(all); assert.deepEqual([spec().mode, spec().network], ["all", "all"]);
    // More for such a machine, taken back before the person confirmed.
    await set({ network: "off" }); await late(() => set({ network: "internet" }), () => set({ network: "off" })); assert.equal(spec().network, "off"); await set({ mode: "usual" });
  });
  await job("First"); assert.equal(jobs().length, 1);
  const second = job("Second").then(() => "started", (e: Error) => e.message); await until(() => jobs()[0].stopping); await settings("settings:remove", "other"); jobs()[0].leave(); assert.match(await second, /Choose both models/); assert.equal(jobs().length, 1);
  await until(() => existsSync(at("mcp", "app.sock"))); const s = connect(at("mcp", "app.sock")), lines = createInterface({ input: s })[Symbol.asyncIterator](); t.after(() => s.destroy());
  const ask = async (tool: string, args: object, who: object = { client: "Tester" }) => { s.write(`${JSON.stringify({ id: 1, tool, ...who, args })}\n`); return JSON.parse((await soon(lines.next())).value!); }, hand = (task: string) => ask("start_job", { task, machine: "Linux", request_id: task });
  const linux = { machine: "Linux" }, check = async (args: object = linux, who?: object) => { const r = await ask("check_job", args, who); assert.equal(r.error, undefined); assert.equal(r.ok.can_start, r.ok.reason === "ready"); return r.ok; }, why = async (args?: object, who?: object) => (await check(args, who)).reason;
  await t.test("a program can look whether a job could start: one reason, no question, nothing started", async () => {
    const before = [dialogs.length, jobs().length], stranger = { client: "Stranger" }, claude = { client: "claude-code", key: "right" }, accounting = { workspace: "accounting" }, store = await import("../src/app/settings.ts");
    // Who is not allowed yet learns only that, whatever it names and whatever else is wrong.
    const all = [linux, {}, { machine: "Private" }, { machine: "Nothing" }, accounting, { workspace: "Nothing" }, { ...linux, ...accounting }], only = async () => { const r = []; for (const a of all) r.push(await check(a, stranger)); for (const x of r) assert.deepEqual(x, r[0]); return r[0].reason; };
    assert.equal(await why(), "no_model"); assert.equal(await only(), "needs_permission"); assert.equal(await why({ machine: "Nothing" }), "no_model");
    await window("role", "acts", one, true, ""); assert.equal(await why(), "needs_permission", "it was allowed with other models");
    await window("role", "acts", two, true, ""); assert.equal(await why(), "needs_permission", "an older yes, given when the app still promised that these models run here");
    const local = (m: string, ...said: string[]) => [m, "local", "chat", "http://127.0.0.1:9/v1", ...said], tester = async (...said: string[]) => { for (const who of [{ name: "Tester", id: "" }, { name: "Claude Code", id: "c" }]) await store.allowClient(who, JSON.stringify([local("two", ...said), local("one", ...said)]), web); }; await tester("unseen");
    assert.equal(await why(), "ready"); assert.equal(await only(), "needs_permission");
    // What it may not use sounds like what does not exist.
    assert.equal(await why({ machine: "Nothing" }), "unknown_name"); assert.deepEqual(await check({ machine: "Private" }), await check({ machine: "Nothing" }));
    for (const who of [undefined, claude]) { assert.equal(await why({ workspace: "Nothing" }, who), "unknown_name"); assert.deepEqual(await check(accounting, who), await check({ workspace: "Nothing" }, who)); }
    assert.match((await ask("check_job", { ...linux, ...accounting })).error, /takes no workspace/);
    // The address of a chosen provider changed, so its key is gone. A program allowed for the one before learns neither.
    const save = (url: string, key: string) => settings("settings:save", { id: "far", name: "Far", style: "chat", url, models: ["x"] }, key); assert.equal((await save("https://a.example/v1", "k")).error, undefined); await window("role", "acts", { provider: "far", model: "x" }, true, "");
    const allow = (url: string) => store.allowClient({ name: "Fan", id: "" }, JSON.stringify([["x", "far", "chat", url], local("one", "unseen")]), web), fan = { client: "Fan" }; await allow("https://a.example/v1");
    assert.equal(await why(linux, fan), "ready"); assert.equal((await save("https://b.example/v1", "")).error, undefined); assert.deepEqual(await check(linux, fan), await check(linux, stranger));
    await allow("https://b.example/v1"); assert.deepEqual([await why(linux, fan), (await check(linux, fan)).why], ["no_model", "Far has no API key yet. Add one in the settings, or choose another model."]);
    await window("role", "acts", two, true, ""); await settings("settings:remove", "far"); assert.equal(await why(), "ready");
    // The browser, whose machine is not set up here, and a machine without a system.
    for (const args of [{}, { machine: "Browser" }, { workspace: "Default" }]) assert.deepEqual([await why(args), (await ask("start_job", { task: "x", ...args })).error], ["not_ready", (await check(args)).why]);
    writeFileSync(at("machines", "m", "install.iso"), "x"); assert.equal(await why(), "not_ready"); assert.equal((await hand("x")).error, (await check()).why); rmSync(at("machines", "m", "install.iso"));
    // A workspace the person opened to this program asks once more, and may have lost its models.
    await settings("settings:space-update", "a", { other: "c", on: true });
    assert.equal(onDisk().spaces[0].others.length, 1); assert.equal(await why(accounting, claude), "needs_permission"); assert.equal(await why(accounting), "unknown_name", "not for one without the key");
    assert.match((await ask("check_job", { ...linux, ...accounting }, claude)).error, /takes no workspace/);
    const there = JSON.stringify([local("one", "unseen"), local("two", "unseen")]); await store.allowIn("a", { name: "Claude Code", id: "c" }, there, whole.browser as any); assert.equal(await why(accounting, claude), "not_ready");
    // A job of the person, running or with its page still open, and one of a program, which makes room.
    const last = jobs()[0].state, was = { ...last }; for (const [now, reason] of [[{ status: "running" }, "busy"], [{ status: "open" }, "busy"], [{ status: "open", client: "Tester" }, "ready"]] as const) { Object.assign(last, was, now); assert.equal(await why(), reason, JSON.stringify(now)); if (reason === "busy") assert.equal((await hand("x")).error, (await check()).why); }
    Object.assign(last, was); assert.deepEqual([dialogs.length, jobs().length], before); await tester();
  });
  // The same for a program: what it was allowed is still allowed, but the choice is another one now.
  // A window that cannot be told about the new job does not make it look as if none had started. Asked again, it is the same one.
  const { send } = main.webContents; let missed = 0; main.webContents.send = () => { if (jobs().length === 2 && !missed++) throw new Error("the window is gone"); };
  // It was allowed when the app still promised that these models run here. That yes does not count for what is known: the person is asked once more.
  const sure = dialogs.length, front = main.isFocused; main.isFocused = () => true; const third = hand("Third"); await until(() => dialogs.length > sure); main.isFocused = front; assert.equal(dialogs[sure].message, "Let “Tester” hand over jobs?"); assert.match(dialogs[sure].detail, /Both models are reached at an address on this Mac\. HangarDive cannot see/);
  dialogs[sure].press(0);
  assert.equal((await third).ok?.status, "done"); assert.equal(missed, 1); main.webContents.send = send; assert.equal((await hand("Third")).ok?.job, "2"); assert.equal(jobs().length, 2); const fourth = hand("Fourth"); await until(() => jobs()[1].stopping); await window("role", "acts", one, true, ""); jobs()[1].leave();
  assert.match((await fourth).error, /changed meanwhile/); assert.equal(jobs().length, 2);
  // Nothing changed: it starts.
  await job("Fifth"); assert.equal(jobs().length, 3);
  await t.test("a running job: a newer choice counts, also the one that is set already", async () => {
    const mode = (m: string) => window("mode", m, "3"), now = () => jobs()[2].state.mode;
    await late(() => mode("all"), () => mode("usual")); assert.equal(now(), "usual");
    await late(() => mode("all"), () => { const s = jobs()[2].state; s.added = [...s.added, "Something else"]; }); assert.equal(now(), "usual", "what was added meanwhile is not covered");
    await late(() => mode("all"), () => {}); assert.equal(now(), "all");
  });
  await t.test("a running job: an address on this Mac that is new for it asks, and so does Ollama's cloud behind an address it uses", async () => {
    const at = "http://127.0.0.1:7/v1", state = jobs()[2].state, before = state.status, uses = async () => (await window("models", false, "m")).checks.model, pick = (provider: string, model: string) => window("role", "checks", { provider, model }, false, "m"); state.status = "running";
    for (const p of [{ id: "gate", name: "Gate", style: "chat", url: "http://127.0.0.1:6/v1", models: ["g"] }, { id: "o", name: "Ollama", style: "ollama", url: at, models: ["here", "gemma4:cloud"] }]) assert.equal((await settings("settings:save", p, "")).error, undefined);
    const answer = async (n: number, what: Promise<unknown>) => { await until(() => dialogs.length > n); dialogs[n].press(n % 2 ? 0 : 1); await soon(what); return dialogs[n]; }; dialogs.length = 0;
    const no = await answer(0, pick("gate", "g")); assert.equal(no.message, "Continue this job with Gate?"); assert.match(no.detail, /Both models are reached at an address on this Mac\. HangarDive cannot see/); assert.equal(await uses(), "one");
    await answer(1, pick("o", "here")); assert.equal(await uses(), "here");
    const cloud = await answer(2, pick("o", "gemma4:cloud")); assert.equal(cloud.message, "Continue this job with Ollama’s cloud?"); assert.match(cloud.detail, /goes to Ollama’s cloud\. The other model/); assert.equal(await uses(), "here");
    await answer(3, pick("o", "gemma4:cloud")); assert.equal(await uses(), "gemma4:cloud"); await pick("o", "here"); await pick("local", "one"); assert.equal(dialogs.length, 4, "both receivers are in the job already"); state.status = before;
    // A yes counts for a model in the cloud only if that was known.
    const agreed = async (model: string) => { await window("role", "checks", { provider: "o", model }, true, ""); return JSON.parse((await window("models", true, "m")).agreed)[1]; };
    assert.deepEqual(await agreed("here"), ["here", "o", "ollama", at, "unseen"]); assert.deepEqual(await agreed("gemma4:cloud"), ["gemma4:cloud", "o", "ollama", at, "ollama.com"]); await window("role", "checks", one, true, "");
  });
  // The next ones wait, also behind one that could not start, and a program cannot step in.
  const waiting = () => window("queue").jobs.map((q: any) => [q.title, q.problem ? "problem" : ""]), begun = () => jobs().map((j) => j.state.title);
  jobs()[2].state.status = "running"; await job("Sixth"); await window("role", "acts", two, true, ""); await job("Seventh"); await job("Eighth"); assert.deepEqual(waiting().map((w: string[]) => w[0]), ["Sixth", "Seventh", "Eighth"]); assert.equal(jobs().length, 3);
  assert.match((await hand("From a program")).error, /more jobs waiting|still running/); assert.equal(await why(), "busy");
  assert.deepEqual(window("unqueue", window("queue").jobs[2].id), { what: "Eighth", on: "Linux", place: "m" }); jobs()[2].state.status = "stopped"; jobs()[2].leave(); jobs()[2].emit("state");
  await until(() => jobs().length === 4); assert.equal(begun()[3], "Seventh"); await until(() => waiting().length === 1); assert.deepEqual(waiting(), [["Sixth", "problem"]]); assert.match(window("queue").jobs[0].problem, /models changed/); assert.equal(window("unqueue", window("queue").jobs[0].id).what, "Sixth");
  // Deleted while a window cannot be told: no program can read the job any more, and asked again it does not start.
  main.webContents.send = () => { throw new Error("the window is gone"); }; await assert.rejects(window("remove", "2"), /window is gone/); main.webContents.send = send;
  assert.match((await hand("Third")).error, /deleted the job/); assert.equal(jobs().length, 4);
  await t.test("the queue: the page stays if wanted, a pause while a start is being prepared counts, and an unclear outcome stops everything", async () => {
    const last = () => jobs().at(-1), names = () => window("queue").jobs.map((q: any) => q.title + q.problem), quiet = () => new Promise((ok) => setTimeout(ok, 80)), ends = (how: string) => { const j = last(); j.leave(); j.state.status = how; j.emit("state"); }, id = (what: string) => window("queue").jobs.find((q: any) => q.title === what).id;
    assert.equal(last().state.status, "open"); await window("queue-keep", true); assert.equal(onDisk().keep, true); await job("Ninth"); await quiet(); assert.deepEqual([names(), last().stopping], [["Ninth"], undefined]);
    // The page is about to go for the next job. Paused in that moment, the job stays where it is and is not marked as one that cannot start.
    await window("queue-keep", false); await until(() => last().stopping); window("queue-pause", true); last().leave(); await quiet(); assert.deepEqual([names(), jobs().length], [["Ninth"], 4]);
    await job("Tenth"); window("queue-move", id("Tenth"), true); assert.deepEqual(names(), ["Tenth", "Ninth"]); assert.match((await hand("While paused")).error, /has paused/); assert.equal(await why(), "busy");
    window("queue-pause", false); await until(() => jobs().length === 5); assert.equal(begun()[4], "Tenth");
    last().state.unclear = "Clicked “Pay”"; ends("unclear"); await quiet(); assert.deepEqual([names(), jobs().length, window("queue").unclear], [["Ninth"], 5, [{ id: "5", title: "Tenth", step: "Clicked “Pay”" }]]); last().emit("state");
    window("queue-checked", "5"); await until(() => jobs().length === 6); last().emit("state"); assert.equal(begun()[5], "Ninth"); assert.deepEqual(window("queue").unclear, []); ends("done");
    // The program that started it waits for the person, another one does not. The same request is still the same job.
    await (await import("../src/app/settings.ts")).allowClient({ name: "Claude Code", id: "c" }, (await window("models", true, "m")).agreed, web); const pay = (await hand("Pay")).ok; assert.equal(pay.job, "7"); ends("unclear"); assert.match((await hand("Pay again")).error, /has to check it/); assert.equal(await why(), "busy"); assert.equal(await why(linux, { client: "claude-code", key: "right" }), "ready"); assert.equal((await hand("Pay")).ok.job, "7");
    await job("Eleventh"); await quiet(); assert.deepEqual([names(), jobs().length], [["Eleventh"], 7]); window("unqueue", id("Eleventh")); window("queue-checked", "7"); assert.equal(await why(), "ready");
    // Moved while the machine that keeps its disk is being prepared: the other job gets it only once the first try has given it back.
    mkdirSync(at("machines", "k", "state-1"), { recursive: true }); writeFileSync(at("machines", "k", "state-1", "disk.raw"), "disk"); writeFileSync(at("machines", "k", "machine.json"), JSON.stringify({ name: "Kept", state: "state-1", after: "keep" }));
    const cp = (process as any).getBuiltinModule("node:child_process"), real = cp.execFile, sync = () => (process as any).getBuiltinModule("node:module").syncBuiltinESMExports(), on = async (what: string) => window("job", what, (await window("models", true, "k")).agreed, "k"); let slow = 0;
    cp.execFile = (file: string, ...a: unknown[]) => { if (file !== "/usr/bin/chflags" || slow++) return real(file, ...a); window("queue-move", id("Kept two"), true); setTimeout(() => real(file, ...a), 700); }; sync();
    try { window("queue-pause", true); await on("Kept one"); await on("Kept two"); window("queue-pause", false); await until(() => jobs().length === 8); assert.ok(slow); assert.equal(last().state.title, "Kept two"); await quiet(); assert.deepEqual(names(), ["Kept one"]); } finally { cp.execFile = real; sync(); }
    window("unqueue", id("Kept one")); ends("done");
  });
  await t.test("quitting, also while a job runs, stops a download of local models, and nothing of it is set", async () => {
    PAIRS.push(PAIR); ollama.there = true; let release = () => {}; ollama.wait = new Promise((ok) => { release = ok; });
    const n = jobs().length; await job("Last"); await until(() => jobs().length === n + 1);
    const offer = ((await settings("settings:local", true)) as any).ok, saved = readFileSync(file(), "utf8"), run = settings("settings:local-get", offer.key); await until(() => ollama.pulls.length);
    let held = false; g.electron.events.get("before-quit")({ preventDefault: () => { held = true; } }); assert.ok(held, "the job is waited for");
    assert.equal((await soon(run) as any).ok.state, "idle"); assert.equal(readFileSync(file(), "utf8"), saved); release();
    // And while Ollama is only being asked once more, with nothing to load.
    ollama.wait = null; ollama.models = [tested("act:9b"), tested("judge:latest")]; const ready = (await settings("settings:local", true) as any).ok; let came = () => {}; const asked = new Promise<void>((ok) => { came = ok; });
    ollama.onList = async () => { ollama.onList = null; came(); await new Promise<void>((go) => { release = go; }); return true; };
    const again = settings("settings:local-get", ready.key); await asked; g.electron.events.get("before-quit")({ preventDefault: () => {} }); release();
    assert.equal((await soon(again) as any).ok.state, "idle"); assert.equal(readFileSync(file(), "utf8"), saved); jobs().at(-1).leave();
  });
});
test("a refused address is added to the workspace of the job: the exact rule and the programs first, only then is the name looked up", async () => {
  const only = (...t: string[]) => ({ mode: "only" as const, only: t.map(readTarget) }), shop = only("shop.example:443"), what = "login.example:443", rule = readTarget(what), links = [{ id: "c", program: "claude", hash: "x" }, { id: "d", program: "codex", hash: "y" }];
  let looked: string[] = [], ip = "93.184.215.14"; const find = async (h: string) => { looked.push(h); return ip ? [{ address: ip, family: 4 }] : []; }, first = async () => { await until(() => dialogs.length > 0); return dialogs[0]; };
  // One program was allowed exactly this list, the other one the whole web before.
  const others = [{ id: "c", agreed: "x", reach: shop }, { id: "d", agreed: "x", reach: { mode: "internet", only: [] } }];
  plant({ links }, { browser: shop, others }); let s = await launch(); s.loadSettings(); s.open(); touch(true); let start = s.spaceOf("a")!; const now = () => onDisk().spaces[0].browser;
  assert.deepEqual(s.offers(start, [what, "shop.example:443", "10.1.2.3:443", "*.example:443", "intranet:80"]), [{ what, added: false }]);
  let done = s.addRefused(start, what, null, find); let q = await first(); assert.equal(q.message, "Add login.example:443 to “Accounting”?"); assert.match(q.detail, /reach login\.example on port 443\. This counts from the next job on/); assert.match(q.detail, /advertising or tracking/);
  assert.match(q.detail, /could reach it too: “Codex”\. You allowed them as much before/); assert.match(q.detail, /asks for your approval first: “Claude Code”\./); assert.deepEqual(looked, [], "nobody hears of the name before the person agreed");
  q.press(1); await soon(done); assert.deepEqual([now(), looked], [shop, []]);
  dialogs.length = 0; done = s.addRefused(start, what, null, find); (await first()).press(0); await soon(done); assert.deepEqual(now(), { mode: "only", only: [...shop.only, rule] }); assert.deepEqual(looked, ["login.example"]); assert.equal(dialogs.length, 1);
  assert.equal(granted(s.spaceOf("a")!, "c", "x"), false); assert.equal(granted(s.spaceOf("a")!, "d", "x"), true); assert.deepEqual(start.browser, shop, "the running job keeps what it began with");
  assert.deepEqual(s.offers(start, [what]), [{ what, added: true }]); await soon(s.addRefused(start, what, null, find)); assert.equal(now().only.length, 2);
  // Internal by now, or not to be found: nothing is added.
  for (const [to, why] of [["10.1.2.3", /does not lead only to public addresses/], ["", /could not be found/]] as const) { ip = to; dialogs.length = 0; const no = assert.rejects(s.addRefused(start, "other.example:80", null, find), why); (await first()).press(0); await soon(no); assert.equal(now().only.length, 2); }
  for (const bad of ["*.example:443", "192.168.1.1:80", "shop.example:443", "x.example"]) await assert.rejects(s.addRefused(start, bad, null, find), /only be entered in the settings/); ip = "93.184.215.14";
  // What changed while the question was open: a wider list is kept, a program that came along is named, another network or a deleted workspace gets nothing.
  dialogs.length = 0; done = s.addRefused(start, "third.example:443", null, find); q = await first(); await s.call("space-update", "a", { other: "c", on: false }); q.press(0); await until(() => dialogs.length === 2); assert.doesNotMatch(dialogs[1].detail, /Claude Code/); dialogs[1].press(0); await soon(done); assert.equal(now().only.length, 3);
  // The settings show an older list and change it meanwhile or afterwards: neither change takes the other one back.
  const seen = now().only, last = readTarget("late.example:443"); dialogs.length = 0; done = s.addRefused(start, "late.example:443", null, find); q = await first(); await s.call("space-update", "a", { targets: seen.slice(1), seen }); q.press(0); await until(() => dialogs.length === 2 || now().only.length === 3); dialogs[1]?.press(0); await soon(done); assert.deepEqual(now().only, [...seen.slice(1), last]);
  await s.call("space-update", "a", { targets: seen, seen: seen.slice(1) }); assert.deepEqual(now().only, [...seen, last]); await s.call("space-update", "a", { targets: seen, seen: now().only });
  dialogs.length = 0; let no = assert.rejects(s.addRefused(start, "fourth.example:443", null, find), /no longer set to Only these/); q = await first(); await s.call("space-update", "a", { network: "internet" }); q.press(0); await soon(no); assert.equal(now().only.length, 3); assert.deepEqual(s.offers(start, [what]), []);
  dialogs.length = 0; await s.call("space-update", "a", { network: "only" }); no = assert.rejects(s.addRefused(start, "fourth.example:443", null, find), /was deleted/); q = await first(); const gone = s.call("space-remove", "a"); await until(() => dialogs.length === 2); dialogs[1].press(0); await soon(gone); q.press(0); await soon(no); assert.deepEqual(s.offers(start, [what]), []);
  // Where everything is allowed, the warning comes as well. A full list says so.
  plant({}, { browser: shop, mode: "all" }); s = await launch(); s.loadSettings(); s.open(); touch(true); start = s.spaceOf("a")!; done = s.addRefused(start, what, null, find); (await first()).press(0); await until(() => dialogs.length === 2); assert.match(dialogs[1].message, /Allow everything in “Accounting”/); assert.match(dialogs[1].detail, /only the 2 targets/); dialogs[1].press(1); await soon(done); assert.equal(now().only.length, 1);
  // The programs change and change back while the question is open: it is asked again, and so is the name server.
  plant({ links }, { browser: shop, others: [others[0]] }); s = await launch(); s.loadSettings(); s.open(); touch(true); start = s.spaceOf("a")!; ip = "93.184.215.14"; let turns = 0, go = () => {};
  no = assert.rejects(s.addRefused(start, what, null, async (h) => { if (++turns === 1) await new Promise<void>((ok) => { go = ok; }); return find(h); }), /does not lead only/); (await first()).press(0); await until(() => turns === 1);
  await s.call("space-update", "a", { other: "c", on: false }); go(); await until(() => dialogs.length === 2); const back = JSON.parse(JSON.stringify(others[0])); await s.call("space-update", "a", { other: "c", on: true }); await s.allowIn("a", { name: "Claude Code", id: "c" }, back.agreed, back.reach); ip = "10.1.2.3"; dialogs[1].press(0); await soon(no); assert.equal(turns, 2); assert.equal(now().only.length, 1);
  plant({}, { browser: shop, mode: "all" }); s = await launch(); s.loadSettings(); s.open(); touch(true); start = s.spaceOf("a")!; ip = "93.184.215.14";
  // It leads elsewhere by the time the last question is answered.
  dialogs.length = 0; no = assert.rejects(s.addRefused(start, what, null, find), /does not lead only/); (await first()).press(0); await until(() => dialogs.length === 2); ip = "10.1.2.3"; dialogs[1].press(0); await soon(no); assert.equal(now().only.length, 1); ip = "93.184.215.14";
  plant({}, { browser: only(...Array.from({ length: 200 }, (_, n) => `h${n}.example`)) }); s = await launch(); s.loadSettings(); s.open(); await assert.rejects(s.addRefused(s.spaceOf("a")!, what, null, find), /at most 200/); assert.equal(now().only.length, 200);
  // Default has its list with the machines, and its own programs.
  plant({ browser: shop, clients: [{ name: "Tester", agreed: "x", reach: shop }] }); s = await launch(); s.loadSettings(); s.open(); done = s.addRefused(s.spaceOf("")!, what, null, find); q = await first(); assert.match(q.message, /to “Default”\?/); assert.match(q.detail, /asks for your approval first: “Tester”/); q.press(0); await soon(done);
  assert.deepEqual(onDisk().browser.only, [...shop.only, rule]); assert.deepEqual(now(), whole.browser); await s.call("browser", { targets: [], seen: shop.only }); assert.deepEqual(onDisk().browser.only, [rule]); assert.equal(s.isAllowed({ name: "Tester", id: "" }, "x"), false);
});
test("a running job in Default gets no login that was added or released after its start, and loses a removed one at once", async (t) => {
  const login = { id: "1", name: "Old", sites: ["https://old.example"], source: "1password", ref: "abc" }; plant({ logins: [login] }); touch(true);
  const s = await launch(); t.after(s.lock); s.loadSettings(); s.open(); const job = s.extra(), names = (e = job) => e.logins!().map((l) => l.name), free = (e = job) => e.release!(e.logins!()[0], AbortSignal.timeout(5000));
  await s.call("login", { source: "1password", name: "New", sites: ["https://new.example"], ref: "abc" }); assert.deepEqual(names(), ["Old"]); assert.deepEqual(names(s.extra()), ["Old", "New"]);
  await s.call("release", "1", true); assert.equal(await free(), false); const next = s.extra(), still = (e = next) => e.released!(e.logins!()[0]); assert.equal(await free(next), true); assert.deepEqual([still(), still(job)], [true, false]);
  await s.call("release", "1", false); assert.equal(await free(next), false); assert.equal(still(), false);
  // Given again, it counts from the next job on, also in a workspace.
  await s.call("release", "1", true); assert.equal(await free(next), false); assert.equal(await free(s.extra()), true);
  await s.call("space-update", "a", { login: "1", use: "alone" }); const there = s.extra("a"); assert.equal(await free(there), true); assert.equal(still(there), true);
  for (const use of ["ask", "alone"]) { await s.call("space-update", "a", { login: "1", use }); assert.equal(await free(there), false); assert.equal(still(there), false); }
  // Taken back while the sensor still waits: it stays taken back.
  await s.call("release", "1", false); touch(null); const seen = readFileSync(at("asked"), "utf8").length, late = s.call("release", "1", true); await until(() => readFileSync(at("asked"), "utf8").length > seen);
  await s.call("release", "1", false); touch(true); await late; assert.deepEqual(onDisk().released, []);
  await s.call("logout", "1"); assert.deepEqual([names(), names(next)], [[], ["New"]]);
});
test("a website taken off the list is gone for a running job at once, also if it comes back; one that is added counts from the next job on", async (t) => {
  for (const id of ["a", ""]) {
    plant({ base: { instructions: "", stay: false, remember: false, hide: true, newSites: true, receivers: ["https://shop.example", "https://b.example"] } }, { newSites: true, receivers: ["https://shop.example", "https://b.example"] }); touch(true);
    const s = await launch(); t.after(s.lock); s.loadSettings(); s.open(); const job = s.extra(id), set = (x: object) => s.call("space-update", id, x), known = (e = job) => e.receivers!.known();
    assert.deepEqual(known(), ["https://shop.example", "https://b.example"]); await set({ receivers: ["b.example", "new.example"] }); assert.deepEqual(known(), ["https://b.example"]); assert.deepEqual(known(s.extra(id)), ["https://b.example", "https://new.example"]);
    await set({ receivers: ["shop.example", "b.example"] }); assert.deepEqual(known(), ["https://b.example"]); assert.deepEqual(known(s.extra(id)), ["https://shop.example", "https://b.example"]);
    await set({ newSites: false }); assert.equal(s.extra(id).receivers, undefined); assert.deepEqual(known(), ["https://b.example"]);
  }
});
test("an open dialog holds up no other change; what changed meanwhile is asked again, and the newest choice counts", async () => {
  plant({ mode: "all", base: { instructions: "", stay: false, remember: false } }); const s = await launch(); s.loadSettings(); s.open(); touch(true);
  const wide = s.call("browser", { network: "all" }); await until(() => dialogs.length === 1); assert.match(dialogs[0].detail, /It is reset after each job/);
  await soon(s.call("words", ["falcon"])); assert.deepEqual(onDisk().words, ["falcon"]); await soon(s.call("space-update", "", { stay: true }));
  dialogs[0].press(0); await until(() => dialogs.length === 2); assert.equal(onDisk().browser.mode, "internet"); assert.match(dialogs[1].detail, /Sign-ins from earlier jobs are kept/);
  dialogs[1].press(0); await soon(wide); assert.equal(onDisk().browser.mode, "all"); assert.deepEqual(onDisk().words, ["falcon"]);
  // Said no: nothing changes. Deleting a workspace waits alone, too.
  const all = s.call("space-update", "a", { mode: "all" }); await until(() => dialogs.length === 3); dialogs[2].press(1); await soon(all); assert.equal(onDisk().spaces[0].mode, "usual");
  const gone = s.call("space-remove", "a"); await until(() => dialogs.length === 4); await soon(s.call("words", [])); assert.equal(onDisk().spaces.length, 1);
  dialogs[3].press(0); await soon(gone); assert.deepEqual(onDisk().spaces, []); assert.ok(!existsSync(session("a")));
  // Switched off while the sensor still waits: it stays off.
  await s.call("space-update", "", { stay: false }); touch(null); const seen = readFileSync(at("asked"), "utf8").length, on = s.call("space-update", "", { stay: true }); await until(() => readFileSync(at("asked"), "utf8").length > seen);
  await soon(s.call("space-update", "", { stay: false })); touch(true); await soon(on); assert.equal(onDisk().base.stay, false);
});
test("everything allowed for a program: taken back, removed or let in anew while the person is asked, it does not come back", async () => {
  const web = { mode: "internet" as const, only: [] }, who = { name: "Tester", id: "" }; plant({ clients: [{ name: "Tester", agreed: "x", reach: web }, { name: "Other", agreed: "x", reach: web }] }); const s = await launch(); s.loadSettings(); s.open();
  const all = (on: boolean) => s.call("client-all", "Tester", on), may = () => s.mayAll(who, "x");
  await late(() => all(true), () => all(false)); assert.equal(may(), false);
  await late(() => all(true), () => s.call("client-all", "Other", false)); assert.equal(may(), true, "the choice for another program changes nothing"); await all(false);
  await late(() => assert.rejects(all(true), /changed meanwhile/), async () => { await s.call("client", "Tester"); await s.allowClient(who, "x", web); }); assert.equal(may(), false);
  await late(() => assert.rejects(all(true), /no such program/), () => s.call("client", "Tester")); assert.deepEqual(onDisk().clients.map((c: any) => c.name), ["Other"]);
});
test("the settings window shows what changed elsewhere: a connected program, kept sign-ins, a model that is gone", async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM!, args: ["--use-mock-keychain"] });
  try {
    const page = await browser.newPage(); page.setDefaultTimeout(5000);
    await page.addInitScript((w) => {
      const role = { provider: "local", model: "one" }, s = (window as any).state = { op: false, logins: [], mode: "usual", panel: true, words: [], prices: [], clients: [], base: { instructions: "", stay: false, remember: false, newSites: false, receivers: [], kept: false }, spaces: [{ ...w, logins: {}, kept: false, others: [] as object[], models: { acts: role, checks: role } }], token: false, mcp: "", providers: [{ id: "local", name: "Local", style: "chat", url: "http://127.0.0.1:9/v1", models: ["one", "two"] }], acts: role, checks: role, styles: { chat: "Chat" }, warnings: [], notice: "", keys: [] };
      const ok = async () => ({ ok: structuredClone(s) }), list = (state: string) => ({ ok: [{ id: "claude", name: "Claude Code", state }] }), quiet = () => {};
      (window as any).settings = new Proxy({ programs: async () => list("none"), connect: async (_: string, on: boolean) => { s.spaces[0].others = on ? [{ id: "l", name: "Claude Code", on: false }] : []; return list(on ? "connected" : "none"); },
        role: async () => { s.providers[0].models = ["one"]; return { error: "This model is not available any more." }; }, updates: async () => ({ ok: { phase: "off", text: "", current: "0", auto: true } }), machines: () => new Promise(quiet), onUpdates: quiet, onMachines: quiet, onTab: quiet } as any, { get: (t, k) => t[k] ?? ok });
    }, whole);
    await page.goto(pathToFileURL(resolve("src/app/settings.html")).href); const card = page.locator(".space").nth(1), tab = (t: string) => page.click(`[data-tab=${t}]`);
    await card.waitFor({ state: "attached" }); assert.equal(await card.locator(".others select").count(), 0);
    await tab("programs"); await page.click("[data-program=claude] button"); await page.getByText("Disconnect", { exact: true }).waitFor(); assert.equal(await card.locator(".others select").count(), 1);
    await page.getByText("Disconnect", { exact: true }).click(); await page.getByText("Not connected", { exact: true }).waitFor(); assert.equal(await card.locator(".others select").count(), 0);
    await page.evaluate(() => { (window as any).state.spaces[0].kept = (window as any).state.base.kept = true; }); await tab("spaces"); await card.locator("summary").click(); await card.locator("[name=forget]").waitFor({ state: "visible" });
    assert.match((await page.locator(".space").first().locator("small.stay").textContent())!, /Older sign-ins are still on this Mac/);      // switched off, but something was left
    // Chosen from a list that is no longer true: the reason is told, and the list is the new one.
    const choose = async (box: ReturnType<typeof page.locator>, list: string, notice: string) => { await box.click(); await page.locator(`${list} [role=option]`, { hasText: "two" }).click(); await page.locator(notice, { hasText: "not available any more" }).waitFor(); await box.click(); const n = await page.locator(`${list} [role=option]`).count(); await page.keyboard.press("Escape"); return n; };
    const own = card.locator(".acts"), id = `#${await own.getAttribute("id")}-list`; assert.equal(await choose(own, id, "#space-notice"), 1);
    await page.evaluate(() => { (window as any).state.providers[0].models = ["one", "two"]; }); await tab("programs"); await tab("spaces"); await tab("models"); assert.equal(await choose(page.locator("#acts"), "#acts-list", "#notice"), 1);
    await page.evaluate(() => { (window as any).state.spaces[0].models.acts = null; }); await tab("spaces"); await card.getByText("Choose its models again").waitFor(); assert.match((await card.locator(".models-about").textContent())!, /No job starts here/);
  } finally { await browser.close(); }
});
process.on("exit", () => rmSync(files, { recursive: true, force: true }));

test("a provider of one's own and the models chosen from it are there after every start, whatever its list says", async (t) => {
  plant({}, {}); rmSync(file()); let list: any = { data: [{ id: "big" }, { id: "small" }] }, status = 200; const real = globalThis.fetch; t.after(() => { globalThis.fetch = real; });
  globalThis.fetch = (async (u: any) => { if (!String(u).startsWith("https://gate.example/")) throw new Error("offline"); return new Response(JSON.stringify(list), { status }); }) as typeof fetch;
  const big = { provider: "mine", model: "big" }, small = { provider: "mine", model: "small" }, saved = () => { const x = JSON.parse(readFileSync(file(), "utf8")).settings; return [x.acts, x.checks]; };
  let s = await launch(); s.loadSettings(); s.open(); await s.call("save", { id: "mine", name: "Mine", style: "chat", url: "https://gate.example/v1", models: ["big", "small"] }, "k-12345678");
  await s.chooseRole("acts", big); await s.chooseRole("checks", small); assert.deepEqual(saved(), [big, small]);
  const typed = (m: string, of: string[]) => ({ id: m, architecture: { output_modalities: of }, supported_parameters: ["structured_outputs"] });
  for (const [what, l, st] of [["same", list, 200], ["others only", { data: [{ id: "new" }] }, 200], ["empty", { data: [] }, 200], ["an error", {}, 500], ["no list", { hi: 1 }, 200], ["both text and decisions", { data: [typed("big", ["text", "decisions"]), typed("small", ["text"])] }, 200], ["decides only", { data: [typed("big", ["decisions"])] }, 200], ["same again", { data: [{ id: "big" }, { id: "small" }] }, 200]] as const) {
    list = l; status = st; s = await launch(); const said = s.loadSettings(); s.open(); await s.call("look"); assert.equal(said, "", what); assert.deepEqual(saved(), [big, small], what);
    s = await launch(); s.loadSettings(); const r = await s.rolesForJob().catch((e: Error) => assert.fail(`${what}: ${e.message} ${readFileSync(file(), "utf8").slice(0, 900)}`)); assert.deepEqual([r.acts.model, r.checks.model], ["big", "small"], what);
  }
  // The same model also checks, and its provider says for once that it only decides.
  await s.chooseRole("checks", big); list = { data: [typed("big", ["decisions"])] }; s = await launch(); s.loadSettings(); s.open(); await s.call("look"); assert.deepEqual(saved(), [big, big]); list = { data: [{ id: "big" }, { id: "small" }] }; await s.call("look"); await s.chooseRole("checks", small);
  // Its key is gone, and something else is saved: the choice waits for the key.
  const x = JSON.parse(readFileSync(file(), "utf8")); delete x.keys.mine; writeFileSync(file(), JSON.stringify(x)); s = await launch(); s.loadSettings(); s.open(); await assert.rejects(s.rolesForJob(), /Mine has no API key yet/);
  await s.call("save", { id: "other", name: "Other", style: "chat", url: "https://other.example/v1", models: ["claude-haiku-5-5"] }, "k-87654321"); assert.deepEqual(saved(), [big, small]);
});
test("the prices in a provider's list are kept with it, also when the provider is saved again, and go when the list has none", async (t) => {
  plant({}, {}); rmSync(file()); const real = globalThis.fetch; t.after(() => { globalThis.fetch = real; });
  const model = (pricing?: object) => ({ data: [{ id: "a/one", architecture: { output_modalities: ["text"] }, supported_parameters: ["structured_outputs"], pricing }] });
  let list = model({ prompt: "0.000001", completion: "0.000005" }); globalThis.fetch = (async (u: any) => { if (!String(u).startsWith("https://openrouter.ai/")) throw new Error("offline"); return new Response(JSON.stringify(list)); }) as typeof fetch;
  const prices = () => JSON.parse(readFileSync(file(), "utf8")).settings.providers.find((p: any) => p.id === "mine").prices, mine = { id: "mine", name: "Mine", style: "chat", url: "https://openrouter.ai/api/v1" };
  const s = await launch(); s.loadSettings(); s.open(); await s.call("save", { ...mine, models: ["a/one"] }, "k-12345678"); await s.call("look");
  assert.deepEqual(prices(), { "a/one": [1, 5] });
  await s.call("save", { ...mine, name: "Still mine", models: [] }, ""); assert.deepEqual(prices(), { "a/one": [1, 5] });
  await s.call("save", { ...mine, models: ["a/one"] }, ""); assert.deepEqual(prices(), { "a/one": [1, 5] });
  list = model(); await s.call("look"); assert.equal(prices(), undefined);
});
test("one provider that cannot be read takes neither the others with it nor the models chosen from them", () => {
  const good = { id: "p", name: "P", style: "chat", url: "https://p.example", models: ["m"] }, m = { provider: "p", model: "m" };
  for (const bad of [{ ...good, id: "q", style: "later" }, 7, { ...good, name: "Twice" }]) { const r = readSaved(JSON.stringify({ settings: { providers: [good, bad], acts: m, checks: m }, keys: {}, more: {} })); assert.deepEqual([r.settings.providers.map((p) => p.name), r.settings.acts, r.settings.checks], [["P"], m, m]); assert.ok(r.lost.includes("the providers and the chosen models")); }
});
/** An Ollama that loads at once, or when `wait` says so. `lists` counts the looks at its list since the last download; `onList` can delay one or take it away. */
function playOllama() {
  const o = { url: "", models: [] as any[], pulls: [] as string[], calls: 0, lists: 0, there: true, newer: false, wait: null as Promise<void> | null, onList: null as ((n: number) => Promise<boolean> | boolean) | null, close: () => {} };
  const server = createServer(async (q, r) => {
    r.setHeader("connection", "close"); let raw = ""; for await (const c of q) raw += c;
    if (q.url === "/api/tags" && o.there) { o.calls++; if (o.onList && !(await o.onList(++o.lists))) { r.writeHead(500); return r.end(); } return r.end(JSON.stringify({ models: o.models })); }
    if (q.url !== "/api/pull") { r.writeHead(404); return r.end(); }
    const { model } = JSON.parse(raw); o.calls++; o.pulls.push(model); o.lists = 0; r.write(`${JSON.stringify({ status: "pulling a", digest: "a", total: 1, completed: 1 })}\n`); if (o.wait) await o.wait; if (r.destroyed) return;
    o.models.push(tested(model, o.newer ? "sha-newer" : `sha-${model}`)); r.end(`${JSON.stringify({ status: "success" })}\n`);
  });
  o.close = () => { server.closeAllConnections(); server.close(); };
  return Object.assign(o, { start: () => new Promise<void>((ok) => server.listen(0, "127.0.0.1", () => { o.url = `http://127.0.0.1:${(server.address() as any).port}`; ok(); })) });
}
const tested = (name: string, digest = `sha-${name}`) => ({ name, digest, capabilities: [name === "judge:latest" ? "decision" : "completion"] });
const PAIR = { acts: { model: "act:9b", digest: "sha-act:9b", bytes: 2 }, checks: { model: "judge:latest", digest: "sha-judge:latest", bytes: 1 }, takes: 1, from: 1 };
test("local models: nothing is loaded or set before the person says so, and only what was tested is set", async (t) => {
  const o = playOllama(); await o.start(); o.there = false;
  process.env.HANGARDIVE_OLLAMA = o.url; t.after(() => { delete process.env.HANGARDIVE_OLLAMA; PAIRS.length = 0; o.close(); });
  plant(); const s = await launch(); s.loadSettings(); s.open(); const look = () => s.call("local", true) as Promise<any>, press = (key: string) => s.call("local-get", key) as Promise<any>;
  const chosen = () => { const x = JSON.parse(readFileSync(file(), "utf8")).settings; return [x.acts, x.checks]; }, start = readFileSync(file(), "utf8"), untouched = () => assert.equal(readFileSync(file(), "utf8"), start);
  // Without a tested pair the app says so, asks nobody and offers no other look: it would say the same.
  let v = await look(); assert.deepEqual([v.state, v.button], ["no", ""]); assert.match(v.text, /suggests none/); assert.equal(o.calls, 0);
  PAIRS.push(PAIR);
  v = await look(); assert.deepEqual([v.state, v.button], ["ollama", "Get Ollama"]); assert.equal((await press("x")).state, "ollama");
  o.there = true; v = await look(); assert.deepEqual([v.state, v.button], ["offer", "Download and Use"]); assert.match(v.text, /act:9b.*judge:latest.*Download: 1 GB.*Jobs that are still waiting.*sent again/s); untouched();
  // What is not on the screen any more is not loaded: the new offer is shown instead.
  assert.deepEqual([(await press("another offer")).state, o.pulls], ["offer", []]);
  o.models = [tested("act:9b", "sha-mine")]; const then = await press(v.key); assert.equal(then.state, "offer"); assert.match(then.text, /changed since you looked.*replaces your version of act:9b/s); assert.deepEqual(o.pulls, []); untouched();
  o.models = [];
  // A version that was not tested is not set.
  o.newer = true; v = await press((await look()).key); assert.equal(v.state, "failed"); assert.match(v.text, /another version of act:9b/); untouched();
  // Stop: nothing more is loaded, nothing is set. A second press meanwhile gets what goes on, so Stop stays.
  o.models = []; o.pulls = []; o.newer = false; let release = () => {}; const hold = () => { o.wait = new Promise((ok) => { release = ok; }); };
  hold(); let run = press((v = await look()).key); await until(() => o.pulls.length);
  assert.deepEqual([(await press(v.key)).button, (await look()).state, o.pulls], ["Stop", "busy", ["act:9b"]]);
  await s.call("local-stop"); assert.equal((await run).state, "idle"); assert.deepEqual(o.pulls, ["act:9b"]); untouched(); release(); o.wait = null;
  // Stop is there from the press on, also while Ollama is asked once more: nothing is set.
  let came = () => {}; const holdList = () => new Promise<void>((ok) => { came = ok; o.onList = async () => { o.onList = null; came(); await new Promise<void>((go) => { release = go; }); return true; }; });
  o.models = [tested("act:9b"), tested("judge:latest")]; v = await look(); assert.equal(v.button, "Use These");
  let held = holdList(); run = press(v.key); await held; assert.deepEqual([(await look()).button, (await press(v.key)).button], ["Stop", "Stop"]);
  await s.call("local-stop"); release(); assert.equal((await run).state, "idle"); untouched();
  // 4: while a download runs, the look for models that comes by itself waits, also one that was on its way before.
  o.models = []; o.pulls = []; v = await look(); held = holdList(); const seen = s.call("look"); await held; let finishList = release;
  hold(); run = press(v.key); await until(() => o.pulls.length); finishList(); await seen; untouched(); await s.call("look"); untouched();
  await s.call("local-stop"); await run; release(); o.wait = null;
  o.models = []; o.pulls = []; v = await look(); held = holdList(); const late = s.call("look"); await held; finishList = release;
  hold(); run = press(v.key); await until(() => o.pulls.length); await s.call("local-stop"); await run; release(); o.wait = null; finishList(); await late; untouched();
  // Stop while the list is looked at, after the download: still nothing is written, not the provider either.
  o.models = []; let ask = () => {}; const asked = new Promise<void>((ok) => { ask = ok; });
  o.onList = async (n) => { if (n !== 2 || !o.pulls.length) return true; ask(); await new Promise<void>((ok) => { release = ok; }); return true; };
  o.pulls = []; run = press((await look()).key); await asked; await s.call("local-stop"); release(); assert.equal((await run).state, "idle"); untouched();
  // The list cannot be read at the end: that is a failure, and nothing is written.
  o.models = []; o.pulls = []; o.onList = (n) => !o.pulls.length || n !== 2;
  v = await press((await look()).key); assert.equal(v.state, "failed"); untouched(); o.onList = null;
  // What the person chooses meanwhile stays.
  o.models = []; o.pulls = []; hold(); run = press((await look()).key); await until(() => o.pulls.length); await s.call("role", "acts", two, ""); release(); v = await run; o.wait = null; assert.equal(v.state, "done"); assert.match(v.text, /choose them above/); assert.deepEqual(chosen(), [two, one]);
  // Both are there now: nothing to load, and both are set.
  o.pulls = []; v = await look(); assert.deepEqual([v.state, v.button], ["offer", "Use These"]); v = await press(v.key); assert.equal(v.state, "done"); assert.deepEqual(o.pulls, []);
  assert.deepEqual(chosen(), [{ provider: "ollama", model: "act:9b" }, { provider: "ollama", model: "judge:latest" }]);
  const p = JSON.parse(readFileSync(file(), "utf8")).settings.providers.find((x: any) => x.id === "ollama"); assert.deepEqual([p.style, p.url, p.decides], ["ollama", `${o.url}/v1`, ["judge:latest"]]);
});
test("local models: exactly the tested names are set, and only an Ollama at this very address is used again", async (t) => {
  const o = playOllama(); await o.start(); o.models = [tested("act:9b-20260101"), tested("act:9b")];
  process.env.HANGARDIVE_OLLAMA = o.url; PAIRS.push(PAIR); t.after(() => { delete process.env.HANGARDIVE_OLLAMA; PAIRS.length = 0; o.close(); });
  const port = new URL(o.url).port, at = (id: string, style: string, host: string) => ({ id, name: id, style, url: `http://${host}:${port}/v1`, models: ["old:1b"] });
  // A chat provider at the same address and two Ollamas that may be other servers, with other versions under the same names: localhost can be [::1].
  const others = [at("mine", "chat", "127.0.0.1"), at("ollama", "ollama", "[::1]"), at("named", "ollama", "localhost")];
  plant(); const saved = JSON.parse(readFileSync(file(), "utf8")); saved.settings.providers.push(...others, at("near", "ollama", "127.0.0.1")); writeFileSync(file(), JSON.stringify(saved));
  const s = await launch(); assert.equal(s.loadSettings(), ""); s.open(); const settings = () => JSON.parse(readFileSync(file(), "utf8")).settings, of = (id: string) => settings().providers.find((p: any) => p.id === id);
  let release = () => {}; o.wait = new Promise((ok) => { release = ok; });
  // A look that asks before the download and is answered after Stop changes nothing.
  let answer = () => {}, waiting = 0, holding = true; const answered = new Promise<void>((ok) => { answer = ok; }), start = readFileSync(file(), "utf8");
  o.onList = async () => { if (holding) { waiting++; await answered; } return true; };
  const late = s.call("look"); await until(() => waiting === 3); holding = false;
  const stopped = s.call("local-get", ((await s.call("local", true)) as any).key); await until(() => o.pulls.length); await s.call("local-stop"); await stopped; release(); answer(); await late;
  assert.equal(readFileSync(file(), "utf8"), start); o.onList = null; o.pulls = []; o.models = [tested("act:9b-20260101"), tested("act:9b")]; o.wait = new Promise((ok) => { release = ok; });
  const run = s.call("local-get", ((await s.call("local", true)) as any).key); await until(() => o.pulls.length);
  await s.call("look"); assert.deepEqual(of("near").models, ["old:1b"]);      // the known one waits for the end of the download
  release(); assert.equal((await run as any).state, "done");
  assert.deepEqual([settings().acts, settings().checks], [{ provider: "near", model: "act:9b" }, { provider: "near", model: "judge:latest" }]);
  assert.deepEqual(["mine", "ollama", "named"].map((id) => of(id).models), [["old:1b"], ["old:1b"], ["old:1b"]]);
});
test("the settings window: the button first looks, and loads only the offer on the screen when pressed again", async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM!, args: ["--use-mock-keychain"] });
  try {
    const page = await browser.newPage(), errors: string[] = []; page.setDefaultTimeout(5000); page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => {
      const s = { op: false, logins: [], mode: "usual", panel: true, words: [], calls: 100, money: null, prices: [], clients: [], base: { instructions: "", stay: false, remember: false, newSites: false, receivers: [], kept: false }, spaces: [], token: false, mcp: "", providers: [], acts: null, checks: null, styles: {}, warnings: [], notice: "", keys: [] };
      const ok = async () => ({ ok: structuredClone(s) }), quiet = () => {}, said: unknown[][] = (window as any).said = [], idle = { state: "idle", text: "No key needed.", button: "Set Up" };
      const offer = { state: "offer", text: "act:9b as Agent. Download: 1 GB.", button: "Download and Use", key: "exactly this" };
      (window as any).settings = new Proxy({ programs: async () => ({ ok: [] }), updates: async () => ({ ok: { phase: "off", text: "", current: "0", auto: true } }), voice: async () => ({ ok: { kind: "", local: "", models: [], words: [], note: "", apple: { os: false, languages: [] }, providers: [], to: "", model: "", lang: "" } }), machines: () => new Promise(quiet), computers: () => new Promise(quiet), onUpdates: quiet, onMachines: quiet, onTab: quiet, onLocal: (f: unknown) => { (window as any).hear = f; },
        local: async (look: boolean) => { said.push(["local", look]); return { ok: look ? offer : idle }; }, localGet: (key: string) => { said.push(["get", key]); return new Promise(quiet); }, localStop: async () => { said.push(["stop"]); return { ok: idle }; } } as any, { get: (t, k) => t[k] ?? ok });
    });
    await page.goto(pathToFileURL(resolve("src/app/settings.html")).href); const go = page.locator("#local-go"), said = () => page.evaluate(() => (window as any).said);
    await page.getByText("No key needed.").waitFor(); assert.deepEqual(await said(), [["local", false]]);
    await go.click(); await page.getByText("act:9b as Agent. Download: 1 GB.").waitFor(); assert.equal(await go.textContent(), "Download and Use"); assert.deepEqual(await said(), [["local", false], ["local", true]]);
    await go.click(); await page.waitForFunction(() => (window as any).said.length === 3); assert.deepEqual((await said())[2], ["get", "exactly this"]);
    await page.evaluate(() => (window as any).hear({ state: "busy", text: "Loading.", button: "Stop", done: 0.42 })); await page.getByText("42 %").waitFor(); assert.equal(await go.textContent(), "Stop"); assert.equal(await go.isEnabled(), true);
    await go.click(); await page.getByText("No key needed.").waitFor(); assert.deepEqual((await said())[3], ["stop"]); assert.equal(await page.locator("#local-busy").isVisible(), false);
    await page.evaluate(() => (window as any).hear({ state: "no", text: "None is suggested.", button: "" })); await page.getByText("None is suggested.").waitFor(); assert.equal(await go.isVisible(), false);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
