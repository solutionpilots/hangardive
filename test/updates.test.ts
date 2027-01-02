import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { close, open } from "../scripts/fuses.ts";
import { newer, Updates } from "../src/app/updates.ts";

const dir = mkdtempSync(join(tmpdir(), "up-")); after(() => rmSync(dir, { recursive: true, force: true }));

/** The new version, and what a server answers with it. */
const ZIP = "the new version", sum = (s: string) => createHash("sha256").update(s).digest("hex");
const reply = (body: any = ZIP, more: Record<string, string> = { "content-length": String(ZIP.length) }, status = 200) => new Response(body, { status, headers: more });
const feed = (v: string, more = {}) => ({ currentRelease: v, releases: [{ version: v, updateTo: { version: v, url: `https://x/v${v}/HangarDive.zip`, minimumSystemVersion: "15.0", sha256: sum(ZIP), ...more } }] });
function make(answer: (url: string, signal?: AbortSignal) => unknown, more: Partial<ConstructorParameters<typeof Updates>[0]> = {}) {
  const dir = join(mkdtempSync(join(tmpdir(), "ul-")), "update"), calls: string[] = [], up = Object.assign(new EventEmitter(), { setFeedURL: (o: { url: string }) => { calls.push(o.url); }, checkForUpdates: () => { calls.push("check"); }, quitAndInstall: () => { calls.push("install"); } });
  const at = { now: 1e12, wanted: true, asked: 0, far: 0, urls: [] as string[] };
  const u = new Updates({ version: "0.1.0", system: "15.2", feed: "https://x/update.json", updater: up, get: async (url, signal) => { if (url === "https://x/update.json") at.asked++; return answer(url, signal); }, wanted: () => at.wanted, tell: () => {}, far: () => { at.far++; }, dir, load: async (url) => { at.urls.push(url); return reply(); }, movable: () => false, now: () => at.now, ...more });
  return { u, up, calls, at, dir };
}
const until = async (u: Updates, phase: string) => { for (const end = Date.now() + 5000; u.state.phase !== phase; await new Promise((r) => setTimeout(r, 2))) if (Date.now() > end) assert.fail(`${u.state.phase}, not ${phase}: ${u.state.text}`); };
/** Found, loaded, and with the updater of macOS. */
const loaded = async (m: ReturnType<typeof make>, version = "0.2.0") => { if (m.u.state.phase !== "found") await m.u.look(true); await m.u.load(version); assert.equal(m.calls.at(-1), "check", m.u.state.text); };
const settle = () => new Promise((r) => setImmediate(r));

