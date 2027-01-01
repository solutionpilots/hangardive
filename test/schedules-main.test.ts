// What only the app itself does for schedules: the look right before a job is made, the list of earlier jobs, the 24 hours and what is said before saving.
// Electron, the VM, the model and Touch ID are played.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { registerHooks } from "node:module";
import { setLanguage, txShow } from "../src/text/index.ts";
import { leftEnglish } from "./english.ts";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { duplexPair, type Duplex } from "node:stream";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { jobList, type Crypt } from "../src/app/history.ts";

const data = mkdtempSync(join(tmpdir(), "hd-")), at = (name: string) => join(data, name);
const until = async (f: () => unknown) => { for (let n = 0; n < 400; n++) { if (await f()) return; await new Promise((r) => setTimeout(r, 25)); } assert.fail(`did not happen: ${f}`); };
const facts = { label: "Pay invoice", role: "button", type: "", secret: false, disabled: false, page: "p", query: "", href: "", submits_to: "", form: [], dialog: "", near: "", same: "", choice: "" };

test("a schedule in the app: what holds it back, what is said first, the last look and the 24 hours", { skip: process.platform !== "darwin" }, async (t) => {
  // A model that pays the invoice of a page, or asks the person for help.
  let asksHelp = false;
  const server = createServer(async (q, r) => {
    if (q.method === "GET") { r.writeHead(404); return r.end(); }
    let raw = ""; for await (const c of q) raw += c; const b = JSON.parse(raw), judge = b.response_format.json_schema.name === "judgement";
    const out = judge ? { level: "important", covered: true, why: "Pays." } : asksHelp ? { step: "help", id: 0, text: "Sign in yourself.", note: "Sign in yourself." } : { step: "click", id: 1, text: "", note: "" };
    r.writeHead(200, { "content-type": "text/event-stream" }); r.end(`data: ${JSON.stringify({ model: "fake", choices: [{ index: 0, delta: { content: JSON.stringify(out) }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok)); t.after(() => { server.closeAllConnections(); server.close(); });
  const url = `http://127.0.0.1:${(server.address() as any).port}/v1`, acts = { provider: "local", model: "one" }, checks = { provider: "other", model: "two" };
  // Touch ID answers as soon as this file is written.
  writeFileSync(at("HangarDive"), `#!/bin/sh\necho "$1" >> "${at("asked")}"\nfor n in $(seq 200); do [ -s "${at("answer")}" ] && exit $(cat "${at("answer")}"); sleep 0.05; done\nexit 1\n`, { mode: 0o755 });

  const crypt: Crypt = { ready: async () => true, seal: async (s) => Buffer.from(s), open: async (b) => b.toString() };
  await jobList(data, crypt).save([{ id: "old", title: "Pay", status: "unclear", page: "", ask: null, help: "", notice: "", why: "", allowed: [], hosts: [], answer: "", client: "", added: [], mode: "usual", steps: [], space: "" } as any]);
  writeFileSync(at("jobs.unreadable-1"), "nonsense");                            // a part of the list cannot be read
  const key = (k: string) => ({ url, data: Buffer.from(k).toString("base64") });
  writeFileSync(at("settings.json"), JSON.stringify({ settings: { providers: [{ id: "local", name: "Local", style: "chat", url, models: ["one"] }, { id: "other", name: "Other", style: "chat", url, models: ["two"] }], acts, checks }, keys: { local: key("the-key"), other: key("other-key") }, more: { browser: { mode: "internet", only: [] }, logins: [], words: [], clients: [], token: "", mode: "usual", released: [], updates: true, offer: true, panel: true, base: { instructions: "", stay: false, remember: false }, spaces: [], links: [], opened: [] } }));

  const image = pathToFileURL(resolve("src/platform/image-mac.ts")).href + "?real";
  const handlers = new Map<string, any>(), events = new Map<string, any>(), power = new Map<string, any>(), dialogs: any[] = [], quiet = () => {}, g = globalThis as any;
  const anything: any = new Proxy(function () {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => "" : k === "then" || typeof k === "symbol" ? undefined : anything), apply: () => anything, construct: () => anything }), only = (own: object) => new Proxy(own as any, { get: (o, k) => o[k] ?? anything });
  // A key can be held back: the app is then in the middle of preparing a run.
  let seal = async (_: string) => {}, quits = 0, gate = (_: string) => false, queued = 0, onQueue = () => {}, onVm = () => {}, menu: any[] = []; const held: (() => void)[] = [];
  g.electron = { ...Object.fromEntries(["autoUpdater", "clipboard", "nativeImage", "net", "Notification", "powerSaveBlocker", "screen", "session", "Tray"].map((n) => [n, anything])),
    Menu: only({ buildFromTemplate: (x: any[]) => { if (x.some((i) => i.label === "Take Over")) menu = x; return anything; } }),
    powerMonitor: { on: (n: string, f: any) => power.set(n, f), getSystemIdleState: () => "active" },
    app: only({ getPath: () => data, getVersion: () => "0", isPackaged: false, requestSingleInstanceLock: () => true, whenReady: async () => {}, quit: () => { quits++; }, on: (n: string, f: any) => events.set(n, f) }), shell: {}, ipcMain: { handle: (n: string, f: any) => handlers.set(n, f) },
    safeStorage: { isAsyncEncryptionAvailable: async () => true, encryptStringAsync: async (s: string) => { await seal(s); return Buffer.from(s); }, decryptStringAsync: async (b: Buffer) => { if (gate(b.toString())) await new Promise<void>((r) => held.push(r)); return { result: b.toString() }; } },
    dialog: { showMessageBox: async (...a: any[]) => { dialogs.push(a.at(-1)); return { response: 1 }; }, showMessageBoxSync: () => 1 },
    BrowserWindow: class { webContents = { setWindowOpenHandler: quiet, on: quiet, once: quiet, send: (channel: string, x: any) => { if (channel === "queue") { queued = x.jobs.length; if (queued) onQueue(); } }, isDestroyed: () => false }; on = quiet; once = quiet; loadFile = quiet; show = quiet; focus = quiet; showInactive = quiet; isFocused = () => false; isVisible = () => true; isMinimized = () => false; hide = quiet; destroy = quiet; setAlwaysOnTop = quiet; setVisibleOnAllWorkspaces = quiet; setOpacity = quiet; setIgnoreMouseEvents = quiet; setBounds = quiet; getBounds = () => ({ x: 0, y: 0, width: 0, height: 0 }); constructor(o: any) { if (o?.title === "HangarDive needs you") g.panel = this; else g.electron.window = this; } } };
  const code = `const e = globalThis.electron; ${Object.keys(g.electron).map((n) => `export const ${n} = e.${n};`).join(" ")}`;
  const where = `export const placeFor = (root) => ({ root, bin: ${JSON.stringify(data)}, work: ${JSON.stringify(data)} }), scriptEnv = () => ({});`;
  const as = (source: string) => ({ url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true });
  registerHooks({ resolve: (name, context, next) => (name.endsWith("/place.ts") ? as(where) : name === "electron" ? as(code) : name.endsWith("/vm-mac.ts") ? as("export const startVm = () => globalThis.playedVm();")
    : name.endsWith("/image-mac.ts") ? as(`export * from ${JSON.stringify(image)}; export const imageState = () => "ready";`) : next(name, context)) });
  // The guest of the VM: one button to pay, and it says how often it was clicked.
  let clicks = 0;
  g.playedVm = () => {
    onVm(); const [host, guest] = duplexPair() as [Duplex, Duplex]; let secret: Buffer, run = "", gone = () => {}; guest.on("error", quiet); host.on("error", quiet);
    createInterface({ input: guest }).on("line", (l) => {
      const m = JSON.parse(l);
      if (!run) { secret = Buffer.from(m.key, "hex"); run = m.run; return; }
      const what = JSON.parse(m.body).do; if (what === "commit") clicks++;
      const plain: Record<string, object> = { view: { title: "", page: "p", query: "", doc: "d", text: "Invoice", elements: [{ id: 1, label: "Pay invoice", role: "button", type: "", href: "" }] }, screen: { jpeg: "AAAA", point: [0.5, 0.5] }, prepare: { nonce: "n", facts }, commit: {} };
      const body = JSON.stringify({ ok: true, ...plain[what] });
      guest.write(JSON.stringify({ run, seq: m.seq, body, mac: createHmac("sha256", secret).update(`guest|${run}|${m.seq}|${body}`).digest("hex") }) + "\n");
    });
    return { line: host, gone: new Promise<void>((r) => (gone = r)), end: () => { host.destroy(); gone(); } };
  };
  Object.assign(process.env, { HANGARDIVE_TEST_PAGE: "1", HANGARDIVE_TEST_FEED: "http://127.0.0.1:9/", HANGARDIVE_WORK: data });
  (process as any).getSystemVersion = () => "26.0";
  t.after(() => events.get("will-quit")?.());
  await import("../src/app/main.ts"); await until(() => handlers.has("schedule-save") && g.electron.window);
  const main = g.electron.window, from = (w: any, page: string) => (name: string, ...a: unknown[]) => handlers.get(name)({ sender: w.webContents, senderFrame: { url: pathToFileURL(resolve(page)).href } }, ...a), call = from(main, "src/app/window.html");
  await until(async () => (await call("past")).length === 1);

  await call("template-save", { id: "", name: "Weekly bill", text: "Pay the invoice of {provider}", place: "", acts, checks, want: "", columns: [] });
  const template = (await call("templates")).list.find((x: any) => x.name === "Weekly bill").id, entry = { id: "", template, values: { provider: "Acme" }, day: (new Date().getDay() + 6) % 7, time: "09:00" };
  const preview = await call("schedule-preview", entry);
  // Before saving: both models, what is not known of their price, and both limits.
  assert.match(preview.text, /Acts: one\. Checks: two\./); assert.match(preview.text, /No price is known for one and two/); assert.match(preview.text, /after 500 model calls/); assert.match(preview.text, /no limit in money/); assert.match(preview.text, /at your provider/);
  setLanguage("de"); try { assert.deepEqual(leftEnglish(txShow(preview.text)), []); } finally { setLanguage("en"); }
  await call("schedule-save", entry, preview.shown);
  const schedule = async () => (await call("schedules")).list[0], id = (await schedule()).id, job = () => call("state"), run = () => call("schedule-run", id);
  const over = () => until(async () => !(await schedule()).run), ends = async () => { await call("stop"); await until(async () => (await job()).status === "stopped"); await over(); };
  const asks = () => until(async () => !!(await schedule()).run && (await job())?.status === "waiting");

  // A part of the earlier jobs could not be read: one of them may be unclear. Nothing starts until the person has seen that.
  assert.equal((await call("schedules")).lost, true); await assert.rejects(run(), /could not be read/);
  await call("schedule-seen"); assert.equal((await call("schedules")).lost, false);
  // An unclear job of before the start: nothing starts by itself until the person has looked, and that they did is kept.
  await assert.rejects(run(), /unclear and not checked/);
  await call("queue-checked", "old");
  await until(async () => (await jobList(data, crypt).load()).jobs.find((j) => j.id === "old")!.checked === true);
  // How often the key of the second model is read until the job is there.
  let reads = 0, seen = 0; onQueue = () => { onQueue = quiet; gate = (k) => { if (k === "other-key") seen++; return false; }; }; onVm = () => { reads ||= seen; gate = () => false; };
  await run(); await asks(); assert.ok(reads > 0);

  // "Everything allowed" is not even asked about for a scheduled job.
  const running = await job(); assert.equal(running.noAll, true);
  await call("mode", "all", running.id); assert.equal(dialogs.length, 0); assert.equal((await job()).mode, "usual");
  await ends();

  // The 24 hours. Payment takes Touch ID, and only a yes that has come through it in time counts.
  const DAY = 24 * 3600000, clock = (ahead: number) => { g.ahead = ahead; }, sensor = () => (existsSync(at("asked")) ? readFileSync(at("asked"), "utf8").length : 0);
  /** A click on Yes shortly before the time is over, with Touch ID still open. */
  async function click(ahead: number) {
    await run(); await asks(); const ask = (await job()).ask; assert.equal(ask.heavy, true);
    rmSync(at("answer"), { force: true }); const asked = sensor(); clock(ahead + DAY - 5000); const yes = call("reply", ask.id, true, false); await until(() => sensor() > asked); return yes;
  }
  const touched = (yes: boolean) => writeFileSync(at("answer"), yes ? "0" : "1");
  const late = async () => { await until(async () => (await job()).status === "stopped"); assert.match((await job()).why, /24 hours/); await over(); };
  // Confirmed only after the time.
  let yes = click(0).then((x) => x); await until(() => sensor() > 0); await new Promise((r) => setTimeout(r, 100)); clock(DAY + 5000); touched(true); assert.equal(await yes, false); await late(); assert.equal(clicks, 0);
  // The dialog is cancelled: that is no answer, and the time goes on.
  const started = DAY + 5000, open = sensor(), no = click(started).then((x) => x); await until(() => sensor() > open); await new Promise((r) => setTimeout(r, 100)); touched(false); assert.equal(await no, false);
  clock(started + DAY + 5000); power.get("unlock-screen")(); await late();
  // Take Over from the menu bar, too late.
  await run(); await asks(); clock(3 * DAY + 60000); menu.find((i) => i.label === "Take Over").click(); await late(); assert.equal(clicks, 0);

  // The panel's button for help, too late: it does not take the job over.
  asksHelp = true; clock(3 * DAY + 120000); await run(); await asks(); await until(() => g.panel);
  const panel = from(g.panel, "src/app/panel.html"), help = await panel("panel:get"); assert.equal(help.kind, "help");
  panel("panel:drawn", help.id, 200); await new Promise((r) => setTimeout(r, 1200)); clock(4 * DAY + 180000); assert.equal(await panel("panel:answer", help.id, "yes"), true); await late(); asksHelp = false;

  /** Run Now, with the app held while it prepares the run that has lined up. */
  async function prepared(which: (k: string) => boolean = (k) => k === "the-key") {
    onQueue = () => { gate = which; onQueue = quiet; };
    await run(); await until(() => held.length);
  }
  const goOn = () => { gate = () => false; for (const free of held.splice(0)) free(); };
  const before = async () => (await job()).id;
  const nothing = async (last: string) => { await new Promise((r) => setTimeout(r, 300)); assert.equal((await job()).id, last, "no new job was made"); assert.equal(queued, 0); assert.equal((await schedule()).run, undefined); };
  let last = await before();

  // Paused meanwhile.
  await prepared(); await call("schedule-pause", id, true); goOn(); await nothing(last);
  await call("schedule-pause", id, false);
  // The Mac fell asleep meanwhile, however shortly.
  await prepared(); power.get("suspend")(); power.get("resume")(); goOn(); await nothing(last);
  assert.match((await schedule()).skipped.why, /asleep/);
  // The provider of the first model is removed while the key of the second one is read for the last time.
  let n = 0; await prepared((k) => k === "other-key" && ++n === reads);
  await call("settings"); const settings = from(g.electron.window, "src/app/settings.html"); assert.equal((await settings("settings:remove", "local")).error, undefined);
  goOn(); await nothing(last); assert.match((await schedule()).stopped, /model provider or its key changed/);

  // Quit while a new schedule is still being checked, with nothing else to wait for: the app stays until it is on disk, and also until all that is asked for meanwhile is.
  gate = () => false; const other = { provider: "other", model: "two" }; await call("template-save", { id: "", name: "Other bill", text: "Pay the other invoice", place: "", acts: other, checks: other, want: "", columns: [] });
  const next = { ...entry, template: (await call("templates")).list.find((x: any) => x.name === "Other bill").id, values: {} }, agreed = (await call("schedule-preview", next)).shown;
  const kept = () => JSON.parse(readFileSync(at("schedules"), "utf8")) as any[], quit = () => { let stays = false; events.get("before-quit")({ preventDefault: () => { stays = true; } }); return stays; }, soon = () => new Promise((r) => setTimeout(r, 100));
  await soon(); gate = (k) => k === "other-key"; const saved = call("schedule-save", next, agreed); await until(() => held.length);
  assert.equal(quit(), true, "it waits"); assert.equal(kept().length, 1);
  const sealing: { text: string; go: () => void }[] = [], one = async () => { await until(() => sealing.length); return sealing.pop()!; }; let refused = 0; seal = (text) => (text.startsWith('{"lines"') ? (refused++, Promise.reject(new Error("the disk is full"))) : new Promise((go) => { sealing.push({ text, go }); }));      // the lines about deleted jobs cannot be written at all, and that holds up nothing
  goOn(); const first = await one(); assert.match(first.text, /"agreed"/); const removed = call("remove", "old"), list = await one(); assert.match(list.text, /"jobs"|"status"/);
  first.go(); await saved; await soon(); assert.deepEqual([quits, kept().length], [0, 2], "the list of jobs is still being written");
  const paused = call("schedule-pause", id, true), last2 = await one(); list.go(); await removed; await soon(); assert.deepEqual([quits, kept()[0].paused], [0, false], "asked for while it waited");
  const let_go = performance.now(); last2.go(); await paused; await until(() => quits === 1); assert.ok(performance.now() - let_go < 1500, "it does not wait for what cannot be written"); assert.ok(refused > 0 && refused < 10, `tried ${refused} times`); assert.equal(kept()[0].paused, true); assert.equal(quit(), false, "now it goes");
});
