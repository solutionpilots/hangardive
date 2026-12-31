// Real updates between two signed builds, from a server that redirects like GitHub. See docs/development/releasing.md for how to make them.
// Run: node test/update.mjs OLD/dist/test NEW/dist/test      Both are test builds, as the test drives the app through --inspect, with another bundle ID and name than the installed app.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { _electron } from "playwright-core";
const [from, to] = process.argv.slice(2).map((p) => resolve(p)), dir = mkdtempSync(join(tmpdir(), "hd-update-")), at = join(dir, "HangarDive.app"), t = Date.now(), say = (x) => console.log(`${Math.round((Date.now() - t) / 1000)} s  ${x}`);
const plist = (k, app = at) => execFileSync("plutil", ["-extract", k, "raw", "-o", "-", join(app, "Contents/Info.plist")]).toString().trim(), version = () => { try { return plist("CFBundleShortVersionString"); } catch { return ""; } };
const old = plist("CFBundleShortVersionString", join(from, "release/HangarDive.app")), next = JSON.parse(readFileSync(join(to, "update.json"), "utf8")).currentRelease;
assert.notEqual(plist("CFBundleIdentifier", join(from, "release/HangarDive.app")), "com.solutionpilots.hangardive");
// An old version from before the progress is only tried with what it can do.
const shows = readFileSync(join(from, "release/HangarDive.app/Contents/Resources/app/src/app/settings.html"), "utf8").includes("update-bar"), says = readFileSync(join(to, "release/HangarDive.app/Contents/Resources/app/src/app/settings.html"), "utf8").includes("update-bar");
let zip = join(to, "HangarDive.zip"), info = join(to, "update.json"), app, hold = false, asked = 0;
const server = createServer((q, r) => {
  if (q.url.startsWith("/file/")) { const f = q.url.endsWith(".zip") ? zip : info; if (f === zip) asked++; const size = statSync(f).size, half = hold && f === zip; r.writeHead(200, { "content-type": "application/octet-stream", "content-length": size }); createReadStream(f, half ? { end: Math.floor(size / 2) - 1 } : {}).pipe(r, { end: !half }); }
  else if (q.url.startsWith("/old/")) { r.writeHead(404); r.end(); }
  else { r.writeHead(302, { location: `/file/${q.url.split("/").pop()}` }); r.end(); }
});
const until = async (f, ms, what) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 300))) { const x = await f(); if (x) return x; } throw new Error(`waited too long: ${what}`); };
const running = () => spawnSync("pgrep", ["-f", join(at, "Contents/MacOS/HangarDive")]).stdout.toString().split("\n").filter(Boolean).map(Number);
const fresh = async () => { rmSync(at, { recursive: true, force: true }); execFileSync("ditto", [join(from, "release/HangarDive.app"), at]); assert.equal(version(), old); asked = 0;
  app = await _electron.launch({ executablePath: join(at, "Contents/MacOS/HangarDive"), args: ["--background", "--use-mock-keychain"], cwd: "/", env: { HOME: process.env.HOME, PATH: "/usr/bin:/bin", TMPDIR: process.env.TMPDIR } }); const win = await app.firstWindow();
  const opened = app.waitForEvent("window"); await app.evaluate(({ Menu }) => { Menu.getApplicationMenu().items[0].submenu.items.find((i) => i.label === "Check for Updates…").click(); }); const settings = await opened; await text(settings, "is available");
  await settings.waitForTimeout(1500); assert.equal(asked, 0, "loaded without being told to");
  // A version that does not write down that it ran leaves what a later one wrote.
  if (!shows) rmSync(join(await app.evaluate(({ app }) => app.getPath("userData")), "last-version"), { force: true }); await settings.click("#update-go"); return { win, settings }; };
