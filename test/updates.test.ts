import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { close, open } from "../scripts/fuses.ts";
import { newer, Updates } from "../src/app/updates.ts";

const dir = mkdtempSync(join(tmpdir(), "up-")); after(() => rmSync(dir, { recursive: true, force: true }));

const feed = (v: string, more = {}) => ({ currentRelease: v, releases: [{ version: v, updateTo: { version: v, url: `https://x/v${v}/HangarDive.zip`, minimumSystemVersion: "15.0", sha256: "a".repeat(64), ...more } }] });
function make(answer: (url: string) => unknown, more: Partial<ConstructorParameters<typeof Updates>[0]> = {}) {
  const calls: string[] = [], up = Object.assign(new EventEmitter(), { setFeedURL: (o: { url: string }) => { calls.push(o.url); }, checkForUpdates: () => { calls.push("check"); }, quitAndInstall: () => { calls.push("install"); } });
  const at = { now: 1e12, wanted: true, asked: 0 };
  const u = new Updates({ version: "0.1.0", system: "15.2", feed: "https://x/update.json", updater: up, get: async (url) => { if (url === "https://x/update.json") at.asked++; return answer(url); }, wanted: () => at.wanted, tell: () => {}, movable: () => false, now: () => at.now, ...more });
  return { u, up, calls, at };
}
const settle = () => new Promise((r) => setImmediate(r));

test("versions compare by number", () => {
  for (const [a, b, yes] of [["0.2.0", "0.1.9", true], ["0.10.0", "0.9.0", true], ["1.0.0", "1.0.0", false], ["0.1.0", "0.2.0", false], ["16.0", "15.6.1", true], ["15", "14", false], ["x", "0.1.0", false], [undefined, "0.1.0", false]] as const) assert.equal(newer(a, b), yes, `${a} ${b}`);
});
test("a newer version is offered, loaded once when the person says so, then waits", async () => {
  const { u, up, calls, at } = make(() => feed("0.2.0"));
  u.tick(); u.tick(); await settle();
  assert.equal(u.state.phase, "found"); assert.deepEqual(calls, []); u.load("0.2.0"); u.load("0.2.0"); await settle();
  assert.equal(u.state.phase, "loading"); u.install(); assert.deepEqual(calls, ["https://x/v0.2.0/update.json", "check"]);
  up.emit("update-downloaded"); assert.match(u.state.text, /0\.2\.0 is ready/);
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
  const a = make(() => feed("0.2.0"), { movable: () => true }); await a.u.look(); a.u.load("0.2.0"); await settle(); a.up.emit("error", new Error("read-only volume")); assert.match(a.u.state.text, /Applications folder/);
  const c = make(() => feed("0.2.0")); await c.u.look(); c.u.load("0.2.0"); await settle(); c.up.emit("error", new Error("bad signature")); assert.match(c.u.state.text, /0\.2\.0 was not installed: bad signature/);
  const b = make(() => feed("0.2.0"), { feed: "" }); b.u.tick(); await b.u.look(); assert.equal(b.u.state.phase, "off"); assert.equal(b.at.asked, 0);
});
test("a release published in between, and a restart that fails", async () => {
  const a = make((url) => url.includes("v0.2.0") ? feed("0.3.0", { minimumSystemVersion: "16.0" }) : feed("0.2.0")); await a.u.look(); a.u.load("0.2.0"); await settle(); assert.match(a.u.state.text, /not complete/); assert.deepEqual(a.calls, []);
  const { u, up, calls } = make(() => feed("0.2.0")); let shown = 0; u.stuck = () => { shown++; };
  await u.look(); u.load("0.2.0"); await settle(); up.emit("update-downloaded"); up.emit("error", new Error("late")); assert.equal(shown, 0);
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
  await u.load("0.2.0"); assert.equal(u.state.phase, "loading"); assert.equal(calls.length > 0, true); up.emit("update-downloaded"); assert.equal(u.state.phase, "ready");
  const b = make((url) => feed(url.includes("/v") ? "0.3.0" : "0.3.0"), { skip }); b.u.tick(); await settle(); assert.equal(b.u.state.phase, "found"); assert.deepEqual(b.calls, []);      // a newer one is offered
  const c = make(() => feed("0.2.0"), { skip }); c.u.tick(); void c.u.look(true); await settle(); assert.equal(c.u.state.phase, "found");
});
test("the installed app forgets every variable that is for tests, except the one its own test needs", () => {
  const used = new Set(["app", "core", "platform"].flatMap((d) => readdirSync(join("src", d)).flatMap((f) => [...readFileSync(join("src", d, f), "utf8").matchAll(/env\.(HANGARDIVE_\w+)/g)].map((m) => m[1])))); assert.ok(used.size > 5);
  const run = (packed: boolean) => JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", `import { registerHooks } from "node:module";
    registerHooks({ resolve: (s, c, next) => (s === "electron" ? { url: "data:text/javascript,export const app = { isPackaged: ${packed} }", shortCircuit: true } : next(s, c)) });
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
test("a restart that throws at once leaves the version ready, and says so", async () => {
  const { u } = make(() => feed("0.2.0"), { updater: Object.assign(new EventEmitter(), { setFeedURL() {}, checkForUpdates() {}, quitAndInstall() { throw new Error("no app"); } }) as any }); let shown = 0; u.stuck = () => { shown++; };
  await u.look(); u.load("0.2.0"); await settle(); (u as any).p.updater.emit("update-downloaded"); u.install(); assert.deepEqual([u.state.phase, u.trouble, shown], ["ready", true, 1]); assert.match(u.state.text, /no app/);
});
