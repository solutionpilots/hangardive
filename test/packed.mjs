// The built app from an empty start. Run: node test/packed.mjs FOLDER/HangarDive.app
// The app for other people has to start, answer over MCP, run nothing that NODE_OPTIONS or --inspect bring, and open no debugging port or pipe.
// A test build (TEST_BUILD=1, see scripts/make-app.sh) sets up its VM, does the test job, deletes everything. Downloads about 350 MB.
// DESKTOP=1 also gets the Linux desktop and lets real models write a file there. That needs ANTHROPIC_API_KEY and OPENROUTER_API_KEY, 12 GB of free space, and costs about a cent.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { _electron } from "playwright-core";
import { open } from "../scripts/fuses.ts";
const at = resolve(process.argv[2], "Contents"), data = mkdtempSync(join(tmpdir(), "hd-packed-")), t = Date.now(), say = (x) => console.log(`${Math.round((Date.now() - t) / 1000)} s  ${x}`);
const HOOKS = ["TEST_VM", "TEST_MACHINE", "TEST_DESKTOP", "TEST_FEED", "TEST_PANEL", "OP", "OLLAMA", "PROGRAMS", "LINGER"].map((n) => `HANGARDIVE_${n}`);
const executablePath = join(at, "MacOS/HangarDive"), args = ["--background", "--use-mock-keychain", `--user-data-dir=${data}`], env = { HOME: process.env.HOME, PATH: "/usr/bin:/bin", TMPDIR: process.env.TMPDIR, HANGARDIVE_TEST_PAGE: "1", ...Object.fromEntries(HOOKS.map((h) => [h, "/nonexistent"])) };
let app, p;
/** The MCP server with the app's own Node, and no other program in the way. */
async function mcp() {
  p = spawn(join(at, "Resources/app/scripts/hangardive-mcp"), { env: { HANGARDIVE_SOCKET: join(data, "mcp/app.sock"), PATH: "/usr/bin:/bin" }, stdio: ["pipe", "pipe", "inherit"] }); let out = "";
  p.stdout.on("data", (d) => { out += d; }); p.stdin.write('{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_jobs"}}\n');
  for (let n = 0; n < 50 && !out; n++) await new Promise((r) => setTimeout(r, 100));
  assert.match(out, /Add a provider with its API key/); say("MCP answers");
}
/** The app for other people. */
async function shipped() {
  const hook = join(data, "hook.cjs"), hit = join(data, "hit"); writeFileSync(hook, `require("fs").writeFileSync(${JSON.stringify(hit)}, "")`);
  const c = spawn(executablePath, ["--inspect=0", "--remote-debugging-port=0", "--remote-debugging-pipe", ...args], { cwd: "/", env: { ...env, NODE_OPTIONS: `--require=${hook}` }, stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"] }), gone = new Promise((r) => c.once("exit", r)); let err = "", piped = ""; c.stderr.on("data", (d) => { err += d; });
  c.stdio[4].on("data", (d) => { piped += d; }); c.stdio[3].on("error", () => {}); c.stdio[3].write('{"id":1,"method":"Browser.getVersion"}\0');
  try {
    for (let n = 0; n < 300 && !existsSync(join(data, "mcp/app.sock")); n++) { assert.equal(c.exitCode ?? c.signalCode, null, err); await new Promise((r) => setTimeout(r, 100)); }
    await mcp(); assert.doesNotMatch(err, /Debugger listening|DevTools listening/); assert.equal(piped, ""); assert.equal(existsSync(hit), false); say("no code from outside, no debugging");
  } finally { c.kill(); await gone; }
}
try { if (!open(resolve(process.argv[2])).length) await shipped(); else {
  app = await _electron.launch({ executablePath, args, cwd: "/", env });
  // Nothing in the environment can make the installed app run other code.
  assert.deepEqual(await app.evaluate((_, hooks) => hooks.filter((h) => process.env[h] !== undefined), HOOKS), []);
  const win = await app.firstWindow(), pic = process.env.PICTURES;
  await win.waitForSelector("#build", { state: "visible" }); if (pic) await win.screenshot({ path: `${pic}/setup.png` });
  assert.equal(await app.evaluate(({ app }) => app.getVersion()), JSON.parse(readFileSync(join(at, "Resources/app/package.json"), "utf8")).version); assert.equal(await win.isDisabled("#new .go"), true);
  await win.click("#build"); await win.waitForSelector("#setup-busy", { state: "visible", timeout: 5000 }).catch(async () => { throw new Error(await win.textContent("#setup-text")); }); say("setting up");
  await win.waitForFunction(() => document.getElementById("setup").hidden || !document.getElementById("build").hidden, null, { timeout: 900000 });
  assert.equal(await win.isVisible("#setup"), false, await win.textContent("#setup-text")); say(`VM ready, ${readdirSync(join(data, "vm"))}`);
  const status = (r) => win.waitForFunction((x) => new RegExp(x).test(document.getElementById("status").textContent), r, { timeout: 60000 });
  await win.evaluate(() => window.hangardive.start("upload")); await status("Waiting for approval"); say("first question");
  await win.check("#for-job"); await win.click("#yes"); await status("^Done"); say("job done");
  assert.deepEqual(readdirSync(join(data, "vm")).filter((f) => f.startsWith("job-")), []);
  await mcp();
  if (process.env.DESKTOP) {
    const opened = app.waitForEvent("window"); await win.evaluate(() => window.hangardive.settings("models")); const set = await opened; await set.waitForFunction(() => window.settings);
    await set.evaluate(async ([a, o]) => { const w = window.settings;
      await w.save({ id: "a", name: "Anthropic", style: "anthropic", url: "https://api.anthropic.com", models: ["claude-haiku-5-5"] }, a);
      await w.save({ id: "o", name: "OpenRouter", style: "chat", url: "https://openrouter.ai/api/v1", models: ["typesafe/jev-1.16"], decides: ["typesafe/jev-1.16"] }, o);
      await w.role("acts", { provider: "a", model: "claude-haiku-5-5" }); await w.role("checks", { provider: "o", model: "typesafe/jev-1.16" }); }, [process.env.ANTHROPIC_API_KEY, process.env.OPENROUTER_API_KEY]); await set.close();
    await win.click("#fresh"); await win.click("#machine"); await win.locator(".places button", { hasText: "Linux desktop" }).click(); await win.waitForSelector("#setup-busy", { state: "visible", timeout: 10000 }); say("getting the Linux desktop");
    await win.waitForFunction(() => document.getElementById("setup").hidden, null, { timeout: 1800000 });
    await win.waitForFunction(() => document.querySelector("#machine b").textContent === "Linux desktop", null, { timeout: 5000 }); say(`Linux desktop ready, ${readdirSync(join(data, "vm"))}`);
    // DESKTOP=5 runs the job five times: each has to end without a question.
    for (let n = 1; n <= Number(process.env.DESKTOP); n++) {
      if (n > 1) await win.click("#fresh");
      await win.fill("#what", "Open the text editor, write the word HANGAR and save it as word.txt in the home folder."); await win.click("#go");
      await win.waitForFunction(() => /^(Done|Stopped|Failed|Waiting|Needs)/.test(document.getElementById("status").textContent), null, { timeout: 120000 }); if (pic) await win.screenshot({ path: `${pic}/desktop.png` });
      assert.match(await win.textContent("#status"), /^Done/); say(`desktop job ${n} done: ${await win.textContent("#result")}`);
    }
  }
} } finally { p?.kill(); await app?.close(); rmSync(data, { recursive: true, force: true }); assert.ok(!existsSync(data)); }
say("all good");