const kept = async () => { const at = join(await app.evaluate(({ app }) => app.getPath("userData")), "update"); return existsSync(at) ? readdirSync(at) : []; };
const text = (s, r) => s.waitForFunction((x) => new RegExp(x).test(document.getElementById("update-text").textContent), r, { timeout: 90000 });
try {
  const port = Number(new URL(readFileSync(join(from, "release/HangarDive.app/Contents/Resources/app/update-feed"), "utf8")).port); await new Promise((ok) => server.listen(port, "127.0.0.1", ok));
  { hold = shows; const { win, settings } = await fresh();
    if (shows) { for (const [p, id] of [[settings, "#update-far"], [win, "#update small"]]) await p.waitForFunction((id) => /^(49|50) %, \d+ of \d+ MB/.test(document.querySelector(id).textContent), id); say(`half of it: ${await settings.textContent("#update-far")}`); await settings.click("#update-skip"); await text(settings, "is available"); await until(async () => !(await kept()).length, 5000, "nothing kept after Cancel"); say("cancelled"); hold = false; await settings.waitForTimeout(600); await settings.click("#update-go"); }
    const t = Date.now(); await text(settings, "is ready"); say(`loaded and checked in ${Date.now() - t} ms`); assert.deepEqual(await kept(), []); assert.equal(version(), old); await app.close(); await until(() => version() === next, 60000, "installed after quitting"); execFileSync("codesign", ["--verify", "--deep", "--strict", at]); assert.deepEqual(running(), []); say(`quit: ${old} became ${next}`);
    if (says) { app = await _electron.launch({ executablePath: join(at, "Contents/MacOS/HangarDive"), args: ["--background", "--use-mock-keychain"], cwd: "/", env: { HOME: process.env.HOME, PATH: "/usr/bin:/bin", TMPDIR: process.env.TMPDIR } }); const w = await app.firstWindow(); await w.waitForFunction((v) => document.querySelector("#update p").textContent === `HangarDive was updated to version ${v}.`, next); say("it says so"); await app.close(); await until(() => !running().length, 10000, "closed"); } }
  { const { win, settings } = await fresh(); await text(settings, "is ready"); await win.waitForSelector("#update-go", { state: "visible", timeout: 90000 }); await win.click("#update-go").catch(() => {});
    await until(() => version() === next, 60000, "installed after Restart"); const pid = (await until(() => running().length && running(), 30000, "opened again"))[0]; await new Promise((r) => setTimeout(r, 3000)); assert.ok(running().includes(pid)); say(`restart: ${next} runs by itself`); for (const p of running()) process.kill(p); await until(() => !running().length, 10000, "closed"); }
  { const bad = join(dir, "bad"); execFileSync("ditto", [join(to, "release/HangarDive.app"), join(bad, "HangarDive.app")]); execFileSync("codesign", ["-f", "-s", "-", join(bad, "HangarDive.app")], { stdio: "ignore" }); zip = join(dir, "bad.zip"); execFileSync("ditto", ["-c", "-k", "--keepParent", join(bad, "HangarDive.app"), zip]);
    // With its own checksum, or that would stop it before macOS looks at the signature.
    info = join(dir, "bad.json"); writeFileSync(info, readFileSync(join(to, "update.json"), "utf8").replace(/"sha256":"\w+"/, `"sha256":"${createHash("sha256").update(readFileSync(zip)).digest("hex")}"`));
    const { win, settings } = await fresh(); await text(settings, "was not installed: "); assert.match(await settings.textContent("#update-text"), /signature|requirement/i); say(`other signature refused: ${await settings.textContent("#update-text")}`); assert.match(await win.textContent("#update p"), /was not installed/); assert.equal(await win.textContent("#update-go"), "Try Again"); await app.close(); await new Promise((r) => setTimeout(r, 4000)); assert.equal(version(), old); assert.deepEqual(running(), []); }
  info = join(to, "update.json");
  if (shows) { const b = readFileSync(join(to, "HangarDive.zip")); b[b.length >> 1] ^= 1; zip = join(dir, "damaged.zip"); writeFileSync(zip, b); const { settings } = await fresh(); await text(settings, "damaged"); say(`one changed bit refused: ${await settings.textContent("#update-text")}`); assert.deepEqual(await kept(), []); await app.close(); await new Promise((r) => setTimeout(r, 4000)); assert.equal(version(), old); }
  say("all good");
} finally { await app?.close().catch(() => {}); for (const p of running()) process.kill(p); server.close(); server.closeAllConnections(); rmSync(dir, { recursive: true, force: true }); }
