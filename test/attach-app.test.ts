// Attached files as the app deals with them: chosen, started, waiting, stopped, deleted and at quitting. Electron and the VM are played.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { duplexPair, type Duplex } from "node:stream";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

const data = mkdtempSync(join(tmpdir(), "hd-")), mine = mkdtempSync(join(tmpdir(), "own-"));
const until = async (f: () => unknown) => { for (let n = 0; n < 200; n++) { if (await f()) return; await new Promise((r) => setTimeout(r, 25)); } assert.fail(`did not happen: ${f}`); };
const copies = () => (existsSync(join(data, "attached")) ? readdirSync(join(data, "attached")) : []);

test("an attached file goes with its job and no other: through the list of waiting jobs, Stop, delete and quit", { skip: process.platform !== "darwin" }, async () => {
  const model = { provider: "local", model: "one" };
  writeFileSync(join(data, "settings.json"), JSON.stringify({ settings: { providers: [{ id: "local", name: "Local", style: "chat", url: "http://127.0.0.1:9/v1", models: ["one"] }], acts: model, checks: model }, keys: {} }));
  mkdirSync(join(data, "attached")); writeFileSync(join(data, "attached", randomUUID()), "left over from before");
  for (const n of ["a", "b", "c", "d"]) writeFileSync(join(mine, `${n}.txt`), n.repeat(n.charCodeAt(0)));
  mkdirSync(join(mine, "Folder")); symlinkSync(join(mine, "a.txt"), join(mine, "link"));
  const at = (n: string) => join(mine, n);

  const image = pathToFileURL(resolve("src/platform/image-mac.ts")).href + "?real";
  const handlers = new Map<string, any>(), events = new Map<string, any>(), closed: (() => void)[] = [], asked: any[] = [], quiet = () => {}, g = globalThis as any;
  const anything: any = new Proxy(function () {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => "" : k === "then" || typeof k === "symbol" ? undefined : anything), apply: () => anything, construct: () => anything }), only = (own: object) => new Proxy(own as any, { get: (x, k) => x[k] ?? anything });
  let picked: string[] = [];
  g.electron = { ...Object.fromEntries(["autoUpdater", "clipboard", "Menu", "nativeImage", "net", "Notification", "powerMonitor", "powerSaveBlocker", "screen", "session", "Tray"].map((n) => [n, anything])),
    app: only({ getPath: () => data, getVersion: () => "0", isPackaged: false, requestSingleInstanceLock: () => true, whenReady: async () => {}, on: (n: string, f: any) => events.set(n, f) }), shell: {}, ipcMain: { handle: (n: string, f: any) => handlers.set(n, f) },
    safeStorage: { isAsyncEncryptionAvailable: async () => true, encryptStringAsync: async (s: string) => Buffer.from(s), decryptStringAsync: async (b: Buffer) => ({ result: b.toString() }) },
    dialog: { showMessageBox: async () => ({ response: 0 }), showMessageBoxSync: () => 1, showOpenDialog: async (_: unknown, o: any) => { asked.push(o); return { canceled: !picked.length, filePaths: picked }; } },
    BrowserWindow: class { webContents = { setWindowOpenHandler: quiet, on: quiet, once: quiet, send: quiet, isDestroyed: () => false }; on = (n: string, f: () => void) => { if (n === "closed") closed.push(f); }; once = quiet; loadFile = quiet; show = quiet; focus = quiet; showInactive = quiet; isFocused = () => false; isVisible = () => true; isMinimized = () => false; constructor() { g.electron.window = this; } } };
  const code = `const e = globalThis.electron; ${Object.keys(g.electron).map((n) => `export const ${n} = e.${n};`).join(" ")}`;
  const where = `export const placeFor = (root) => ({ root, bin: ${JSON.stringify(data)}, work: ${JSON.stringify(data)} }), scriptEnv = () => ({});`;
  registerHooks({ resolve: (name, context, next) => (name.endsWith("/place.ts") ? { url: `data:text/javascript,${encodeURIComponent(where)}`, shortCircuit: true } : name === "electron" ? { url: `data:text/javascript,${encodeURIComponent(code)}`, shortCircuit: true }
    : name.endsWith("/vm-mac.ts") ? { url: `data:text/javascript,${encodeURIComponent("export const startVm = () => globalThis.playedVm();")}`, shortCircuit: true }
    : name.endsWith("/image-mac.ts") ? { url: `data:text/javascript,${encodeURIComponent(`export * from ${JSON.stringify(image)}; export const imageState = () => globalThis.playedImage ?? "ready";`)}`, shortCircuit: true } : next(name, context)) });
  // VMs that are up and say nothing: a job stays where it is until it is stopped, and its VM is gone then.
  const vms: (() => void)[] = []; g.playedVm = () => { let gone = () => {}; const vm = { line: (duplexPair() as [Duplex, Duplex])[0], gone: new Promise<void>((r) => (gone = r)), end: () => gone() }; vms.push(gone); return vm; };
  Object.assign(process.env, { HANGARDIVE_TEST_PAGE: "1", HANGARDIVE_TEST_FEED: "http://127.0.0.1:9/", HANGARDIVE_WORK: data });
  (process as any).getSystemVersion = () => "26.0";
  await import("../src/app/main.ts"); await until(() => handlers.has("attach-drop") && g.electron.window);
  const call = async (name: string, ...a: unknown[]) => handlers.get(name)({ sender: g.electron.window.webContents, senderFrame: { url: pathToFileURL(resolve("src/app/window.html")).href } }, ...a);
  assert.deepEqual(copies(), [], "what was left over goes at the start");

  // What the field gets: the files are listed at once, and each says later what became of it.
  const attach = async (how: string, ...a: unknown[]) => {
    const listed = await call(how, ...a), done = await Promise.all(listed.files.map((f: any) => call("attach-copied", f.id)));
    assert.ok(!JSON.stringify([listed, done]).includes(mine), "no path goes back to the window");
    return { files: done.flatMap((d: any) => d.file ?? []), no: [...done.flatMap((d: any) => d.no ?? []), ...listed.no] };
  };

  // Dropped and chosen. What is refused is said.
  const dropped = await attach("attach-drop", [at("a.txt"), at("Folder"), at("link"), ""], []);
  assert.deepEqual(dropped.files.map((f: any) => [f.name, f.size]), [["a.txt", 97]]);
  assert.match(dropped.no.join(" "), /folder or a package.*is a link.*Only files on this Mac/);
  picked = [at("b.txt")]; const chosen = await attach("attach-pick", [dropped.files[0].id]);
  assert.deepEqual(chosen.files.map((f: any) => f.name), ["b.txt"]);
  assert.deepEqual(asked[0].properties, ["openFile", "multiSelections", "noResolveAliases"]);
  const a = dropped.files[0].id, b = chosen.files[0].id;
  assert.deepEqual(copies().sort(), [a, b].sort());

  const { agreed } = await call("models", true, "");
  const job = (what: string, ids: string[], machine = "") => call("job", what, agreed, machine, ids);
  await assert.rejects(job("x", [a], "some-machine"), /only to jobs in the browser/);
  g.playedImage = "missing"; await assert.rejects(job("x", [a]), /not set up/); g.playedImage = "ready";      // did not start: still in the field
  assert.equal(await job("first", [a]), false);
  const first = (await call("state")).id;
  assert.deepEqual((await call("state")).attached, [{ id: a, name: "a.txt", size: 97 }]);
  await call("attach-remove", a); assert.ok(copies().includes(a), "the job holds it now");

  // Waiting: the files wait with their job.
  assert.equal(await job("second", [b]), true);
  let waiting = (await call("queue")).jobs; assert.equal(waiting[0].files, 1);
  await assert.rejects(job("another", [b]), /no longer there/);
  const back = await call("unqueue", waiting[0].id, true); assert.deepEqual(back.files.map((f: any) => f.name), ["b.txt"]);
  await job("second", [b]); await call("unqueue", (await call("queue")).jobs[0].id);        // removed, not changed
  await until(() => !copies().includes(b));

  // A template has no files, and takes none from the field.
  picked = [at("d.txt")]; const d = (await attach("attach-pick", [])).files[0].id;
  await call("template-save", { id: "", name: "t", text: "Do it", want: "", columns: [], place: "", acts: model, checks: model });
  const t = (await call("templates")).list.find((x: any) => x.name === "t").id;
  await call("template-start", t, {}, (await call("template-preview", t, {})).shown);
  waiting = (await call("queue")).jobs; assert.equal(waiting[0].files, undefined); assert.ok(copies().includes(d));
  await call("unqueue", waiting[0].id);

  picked = [at("c.txt")]; const c = (await attach("attach-pick", [])).files[0].id;
  await job("third", [c]);
  await call("stop", first);
  await until(async () => (await call("state")).title === "third");
  await until(() => !copies().includes(a));                                              // stopped: its copy is gone
  assert.deepEqual((await call("state")).attached.map((f: any) => f.name), ["c.txt"]);
  assert.deepEqual((await call("past")).find((j: any) => j.id === first).attached.map((f: any) => f.name), ["a.txt"], "by name in the list, without a copy");
  await call("archive", first); await call("remove", first);
  assert.deepEqual(copies().sort(), [c, d].sort());

  // The window goes, and with it what was only in the field. At the end of the app nothing is left, also of a job that still runs or waits.
  closed.at(-1)!(); await until(() => !copies().includes(d)); assert.deepEqual(copies(), [c]);
  events.get("will-quit")(); assert.deepEqual(copies(), []);
  assert.ok(["a", "b", "c", "d"].every((n) => readFileSync(at(`${n}.txt`), "utf8") === n.repeat(n.charCodeAt(0))), "the originals are as they were");
  for (const gone of vms) gone();
});
