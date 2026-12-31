// The files of jobs as the app deals with them: at its start, when one is saved and when a job is deleted. Electron is played.
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { duplexPair, type Duplex } from "node:stream";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { fileStore } from "../src/app/files.ts";
import { jobList, type Crypt } from "../src/app/history.ts";

const data = mkdtempSync(join(tmpdir(), "hd-")), mine = mkdtempSync(join(tmpdir(), "got-")), held = (id: string) => join(data, "files", id);
const until = async (f: () => unknown) => { for (let n = 0; n < 200; n++) { if (await f()) return; await new Promise((r) => setTimeout(r, 25)); } assert.fail(`did not happen: ${f}`); };

test("held files follow the list of jobs: gone ones are shown as gone, saving writes the entry first, deleting takes the file", { skip: process.platform !== "darwin" }, async (t) => {
  const ids = { kept: randomUUID(), lost: randomUUID(), old: randomUUID(), other: randomUUID(), odd: randomUUID(), stuck: randomUUID() };
  const crypt: Crypt = { ready: async () => true, seal: async (s) => Buffer.from(s), open: async (b) => b.toString() };
  const store = fileStore(join(data, "files"), crypt, async () => {});
  for (const id of [ids.kept, ids.old, ids.other, ids.odd, ids.stuck]) { const w = await store.open(id); await w.write(Buffer.from("abc")); await w.close(); }
  const long = new Date(Date.now() - 31 * 24 * 3600000); utimesSync(held(ids.old), long, long);
  const file = (id: string, name: string) => ({ id, name, size: 3, site: "a.example", until: Date.now() + 3600000 });
  const job = (id: string, files: object[]) => ({ id, title: id, status: "done", page: "", ask: null, help: "", notice: "", why: "", allowed: [], hosts: [], answer: "ok", client: "", added: [], mode: "usual", steps: [], space: "", machine: "", files }) as any;
  await jobList(data, crypt).save([{ ...job("one", [file(ids.kept, "report.pdf"), file(ids.lost, "gone.pdf"), file(ids.odd, "x.command\u2800")]), log: [] }, job("two", [file(ids.other, "b.pdf")]), job("three", [file(ids.stuck, "c.pdf")])]);
  writeFileSync(join(data, "jobs.unreadable-1"), "nonsense");                    // a part of the list cannot be read, so nothing is swept by the list

  const image = pathToFileURL(resolve("src/platform/image-mac.ts")).href + "?real";
  const handlers = new Map<string, any>(), events = new Map<string, any>(), dialogs: any[] = [], quiet = () => {}, g = globalThis as any;
  const anything: any = new Proxy(function () {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => "" : k === "then" || typeof k === "symbol" ? undefined : anything), apply: () => anything, construct: () => anything }), only = (own: object) => new Proxy(own as any, { get: (x, k) => x[k] ?? anything });
  let thereWhenWritten: boolean | undefined, holding = false, refused = false, answers = false, silent = false, refuse = async (_: string) => {};      // answers: the job in the VM is done at once. silent: it says nothing about the page any more
  const held_back: (() => void)[] = [];
  g.electron = { ...Object.fromEntries(["autoUpdater", "clipboard", "Menu", "nativeImage", "net", "Notification", "powerMonitor", "powerSaveBlocker", "screen", "session", "Tray"].map((n) => [n, anything])),
    app: only({ getPath: () => data, getVersion: () => "0", isPackaged: false, requestSingleInstanceLock: () => true, whenReady: async () => {}, on: (n: string, f: any) => events.set(n, f) }), shell: {}, ipcMain: { handle: (n: string, f: any) => handlers.set(n, f) },
    safeStorage: { isAsyncEncryptionAvailable: async () => true, encryptStringAsync: async (s: string) => { if (holding) await new Promise<void>((r) => held_back.push(r)); if (refused && s.includes('"cut":')) throw new Error("the disk is full"); await refuse(s); if (s.includes('"saved":true')) thereWhenWritten ??= existsSync(held(ids.kept)); return Buffer.from(s); }, decryptStringAsync: async (b: Buffer) => ({ result: b.toString() }) },
    dialog: { showMessageBox: async (...a: any[]) => { dialogs.push(a.at(-1)); return { response: 0 }; }, showMessageBoxSync: () => 1, showOpenDialog: async () => ({ canceled: false, filePaths: [mine] }) },
    BrowserWindow: class { webContents = { setWindowOpenHandler: quiet, on: quiet, once: quiet, send: quiet, isDestroyed: () => false }; on = quiet; once = quiet; loadFile = quiet; show = quiet; focus = quiet; showInactive = quiet; isFocused = () => false; isVisible = () => true; isMinimized = () => false; hide = quiet; destroy = quiet; setAlwaysOnTop = quiet; setVisibleOnAllWorkspaces = quiet; setOpacity = quiet; setIgnoreMouseEvents = quiet; setBounds = quiet; getBounds = () => ({ x: 0, y: 0, width: 0, height: 0 }); constructor(o: any) { if (o?.title !== "HangarDive needs you") g.electron.window = this; } } };
  const code = `const e = globalThis.electron; ${Object.keys(g.electron).map((n) => `export const ${n} = e.${n};`).join(" ")}`;
  const where = `export const placeFor = (root) => ({ root, bin: ${JSON.stringify(data)}, work: ${JSON.stringify(data)} }), scriptEnv = () => ({});`;
  registerHooks({ resolve: (name, context, next) => (name.endsWith("/place.ts") ? { url: `data:text/javascript,${encodeURIComponent(where)}`, shortCircuit: true } : name === "electron" ? { url: `data:text/javascript,${encodeURIComponent(code)}`, shortCircuit: true }
    : name.endsWith("/vm-mac.ts") ? { url: `data:text/javascript,${encodeURIComponent("export const startVm = () => globalThis.playedVm();")}`, shortCircuit: true }
    : name.endsWith("/image-mac.ts") ? { url: `data:text/javascript,${encodeURIComponent(`export * from ${JSON.stringify(image)}; export const imageState = () => "ready";`)}`, shortCircuit: true } : next(name, context)) });
  // A VM that is up and says nothing: the job starts and stays where it is, and the VM is gone when the test says so.
  let vmGone = () => {}; g.playedVm = () => ({ line: (duplexPair() as [Duplex, Duplex])[0], gone: new Promise<void>((r) => (vmGone = r)), end: () => {} });
  Object.assign(process.env, { HANGARDIVE_TEST_PAGE: "1", HANGARDIVE_TEST_FEED: "http://127.0.0.1:9/", HANGARDIVE_WORK: data });
  (process as any).getSystemVersion = () => "26.0";
  t.after(() => events.get("will-quit")?.());
  await import("../src/app/main.ts"); await until(() => handlers.has("save-files") && g.electron.window);
  const call = (name: string, ...a: unknown[]) => handlers.get(name)({ sender: g.electron.window.webContents, senderFrame: { url: pathToFileURL(resolve("src/app/window.html")).href } }, ...a);
  const files = async (id: string) => (await call("past")).find((j: any) => j.id === id)?.files as any[] | undefined;
  await until(async () => (await files("one")));
  await until(() => !existsSync(held(ids.old)));                                 // too old: it goes at the start
  await until(async () => (await files("one"))!.find((f) => f.id === ids.lost).until === 0);
  assert.ok((await files("one"))!.find((f) => f.id === ids.kept).until > Date.now());

  // The warning goes by the name the file gets. Cancel saves nothing.
  assert.equal(await call("save-files", "one", ids.odd), ""); assert.equal(dialogs.length, 1); assert.match(dialogs[0].message, /program or a script/); assert.deepEqual(readdirSync(mine), []);

  assert.match(await call("save-files", "one", ids.kept), /Saved to/);
  assert.equal(thereWhenWritten, true, "first the entry, then the file");
  assert.ok(!existsSync(held(ids.kept))); assert.deepEqual(readdirSync(mine), ["report.pdf"]);
  assert.deepEqual((await jobList(data, crypt).load()).jobs.find((j) => j.id === "one")!.log!.map((l) => l.text), ["You saved “report.pdf”"]);      // in the log, too, without the folder

  await call("remove", "two");
  assert.ok(!existsSync(held(ids.other)), "also with a list that is not whole");

  // A file that cannot be removed is said, and the job is deleted all the same.
  rmSync(held(ids.stuck)); mkdirSync(held(ids.stuck)); writeFileSync(join(held(ids.stuck), "x"), "");
  await call("remove", "three");
  assert.equal(await files("three"), undefined); assert.match(await call("kept"), /could not be removed/);
  rmSync(held(ids.stuck), { recursive: true });

  // Saving takes long: the warning stays while the last state of the job is not written yet, also when the running job's own writes are done.
  holding = true;
  await call("start", "pay"); const now = async () => call("state");
  await new Promise((r) => setTimeout(r, 2100));
  await until(async () => /Saving takes long/.test(await call("kept")));
  await call("stop", (await now()).id); assert.equal((await now()).status, "stopping");
  held_back.shift()!();                                                          // the running job's entry is written, the VM is still going
  await new Promise((r) => setTimeout(r, 50));
  assert.match(await call("kept"), /Saving takes long/, "the end is not written yet");
  vmGone(); await until(async () => (await now()).status === "stopped");
  await until(() => held_back.length === 1);                                     // the list with its end is on its way
  await new Promise((r) => setTimeout(r, 50));
  assert.match(await call("kept"), /Saving takes long/);
  holding = false; held_back.shift()!();
  await until(async () => !/Saving takes long/.test(await call("kept")));

  // A file is saved while its job runs, and the entry of that job cannot be written: the held file stays, as after a crash the entry says that it is not saved.
  g.playedVm = () => {
    const [host, guest] = duplexPair() as [Duplex, Duplex]; let secret: Buffer, run = "", looks = 0, gone = () => {}; guest.on("error", quiet); host.on("error", quiet);
    createInterface({ input: guest }).on("line", (l) => {
      const m = JSON.parse(l); if (!run) { secret = Buffer.from(m.key, "hex"); run = m.run; return; }
      const b = JSON.parse(m.body); if (silent && b.do === "view") return; const got = (id: string) => ({ id, name: `${id}.pdf`, url: "https://a.example/x", size: 3, got: 3, state: "done" });
      const plain: Record<string, object> = { view: { title: "", page: "p", query: "", doc: "d", text: "Invoice", elements: answers ? [] : [{ id: 1, label: "Pay invoice", role: "button", type: "", href: "" }], ...(looks++ ? { downloads: [got("first"), got("second")], more: 0 } : {}) }, screen: { jpeg: "AAAA", point: null }, fetch: { data: b.at ? "" : "YWJj" }, files: { downloads: [], more: 0 },
        prepare: { nonce: "n", facts: { label: "Pay invoice", role: "button", type: "", secret: false, disabled: false, page: "p", query: "", href: "", submits_to: "", form: [], dialog: "", near: "", same: "", choice: "" } } };
      const body = JSON.stringify({ ok: true, ...plain[b.do] });
      guest.write(JSON.stringify({ run, seq: m.seq, body, mac: createHmac("sha256", secret).update(`guest|${run}|${m.seq}|${body}`).digest("hex") }) + "\n");
    });
    return { line: host, gone: new Promise<void>((r) => (gone = r)), end: () => { host.destroy(); gone(); } };
  };
  await call("start", "pay"); await until(async () => (await now()).status === "waiting" && (await now()).files?.length === 2);
  const running = await now(), [first, second] = running.files, entry = async () => { const to = copied(); try { return (await jobList(to, crypt).load()).jobs.find((j) => j.id === running.id)?.files ?? []; } finally { rmSync(to, { recursive: true }); } };
  // Read from a copy, as after a crash: a start of the app changes what it finds.
  const copied = () => { const to = mkdtempSync(join(tmpdir(), "crash-")); for (const n of readdirSync(data)) if (n.startsWith("jobs")) cpSync(join(data, n), join(to, n)); return to; };
  await until(async () => (await entry()).length === 2);
  refused = true; assert.match(await call("save-files", running.id, first.id), /Saved to/); refused = false;
  assert.deepEqual([(await entry())[0].saved, existsSync(held(first.id))], [undefined, true], "what is not written as saved is still held");
  assert.match(await call("save-files", running.id, second.id), /Saved to/); await until(() => !existsSync(held(second.id)));
  assert.equal((await entry())[1].saved, true);
  await call("stop", running.id); await until(async () => (await now()).status === "stopped");

  // The same for a job that is open when a file is saved and goes on before the list is written: the list that is written then does not have it.
  process.env.HANGARDIVE_LINGER = "60000"; answers = true; let tries = 0;
  const rows = (s: string) => { const x = JSON.parse(s); return (x.nr ? [] : Array.isArray(x) ? x : x.jobs ?? []) as any[]; }, full = new Error("the disk is full");
  refuse = async (s) => { if (/^[[{]/.test(s) && rows(s).some((j) => j.title === "Fetch the report on the test page")) { tries++; throw full; } };
  await call("start", "report"); await until(async () => (await now()).status === "open" && (await now()).files?.length === 2 && tries > 0);
  const open = await now(), its = async () => { const to = copied(); try { return (await jobList(to, crypt).load()).jobs.find((j) => j.id === open.id)?.files ?? []; } finally { rmSync(to, { recursive: true }); } };
  await until(async () => (await its()).length === 2);
  const begun = [Promise.withResolvers<void>(), Promise.withResolvers<void>()], end = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]; let nth = 0;
  refuse = async (s) => { if (s.includes(open.files[0].id) && s.includes('"saved":true')) { const n = nth++; begun[n]?.resolve(); await end[n]?.promise; throw full; } };
  const saving = call("save-files", open.id, open.files[0].id); await begun[0].promise; await call("queue-checked", "one"); end[0].resolve();
  await begun[1].promise; answers = false; silent = true;
  assert.equal(await call("instruct", "Keep looking", open.id), true); await until(async () => (await now()).status === "running"); end[1].resolve(); assert.match(await saving, /Saved to/);
  assert.deepEqual([(await its()).find((f) => f.id === open.files[0].id)?.saved, (await its()).length, existsSync(held(open.files[0].id))], [undefined, 2, true], "the job is still on disk, and so is the file it says is not saved");
  refuse = async () => {}; await call("stop", open.id); await until(async () => (await now()).status === "stopped");
});

