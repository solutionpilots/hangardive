// What the app tests no longer show, as they start no VM: the app starts jobs through scripts/run-vm.sh, and Stop, the end of a job and quitting close the channel.
// The script is the real one. Electron and the model are played, and in place of hangardive-vm is a program that only plays the guest and notes when it is gone.
import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

const data = mkdtempSync(join(tmpdir(), "hd-")), at = (name: string) => join(data, name), log = at("vm.log");
process.on("exit", () => rmSync(data, { recursive: true, force: true }));
const until = async (f: () => unknown) => { for (let n = 0; n < 600; n++) { if (await f()) return; await new Promise((r) => setTimeout(r, 25)); } assert.fail(`did not happen: ${f}`); };

const VM = `#!${process.execPath}
const fs = require("fs"), crypto = require("crypto"), log = (s) => fs.appendFileSync(${JSON.stringify(log)}, s + "\\n");
const line = new (require("net").Socket)({ fd: 3, readable: true, writable: true });
// A job can be over before the test looks, so the copies of the disk are counted here, while this runs.
log("up " + process.argv.slice(2).join(" ") + " copies=" + fs.readdirSync(${JSON.stringify(data)}).filter((f) => f.startsWith("job-")).length);
let secret, run = "";
require("readline").createInterface({ input: line }).on("line", (l) => {
  const m = JSON.parse(l);
  if (!run) { secret = Buffer.from(m.key, "hex"); run = m.run; return; }
  const plain = { view: { title: "", page: "p", query: "", doc: "d", text: "Invoices", elements: [] }, screen: { jpeg: "AAAA", point: [0.5, 0.5] }, files: { downloads: [], more: 0 } }[JSON.parse(m.body).do];
  const body = JSON.stringify({ ok: true, ...plain });
  line.write(JSON.stringify({ run, seq: m.seq, body, mac: crypto.createHmac("sha256", secret).update("guest|" + run + "|" + m.seq + "|" + body).digest("hex") }) + "\\n");
});
line.on("error", () => {});
line.on("close", () => { log("channel closed"); process.exit(0); });
process.on("SIGTERM", () => { log("killed"); process.exit(0); });
`;