test("versions compare by number", () => {
  for (const [a, b, yes] of [["0.2.0", "0.1.9", true], ["0.10.0", "0.9.0", true], ["1.0.0", "1.0.0", false], ["0.1.0", "0.2.0", false], ["16.0", "15.6.1", true], ["15", "14", false], ["x", "0.1.0", false], [undefined, "0.1.0", false]] as const) assert.equal(newer(a, b), yes, `${a} ${b}`);
});
test("a newer version is offered, loaded once when the person says so, then waits", async () => {
  const { u, up, calls, at, dir } = make(() => feed("0.2.0", { delta: { url: "https://x/other", sha256: "b" } }));
  u.tick(); u.tick(); await settle();
  assert.equal(u.state.phase, "found"); assert.deepEqual([calls, at.urls], [[], []]); const one = u.load("0.2.0"); u.load("0.2.0"); assert.equal(u.state.phase, "loading"); await one;
  assert.equal(u.state.phase, "checking"); u.install(); u.cancel(); await u.load("0.2.0"); assert.equal(u.state.phase, "checking"); assert.equal(calls.length, 2); assert.equal(calls[1], "check"); assert.deepEqual(at.urls, ["https://x/v0.2.0/HangarDive.zip"]);
  // The updater gets what was compared, from the disk and from nowhere else.
  const own = JSON.parse(readFileSync(fileURLToPath(calls[0]), "utf8")), next = own.releases[0].updateTo; assert.equal(own.currentRelease, "0.2.0"); assert.ok(next.url.startsWith("file:///")); assert.deepEqual(Object.keys(next).sort(), ["sha256", "url", "version"]); assert.equal(readFileSync(fileURLToPath(next.url), "utf8"), ZIP);
  up.emit("update-downloaded"); assert.match(u.state.text, /0\.2\.0 is ready/); assert.deepEqual(readdirSync(dir), []);
  at.now += 9e9; u.tick(); await u.look(); up.emit("error", new Error("late")); assert.equal(u.state.phase, "ready"); assert.equal(at.asked, 1);
  u.install(); assert.equal(calls.at(-1), "install");
});
test("the same, an older or a too new version is not loaded", async () => {
  for (const [f, text] of [[feed("0.1.0"), /latest version/], [feed("0.0.9"), /latest version/], [feed("0.2.0", { minimumSystemVersion: "16.0" }), /needs macOS 16\.0/]] as const) {
    const { u, calls } = make(() => f); await u.look(); assert.equal(u.state.phase, "latest"); assert.match(u.state.text, text); assert.deepEqual(calls, []);
  }
});
test("once a day, after a failure once an hour, and never by itself when switched off", async () => {
  let bad = true; const { u, at } = make(() => { if (bad) throw new Error("offline"); return feed("0.1.0"); });
  u.tick(); await settle(); assert.match(u.state.text, /offline/); u.tick(); await settle(); assert.equal(at.asked, 1);
  bad = false; at.now += 3600000; u.tick(); await settle(); assert.equal(at.asked, 2);
  at.now += 23 * 3600000; u.tick(); await settle(); assert.equal(at.asked, 2); at.now += 3600000; u.tick(); await settle(); assert.equal(at.asked, 3);
  at.wanted = false; at.now += 9e9; u.tick(); await settle(); assert.equal(at.asked, 3); await u.look(); assert.equal(at.asked, 4);
});
test("nonsense, a refusal by macOS and a build from source", async () => {
  for (const x of [null, "hi", {}, { currentRelease: "0.2.0" }, { currentRelease: "0.2.0; rm", releases: [] }, feed("0.2.0", { minimumSystemVersion: undefined }), feed("0.2.0", { sha256: "x" }), feed("0.2.0", { version: "0.3.0" }), feed("0.2.0", { url: "" })]) { const { u, calls } = make(() => x); await u.look(); assert.equal(u.state.phase, "failed"); assert.deepEqual(calls, []); }
  const a = make(() => feed("0.2.0"), { movable: () => true }); await a.u.look(); await loaded(a); a.up.emit("error", new Error("read-only volume")); assert.match(a.u.state.text, /Applications folder/);
  const c = make(() => feed("0.2.0")); await loaded(c); c.up.emit("error", new Error("bad signature")); assert.match(c.u.state.text, /0\.2\.0 was not installed: bad signature/);
  const b = make(() => feed("0.2.0"), { feed: "" }); b.u.tick(); await b.u.look(); assert.equal(b.u.state.phase, "off"); assert.equal(b.at.asked, 0);
});
test("a release published in between, and a restart that fails", async () => {
  const a = make((url) => url.includes("v0.2.0") ? feed("0.3.0", { minimumSystemVersion: "16.0" }) : feed("0.2.0")); await a.u.look(); await a.u.load("0.2.0"); assert.match(a.u.state.text, /not complete/); assert.deepEqual(a.at.urls, []); assert.deepEqual(a.calls, []);
  const { u, up, calls } = make(() => feed("0.2.0")); let shown = 0; u.stuck = () => { shown++; };
  await loaded({ u, up, calls } as any); up.emit("update-downloaded"); up.emit("error", new Error("late")); assert.equal(shown, 0);
  u.install(); u.install(); assert.equal(calls.filter((c) => c === "install").length, 1); up.emit("error", new Error("disk full")); assert.equal(shown, 1); assert.equal(u.state.phase, "ready"); assert.match(u.state.text, /disk full/);
  u.install(); assert.equal(calls.filter((c) => c === "install").length, 2);
});
test("once a day also over restarts, but a version that was found is looked for again until it is there", async () => {
  const file = join(dir, "last-look"); let at = 1e12; const start = (v: string) => make(() => feed(v), { file, now: () => at });
  const a = start("0.1.0"); a.u.tick(); await settle(); assert.equal(a.u.state.phase, "latest"); assert.equal(a.at.asked, 1);
  at += 23 * 3600000; const b = start("0.2.0"); assert.match(b.u.state.text, /^Last looked on /); b.u.tick(); await settle(); assert.equal(b.at.asked, 0);
  at += 3600000; b.u.tick(); await settle(); assert.equal(b.u.state.phase, "found");
  const c = start("0.2.0"); c.u.tick(); await settle(); assert.equal(c.at.asked, 1);
  for (const bad of ["", "x", String(at + 9e9)]) { writeFileSync(file, bad); const d = start("0.1.0"); d.u.tick(); await settle(); assert.equal(d.at.asked, 1, bad); }      // damaged, or the clock was changed
});
test("the person looks: and is only told: they load it, or they skip this one version", async () => {
  const dir = mkdtempSync(join(tmpdir(), "u-")), skip = join(dir, "skipped"); let version = "0.2.0";
  const { u, up, calls, at } = make((url) => feed(url.includes("/v") ? /v([\d.]+)\//.exec(url)![1] : version), { skip, file: join(dir, "last") });
  await u.look(true); assert.equal(u.state.phase, "found"); assert.match(u.state.text, /0\.2\.0 is available/); assert.deepEqual(calls, []);
  u.skip("9.9.9"); await u.load("9.9.9"); assert.equal(u.state.phase, "found");
  u.skip("0.2.0"); assert.equal(u.state.phase, "latest"); assert.match(u.state.text, /skipped/);
  at.now += 9e9; u.tick(); await settle(); assert.match(u.state.text, /skipped/); assert.deepEqual(calls, []);           // not by itself either
  await u.look(true); assert.equal(u.state.phase, "found");                                                                    // but it can be had again
  await u.load("0.2.0"); assert.equal(u.state.phase, "checking"); assert.equal(calls.length > 0, true); up.emit("update-downloaded"); assert.equal(u.state.phase, "ready");
  const b = make((url) => feed(url.includes("/v") ? "0.3.0" : "0.3.0"), { skip }); b.u.tick(); await settle(); assert.equal(b.u.state.phase, "found"); assert.deepEqual(b.calls, []);      // a newer one is offered
  const c = make(() => feed("0.2.0"), { skip }); c.u.tick(); void c.u.look(true); await settle(); assert.equal(c.u.state.phase, "found");
});
/** A server that sends when the test says so, and ends a request that is called off. */
const slow = () => { const s = { c: null as unknown as ReadableStreamDefaultController<Uint8Array>, aborted: 0, load: async (_: string, signal: AbortSignal) => { const body = new ReadableStream<Uint8Array>({ start(c) { s.c = c; signal.addEventListener("abort", () => { s.aborted++; c.error(new Error("aborted")); }); } }); return reply(body, { "content-length": "150000000" }); } }; return s; };
const bytes = (n: number) => new Uint8Array(n);
const has = async (f: () => unknown) => { for (const end = Date.now() + 5000; !f(); await new Promise((r) => setTimeout(r, 2))) if (Date.now() > end) assert.fail("waited too long"); };
test("while it loads: how much of how much, and Cancel leaves nothing behind and offers it again", async () => {
  const s = slow(), m = make(() => feed("0.2.0"), { load: s.load }), { u, calls, at, dir } = m; await u.look(); const gone = u.load("0.2.0"); await has(() => s.c);
  assert.equal(u.state.far, undefined); s.c.enqueue(bytes(15e6)); await has(() => at.far); assert.deepEqual(u.state.far, { part: 0.1, more: "10 %, 15 of 150 MB" }); assert.equal(readdirSync(dir).length, 1);
  for (let i = 0; i < 20; i++) { s.c.enqueue(bytes(1000)); await settle(); } assert.ok(at.far < 3);                      // not with every piece
  const first = s.c; u.cancel(); assert.equal(u.state.phase, "found"); assert.match(u.state.text, /is available/); assert.equal(u.state.far, undefined);
  // The next load may begin before the last one is gone, and neither gets in the way of the other.
  const again = u.load("0.2.0"); await gone; await has(() => s.c !== first); assert.equal(u.state.phase, "loading"); assert.equal(s.aborted, 1); assert.deepEqual(calls, []);
  u.cancel(); await again; assert.equal(u.state.phase, "found"); assert.deepEqual(readdirSync(dir), []); assert.deepEqual(calls, []);
});
test("Cancel before the first byte", async () => {
  const m = make((url, signal) => (url.includes("/v") ? new Promise((_, no) => { signal!.addEventListener("abort", () => no(new Error("aborted"))); }) : feed("0.2.0"))); await m.u.look(); const gone = m.u.load("0.2.0"); m.u.cancel(); await gone;
  assert.equal(m.u.state.phase, "found"); assert.deepEqual([m.at.urls, m.calls], [[], []]);
});
test("nothing arrives any more: it says so, and Try Again loads it", async () => {
  const s = slow(); let dead = true; const m = make(() => feed("0.2.0"), { idle: 1500, load: async (url, signal) => (dead ? s.load(url, signal) : reply()) }); await m.u.look(); const t = Date.now(), gone = m.u.load("0.2.0"); await has(() => s.c);
  for (let i = 0; i < 6; i++) { await new Promise((r) => setTimeout(r, 300)); s.c.enqueue(bytes(10)); }                    // slow is not silent
  await gone; assert.ok(Date.now() - t > 3000); assert.equal(m.u.state.phase, "failed"); assert.match(m.u.state.text, /0\.2\.0 was not installed: nothing has arrived/); assert.equal(s.aborted, 1); assert.deepEqual(readdirSync(m.dir), []); assert.deepEqual(m.calls, []);
  dead = false; await m.u.load("0.2.0"); assert.equal(m.u.state.phase, "checking");
});
test("Try Again looks first: a version that came meanwhile is offered and not loaded", async () => {
  let version = "0.2.0"; const m = make((url) => feed(/v([\d.]+)\//.exec(url)?.[1] ?? version), { load: async () => reply("", {}, 503) }); await m.u.look(); await m.u.load("0.2.0"); assert.match(m.u.state.text, /0\.2\.0 was not installed: the server answered 503/);
  version = "0.3.0"; await m.u.load("0.2.0"); assert.deepEqual([m.u.state.phase, m.u.state.version], ["found", "0.3.0"]); assert.deepEqual(m.calls, []);
});
test("a file that is not the published one never reaches the updater", async () => {
  for (const [body, size] of [["the old version", 15], ["the new versio", 14], ["", 0], [`${ZIP}!`, 16]] as const) {
    const m = make(() => feed("0.2.0"), { load: async () => reply(body, { "content-length": String(size) }) }); await m.u.look(); await m.u.load("0.2.0");
    assert.equal(m.u.state.phase, "failed"); assert.match(m.u.state.text, /damaged or not the published one/); assert.deepEqual(m.calls, []); assert.deepEqual(readdirSync(m.dir), []);
  }
  // Without a length there is no percentage, but the checksum counts all the same.
  const n = make(() => feed("0.2.0"), { load: async () => reply(ZIP, {}) }); await loaded(n);
  const o = slow(), p = make(() => feed("0.2.0"), { load: async (url, signal) => new Response((await o.load(url, signal)).body) }); await p.u.look(); const gone = p.u.load("0.2.0"); await has(() => o.c); o.c.enqueue(bytes(5e6)); await has(() => p.at.far); assert.deepEqual(p.u.state.far, { part: null, more: "5 MB" }); p.u.cancel(); await gone;
  // Where nothing can be changed, it says so before it loads.
  const r = make(() => feed("0.2.0"), { fixed: () => true, movable: () => true }); await r.u.look(); await r.u.load("0.2.0"); assert.match(r.u.state.text, /Applications folder/); assert.deepEqual(r.at.urls, []);
});
test("what an earlier start left behind is gone, and nothing else", () => {
  const dir = mkdtempSync(join(tmpdir(), "ul-")), other = join(dir, "other"); const half = join(dir, "update", randomUUID()); mkdirSync(half, { recursive: true }); writeFileSync(join(half, "HangarDive.zip"), "half"); writeFileSync(join(dir, "update/mine"), ""); writeFileSync(other, "");
  make(() => feed("0.2.0"), { dir: join(dir, "update") }); assert.deepEqual([readdirSync(dir).sort(), readdirSync(join(dir, "update"))], [["other", "update"], ["mine"]]);
});
test("after the restart it says that the new version is there, once", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ul-")), seen = join(dir, "last-version"), start = (version: string, before = true) => make(() => feed("0.1.0"), { version, seen, before }).u;
  assert.equal(start("0.5.0", false).updated, false); assert.equal(start("0.5.0").updated, false);                                        // the first start ever
  const u = start("0.6.0"); assert.equal(u.updated, true); assert.match(u.state.text, /was updated/); assert.equal(start("0.6.0").updated, false); assert.equal(start("0.5.0").updated, false);
  rmSync(seen); assert.equal(start("0.6.0").updated, true);                                              // from a version that did not write this down
});
test("the installed app forgets every variable that is for tests, except the one its own test needs", () => {
  const used = new Set(["app", "core", "platform"].flatMap((d) => readdirSync(join("src", d)).flatMap((f) => [...readFileSync(join("src", d, f), "utf8").matchAll(/env\.(HANGARDIVE_\w+)/g)].map((m) => m[1])))); assert.ok(used.size > 5);
  const run = (packed: boolean) => JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", `import { registerHooks } from "node:module";
    registerHooks({ resolve: (s, c, next) => (s === "electron" ? { url: "data:text/javascript,export const app = { isPackaged: ${packed}, commandLine: { removeSwitch() {} } }", shortCircuit: true } : next(s, c)) });
    await import("./src/app/packaged.ts"); console.log(JSON.stringify(Object.keys(process.env).filter((k) => k.startsWith("HANGARDIVE_"))));`], { env: { PATH: process.env.PATH, ...Object.fromEntries([...used].map((k) => [k, "/x"])) }, encoding: "utf8" }));
  assert.deepEqual(run(true), ["HANGARDIVE_TEST_PAGE"]); assert.equal(run(false).length, used.size);
});
test("the app for other people runs no code from NODE_OPTIONS and opens no inspector, but still is the Node of hangardive-mcp", () => {
  const from = "node_modules/electron/dist/Electron.app"; if (!existsSync(from)) execFileSync(process.execPath, ["node_modules/electron/install.js"]);
  const app = join(dir, "E.app"), hit = join(dir, "hit"), hook = join(dir, "hook.cjs"), main = join(dir, "main.cjs"); execFileSync("cp", ["-Rc", from, app]);
  writeFileSync(hook, `require("fs").writeFileSync(${JSON.stringify(hit)}, "")`); writeFileSync(main, `console.log("here"); process.exit()`); writeFileSync(join(dir, "package.json"), '{"main":"main.cjs"}');
  const run = (args: string[], env = {}) => { rmSync(hit, { force: true }); const r = spawnSync(join(app, "Contents/MacOS/Electron"), args, { env: { PATH: process.env.PATH, HOME: dir, TMPDIR: dir, NODE_OPTIONS: `--require=${hook}`, ...env }, encoding: "utf8", timeout: 30000 }); return { said: r.stdout.trim(), hooked: existsSync(hit), inspector: /Debugger listening/.test(r.stderr) }; };
  const asApp = ["--inspect=0", "--use-mock-keychain", `--user-data-dir=${join(dir, "data")}`, dir], sign = () => { for (const p of ["Contents/Frameworks/Electron Framework.framework", ""]) execFileSync("codesign", ["-f", "-s", "-", join(app, p)], { stdio: "ignore" }); };
  assert.deepEqual(open(app), ["NodeOptions", "NodeCliInspect"]); assert.deepEqual(run(asApp), { said: "here", hooked: true, inspector: true });
  close(app); sign(); assert.deepEqual(open(app), []); assert.equal(open(from).length, 2); assert.deepEqual(run(asApp), { said: "here", hooked: false, inspector: false });
  assert.deepEqual(run([main], { ELECTRON_RUN_AS_NODE: "1" }), { said: "here", hooked: false, inspector: false });
});
test("the app for other people opens no debugging port and no pipe, a test build keeps both", async () => {
  const from = "node_modules/electron/dist/Electron.app"; if (!existsSync(from)) execFileSync(process.execPath, ["node_modules/electron/install.js"]);
  // Packaged is what Electron says of a program that is not named Electron.
  // The real path: a page's sandbox refuses an app it reaches through a link, such as /tmp.
  const app = join(realpathSync(dir), "H.app"), code = join(app, "Contents/Resources/app"), exe = join(app, "Contents/MacOS/HangarDive"); execFileSync("cp", ["-Rc", from, app]); renameSync(join(app, "Contents/MacOS/Electron"), exe);
  execFileSync("plutil", ["-replace", "CFBundleExecutable", "-string", "HangarDive", join(app, "Contents/Info.plist")]); mkdirSync(join(code, "src/app"), { recursive: true }); copyFileSync("src/app/packaged.ts", join(code, "src/app/packaged.ts")); writeFileSync(join(code, "package.json"), '{"type":"module","main":"main.mjs"}');
  // "ready" after a page is there, and after each line on stdin another one: by then Chromium has had time for what came before.
  writeFileSync(join(code, "main.mjs"), `import "./src/app/packaged.ts"; import { app, BrowserWindow } from "electron";
    // Where the start is, on stderr: if this fails or hangs, the test can say how far it came.
    const at = (what) => process.stderr.write("[start] " + what + "\\n"), failed = (e) => { at("failed: " + (e?.stack ?? e)); app.exit(1); };
    const page = async () => { const w = new BrowserWindow({ show: false }); at("loading a page"); await w.loadURL("data:text/html,x"); at("page loaded"); };
    at("waiting for ready");
    app.whenReady().then(async () => { at("ready"); await page(); console.log("ready", app.isPackaged); process.stdin.once("data", () => page().then(() => app.quit(), failed)); process.stdin.once("end", () => app.exit(1)); }).catch(failed);`);      // "end": the test is gone
  execFileSync("codesign", ["-f", "-s", "-", app], { stdio: "ignore" });
  const run = async (arg: string, answers: boolean) => {
    const c = spawn(exe, ["--use-mock-keychain", `--user-data-dir=${mkdtempSync(join(dir, "d-"))}`, arg], { env: { PATH: process.env.PATH, HOME: dir, TMPDIR: dir }, stdio: ["pipe", "pipe", "pipe", "pipe", "pipe"], detached: true });      // a group of its own, with all it starts
    let said = "", piped = ""; c.stdout!.on("data", (d) => { said += d; }); c.stderr!.on("data", (d) => { said += d; }); (c.stdio[4] as NodeJS.ReadableStream).on("data", (d) => { piped += d; }); (c.stdio[3] as NodeJS.WritableStream).on("error", () => {});
    let ended = ""; c.once("error", (e) => { ended ||= `it did not start: ${e.message}`; }); c.once("exit", (code, signal) => { ended ||= `it ended with code ${code}, signal ${signal}`; });
    let closed = false; const gone = new Promise<void>((r) => c.once("close", () => { closed = true; r(); })), until = async (f: () => unknown, over = () => ended) => {
      for (const end = Date.now() + 30000; !f(); await new Promise((r) => setTimeout(r, 20))) if (over() || Date.now() > end) {
        const why = ended || "nothing after 30 s, still running";
        if (c.exitCode === null && !c.signalCode) try { process.kill(-c.pid!, "SIGKILL"); } catch { /* nothing of it is there */ }      // later its number may be somebody else's
        // Then everything it said is here. Whatever still holds its output is not waited for longer than this.
        await Promise.race([gone, new Promise((r) => setTimeout(r, 5000))]); for (const s of c.stdio) (s as { destroy?: () => void } | null)?.destroy?.();
        assert.fail(`${arg}: ${why}\n${said}`);
      }
    };
    try {
      await until(() => said.includes("ready true")); (c.stdio[3] as NodeJS.WritableStream).write('{"id":1,"method":"Browser.getVersion"}\0'); if (answers) await until(() => (arg.includes("port") ? said.includes("DevTools listening") : piped.includes("product")));
      // The second page too has to load, and the app to end by itself.
      c.stdin!.write("go\n"); await until(() => closed, () => "");
      assert.ok(ended === "it ended with code 0, signal null" && said.split("[start] page loaded").length === 3, `${arg}: after "go" ${ended}\n${said}`);
    } finally { c.kill(); }
    return { port: said.includes("DevTools listening"), pipe: piped.includes("product") };
  };
  for (const arg of ["--remote-debugging-port=0", "--remote-debugging-pipe"]) assert.deepEqual(await run(arg, false), { port: false, pipe: false }, arg);
  // The tests drive a test build through these, so there they stay.
  writeFileSync(join(code, "test-build"), ""); execFileSync("codesign", ["-f", "-s", "-", app], { stdio: "ignore" });
  assert.equal((await run("--remote-debugging-port=0", true)).port, true); assert.equal((await run("--remote-debugging-pipe", true)).pipe, true);
});
test("a restart that throws at once leaves the version ready, and says so", async () => {
  const { u } = make(() => feed("0.2.0"), { updater: Object.assign(new EventEmitter(), { setFeedURL() {}, checkForUpdates() {}, quitAndInstall() { throw new Error("no app"); } }) as any }); let shown = 0; u.stuck = () => { shown++; };
  await u.look(); await u.load("0.2.0"); (u as any).p.updater.emit("update-downloaded"); u.install(); assert.deepEqual([u.state.phase, u.trouble, shown], ["ready", true, 1]); assert.match(u.state.text, /no app/);
});