test("saving does not take away the line that files may be missing", async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM!, args: ["--use-mock-keychain"] });
  try {
    const page = await browser.newPage();
    // The app behind the real page is played: it says nothing on its own.
    await page.addInitScript(() => { (window as any).hangardive = new Proxy({ saveFiles: async () => "Saved to “Downloads”." } as any, { get: (t, k) => t[k] ?? (String(k).startsWith("on") ? () => {} : () => new Promise(() => {})) }); });
    await page.goto(pathToFileURL(resolve("src/app/window.html")).href);
    const shown = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>("#files p")].filter((p) => !p.hidden).map((p) => p.textContent).join(" "));
    const job = { id: "j", filesUnsure: true, files: [{ id: "f", name: "a.pdf", size: 3, site: "", until: Date.now() + 3600000 }] };
    await page.evaluate((s) => (window as any).files(s), job);
    assert.match(await shown(), /files may be missing/);
    await page.evaluate(() => (document.querySelector("#files li button") as HTMLButtonElement).click());
    await page.waitForFunction(() => /Saved to/.test(document.querySelector("#files")!.textContent!));
    await page.evaluate((s) => (window as any).files({ ...s, files: [{ ...s.files[0], saved: true }] }), job);
    assert.match(await shown(), /files may be missing/); assert.match(await shown(), /Saved to/);
    await page.evaluate((s) => (window as any).files({ ...s, id: "other", filesUnsure: false }), job);
    assert.doesNotMatch(await shown(), /files may be missing|Saved to/);
  } finally { await browser.close(); }
});
