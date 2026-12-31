// What only the app itself does for schedules: the look right before a job is made, the list of earlier jobs and what is said before saving. Electron is played.
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { duplexPair, type Duplex } from "node:stream";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { jobList, type Crypt } from "../src/app/history.ts";

const data = mkdtempSync(join(tmpdir(), "hd-"));
const until = async (f: () => unknown) => { for (let n = 0; n < 200; n++) { if (await f()) return; await new Promise((r) => setTimeout(r, 25)); } assert.fail(`did not happen: ${f}`); };

test("a schedule in the app: an unclear job stops it until checked, the cost is said first, and the last look holds", { skip: process.platform !== "darwin" }, async (t) => {
  const crypt: Crypt = { ready: async () => true, seal: async (s) => Buffer.from(s), open: async (b) => b.toString() };
  await jobList(data, crypt).save([{ id: "old", title: "Pay", status: "unclear", page: "", ask: null, help: "", notice: "", why: "", allowed: [], hosts: [], answer: "", client: "", added: [], mode: "usual", steps: [], space: "" } as any]);
  const url = "http://127.0.0.1:9/v1", model = { provider: "local", model: "one" };
  writeFileSync(join(data, "settings.json"), JSON.stringify({ settings: { providers: [{ id: "local", name: "Local", style: "chat", url, models: ["one"] }], acts: model, checks: model }, keys: { local: { url, data: Buffer.from("the-key").toString("base64") } }, more: { browser: { mode: "internet", only: [] }, logins: [], words: [], clients: [], token: "", mode: "usual", released: [], updates: true, offer: true, panel: true, base: { instructions: "", stay: false, remember: false }, spaces: [], links: [], opened: [] } }));

  const image = pathToFileURL(resolve("src/platform/image-mac.ts")).href + "?real";
  const handlers = new Map<string, any>(), events = new Map<string, any>(), power = new Map<string, any>(), dialogs: any[] = [], quiet = () => {}, g = globalThis as any;
  const anything: any = new Proxy(function () {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => "" : k === "then" || typeof k === "symbol" ? undefined : anything), apply: () => anything, construct: () => anything }), only = (own: object) => new Proxy(own as any, { get: (o, k) => o[k] ?? anything });
  // The key of the model can be held back: the app is then in the middle of preparing a run.
  let hold = false; const held: (() => void)[] = []; let queued = 0, onQueue = () => {};
  g.electron = { ...Object.fromEntries(["autoUpdater", "clipboard", "Menu", "nativeImage", "net", "Notification", "powerSaveBlocker", "screen", "session", "Tray"].map((n) => [n, anything])),
    powerMonitor: { on: (n: string, f: any) => power.set(n, f), getSystemIdleState: () => "active" },
    app: only({ getPath: () => data, getVersion: () => "0", isPackaged: false, requestSingleInstanceLock: () => true, whenReady: async () => {}, on: (n: string, f: any) => events.set(n, f) }), shell: {}, ipcMain: { handle: (n: string, f: any) => handlers.set(n, f) },
    safeStorage: { isAsyncEncryptionAvailable: async () => true, encryptStringAsync: async (s: string) => Buffer.from(s), decryptStringAsync: async (b: Buffer) => { if (hold && b.toString() === "the-key") await new Promise<void>((r) => held.push(r)); return { result: b.toString() }; } },
    dialog: { showMessageBox: async (...a: any[]) => { dialogs.push(a.at(-1)); return { response: 1 }; }, showMessageBoxSync: () => 1 },
    BrowserWindow: class { webContents = { setWindowOpenHandler: quiet, on: quiet, once: quiet, send: (channel: string, x: any) => { if (channel === "queue") { queued = x.jobs.length; if (queued) onQueue(); } }, isDestroyed: () => false }; on = quiet; once = quiet; loadFile = quiet; show = quiet; focus = quiet; showInactive = quiet; isFocused = () => false; isVisible = () => true; isMinimized = () => false; constructor() { g.electron.window = this; } } };
  const code = `const e = globalThis.electron; ${Object.keys(g.electron).map((n) => `export const ${n} = e.${n};`).join(" ")}`;
  const where = `export const placeFor = (root) => ({ root, bin: ${JSON.stringify(data)}, work: ${JSON.stringify(data)} }), scriptEnv = () => ({});`;
  const as = (source: string) => ({ url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true });
  registerHooks({ resolve: (name, context, next) => (name.endsWith("/place.ts") ? as(where) : name === "electron" ? as(code) : name.endsWith("/vm-mac.ts") ? as("export const startVm = () => globalThis.playedVm();")
    : name.endsWith("/image-mac.ts") ? as(`export * from ${JSON.stringify(image)}; export const imageState = () => "ready";`) : next(name, context)) });
  // A VM that is up and says nothing: the job starts and stays where it is, until it is stopped.
  g.playedVm = () => { let gone = () => {}; return { line: (duplexPair() as [Duplex, Duplex])[0], gone: new Promise<void>((r) => (gone = r)), end: () => gone() }; };
  Object.assign(process.env, { HANGARDIVE_TEST_PAGE: "1", HANGARDIVE_TEST_FEED: "http://127.0.0.1:9/", HANGARDIVE_WORK: data });
  (process as any).getSystemVersion = () => "26.0";
  t.after(() => events.get("will-quit")?.());
  await import("../src/app/main.ts"); await until(() => handlers.has("schedule-save") && g.electron.window);
  const call = (name: string, ...a: unknown[]) => handlers.get(name)({ sender: g.electron.window.webContents, senderFrame: { url: pathToFileURL(resolve("src/app/window.html")).href } }, ...a);
  await until(async () => (await call("past")).length === 1);

  await call("template-save", { id: "", name: "Weekly bill", text: "Pay the invoice of {provider}", place: "", acts: model, checks: model, want: "", columns: [] });
  const template = (await call("templates")).list.find((x: any) => x.name === "Weekly bill").id, entry = { id: "", template, values: { provider: "Acme" }, day: (new Date().getDay() + 3) % 7, time: "09:00" };
  const preview = await call("schedule-preview", entry);
  // Before saving: both models, what is not known of their price, and both limits.
  assert.match(preview.text, /Acts: one\. Checks: one\./); assert.match(preview.text, /No price is known for one/); assert.match(preview.text, /after 500 model calls/); assert.match(preview.text, /no limit in money/); assert.match(preview.text, /at your provider/);
  await call("schedule-save", entry, preview.shown);
  const schedule = async () => (await call("schedules")).list[0], id = (await schedule()).id, job = () => call("state"), run = () => call("schedule-run", id);
  const ends = async () => { await call("stop"); await until(async () => (await job()).status === "stopped"); await until(async () => !(await schedule()).run); };

  // An unclear job of before the start: nothing starts by itself until the person has looked, and that they did is kept.
  await assert.rejects(run(), /unclear and not checked/);
  await call("queue-checked", "old");
  await until(async () => (await jobList(data, crypt).load()).jobs[0]!.checked === true);
  await run(); await until(async () => !!(await job()));

  // "Everything allowed" is not even asked about for a scheduled job.
  const running = await job(); assert.equal(running.noAll, true);
  await call("mode", "all", running.id); assert.equal(dialogs.length, 0); assert.equal((await job()).mode, "usual");
  await ends();

  /** Run Now, with the app held while it prepares the run that has lined up. */
  async function prepared() {
    onQueue = () => { hold = true; onQueue = () => {}; };
    await run(); await until(() => held.length);
  }
  const goOn = () => { hold = false; for (const free of held.splice(0)) free(); };
  const nothing = async () => { await new Promise((r) => setTimeout(r, 300)); assert.equal((await job()).id, running.id, "no new job was made"); assert.equal(queued, 0); assert.equal((await schedule()).run, undefined); };

  // Paused meanwhile.
  await prepared(); await call("schedule-pause", id, true); goOn(); await nothing();
  await call("schedule-pause", id, false);
  // The Mac fell asleep meanwhile, however shortly.
  await prepared(); power.get("suspend")(); power.get("resume")(); goOn(); await nothing();
  assert.match((await schedule()).skipped.why, /asleep/);
});