test("jobs run through the real starter of the VM, and Stop, the end of a job and quitting close its channel", { skip: process.platform !== "darwin" }, async (t) => {
  // A model that is done at once, or asks the person for help and so keeps the job waiting.
  const server = createServer(async (q, r) => {
    if (q.method === "GET") { r.writeHead(404); return r.end(); }
    let raw = ""; for await (const c of q) raw += c;
    const out = JSON.parse(raw).messages[1].content[0].text.includes("Wait") ? { step: "help", id: 0, text: "Sign in yourself.", note: "Sign in yourself." } : { step: "done", id: 0, text: "Done.", note: "Done." };
    r.writeHead(200, { "content-type": "text/event-stream" }); r.end(`data: ${JSON.stringify({ model: "fake", choices: [{ index: 0, delta: { content: JSON.stringify(out) }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok)); t.after(() => { server.closeAllConnections(); server.close(); });
  const url = `http://127.0.0.1:${(server.address() as any).port}/v1`, acts = { provider: "local", model: "one" };
  writeFileSync(at("settings.json"), JSON.stringify({ settings: { providers: [{ id: "local", name: "Local", style: "chat", url, models: ["one"] }], acts, checks: acts }, keys: {} }));
  writeFileSync(at("hangardive-vm"), VM, { mode: 0o755 }); appendFileSync(log, "");
  for (const f of ["base.raw", "base.raw.efi", "version"]) writeFileSync(at(f), "");

  const handlers = new Map<string, any>(), events = new Map<string, any>(), quiet = () => {}, g = globalThis as any;
  let quits = 0;
  const anything: any = new Proxy(function () {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => "" : k === "then" || typeof k === "symbol" ? undefined : anything), apply: () => anything, construct: () => anything }), only = (own: object) => new Proxy(own as any, { get: (o, k) => (k in o ? o[k] : anything) });
  g.electron = { ...Object.fromEntries(["autoUpdater", "clipboard", "Menu", "nativeImage", "net", "Notification", "powerSaveBlocker", "screen", "session", "Tray", "shell"].map((n) => [n, anything])),
    powerMonitor: { on: quiet, getSystemIdleState: () => "active" },
    app: only({ getPath: () => data, getVersion: () => "0", isPackaged: false, requestSingleInstanceLock: () => true, whenReady: async () => {}, quit: () => { quits++; }, on: (n: string, f: any) => events.set(n, f) }), ipcMain: { handle: (n: string, f: any) => handlers.set(n, f) },
    safeStorage: { isAsyncEncryptionAvailable: async () => true, encryptStringAsync: async (s: string) => Buffer.from(s), decryptStringAsync: async (b: Buffer) => ({ result: b.toString() }) },
    dialog: { showMessageBox: async () => ({ response: 1 }), showMessageBoxSync: () => 1 },
    BrowserWindow: class { webContents = { setWindowOpenHandler: quiet, on: quiet, once: quiet, send: quiet, isDestroyed: () => false }; on = quiet; once = quiet; loadFile = quiet; show = quiet; focus = quiet; showInactive = quiet; isFocused = () => false; isVisible = () => true; isMinimized = () => false; hide = quiet; destroy = quiet; setAlwaysOnTop = quiet; setVisibleOnAllWorkspaces = quiet; setOpacity = quiet; setIgnoreMouseEvents = quiet; setBounds = quiet; getBounds = () => ({ x: 0, y: 0, width: 0, height: 0 }); constructor() { g.electron.window = this; } } };
  const code = `const e = globalThis.electron; ${Object.keys(g.electron).map((n) => `export const ${n} = e.${n};`).join(" ")}`;
  // The app's own folder with the scripts, and the played hangardive-vm where the real one would be.
  const real = (f: string) => JSON.stringify(pathToFileURL(resolve(f)).href + "?real");
  const where = `export { scriptEnv } from ${real("src/platform/place.ts")}; export const placeFor = (root) => ({ root, bin: ${JSON.stringify(data)}, work: ${JSON.stringify(data)} });`;
  const image = `export * from ${real("src/platform/image-mac.ts")}; export const imageState = () => "ready";`;
  const as = (source: string) => ({ url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true });
  registerHooks({ resolve: (name, context, next) => (name === "electron" ? as(code) : name.endsWith("/place.ts") ? as(where) : name.endsWith("/image-mac.ts") ? as(image) : next(name, context)) });
  delete process.env.HANGARDIVE_TEST_VM;
  Object.assign(process.env, { HANGARDIVE_TEST_PAGE: "1", HANGARDIVE_TEST_FEED: "http://127.0.0.1:9/", HANGARDIVE_WORK: data });
  (process as any).getSystemVersion = () => "26.0";
  t.after(() => events.get("will-quit")?.());
  await import("../src/app/main.ts"); await until(() => handlers.has("job") && g.electron.window);
  const main = g.electron.window, call = (name: string, ...a: unknown[]) => handlers.get(name)({ sender: main.webContents, senderFrame: { url: pathToFileURL(resolve("src/app/window.html")).href } }, ...a);
  const agreed = (await call("models", false, "")).agreed;
  const start = (what: string) => call("job", what, agreed, "", []), status = async () => (await call("state"))?.status;
  const said = (what: RegExp) => readFileSync(log, "utf8").split("\n").filter((l) => what.test(l)).length, copies = () => readdirSync(data).filter((f) => f.startsWith("job-")).length;
  /** The VM of the job runs: started by the script with a copy of the disk and the channel. */
  const up = async (n: number) => { await until(() => said(/^up /) === n); assert.match(readFileSync(log, "utf8").split("\n").filter((l) => /^up /.test(l))[n - 1]!, /^up --disk \S+\/job-\w+\/disk\.raw --work \S+ --channel copies=1$/); };
  /** Gone because its channel was closed, not ended by force, and the copy of the disk with it. */
  const gone = async (n: number) => { await until(() => said(/^channel closed$/) === n && !copies()); assert.equal(said(/^killed$/), 0); };

  await start("Count the invoices"); await up(1); await until(async () => /^(done|open)$/.test(await status())); await gone(1);
  await start("Wait for me"); await up(2); await until(async () => (await status()) === "waiting"); await call("stop"); await gone(2);
  await until(async () => (await status()) === "stopped");      // the job is over once the script has ended, a moment after the copy is gone
  await start("Wait again"); await up(3); await until(async () => (await status()) === "waiting");
  events.get("before-quit")({ preventDefault: quiet }); await gone(3); await until(() => quits > 0);
});
