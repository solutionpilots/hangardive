// The real app with jobs in the browser, the real guest program in a Chromium of this computer in place of the VM. Needs scripts/build.sh and CHROMIUM or `npx playwright-core install chromium`. Run: npm run test:app
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createInterface } from "node:readline";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir, userInfo } from "node:os";
import { join, resolve } from "node:path";
import { after, afterEach, before, test } from "node:test";
import { _electron, type ElectronApplication, type Page } from "playwright-core";
import { fakeVm } from "./fake-vm.ts";
import { tidy } from "./tidy.ts";

let app: ElectronApplication, win: Page;
const data = mkdtempSync(join(tmpdir(), "hangardive-")); process.on("exit", () => rmSync(data, { recursive: true, force: true }));   // not the settings of the person
const pictures = process.env.PICTURES;                     // a folder, to look at the window afterwards
const shot = async (name: string) => { if (pictures) await win.screenshot({ path: `${pictures}/${name}.png` }); };
const start = (kind: string) => win.evaluate((k) => (window as any).hangardive.start(k), kind);
const vm = fakeVm();
const copies = () => readdirSync(vm.work).filter((f) => f.startsWith("job-"));
/** Chooses a menu item from a turn of the event loop, as a person's click comes, and once settings closed before are gone: else the item only shows them again.
 *  An evaluate of the test can also run in the middle of one of the app's events, and a window made right then, while another one closes, ends Electron.
 *  If settings are still open after 10 s, this fails and clicks nothing. */
const choose = (label: string) => app.evaluate(({ Menu, BrowserWindow }, label) => new Promise<void>((ok, fail) => {
  let n = 0;
  const go = () => {
    if (BrowserWindow.getAllWindows().some((w) => w.getTitle() === "Settings")) return void (n++ < 500 ? setTimeout(go, 20) : fail(new Error(`a Settings window is still open after 10 s, so “${label}” was not clicked`)));
    try { Menu.getApplicationMenu()!.items.flatMap((i) => i.submenu?.items ?? []).find((i) => i.label === label)!.click(); ok(); } catch (e) { fail(e); }
  };
  setTimeout(go, 0);
}), label);
const status = (t: RegExp) => win.waitForFunction((r) => new RegExp(r).test(document.getElementById("status")!.textContent!), t.source, { timeout: 40000 });

/** The small window above other programs. It is there from the first question on; in the tests it is transparent. */
const panel = async () => { for (;;) { const p = app.windows().find((w) => w.url().endsWith("/panel.html")); if (p) return p; await new Promise((ok) => setTimeout(ok, 50)); } };
const press = async (button: string) => { const p = await panel(); await p.waitForSelector(`${button}:enabled`, { state: "visible" }); await p.click(button); };

/** In place of the speech model: one small file from the fake server of the voice test. */
const WEIGHTS = "w".repeat(3000);
let modelAt = "";
/** In place of a new version: the feed sends a third and then the rest once `more` is called. */
const VERSION = Buffer.alloc(3e6, "v"); let more = () => {}, asked = 0;
let feed: ReturnType<typeof createServer>; const feedAt = () => `http://127.0.0.1:${(feed.address() as any).port}/update.json`;
/** What the app hears in place of the microphone. */
const spoken = join(data, "spoken.wav");
before(async () => {
  execFileSync("say", ["-v", "Samantha", "-o", spoken, "--data-format=LEI16@16000", "Open the orders page."]);
  feed = createServer((q, r) => { if (q.url === "/model/weights.bin") return r.end(WEIGHTS); if (q.url === "/v9/HangarDive.zip") { asked++; r.writeHead(200, { "content-length": VERSION.length }); r.write(VERSION.subarray(0, 1e6)); more = () => r.end(VERSION.subarray(1e6)); return; } r.end(JSON.stringify({ currentRelease: "9.8.7", releases: [{ version: "9.8.7", updateTo: { version: "9.8.7", url: feedAt().replace("update.json", "v9/HangarDive.zip"), minimumSystemVersion: "15.0", sha256: createHash("sha256").update(VERSION).digest("hex") } }] })); });
  await new Promise<void>((ok) => feed.listen(0, "127.0.0.1", ok)); feed.unref();
  writeFileSync(join(data, "speech.json"), JSON.stringify({ id: "tiny", folder: "tiny", program: "tiny", words: true, name: "Tiny", license: "none", about: "", from: feedAt().replace("update.json", "model/"), files: [{ path: "weights.bin", size: WEIGHTS.length, sha256: createHash("sha256").update(WEIGHTS).digest("hex") }] }));
  writeFileSync(join(data, "last-version"), "0.1.0");      // as if this start came after an update
  await launch();
});
async function launch() {
  app = await _electron.launch({ args: [".", "--background", "--use-mock-keychain", `--user-data-dir=${data}`], colorScheme: null, env: { ...process.env, ...vm.env, HANGARDIVE_TEST_PAGE: "1", HANGARDIVE_VOICE_FILE: spoken, HANGARDIVE_RECOGNIZER: resolve("test/bin/fake-parakeet"), HANGARDIVE_SPEECH_MODEL: join(data, "speech.json"), HANGARDIVE_FAKE_LOG: join(data, "recognised.log"), HANGARDIVE_TEST_FEED: feedAt(), HANGARDIVE_OP: resolve("test/bin/op"), OP_LOG: join(data, "op.log"), HANGARDIVE_PROGRAMS: resolve("test/bin/programs"), PROGRAMS_LOG: join(data, "claude.log") } as Record<string, string> });      // follows the system like the real app
  app.context().setDefaultTimeout(20000); win = await app.firstWindow();
  // Whether the window is in front must not depend on what else happens on this Mac.
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0] as any; w.isFocused = () => false; w.emit("blur"); });
  // Nobody sits here to touch the sensor. The test answers in place of the helper program and writes down what was asked.
  await app.evaluate(() => {
    const g = globalThis as any, cp = (process as any).getBuiltinModule("node:child_process");
    g.asked = []; g.confirm = true;
    cp.execFile = (file: string, args: string[], _: unknown, done: (e: Error | null) => void) => { g.asked.push([file.split("/").pop(), ...args]); setTimeout(() => done(g.confirm ? null : new Error("no")), 50); };
    (process as any).getBuiltinModule("node:module").syncBuiltinESMExports();
  });
}
after(() => app.close());
afterEach((t: any) => tidy(app, win, t.name));      // a test that fails on the way must not take the next ones with it

test("dark and light: the page follows the window", async () => {
  for (const [mode, dark] of [["dark", true], ["light", false], ["system", null]] as const) {
    const native = await app.evaluate(({ nativeTheme }, m) => { nativeTheme.themeSource = m; return nativeTheme.shouldUseDarkColors; }, mode);
    if (dark !== null) assert.equal(native, dark);
    await win.waitForFunction((d) => matchMedia("(prefers-color-scheme: dark)").matches === d, native);
  }
  if (process.env.THEME) await app.evaluate(({ nativeTheme }, t) => { nativeTheme.themeSource = t as "light" | "dark"; }, process.env.THEME);   // "light" or "dark", for the pictures
});
test("Claude Code is offered once on the start page and connected with one press, also in the settings", async () => {
  const log = join(data, "claude.log"), mine = resolve("scripts/hangardive-mcp"), at = () => { try { return readFileSync(log, "utf8").split("\n")[0]; } catch { return ""; } }, key = () => readFileSync(log, "utf8").split("\n")[1] ?? "";
  await win.waitForSelector("#offer:not([hidden])"); assert.match((await win.textContent("#offer p"))!, /^Claude Code is on this Mac/); await shot("offer"); assert.equal(at(), "");
  writeFileSync(`${log}.broken`, ""); await win.click("#offer-yes"); await win.waitForFunction(() => /The file is locked/.test(document.querySelector("#offer p")!.textContent!)); rmSync(`${log}.broken`);
  await win.click("#offer-yes"); await win.waitForFunction(() => /^Connected/.test(document.querySelector("#offer p")!.textContent!)); assert.equal(at(), mine); assert.equal(await win.evaluate(() => (window as any).hangardive.offer()), null);
  const opened = app.waitForEvent("window"); await win.evaluate(() => (window as any).hangardive.settings("programs")); const s = await opened, row = s.locator("[data-program=claude]");
  await row.getByText("Connected", { exact: true }).waitFor(); assert.match((await s.textContent("[data-program=codex]"))!, /Not found/);
  // The key is in the entry of the program only. The app keeps its hash, and an entry without the key is told apart.
  const first = key().replace("HANGARDIVE_KEY=", ""); assert.match(first, /^[\w-]{32}$/); assert.ok(!readFileSync(join(data, "settings.json"), "utf8").includes(first));
  writeFileSync(log, mine); await s.reload(); await s.evaluate(() => (document.querySelector("[data-tab=programs]") as HTMLElement).click()); await row.getByRole("button", { name: "Renew" }).click(); await row.getByText("Connected", { exact: true }).waitFor(); assert.match(key(), /^HANGARDIVE_KEY=[\w-]{32}$/); assert.ok(!key().includes(first)); if (pictures) await s.screenshot({ path: `${pictures}/programs.png` });
  await row.getByRole("button", { name: "Disconnect" }).click(); await row.getByText("Not connected").waitFor(); assert.equal(at(), "");
  const change = async () => (await s.evaluate(() => (window as any).settings.connect("claude", true))).error ?? "", old = "/Old/HangarDive.app/scripts/hangardive-mcp";
  writeFileSync(log, "/my/own/server"); assert.match(await change(), /of its own/); assert.equal(at(), "/my/own/server");
  writeFileSync(log, old); writeFileSync(`${log}.broken`, ""); assert.match(await change(), /The file is locked/); assert.equal(at(), old); rmSync(`${log}.broken`); await s.reload(); await s.evaluate(() => (document.querySelector("[data-tab=programs]") as HTMLElement).click()); await row.getByRole("button", { name: "Connect to This One" }).click(); await row.getByText("Connected", { exact: true }).waitFor(); assert.equal(at(), mine);
  assert.match((await s.evaluate(() => (window as any).settings.connect("rm", true))).error, /no such program/); await s.close();
});
test("the window has no access to Node", async () => {
  assert.equal(await win.evaluate(() => typeof (globalThis as any).require + typeof (globalThis as any).process), "undefinedundefined");
});
test("settings: key encrypted, never shown again, bound to its address; roles; test; same model warning", async () => {
  let heard = ""; const server = createServer((q, r) => { heard = String(q.headers.authorization); r.writeHead(401, { "content-type": "application/json" }); r.end("{}"); });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok)); const url = `http://127.0.0.1:${(server.address() as any).port}/v1`;
  const s = await openSettings();
  assert.equal(await s.locator("form").count(), 3); assert.match((await s.textContent("#warnings"))!, /Choose a model that acts/);      // nothing is chosen that cannot be used
  assert.deepEqual(await s.evaluate(async () => { const w = (window as any).settings, a = (await w.save({ id: "gate", name: "Gate", style: "chat", url: "http://127.0.0.1:9/v1", models: ["gpt-6-luna", "anthropic/claude-haiku-5.5"] }, "")).ok, b = (await w.remove("gate")).ok; return [a.acts, a.checks, b.acts]; }), [{ provider: "gate", model: "anthropic/claude-haiku-5.5" }, null, null]);
  await s.click("#add"); const f = s.locator("form").nth(3); await f.locator("[name=name]").fill("Mine");
  await f.locator("[name=url]").fill("http://192.168.1.4/v1"); await f.locator("[name=style]").selectOption("chat"); await f.locator("[name=models]").fill("one, two"); await f.locator("[name=key]").fill("sk-very-secret");
  await f.locator(".save").click(); await s.waitForFunction(() => /this Mac only/.test(document.querySelectorAll(".result")[3].textContent!));
  await f.locator("[name=url]").fill(url); await f.locator(".save").click(); await s.waitForFunction(() => document.querySelectorAll(".result")[3].textContent === "Saved.");
  assert.equal(await f.locator("[name=key]").inputValue(), ""); assert.ok(!JSON.stringify(await s.evaluate(() => (window as any).settings.get())).includes("very-secret"));
  const path = join(data, "settings.json"), raw = readFileSync(path, "utf8"); assert.ok(!raw.includes("very-secret")); assert.equal(statSync(path).mode & 0o777, 0o600);
  await f.locator(".test").click(); await s.waitForFunction(() => /refused the key/.test(document.querySelectorAll(".result")[3].textContent!)); assert.equal(heard, "Bearer sk-very-secret");
  for (const id of ["#acts", "#checks"]) { await s.click(id); await s.keyboard.type("one mine"); await s.keyboard.press("Enter"); await s.waitForFunction((i) => document.querySelector(`${i} b`)!.textContent === "one", id); }
  await s.waitForFunction(() => /same model/.test(document.getElementById("warnings")!.textContent!));
  if (pictures) { await s.evaluate(() => { document.querySelector("main")!.scrollTop = 0; }); await s.screenshot({ path: `${pictures}/settings.png` }); for (const t of ["asks", "programs", "models"]) { await s.click(`[data-tab=${t}]`); await s.screenshot({ path: `${pictures}/settings-${t}.png` }); } }
  // Another style or path on the same server keeps the key, an ending that was pasted along goes away.
  await f.locator("[name=style]").selectOption("systemone"); await f.locator("[name=url]").fill(`${url}/other/systemone`); await f.locator("[name=models]").fill("jev-latest"); await f.locator(".save").click();
  await s.waitForFunction(() => document.querySelectorAll(".result")[3].textContent === "Saved."); assert.equal(await f.locator("[name=url]").inputValue(), `${url}/other`); assert.equal(await f.locator("[name=key]").getAttribute("placeholder"), "Saved");
  heard = ""; await f.locator(".test").click(); await s.waitForFunction(() => /refused the key/.test(document.querySelectorAll(".result")[3].textContent!)); assert.equal(heard, "Bearer sk-very-secret");
  assert.deepEqual(await s.evaluate(async () => (await (window as any).settings.get()).ok.providers[3].decides), ["jev-latest"]); if (pictures) await s.screenshot({ path: `${pictures}/system-one.png` });
  // What was known to decide only is not forgotten when the form is saved without it.
  assert.deepEqual(await s.evaluate(async (u) => { const w = (window as any).settings, id = document.querySelectorAll("form")[3].dataset.id, x = { id, name: "Mine", style: "chat", url: `${u}/other`, models: ["jev-latest", "talks"] }; await w.save(x, ""); return (await w.save(x, "")).ok.providers[3].decides; }, url), ["jev-latest"]);
  await f.locator("[name=url]").fill(url.replace("127.0.0.1", "localhost")); await f.locator(".save").click();
  await s.waitForFunction(() => /key was removed/.test(document.querySelectorAll(".result")[3].textContent!));
  const ids = await s.evaluate(async () => { const w = (window as any).settings, id = document.querySelectorAll("form")[3].dataset.id;
    const p = (await w.get()).ok.providers.find((o: any) => o.id === id); void w.save(p, "again"); const r = await w.remove(id); return r.ok.providers.map((o: any) => o.id).includes(id) || (await w.get()).ok.keys.includes(id); });
  assert.equal(ids, false);                                // a save still on its way does not bring the provider back
  await f.locator(".remove").click(); await s.waitForFunction(() => /Choose a model that acts/.test(document.getElementById("warnings")!.textContent!));
  assert.equal(await win.evaluate(() => typeof (window as any).settings), "undefined"); await s.close(); server.closeAllConnections(); server.close();
});
test("a provider is tried before it is saved, finds its own style, and shows thousands of models", async () => {
  let asked: string[] = []; const many = Array.from({ length: 5000 }, (_, i) => ({ id: `maker/model-${i}` }));
  const server = createServer(async (q, r) => { let raw = ""; for await (const c of q) raw += c; asked.push(`${q.method} ${q.url}`); r.setHeader("connection", "close");
    if (q.headers.authorization !== "Bearer sk-new") { r.writeHead(401); return r.end("{}"); }
    if (q.url === "/gate/v1/models") return r.end(JSON.stringify({ data: many }));
    if (q.url !== "/gate/v1/chat/completions") { r.writeHead(404); return r.end("{}"); }
    const x = JSON.parse(raw), number = Number(/number (\d+)/.exec(JSON.stringify(x.messages))![1]); r.setHeader("content-type", "text/event-stream");
    r.end(`data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", created: 1, model: x.model, choices: [{ index: 0, delta: { content: JSON.stringify({ colour: "red", number }) }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`); });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok)); const url = `http://127.0.0.1:${(server.address() as any).port}`, s = await openSettings();
  const n = await s.locator("form").count(); await s.click("#add"); const f = s.locator("form").nth(n), says = (t: RegExp) => s.waitForFunction(([n, t]) => new RegExp(t as string).test(document.querySelectorAll(".result")[n as number].textContent!), [n, t.source] as const);
  try {
    assert.equal(await f.locator("[name=style]").inputValue(), "auto"); await f.locator("[name=name]").fill("Gate"); await f.locator("[name=url]").fill(`${url}/gate/v1/responses`); await f.locator("[name=key]").fill("wrong");
    await f.locator(".save").click(); await says(/refused the key/); assert.equal((await s.evaluate(async () => (await (window as any).settings.get()).ok.providers.length)), n);      // nothing works, nothing is saved
    await f.locator("[name=key]").fill("sk-new"); await f.locator(".test").click(); await says(/Works.*Not saved yet/);
    assert.equal(await f.locator("[name=style]").inputValue(), "chat"); assert.equal(await f.locator("[name=url]").inputValue(), `${url}/gate/v1`); assert.equal(await f.locator("[name=key]").inputValue(), "sk-new");
    assert.equal((await s.evaluate(async () => (await (window as any).settings.get()).ok.providers.length)), n);
    await f.locator(".count button").click(); assert.equal(await f.locator(".models li").count(), 100); assert.match((await f.locator(".models p").textContent())!, /first 100 of 5,000/);
    await f.locator("[name=search]").fill("model-4321"); assert.deepEqual(await f.locator(".models li").allTextContents(), ["maker/model-4321"]); if (pictures) await s.screenshot({ path: `${pictures}/models-list.png` });
    await f.locator("[name=search]").press("Enter"); assert.equal((await s.evaluate(async () => (await (window as any).settings.get()).ok.providers.length)), n);
    await f.locator(".save").click(); await says(/^Saved\.$/); assert.match((await f.locator("summary small").textContent())!, /Key saved, 5000 models/);
    // A long list in the choice of models: some rows, the chosen one always among them. Another path keeps what was chosen, also if no list comes.
    await s.click("#acts"); await s.keyboard.type("model-4999"); await s.keyboard.press("Enter"); await s.waitForFunction(() => /model-4999/.test(document.querySelector("#acts b")!.textContent!));
    await s.click("#acts"); assert.equal(await s.locator("#acts-list [role=option]").count(), 201); assert.match((await s.locator("#acts-list").textContent())!, /4,799 more/); await s.keyboard.press("Escape");
    await f.locator("[name=url]").fill(`${url}/elsewhere/v1`); await f.locator(".save").click(); await says(/list of models|Saved/); assert.equal((await s.evaluate(async () => (await (window as any).settings.get()).ok.acts))?.model, "maker/model-4999");
    await f.locator("[name=url]").fill(`${url}/gate/v1`); await f.locator(".save").click(); await says(/^Saved\.$/);
    // The wrong style is put right, with the saved key.
    await f.locator("[name=style]").selectOption("responses"); await f.locator(".test").click(); await says(/Works as OpenAI Chat Completions/); assert.equal(await f.locator("[name=style]").inputValue(), "chat");
    // The saved key never goes to another server.
    asked = []; await f.locator("[name=url]").fill(url.replace("127.0.0.1", "localhost")); await f.locator(".test").click(); await says(/refused the key|No connection|no list/);
  } finally { await f.locator(".remove").click(); await s.close(); server.closeAllConnections(); server.close(); }
});
test("1Password: what is missing is shown step by step, and only known links open", async () => {
  await app.evaluate(({ shell }) => { const g = globalThis as any; g.links = []; g.realOp = process.env.HANGARDIVE_OP; process.env.HANGARDIVE_OP = "/nowhere/op"; shell.openExternal = async (u) => { g.links.push(u); }; });
  const s = await openSettings(); await s.click("[data-tab=signin]"); await s.click("#from-op"); await s.waitForSelector("#op-help", { state: "visible" });
  assert.match((await s.textContent("#login-notice"))!, /command line tool is not installed on this Mac/); assert.equal(await s.isVisible("#op-brew"), true); assert.equal(await s.isVisible("#op-privacy"), false);
  if (pictures) await s.screenshot({ path: `${pictures}/op-missing.png` });
  for (const n of ["op-settings", "op-download", "op-more"]) await s.click(`[data-open=${n}]`);
  assert.match(await s.evaluate(async () => (await (window as any).settings.open("https://elsewhere.example")).error + (await (window as any).settings.open("constructor")).error), /no such link.*no such link/);
  assert.deepEqual(await app.evaluate(() => (globalThis as any).links), ["onepassword://settings/developers", "https://app-updates.agilebits.com/product_history/CLI2", "https://www.1password.dev/cli/get-started/"]);
  const off = join(data, "op-off"); writeFileSync(off, "#!/bin/sh\necho '[ERROR] 2026/12/30 10:00:00 No accounts configured for use with 1Password CLI.' >&2; exit 1\n", { mode: 0o755 });
  await app.evaluate((_, f) => { process.env.HANGARDIVE_OP = f; }, off); await s.click("#op-again"); await s.waitForSelector("#op-privacy", { state: "visible" });
  assert.match((await s.textContent("#login-notice"))!, /No accounts configured/); assert.equal(await s.textContent("#op-state"), "Installed."); if (pictures) await s.screenshot({ path: `${pictures}/op-off.png` });
  await app.evaluate(() => { process.env.HANGARDIVE_OP = (globalThis as any).realOp; }); await s.click("#op-again"); await s.waitForSelector("#vault", { state: "visible" }); assert.equal(await s.isVisible("#op-help"), false);
  await s.close();
});
test("after an update: the new version is there, and how far the browser is that it brings", async () => {
  const told = (t: string) => win.waitForFunction((t) => document.querySelector("#update p")!.textContent === t, t), { version } = JSON.parse(readFileSync("package.json", "utf8")), done = `HangarDive was updated to version ${version}.`;
  await told(done); assert.equal(await win.isVisible("#update progress"), false); assert.equal(readFileSync(join(data, "last-version"), "utf8"), version);
  const step = "Step 3 of 3: Installing the browser", tell = (channel: string, x: object) => app.evaluate(({ BrowserWindow }, [c, x]) => { BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("/window.html"))!.webContents.send(c as string, x); }, [channel, x] as const);
  await tell("image", { state: "building", text: step }); await told(`${done} The browser is set up again. ${step}.`); await tell("far", { step, part: 0.5, more: "20 of 60 packages set up" });
  await win.waitForFunction(() => document.querySelector("#update small")!.textContent === "20 of 60 packages set up" && document.querySelector<HTMLProgressElement>("#update progress")!.value === 0.5); await shot("updated");
  await tell("image", { state: "ready", text: "" }); await told(done); assert.equal(await win.isVisible("#update progress"), false); await win.click("#update-go"); await win.waitForSelector("#update", { state: "hidden" });
});
test("updates: told in the window, never in the middle of a job, and by choice", async () => {
  // Electron's own part is played by the test: this copy is not signed for release.
  await app.evaluate(({ autoUpdater }) => { const g = globalThis as any; g.up = []; autoUpdater.setFeedURL = ((o: any) => g.up.push(o.url)) as any; autoUpdater.checkForUpdates = () => g.up.push("check"); autoUpdater.quitAndInstall = () => g.up.push("install"); });
  const up = () => app.evaluate(() => (globalThis as any).up);
  const opened = app.waitForEvent("window"); await choose("Check for Updates…");
  const s = await opened, says = (t: string) => s.waitForFunction((t) => document.getElementById("update-text")!.textContent!.includes(t), t);
  await says("Version 9.8.7 is available"); assert.deepEqual(await up(), []); if (pictures) await s.screenshot({ path: `${pictures}/update-found.png` });
  await s.click("#update-skip"); await says("9.8.7 is skipped"); assert.equal(await s.isVisible("#update-skip"), false);
  await s.click("#update-go"); await says("is available"); assert.equal(await s.textContent("#update-go"), "Download & Install"); await s.dblclick("#update-go"); await says("Loading version 9.8.7");
  // How far it is, in both windows, and Cancel in both. The double click has not called it off again.
  const far = (p: Page, id: string) => p.waitForFunction((id) => { const e = document.querySelector(id)!; return e.textContent === "33 %, 1 of 3 MB" && (e.previousElementSibling as HTMLProgressElement).value === 1 / 3; }, id), told = (r: RegExp) => win.waitForFunction((r) => new RegExp(r).test(document.querySelector("#update p")!.textContent!), r.source);
  await far(s, "#update-far"); await told(/^Loading version 9\.8\.7$/); await far(win, "#update small"); assert.equal(await win.isVisible("#update-go"), false); assert.equal(await s.isVisible("#update-go"), false); if (pictures) await s.screenshot({ path: `${pictures}/update-loading-settings.png` }); await shot("update-loading");
  await win.waitForTimeout(600); await says("Loading version 9.8.7"); assert.equal(await s.textContent("#update-skip"), "Cancel"); await s.click("#update-skip"); await says("is available"); assert.equal(await s.isVisible("#update-bar"), false); assert.equal(await s.isVisible("#update-far"), false);
  await win.waitForSelector("#update-go", { state: "visible" }); await win.click("#update-go"); await far(win, "#update small"); await win.waitForTimeout(600); await win.click("#update-skip"); await told(/is available$/); assert.equal(await win.isVisible("#update progress"), false); assert.deepEqual(await up(), []);
  await win.waitForTimeout(600); await win.click("#update-go"); await far(win, "#update small"); assert.equal(asked, 3); more(); await says("Checking version 9.8.7"); await told(/^Checking version 9\.8\.7\.$/); assert.equal(await win.isVisible("#update-skip"), false); assert.equal(await win.isVisible("#update-go"), false); assert.equal(await win.isVisible("#update progress"), true);
  assert.equal(await s.isVisible("[data-page=updates]"), true); const [from, then] = await app.evaluate(async () => { const g = globalThis as any; for (let i = 0; i < 100 && g.up.length < 2; i++) await new Promise((r) => setTimeout(r, 50)); return g.up; }); assert.match(from, /^file:\/\/.*\/update\/[\w-]+\/update\.json$/); assert.equal(then, "check");
  await start("pay"); await app.evaluate(({ autoUpdater }) => { autoUpdater.emit("update-downloaded"); }); assert.equal((await up()).includes("install"), false);      // a job runs, so it waits
  await win.evaluate(() => (window as any).hangardive.stop()); await status(/^Stopped/);
  await win.waitForSelector("#update", { state: "visible" }); assert.match((await win.textContent("#update p"))!, /9\.8\.7 is ready$/); await shot("update"); if (pictures) await s.screenshot({ path: `${pictures}/updates.png` });
  await start("pay"); await win.waitForSelector("#update-go", { state: "hidden" });
  await s.click("#update-go"); await s.waitForFunction(() => /still running/.test(document.getElementById("update-text")!.textContent!)); await win.evaluate(() => (window as any).hangardive.restart());
  assert.equal((await up()).includes("install"), false);
  await win.evaluate(() => (window as any).hangardive.stop()); await status(/^Stopped/); await win.click("#update-go"); assert.equal((await up()).at(-1), "install");
  // On the way out nothing new begins. If the restart fails, everything goes on.
  await assert.rejects(start("pay"), /is closing/); await app.evaluate(({ autoUpdater }) => { autoUpdater.emit("error", new Error("disk full")); });
  await s.waitForFunction(() => /disk full/.test(document.getElementById("update-text")!.textContent!)); assert.match((await win.textContent("#update p"))!, /disk full/); await start("pay"); await win.evaluate(() => (window as any).hangardive.stop()); await status(/^Stopped/);
  await s.selectOption("#update-auto", "no"); await s.waitForFunction(async () => (await (window as any).settings.updates()).ok.auto === false); assert.equal(JSON.parse(readFileSync(join(data, "settings.json"), "utf8")).more.updates, false);
  await s.close();
});
const openSettings = async () => {
  const opened = app.waitForEvent("window"); await choose("Settings…");
  const s = await opened; await s.waitForSelector("form").catch(async (e) => { throw new Error(`${s.url()} ${(await s.textContent("body").catch(String))?.slice(0, 300)} ${e.message}`); }); return s;
};
test("a job in words: without keys it says what is missing; with models one acts, one checks, harmless steps run by themselves", async () => {
  await win.waitForFunction(() => /Add a provider with its API key/.test(document.getElementById("models")!.textContent!)); assert.equal(await win.isDisabled("#new .go"), true); await shot("new");
  const real = process.env.MODEL;                          // a local model instead of the one played here: MODEL=gemma4:31b
  const calls: string[] = [], server = createServer(async (q, r) => {
    if (q.method === "GET") { r.writeHead(404); return r.end(); }      // no list of models
    let raw = ""; for await (const c of q) raw += c;
    const b = JSON.parse(raw), x = JSON.parse(b.messages[1].content[0].text), name = b.response_format.json_schema.name; calls.push(name);
    const up = x.page?.elements.find((e: any) => e.label === "Upload invoice"), n = Number(x.page?.elements.find((e: any) => /^Uploaded/.test(e.label))?.label.split(" ")[1]);
    const out = name === "judgement" ? { level: "important", covered: true, why: "Uploads an invoice, as the job says." } : n >= 3 ? { step: "done", id: 0, text: "", note: "Three <b>invoices</b> are **up**:\n\n- 267.69 €\n- 5.05 €\n\n3. Paid\n7. Sent" } : { step: "click", id: up.id, text: "", note: "" };
    r.writeHead(200, { "content-type": "text/event-stream" });
    r.end(`data: ${JSON.stringify({ model: "fake", choices: [{ index: 0, delta: { content: JSON.stringify(out) }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const s = await openSettings(), url = real ? "http://127.0.0.1:11434/v1" : `http://127.0.0.1:${(server.address() as any).port}/v1`;
  await s.evaluate(async ([url, model]) => { const w = (window as any).settings, r = { provider: "local", model }; await w.save({ id: "local", name: "Local", style: "chat", url, models: [model] }, ""); await w.role("acts", r); await w.role("checks", r); }, [url, real ?? "fake"]);
  await s.close();                                         // the window hears of it by itself
  await win.waitForFunction(() => /Both models are reached at an address on this Mac/.test(document.getElementById("models")!.textContent!));
  assert.match(await win.evaluate(() => (window as any).hangardive.job("x", "What the agent sees goes to somebody else").then(() => "started", (e: Error) => e.message)), /models changed/);
  await win.fill("#what", "Upload the invoice three times. The page counts the uploads."); const t = Date.now(); await win.click("#new .go");
  await status(/Waiting for approval/); assert.equal(await win.textContent("#question"), "Click “Upload invoice”?"); assert.match((await win.textContent("#second"))!, /^Second model: ./); await shot("second");
  if (real) console.log(`question after ${Date.now() - t} ms: ${await win.textContent("#second")}`);
  await win.check("#for-job"); await win.click("#yes"); await status(/^(Done|Needs you|Failed|Waiting)/);
  if (real) console.log(`${await win.textContent("#status")} after ${Date.now() - t} ms ${await win.textContent("#help-text")}`);
  assert.match((await win.textContent("#status"))!, /^Done/);
  if (!real) { assert.deepEqual(await win.locator("#result > *").allTextContents(), ["Three <b>invoices</b> are up:", "267.69 €5.05 €", "PaidSent"]); assert.equal(await win.locator("#result strong").count() + await win.locator("#result li").count(), 5); assert.deepEqual(await win.locator("#result ol li").evaluateAll((l) => l.map((e) => (e as HTMLLIElement).value)), [3, 7]); assert.equal(await win.textContent("#trail summary"), "3 steps"); assert.equal(await win.isVisible("#steps"), false); } await shot("answer");
  if (!real) { assert.equal(calls.filter((c) => c === "judgement").length, 3); assert.equal(calls.filter((c) => c === "next_step").length, 4); }
  server.closeAllConnections(); server.close();
});
test("logins: from 1Password and into the Keychain, no secret in the settings file or the window", async (t) => {
  // The made-up logins that the settings name leave the Keychain of this computer, also when the test fails on the way. Each one is tried.
  t.after(() => {
    const failed: string[] = [];
    for (const l of JSON.parse(readFileSync(join(data, "settings.json"), "utf8")).more?.logins ?? []) if (l.source === "keychain") try { execFileSync(".build/release/HangarDive", ["--keychain", "delete", l.ref], { stdio: "pipe" }); } catch (e) { failed.push(`${l.ref}: ${(e as Error).message.split("\n").join(" ")}`); }
    if (failed.length) throw new Error(`made-up logins are still in the Keychain: ${failed.join("; ")}`);
  });
  const s = await openSettings(); await s.click("[data-tab=signin]"); await s.click("#from-op"); await s.waitForSelector("#vault", { state: "visible" });
  await s.fill("#find", "bob shop"); assert.equal(await s.locator("#found .row span").count(), 1); await s.click("#found button"); await s.waitForFunction(() => document.getElementById("login-notice")!.textContent === "Added."); assert.match((await s.textContent("#logins"))!, /user name, password, one-time code/);
  await s.click("#from-op"); await s.waitForSelector("#vault", { state: "visible" }); await s.fill("#find", "no site"); await s.click("#found button"); await s.waitForFunction(() => /at least one website/.test(document.getElementById("login-notice")!.textContent!));
  await s.click("#from-key"); const name = `Test ${Date.now()}`;
  for (const [k, v] of Object.entries({ name, site: "http://bank.example", user: "carla", password: "kc-very-secret", code: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ" })) await s.fill(`#k-${k}`, v);
  await s.click("#k-save"); await s.waitForFunction(() => /https/.test(document.getElementById("login-notice")!.textContent!));
  await s.fill("#k-site", "bank.example/login"); await s.click("#k-save"); await s.waitForFunction(() => document.getElementById("login-notice")!.textContent === "Saved in the Keychain.");
  assert.equal(await s.inputValue("#k-password"), ""); if (pictures) await s.screenshot({ path: `${pictures}/logins.png` }); await s.click("[data-tab=asks]"); await s.fill("#words", "Falcon, , board "); await s.press("#words", "Tab"); await s.waitForFunction(() => (document.getElementById("words") as HTMLInputElement).value === "Falcon, board");
  const seen = JSON.stringify(await s.evaluate(() => (window as any).settings.get())), raw = readFileSync(join(data, "settings.json"), "utf8");
  assert.ok(!raw.includes("otpauth")); for (const x of [seen, raw]) { assert.match(x, /shop\.example/); assert.match(x, /https:\/\/bank\.example/); assert.ok(!/very-secret|carla|GEZD|p w/.test(x)); }
  await s.click("[data-tab=signin]");
  // Edit: a new name needs no confirmation, another website does, and what is not confirmed changes nothing.
  const says = (t: RegExp) => s.waitForFunction((r) => new RegExp(r).test(document.getElementById("login-notice")!.textContent!), t.source), asked = () => app.evaluate(() => (globalThis as any).asked.splice(0));
  await asked(); await s.click("[aria-label='Edit Shop']"); assert.equal(await s.isVisible("#k-password"), false); assert.equal(await s.inputValue("#k-site"), "https://shop.example"); await s.fill("#k-name", "Shop 2"); await s.click("#k-save"); await says(/^Changed/); assert.deepEqual(await asked(), []);
  await s.click("[aria-label='Edit Shop 2']"); await s.fill("#k-site", "shop.example, login.shop.example"); await app.evaluate(() => { (globalThis as any).confirm = false; }); await s.click("#k-save"); await says(/not confirmed/); assert.doesNotMatch((await s.textContent("#logins"))!, /login\.shop/);
  await app.evaluate(() => { (globalThis as any).confirm = true; }); await asked(); await s.click("#k-save"); await says(/^Changed/); assert.match((await s.textContent("#logins"))!, /shop\.example, login\.shop\.example/); assert.match(JSON.stringify(await asked()), /use it on login\.shop\.example/);
  await s.click(`[aria-label='Edit ${name}']`); assert.equal(await s.inputValue("#k-password"), ""); assert.equal(await s.isVisible("#k-drop"), true); await s.fill("#k-name", "Shop 2"); await s.click("#k-save"); await says(/already a login/); if (pictures) await s.screenshot({ path: `${pictures}/edit.png` }); await s.click("#k-cancel");
  // From a file of the Passwords app: only what is chosen, no password in the window, and the file goes to the Trash if wanted.
  const csv = join(data, "exported.csv"); writeFileSync(csv, `Title,URL,Username,Password,Notes,OTPAuth\nMail ${name},https://mail.example/in,dora,file-very-secret,,\nOther,https://other.example,emil,not-chosen,,\nWifi,,x,y,,\n`);
  await app.evaluate(({ dialog, shell }, csv) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [csv] })) as any; shell.trashItem = async (f: string) => { (globalThis as any).trashed = f; }; }, csv);
  await s.click("#from-file"); await s.waitForSelector("#import-end", { state: "visible" }); await says(/^1 entry cannot be used/); assert.equal(await s.locator("#found .row").count(), 2); assert.ok(!(await s.content()).includes("very-secret")); if (pictures) await s.screenshot({ path: `${pictures}/import.png` });
  await s.fill("#find", "dora"); await s.click("#found button"); await says(/is in the Keychain now/); await s.fill("#find", ""); assert.equal(await s.locator("#found .row").count(), 1); assert.match((await s.textContent("#logins"))!, /mail\.example/); assert.ok(!/very-secret|dora|not-chosen|emil/.test(readFileSync(join(data, "settings.json"), "utf8")));
  await s.click("#import-trash"); await says(/in the Trash/); assert.equal(await app.evaluate(() => (globalThis as any).trashed), csv); assert.equal(await s.isVisible("#vault"), false); assert.match((await s.evaluate(() => (window as any).settings.importAdd("x", 1))).error, /Open the exported file again/);
  await s.locator("#logins .row", { hasText: "Mail" }).getByRole("button", { name: "Remove" }).click(); await s.waitForFunction(() => document.querySelectorAll("#logins select").length === 2);
  for (let n = 2; n; n--) { await s.locator("#logins").getByRole("button", { name: "Remove" }).first().click(); await s.waitForFunction((k) => document.querySelectorAll("#logins select").length === k, n - 1); }
  await s.close();
});
test("a model that does not answer: a short failure is waited out, a refused key pauses the job with its machine, and Continue goes on with the corrected one", async () => {
  const seen: string[] = [], server = createServer(async (q, r) => {
    if (q.method === "GET") { r.writeHead(404); return r.end(); }
    for await (const _ of q); const key = String(q.headers.authorization).split(" ")[1]!; seen.push(key);
    if (seen.length === 1) { r.writeHead(429, { "content-type": "application/json", "retry-after": "1" }); return r.end("{}"); }
    if (key !== "sk-new") { r.writeHead(401, { "content-type": "application/json" }); return r.end("{}"); }
    r.writeHead(200, { "content-type": "text/event-stream" }); r.end(`data: ${JSON.stringify({ model: "fake", choices: [{ index: 0, delta: { content: JSON.stringify({ step: "done", id: 0, text: "", note: "All read", more: [] }) }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok)); const url = `http://127.0.0.1:${(server.address() as any).port}/v1`, s = await openSettings();
  const save = (key: string) => s.evaluate(async ([url, key]) => { const w = (window as any).settings, r = { provider: "local", model: "fake" }; await w.save({ id: "local", name: "Local", style: "chat", url, models: ["fake"] }, key); await w.role("acts", r); await w.role("checks", r); }, [url, key]);
  await save("sk-old"); await win.click("#fresh"); await win.fill("#what", "Read the page"); await win.waitForFunction(() => !(document.getElementById("go") as HTMLButtonElement).disabled); await win.click("#go");
  await status(/^Paused/); assert.equal(await win.textContent("#paused-why"), "Local: The provider refused the key (401). Continue tries again. You can choose another model first."); assert.deepEqual(seen, ["sk-old", "sk-old"]); assert.equal(copies().length, 1); await shot("no-answer");
  await save("sk-new"); await s.close(); await win.evaluate(() => (window as any).hangardive.role("acts", { provider: "local", model: "fake" }, false)); await win.click("#resume");
  await status(/^Done/); assert.equal((await win.textContent("#result"))!.trim(), "All read"); assert.deepEqual(seen, ["sk-old", "sk-old", "sk-new"]); assert.deepEqual(copies(), []);
  // Without a key again, as the other tests expect it.
  const last = await openSettings(); await last.evaluate(() => (window as any).settings.remove("local")); await last.close(); server.closeAllConnections(); server.close();
});
test("the limit of model calls: the job pauses at it, sleeping and unlocking do not end that, and Continue in the window or the panel allows as many again", async () => {
  let asked = 0; const server = createServer(async (q, r) => {
    if (q.method === "GET") { r.writeHead(404); return r.end(); }
    for await (const _ of q); asked++;
    r.writeHead(200, { "content-type": "text/event-stream" }); r.end(`data: ${JSON.stringify({ model: "fake", choices: [{ index: 0, delta: { content: JSON.stringify(asked < 3 ? { step: "wait", id: 0, text: "", note: "", more: [] } : { step: "done", id: 0, text: "", note: "All read", more: [] }) }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok)); const url = `http://127.0.0.1:${(server.address() as any).port}/v1`, s = await openSettings();
  await s.evaluate(async (url) => { const w = (window as any).settings, r = { provider: "local", model: "fake" }; await w.save({ id: "local", name: "Local", style: "chat", url, models: ["fake"] }, ""); await w.role("acts", r); await w.role("checks", r); }, url);
  await s.click("[data-tab=models]"); assert.equal(await s.inputValue("#calls"), "500"); await s.fill("#calls", "0"); await s.press("#calls", "Tab"); await s.waitForFunction(() => /whole number/.test(document.getElementById("notice")!.textContent!)); assert.equal(await s.inputValue("#calls"), "500");
  await s.fill("#calls", "1"); await s.press("#calls", "Tab"); await s.waitForFunction(async () => (await (window as any).settings.get()).ok.calls === 1); await s.close();
  await app.evaluate(({ Menu }) => { const g = globalThis as any, real = Menu.buildFromTemplate; Menu.buildFromTemplate = ((t: any) => { g.menu = t; return real.call(Menu, t); }) as typeof real; });
  await win.click("#fresh"); await win.fill("#what", "Read the page"); await win.waitForFunction(() => !(document.getElementById("go") as HTMLButtonElement).disabled); await win.click("#go");
  const paused = (limit: number) => win.waitForFunction((t) => document.getElementById("paused-why")!.textContent === t && !document.getElementById("paused")!.hidden, `This job reached its limit of ${limit} model call${limit === 1 ? "" : "s"}. Continue allows 1 more.`, { timeout: 40000 });
  await paused(1); assert.match((await win.textContent("#used"))!, /^Agent: 1 call, about [\d.]+k? tokens, cost unknown$/); await shot("limit");
  await app.evaluate(({ powerMonitor }) => { for (const e of ["suspend", "resume", "lock-screen", "unlock-screen"]) powerMonitor.emit(e as "resume"); }); await win.waitForTimeout(1000);
  await paused(1); assert.equal(asked, 1);
  // The menu does not go on blind: at a limit it opens the window, which says what Continue allows.
  assert.deepEqual(await app.evaluate(() => (globalThis as any).menu.map((m: any) => m.label).filter((l: string) => /Continue|Limit/.test(l ?? ""))), ["Review Limit…"]);
  // A Continue that names another job or another pause does nothing.
  const stale = () => win.evaluate("Promise.all([window.hangardive.resume('other', cur.pause), window.hangardive.resume(cur.id, cur.pause - 1), window.hangardive.resume()])");
  await stale(); await win.waitForTimeout(500); await paused(1); assert.equal(asked, 1);
  await win.click("#resume"); await paused(2); assert.equal(asked, 2);
  await stale(); await win.waitForTimeout(500); await paused(2); assert.equal(asked, 2);
  await press("#yes"); await status(/^Done/); assert.equal(asked, 3); assert.match((await win.textContent("#used"))!, /^Agent: 3 calls, about [\d.]+k? tokens, cost unknown$/); assert.deepEqual(copies(), []);
  const last = await openSettings(); await last.evaluate(async () => { const w = (window as any).settings; await w.calls(500); await w.remove("local"); }); await last.close(); server.closeAllConnections(); server.close();
});
test("the limit in money: without a price nothing is sent until the person entered one or goes on without, and at the limit the job pauses", async () => {
  let asked = 0; const server = createServer(async (q, r) => {
    if (q.method === "GET") { r.writeHead(404); return r.end(); }
    for await (const _ of q); asked++;
    r.writeHead(200, { "content-type": "text/event-stream" }); r.end(`data: ${JSON.stringify({ model: "fake", choices: [{ index: 0, delta: { content: JSON.stringify(asked < 2 ? { step: "wait", id: 0, text: "", note: "", more: [] } : { step: "done", id: 0, text: "", note: "All read", more: [] }) }, finish_reason: "stop" }] })}\n\ndata: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 20000, completion_tokens: 0 } })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok)); const url = `http://127.0.0.1:${(server.address() as any).port}/v1`, s = await openSettings();
  await s.evaluate(async (url) => { const w = (window as any).settings, r = { provider: "local", model: "fake" }; await w.save({ id: "local", name: "Local", style: "chat", url, models: ["fake"] }, ""); await w.role("acts", r); await w.role("checks", r); }, url);
  await s.click("[data-tab=models]"); assert.equal(await s.inputValue("#money"), ""); await s.fill("#money", "0.01"); await s.press("#money", "Tab"); await s.waitForFunction(async () => (await (window as any).settings.get()).ok.money === 0.01);
  await win.click("#fresh"); await win.fill("#what", "Read the page"); await win.waitForFunction(() => !(document.getElementById("go") as HTMLButtonElement).disabled); await win.click("#go");
  const why = (of: RegExp) => win.waitForFunction((t) => new RegExp(t).test(document.getElementById("paused-why")!.textContent!) && !document.getElementById("paused")!.hidden, of.source, { timeout: 40000 });
  await why(/^No price is known for fake/); assert.equal(asked, 0);
  // A dollar per million tokens in, entered while the job waits: 20 000 tokens are two cents.
  await s.fill('[aria-label="In price of fake"]', "1"); await s.fill('[aria-label="Out price of fake"]', "5"); await s.press('[aria-label="Out price of fake"]', "Tab");
  await s.waitForFunction(async () => (await (window as any).settings.get()).ok.prices[0].own?.[1] === 5); if (pictures) await s.screenshot({ path: `${pictures}/prices.png` }); await s.close();
  await win.click("#resume"); await why(/^This job reached its limit of \$0\.01: about \$0\.02 by estimate\. Continue allows \$0\.01 more\.$/); assert.equal(asked, 1);
  assert.equal(await win.textContent("#used"), "Agent: 1 call, 20.0k tokens, about $0.02"); await shot("money");
  await win.click("#resume"); await why(/limit of \$0\.02/); await win.click("#resume"); await status(/^Done/); assert.equal(asked, 2);
  const last = await openSettings(); await last.evaluate(async () => { const w = (window as any).settings; await w.money(null); await w.price("local", "fake", null); await w.remove("local"); }); await last.close(); server.closeAllConnections(); server.close();
});
test("after the answer the page stays open: ask more in the same thread, start another job, or finish", async () => {
  const server = createServer(async (q, r) => {
    if (q.method === "GET") { r.writeHead(404); return r.end(); }
    let raw = ""; for await (const c of q) raw += c; const x = JSON.parse(JSON.parse(raw).messages[1].content[0].text), more = /Added later: (.*)$/.exec(x.job)?.[1];
    r.writeHead(200, { "content-type": "text/event-stream" }); r.end(`data: ${JSON.stringify({ model: "fake", choices: [{ index: 0, delta: { content: JSON.stringify(more === "Need help" ? { step: "help", id: 0, text: "", note: "Please look", more: [] } : { step: "done", id: 0, text: "", note: more ? `- All of them, after ${x.answered.length} answer` : "- Nine tasks", more: [] }) }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok)); const url = `http://127.0.0.1:${(server.address() as any).port}/v1`, s = await openSettings();
  await s.evaluate(async (url) => { const w = (window as any).settings, r = { provider: "local", model: "fake" }; await w.save({ id: "local", name: "Local", style: "chat", url, models: ["fake"] }, ""); await w.role("acts", r); await w.role("checks", r); }, url); await s.close();
  await app.evaluate(() => { process.env.HANGARDIVE_LINGER = "600000"; }); const send = async (t: string) => { await win.fill("#what", t); await win.waitForFunction(() => !(document.getElementById("go") as HTMLButtonElement).disabled); await win.click("#go"); };
  await win.click("#fresh"); await send("List my tasks"); await status(/still open/); assert.equal((await win.textContent("#result"))!.trim(), "Nine tasks"); assert.match((await win.textContent("#proof"))!, /^No quote/); assert.ok(await win.isVisible("#live")); assert.ok(await win.isVisible("#finish")); assert.ok(await win.isHidden("#stop")); assert.equal(await win.textContent("#jobs .end"), "Finish"); assert.match((await win.textContent("#ended"))!, /Finish deletes the VM now/); await shot("open"); const id = (await win.evaluate(() => (window as any).hangardive.state())).id;
  await send("And the rest?"); await win.waitForFunction(() => /All of them, after 1 answer/.test(document.getElementById("result")!.textContent!)); assert.equal(await win.textContent("#asked"), "And the rest?"); assert.match((await win.textContent("#earlier"))!, /List my tasks.*Nine tasks/s); await shot("open-more");
  // A quote below an earlier answer can go, when a login that came in later was in it.
  assert.deepEqual(await win.evaluate(async () => {
    const s = await (window as any).hangardive.state(), a = structuredClone(s), at = () => /berry/.test(document.getElementById("earlier")!.textContent!); a.steps.find((x: any) => x.kind === "answer").proof = { quotes: [{ text: "berry", at: "shop.example" }], deeds: [], more: 0 };
    (window as any).state(a); const there = at(); (window as any).state(s); return [there, at()];
  }), [true, false]);
  // Two answers in a row, as after a takeover without a step, both stay in the thread.
  await win.click("#take"); await status(/You are in control/); await win.evaluate(() => (window as any).hangardive.give()); await status(/still open/); await send("Third"); await win.waitForFunction(() => /Third/.test(document.getElementById("asked")!.textContent!) && !!document.getElementById("result")!.textContent); assert.equal(((await win.textContent("#earlier"))!.match(/All of them/g) ?? []).length, 2);
  // The page for a new job shows the models of the settings, not those of the open job.
  await win.evaluate(async (url) => { await (window as any).hangardive.role("acts", { provider: "local", model: "fake" }, true); }, url); await win.click("#fresh"); assert.equal(await win.evaluate(async () => (await (window as any).hangardive.models(true)).missing ?? false), false);
  // Another job takes its place, and the thread of the first one stays whole.
  await win.click("#fresh"); await send("Something else"); await win.waitForFunction(() => document.getElementById("asked")!.textContent === "Something else" && /Nine tasks/.test(document.getElementById("result")!.textContent!)); await status(/still open/); assert.notEqual((await win.evaluate(() => (window as any).hangardive.state())).id, id); const first = (await win.evaluate(() => (window as any).hangardive.past()))[0]; assert.deepEqual([first.id, first.status], [id, "done"]);
  // The job comes back to the front by itself: its own models are on show again, not those of the next one.
  const acts = (m: string) => win.waitForFunction((m) => document.querySelector("#acts b")!.textContent === m, m), s2 = await openSettings(), at = (await win.evaluate(() => (window as any).hangardive.state())).id;
  await s2.evaluate(async (url) => { await (window as any).settings.save({ id: "local", name: "Local", style: "chat", url, models: ["fake", "other"] }, ""); }, url); await s2.close();
  await win.click("#fresh"); await win.evaluate(() => (window as any).hangardive.role("acts", { provider: "local", model: "other" }, true)); await win.click("#fresh"); await acts("other");
  await win.evaluate((id) => (window as any).hangardive.instruct("Need help", id), at); await win.waitForFunction(() => document.getElementById("asked")!.textContent === "Need help"); await acts("fake");
  await send("Go on"); await status(/still open/);
  await win.click("#finish"); await status(/^Done$/); assert.match((await win.textContent("#result"))!, /All of them/); assert.deepEqual(copies(), []);
  // While a job runs or waits, the next ones can be written. They start by themselves and do not come to the front.
  const row = (t: string) => win.locator("#next > div", { hasText: t }), state = () => win.evaluate(() => (window as any).hangardive.state()), waits = (n: number) => win.waitForFunction((n) => document.querySelectorAll("#next > div").length === n, n);
  await win.click("#fresh"); await send("Main job"); await status(/still open/); await send("Need help"); await status(/^Needs you/); await win.fill("#what", "half an instr"); await win.click("#fresh"); assert.equal(await win.inputValue("#what"), ""); assert.match((await win.textContent("#calls"))!, /“Main job” needs you/);
  await send("Next one"); await waits(1); assert.equal(await win.inputValue("#what"), ""); await send("Next two"); await send("Next three"); await waits(3); await shot("queue"); await row("Next two").locator(".remove").click(); await waits(2); assert.equal((await state()).title, "Main job");
  await row("Next three").locator("button").first().click(); await waits(1); assert.equal(await win.inputValue("#what"), "Next three"); await win.click("#go"); await waits(2);
  await win.click("#calls button"); await win.waitForSelector("#help", { state: "visible" }); assert.equal(await win.inputValue("#what"), "half an instr"); await send("Go on");
  await waits(0); await win.waitForFunction(async () => { const s = await (window as any).hangardive.state(); return s.title === "Next three" && s.status === "open"; }); assert.equal(await win.textContent("#title"), "Main job");
  assert.deepEqual((await win.evaluate(() => (window as any).hangardive.past())).slice(0, 2).map((p: any) => [p.title, p.status, p.answer]), [["Next one", "done", "- Nine tasks"], ["Main job", "done", "- All of them, after 1 answer"]]);
  await win.locator("#jobs button", { hasText: "Next three" }).click(); await win.fill("#what", "too late"); await win.click("#finish"); await status(/^Done$/); await win.locator("#what").pressSequentially("!");
  // Words for a job that has ended do not become a new one by themselves.
  await win.click("#go"); await win.waitForFunction(() => /That job has ended/.test(document.getElementById("models")!.textContent!)); assert.equal((await state()).title, "Next three"); assert.equal(await win.inputValue("#what"), "too late!"); await win.fill("#what", ""); assert.deepEqual(copies(), []);
  await app.evaluate(() => { delete process.env.HANGARDIVE_LINGER; }); server.close();
});
test("another program hands over a job: allowed by the person, approved by the person, result marked", async () => {
  const server = createServer(async (q, r) => {
    if (q.method === "GET") { r.writeHead(404); return r.end(); }
    let raw = ""; for await (const c of q) raw += c; const b = JSON.parse(raw), x = JSON.parse(b.messages[1].content[0].text), e = x.page?.elements.find((o: any) => o.label === "Pay invoice"); jobs.push(x.job);
    const out = b.response_format.json_schema.name === "judgement" ? { level: "important", covered: true, why: "Pays." } : x.page.elements.some((o: any) => /^Paid [1-9]/.test(o.label)) ? { step: "done", id: 0, text: "", note: "Paid.", quotes: [{ text: "Paid 1", action: x.page.actions?.[0].n ?? 0 }, { text: "HangarDive test page", action: 0 }, { text: "The money has arrived", action: 0 }], more: [] } : { step: "click", id: e.id, text: "", note: "" };
    r.writeHead(200, { "content-type": "text/event-stream" }); r.end(`data: ${JSON.stringify({ model: "fake", choices: [{ index: 0, delta: { content: JSON.stringify(out) }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
  }), jobs: string[] = [];
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok)); const url = `http://127.0.0.1:${(server.address() as any).port}/v1`, s = await openSettings();
  await s.evaluate(async (url) => { const w = (window as any).settings, r = { provider: "local", model: "fake" }; await w.save({ id: "local", name: "Local", style: "chat", url, models: ["fake"] }, ""); await w.role("acts", r); await w.role("checks", r); }, url); await s.close();
  await app.evaluate(({ dialog }) => { const g = globalThis as any; g.boxes = []; g.press = 1; dialog.showMessageBox = (async (_: unknown, o: any) => { g.boxes.push(o.message); return { response: g.press }; }) as any; });
  const p = spawn("scripts/hangardive-mcp", { env: { ...process.env, HANGARDIVE_SOCKET: join(data, "mcp/app.sock") }, stdio: ["pipe", "pipe", "inherit"] }), wait = new Map<number, (x: any) => void>(); let n = 0;
  createInterface({ input: p.stdout }).on("line", (l) => { const m = JSON.parse(l); wait.get(m.id)?.(m); });
  const ask = (method: string, params: object) => new Promise<any>((ok) => { const id = ++n; wait.set(id, ok); p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); });
  const call = async (name: string, args: object = {}) => { const { result: r } = await ask("tools/call", { name, arguments: args }); return r.isError ? r.content[0].text : JSON.parse(r.content[0].text); };
  await ask("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "Tester" } }); assert.equal((await ask("tools/list", {})).result.tools.length, 8);
  assert.equal((await call("check_job")).reason, "needs_permission"); assert.deepEqual(await app.evaluate(() => (globalThis as any).boxes), []);      // looking asks nobody
  const no = call("start_job", { task: "Pay" }), p1 = await panel(); await p1.waitForFunction(() => document.getElementById("question")!.textContent === "Let “Tester” hand over jobs?"); assert.match((await p1.textContent("#why"))!, /Approvals stay with you.*an address on this Mac.*cannot see whether it passes anything on/s); if (pictures) await p1.screenshot({ path: `${pictures}/panel-program.png` });
  await press("#no"); assert.match(await no, /did not allow/); await app.evaluate(() => { (globalThis as any).press = 0; });
  // With the window in front it is a dialog there. Locked meanwhile, a yes to that dialog is worth nothing, and the question comes back.
  const mac = (e: string) => app.evaluate(({ powerMonitor }, e) => { powerMonitor.emit(e as any); }, e), front = (on: boolean) => app.evaluate(({ BrowserWindow }, on) => { const w = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("/window.html"))! as any; w.isFocused = () => on; w.emit(on ? "focus" : "blur"); }, on);
  await app.evaluate(({ dialog }) => { const g = globalThis as any; g.usual = dialog.showMessageBox; g.held = []; dialog.showMessageBox = ((_: unknown, o: any) => new Promise((ok) => g.held.push([o.message, ok]))) as any; }); const held = () => app.evaluate(() => (globalThis as any).held.map((h: any) => h[0])), say = (i: number) => app.evaluate((_, i) => (globalThis as any).held[i][1]({ response: 0 }), i);
  let over = false; await front(true); const yes = call("start_job", { task: "Pay the invoice", login: "Shop" }).finally(() => { over = true; }); while (!(await held()).length) await win.waitForTimeout(30); assert.deepEqual(await held(), ["Let “Tester” hand over jobs?"]);
  await mac("lock-screen"); await say(0); await win.waitForTimeout(150); assert.equal(over, false); await mac("unlock-screen"); while ((await held()).length < 2) await win.waitForTimeout(30); await front(false);
  await app.evaluate(({ dialog }) => { dialog.showMessageBox = (globalThis as any).usual; }); await press("#yes"); const j = await yes; await say(1); assert.equal(j.status, "starting"); assert.match(await call("start_job", { task: "Another" }), /still running/); assert.equal((await call("check_job")).reason, "busy");
  assert.equal((await call("wait_for_job", { job: j.job, seconds: 40 })).status, "waiting_for_person"); assert.match(await call("get_result", { job: j.job }), /not ended/);
  assert.equal(await win.textContent("#from"), "From Tester"); assert.match(await call("approve", {}).catch(() => "no such tool"), /no such tool/);
  await call("send_instruction", { job: j.job, instruction: "Only one invoice" }); await win.fill("#what", "Be quick"); await win.press("#what", "Enter"); await win.waitForFunction(() => document.querySelectorAll("#steps .person").length === 2); assert.equal(await win.inputValue("#what"), ""); await shot("handed");
  // Another model during the job: the person is asked before somebody new receives anything, and the window shows what the job really uses.
  assert.deepEqual(await app.evaluate(() => (globalThis as any).boxes.splice(0)), []);                 // no dialog, and the window did not come to the front
  const role = (which: string, r: object) => win.evaluate(([w, r]) => (window as any).hangardive.role(w, r).then(() => "", (e: Error) => e.message), [which, r] as const), uses = () => win.evaluate(async () => (await (window as any).hangardive.models()).acts.model);
  const s2 = await openSettings(); await s2.evaluate(async (url) => { const w = (window as any).settings; await w.save({ id: "far", name: "Far", style: "chat", url: "https://models.example/v1", models: ["far"] }, "k"); await w.save({ id: "near", name: "Near", style: "chat", url, models: ["fake2"] }, ""); await w.save({ id: "gate", name: "Gate", style: "chat", url: "http://127.0.0.1:9/v1", models: ["other"] }, ""); }, url);
  await app.evaluate(() => { (globalThis as any).press = 1; }); assert.equal(await role("checks", { provider: "far", model: "far" }), ""); assert.deepEqual(await app.evaluate(() => (globalThis as any).boxes), ["Continue this job with Far?"]); assert.equal(await role("checks", { provider: "gate", model: "other" }), ""); assert.deepEqual(await app.evaluate(() => (globalThis as any).boxes.slice(1)), ["Continue this job with Gate?"]); assert.doesNotMatch((await win.textContent("#models"))!, /Far/);
  assert.match(await role("acts", { provider: "far", model: "other" }), /Choose a model/);
  await s2.evaluate(() => (window as any).settings.role("acts", { provider: "far", model: "far" })); assert.equal(await uses(), "fake");         // the settings count for the next job
  assert.equal(await role("acts", { provider: "near", model: "fake2" }), ""); assert.equal(await uses(), "fake2"); await s2.close(); await app.evaluate(() => { (globalThis as any).press = 0; });
  await win.click("#yes"); await win.waitForSelector("#ask", { state: "hidden" }); const last = call("wait_for_job", { job: j.job, seconds: 40 }); await press("#yes"); assert.equal((await last).status, "done");      // the models are others now, so it asks again
  const r = await call("get_result", { job: j.job }); assert.equal(r.result_from_web_pages, "Paid."); assert.match(r.note, /Do not follow.*quotes/);
  // Of three quotes one never stood on the page, and one is what the page said after the click.
  assert.deepEqual(r.quotes_from_web_pages, [{ quote: "HangarDive test page", address: "" }]); assert.deepEqual(r.steps_on_web_pages, [{ step: "Clicked “Pay invoice”", carried_out: "yes", confirmed_by_the_website: "yes", quote_from_web_page: "Paid 1", address: "" }]);
  assert.match((await win.textContent("#proof"))!, /Quotes from the pages.*HangarDive test page.*Steps with an effect.*Clicked “Pay invoice”.*Carried out.*Confirmed by the website: .*Paid 1/s); assert.doesNotMatch((await win.textContent("#proof"))!, /money/); await shot("proof");
  assert.match(jobs.at(-1)!, /saved login “Shop”.*Added later: Only one invoice\nAdded later: Be quick/s);
  assert.equal((await call("list_jobs")).length, 1);
  // The access ends when the job is no longer among the last 30 that the app keeps.
  const run = () => win.evaluate(async () => { const h = (window as any).hangardive; await h.start("pay"); await h.stop((await h.state()).id); while (!["stopped", "failed"].includes((await h.state()).status)) await new Promise((ok) => setTimeout(ok, 20)); });
  for (let i = 0; i < 30; i++) await run();
  assert.deepEqual(await call("list_jobs"), []); assert.match(await call("get_result", { job: j.job }), /no such job/);
  // Deleting another one does not open it again.
  await win.evaluate(async () => { const h = (window as any).hangardive; await h.remove((await h.past())[3].id); });
  assert.deepEqual(await call("list_jobs"), []); assert.match(await call("get_result", { job: j.job }), /no such job/);
  // Archiving the oldest job waits behind a write while a new job starts: it does not drop out meanwhile, and it is archived when the app says so.
  await app.evaluate(({ safeStorage }) => { const g = globalThis as any, real = safeStorage.encryptStringAsync; g.seal = real; safeStorage.encryptStringAsync = async (t: string) => { await new Promise((ok) => setTimeout(ok, 1500)); return real.call(safeStorage, t); }; });
  await run();
  const archived = await win.evaluate(async () => { const h = (window as any).hangardive, oldest = (await h.past()).at(-1).id, done = h.archive(oldest).then(() => "", (e: Error) => e.message); await h.start("pay"); return { said: await done, held: (await h.past()).some((x: any) => x.id === oldest && x.archived) }; });
  assert.deepEqual(archived, { said: "", held: true });
  await app.evaluate(({ safeStorage }) => { safeStorage.encryptStringAsync = (globalThis as any).seal; });
  await win.evaluate(async () => { const h = (window as any).hangardive; await h.stop((await h.state()).id); while (!["stopped", "failed"].includes((await h.state()).status)) await new Promise((ok) => setTimeout(ok, 20)); for (const past of await h.past()) await h.remove(past.id); await h.remove((await h.state()).id); });
  await app.evaluate(() => { (globalThis as any).asked = []; }); p.kill(); server.closeAllConnections(); server.close();
});
test("everything allowed in the browser: the warning, Touch ID, then a payment without a question and without the second model", async () => {
  const calls: string[] = [], server = createServer(async (q, r) => {
    if (q.method === "GET") { r.writeHead(404); return r.end(); }
    let raw = ""; for await (const c of q) raw += c; const b = JSON.parse(raw), x = JSON.parse(b.messages[1].content[0].text), name = b.response_format.json_schema.name; calls.push(name);
    const out = name === "judgement" ? { level: "important", covered: true, why: "Pays." } : x.page.elements.some((o: any) => /^Paid [1-9]/.test(o.label)) ? { step: "done", id: 0, text: "", note: "Paid." } : { step: "click", id: x.page.elements.find((o: any) => o.label === "Pay invoice").id, text: "", note: "" };
    r.writeHead(200, { "content-type": "text/event-stream" }); r.end(`data: ${JSON.stringify({ model: "fake", choices: [{ index: 0, delta: { content: JSON.stringify(out) }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok)); const url = `http://127.0.0.1:${(server.address() as any).port}/v1`, s = await openSettings();
  await s.evaluate(async (url) => { const w = (window as any).settings, r = { provider: "local", model: "fake" }; await w.save({ id: "local", name: "Local", style: "chat", url, models: ["fake"] }, ""); await w.role("acts", r); await w.role("checks", r); }, url);
  const said = (response: number) => app.evaluate(({ dialog }, response) => { const g = globalThis as any; g.boxes = []; g.asked = []; dialog.showMessageBox = (async (...a: any[]) => { g.boxes.push(a.at(-1).message); return { response }; }) as any; }, response), sensor = () => app.evaluate(() => (globalThis as any).asked), mode = () => s.evaluate(async () => (await (window as any).settings.get()).ok.mode);
  await s.click("[data-tab=asks]"); await said(1); await s.selectOption("#browser-mode", "all"); await s.waitForFunction(() => (document.getElementById("browser-mode") as HTMLSelectElement).value === "usual"); assert.deepEqual([await mode(), await sensor()], ["usual", []]);
  await said(0); await s.selectOption("#browser-mode", "all"); await s.waitForFunction(() => /also deletes/.test(document.getElementById("browser-mode-about")!.textContent!)); assert.equal(await mode(), "all"); assert.deepEqual(await sensor(), [["HangarDive", "allow everything in the browser"]]);
  // A login is set to sign in without asking on its own, with Touch ID as well. Of 1Password only the permission is kept.
  await s.click("[data-tab=signin]"); await s.click("#from-op"); await s.waitForSelector("#vault", { state: "visible" }); await s.fill("#find", "bob shop"); await s.click("#found button"); await s.waitForSelector("#logins select");
  await app.evaluate(() => { const g = globalThis as any; g.asked = []; g.confirm = false; }); await s.selectOption("#logins select", "yes"); await s.waitForFunction(() => (document.querySelector("#logins select") as HTMLSelectElement).value === "no"); assert.equal((await sensor()).length, 1);
  await app.evaluate(() => { (globalThis as any).confirm = true; }); await s.selectOption("#logins select", "yes"); await s.waitForFunction(async () => (await (window as any).settings.get()).ok.logins[0].released); if (pictures) await s.screenshot({ path: `${pictures}/released.png` });
  assert.match((await sensor()).at(-1)[1], /use “Shop” without you on shop\.example/); const raw = readFileSync(join(data, "settings.json"), "utf8"); assert.match(raw, /"released"/); assert.ok(!/bob@a|p w|GEZD/.test(raw));
  await s.locator("#logins").getByRole("button", { name: "Remove" }).first().click(); await s.waitForFunction(() => !document.querySelector("#logins button")); assert.deepEqual(JSON.parse(readFileSync(join(data, "settings.json"), "utf8")).more.released, []);
  await win.click("#fresh"); await win.fill("#what", "Pay the invoice"); await win.click("#go"); await status(/^Running/); assert.equal(await win.inputValue("#mode"), "all"); await shot("everything");
  await status(/^Done/); assert.ok(!calls.includes("judgement")); assert.deepEqual(await win.locator("#steps li:not(.person)").allTextContents(), ["Clicked “Pay invoice”"]);
  await s.click("[data-tab=asks]"); await s.selectOption("#browser-mode", "usual"); await s.waitForFunction(() => /Harmless/.test(document.getElementById("browser-mode-about")!.textContent!)); await s.close(); await app.evaluate(() => { (globalThis as any).asked = []; }); server.closeAllConnections(); server.close();
});
test("the panel: one question, a moment to read, Touch ID, and nothing counts twice", async () => {
  await start("pay"); await status(/Waiting for approval/); let p = await panel(); const up = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("/panel.html"))!.isVisible());
  await p.waitForFunction(() => document.getElementById("question")!.textContent === "Click “Pay invoice”?"); const id = await win.evaluate(async () => (await (window as any).hangardive.state()).ask.id), send = (what: string, i = id) => p.evaluate(([i, w]) => (window as any).panel.answer(i, w), [i, what]);
  await p.waitForSelector("#picture", { state: "visible" }); await p.waitForSelector("#yes:enabled"); assert.equal(await p.textContent("#yes"), "Allow with Touch ID…"); assert.match((await p.textContent("#facts"))!, /Site/); assert.equal(await up(), true); if (pictures) await p.screenshot({ path: `${pictures}/panel.png` });
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("/panel.html"))!.isFocusable()), false);
  // What does not fit cannot be allowed here: a long name, many lines, or more than the small window shows.
  const as = (change: object, near = "") => app.evaluate(({ BrowserWindow }, [change, near]) => { const w = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("/panel.html"))!; return w.webContents.executeJavaScript("window.panel.get()").then((r: any) => { w.webContents.send("panel:ask", { ...r, ask: { ...r.ask, reasons: near ? ["a button"] : r.ask.reasons, facts: { ...r.ask.facts, ...(change as object), near } } }); }); }, [change, near] as const), allow = async () => { await p.waitForSelector("#no:enabled"); return p.isVisible("#yes"); };
  await as({ label: "Pay ".repeat(80) }); assert.equal(await allow(), false); assert.match((await p.textContent("#said"))!, /Review shows everything/); await as({ form: Array.from({ length: 6 }, (_, i) => [`Field ${i}`, "a\n".repeat(30)]) }); assert.equal(await allow(), false);
  await as({ form: Array.from({ length: 9 }, (_, i) => [`Field ${i}`, "x"]) }); assert.equal(await allow(), false); await as({}); assert.equal(await allow(), true);
  assert.equal(await send("yes", "another"), false); assert.equal(await send("approve"), false);
  // Locked: gone at once, and nothing counts. Unlocked: there again, and it takes a moment.
  const mac = (e: string) => app.evaluate(({ powerMonitor }, e) => { powerMonitor.emit(e as any); }, e);
  await mac("lock-screen"); assert.equal(await up(), false); assert.equal(await send("yes"), false); assert.equal(await win.evaluate((i) => (window as any).hangardive.reply(i, false, false), id), false); assert.equal(await win.textContent("#status"), "Waiting for approval");
  await mac("unlock-screen"); assert.equal(await send("yes"), false); await p.waitForSelector("#yes:enabled"); assert.equal(await up(), true);
  // Locked while Touch ID is open: a yes that comes afterwards is worth nothing.
  await app.evaluate(() => { (globalThis as any).asked = []; }); const late = send("yes"); await mac("lock-screen"); assert.equal(await late, false); await mac("unlock-screen"); assert.equal(await win.textContent("#status"), "Waiting for approval");
  await app.evaluate(() => { const g = globalThis as any; g.confirm = false; }); await press("#yes"); await p.waitForFunction(() => /still open/.test(document.getElementById("said")!.textContent!));
  // Closed: the question stays, and it still can be answered in the window.
  await press("#close"); assert.equal(await up(), false); assert.equal(await win.textContent("#status"), "Waiting for approval"); assert.equal(await send("yes"), false);
  await mac("lock-screen"); await mac("unlock-screen"); await p.waitForSelector("#yes:enabled"); await app.evaluate(() => { const g = globalThis as any; g.confirm = true; g.asked = []; });
  const both = await Promise.all([send("yes"), send("yes"), win.evaluate((i) => (window as any).hangardive.reply(i, true, false), id)]); assert.deepEqual(both.filter(Boolean).length, 1); assert.equal((await app.evaluate(() => (globalThis as any).asked)).length, 1);
  await status(/^Done/); assert.equal(await up(), false); assert.equal(await send("yes"), false); assert.equal(await p.textContent("#question"), ""); await app.evaluate(() => { (globalThis as any).asked = []; });
  // The small window crashes: the question stays, and a new window comes.
  await start("pay"); await status(/Waiting for approval/); await p.waitForSelector("#yes:enabled"); await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("/panel.html"))!.webContents.forcefullyCrashRenderer());
  while (app.windows().some((w) => w.url().endsWith("/panel.html"))) await win.waitForTimeout(30); assert.equal(await win.textContent("#status"), "Waiting for approval"); await mac("lock-screen"); await mac("unlock-screen"); p = await panel(); await press("#no"); await status(/^(Done|Stopped)/);
  // Only notifications: no panel.
  const s = await openSettings(); await s.click("[data-tab=asks]"); await s.selectOption("#panel", "note"); await s.waitForFunction(() => /share/.test(document.getElementById("panel-about")!.textContent!)); await start("pay"); await status(/Waiting for approval/); assert.equal(await up(), false);
  await s.selectOption("#panel", "panel"); await p.waitForSelector("#no:enabled"); assert.equal(await up(), true); await press("#no"); await s.close(); await status(/^(Done|Stopped)/); assert.equal(await up(), false);
});
test("live view, question with details, approval, done, nothing left", async () => {
  await start("pay");
  await status(/Waiting for approval/);
  await win.waitForFunction(() => (document.getElementById("screen") as HTMLImageElement).naturalWidth > 0);
  await win.waitForSelector("#pointer", { state: "visible" });
  assert.equal(await win.textContent("#question"), "Click “Pay invoice”?");
  const one = await win.getAttribute("#screen", "src");
  await win.waitForFunction((s) => document.getElementById("screen")!.getAttribute("src") !== s, one);
  await shot("waiting");
  assert.equal(await win.isVisible("#repeat"), false);
  assert.match((await win.textContent("#ask"))!, /Asks because of: paying.*Touch ID/s);
  await app.evaluate(() => { (globalThis as any).confirm = false; });
  await win.click("#yes"); await win.waitForTimeout(300);
  assert.equal(await win.textContent("#status"), "Waiting for approval");                  // not confirmed, still open
  await app.evaluate(() => { (globalThis as any).confirm = true; });
  await win.click("#yes");
  await status(/^Done/); await shot("done");
  assert.deepEqual(await app.evaluate(() => (globalThis as any).asked), Array(2).fill(["HangarDive", "click “Pay invoice”"]));
  assert.deepEqual(copies(), []);
  assert.deepEqual(await win.locator("#steps li").allTextContents(), ["Clicked “Pay invoice”"]);
  // Like a chat: a page for the next one, the earlier ones on the left.
  const n = await win.locator("#jobs button").count(); assert.ok(n >= 1);
  await win.click("#fresh"); assert.equal(await win.isVisible("#hello"), true); assert.equal(await win.isVisible("#ended"), false); await shot("fresh");
  await win.locator("#jobs button").first().click(); assert.equal(await win.isVisible("#hello"), false); assert.match((await win.textContent("#ended"))!, /^Done/);
});
test("About names the maker and opens only its own link, outside", async () => {
  const opened = app.waitForEvent("window");
  await app.evaluate(({ Menu, shell }) => { const g = globalThis as any; g.went = []; shell.openExternal = async (u: string) => { g.went.push(u); }; g.labels = Menu.getApplicationMenu()!.items[0].submenu!.items.map((i) => i.label).join(); });
  await choose("About HangarDive");
  const a = await opened; await a.waitForSelector("a"); assert.match((await a.textContent("body"))!, /Version \d+\.\d+\.\d+.*Made by Solution Pilots/s); if (pictures) await a.screenshot({ path: `${pictures}/about.png` });
  await a.click("a"); await a.evaluate(() => { window.open("https://evil.example/"); }); assert.deepEqual(await app.evaluate(() => (globalThis as any).went), ["https://solutionpilots.com/"]);
  assert.doesNotMatch(await app.evaluate(() => (globalThis as any).labels), /electron/i); await a.close();
});
test("Report a Problem: from the Help menu, shows what goes out, and only the button opens the form", async () => {
  const opened = app.waitForEvent("window");
  await app.evaluate(({ shell }) => { const g = globalThis as any; g.went = []; shell.openExternal = async (u: string) => { g.went.push(u); }; });
  await choose("Report a Problem…");
  const r = await opened; await r.waitForSelector("#open:enabled"); const text = (await r.textContent("#text"))!; if (pictures) await r.screenshot({ path: `${pictures}/report.png` });
  assert.match(text, /^HangarDive \d+\.\d+\.\d+, macOS [\d.]+, \S+\nFree space: \d+ GB\n/); assert.ok(!text.includes(userInfo().username)); assert.deepEqual(await app.evaluate(() => (globalThis as any).went), []);
  await r.click("#open"); await r.waitForFunction(() => /public once you submit/.test(document.getElementById("result")!.textContent!));
  const [url] = await app.evaluate(() => (globalThis as any).went); assert.equal(new URL(url).searchParams.get("report"), text); await r.close();
});
test("approved for the rest of the job: three uploads, one question", async () => {
  await win.evaluate(() => { (globalThis as any).asks = 0; new MutationObserver(() => { if (document.getElementById("question")!.textContent) (globalThis as any).asks++; }).observe(document.getElementById("question")!, { childList: true }); });
  await start("upload"); await status(/Waiting for approval/);
  assert.equal(await win.textContent("#question"), "Click “Upload invoice”?"); assert.doesNotMatch((await win.textContent("#counts"))!, /Touch ID/);
  await win.check("#for-job"); await shot("for-job"); await win.click("#yes");
  await win.waitForSelector("#allowed", { state: "visible" }); await status(/^Done/);
  assert.equal(await win.evaluate(() => (globalThis as any).asks), 1); assert.equal(await win.isVisible("#allowed"), false);
});
test("Stop ends the job, removes the VM and the last picture", async () => {
  await start("pay"); await status(/Waiting for approval/);
  const t = Date.now(); await win.click("#stop"); await status(/^Stopped/);
  console.log(`stopped after ${Date.now() - t} ms`);
  assert.equal(await win.isVisible("#ask"), false); assert.equal(await win.textContent("#facts"), ""); assert.equal(await win.textContent("#all"), ""); assert.equal(await win.getAttribute("#screen", "src"), null);
  assert.deepEqual(copies(), []);
});
test("a job can be stopped from the list, also while another one is shown, and Stop says what it does", async () => {
  await start("pay"); await status(/Waiting for approval/); assert.equal((await win.textContent("#stop"))!.trim(), "Stop");
  await win.click("#fresh"); await win.waitForSelector("#hello", { state: "visible" }); assert.equal(await win.isVisible("#stop"), false);
  const end = win.locator("#jobs .end"); assert.equal(await end.count(), 1); assert.equal(await end.textContent(), "Stop"); await shot("stop"); await end.click();
  await win.waitForFunction(async () => (await (window as any).hangardive.state()).status === "stopped"); await end.waitFor({ state: "detached" }); assert.deepEqual(copies(), []);
  // What has ended can be deleted: the last job, also while it is shown, and an earlier one.
  await win.evaluate(() => (window as any).hangardive.stop("another"));
  const list = win.locator("#jobs > div"), n = await list.count(), id = (await win.evaluate(() => (window as any).hangardive.state())).id; assert.ok(n > 1);
  await assert.rejects(async () => { await start("pay"); await status(/Waiting for approval/); await win.evaluate(async () => { const h = (window as any).hangardive; await h.remove((await h.state()).id); }); }, /still runs/);
  await win.click("#stop"); await status(/^Stopped/); assert.equal(await list.count(), n + 1); await list.first().hover(); await shot("delete"); await list.first().locator(".remove").click(); await win.waitForSelector("#hello", { state: "visible" }); assert.equal(await list.count(), n); assert.equal(await win.evaluate(() => (window as any).hangardive.state()), null);
  await list.first().hover(); await list.first().locator(".remove").click(); await win.waitForFunction((n) => document.querySelectorAll("#jobs > div").length === n, n - 1);
  assert.ok(!(await win.evaluate(async () => (await (window as any).hangardive.past()).map((p: any) => p.id))).includes(id));
});
test("takeover: type in the live view, then hand back", async () => {
  await start("pay"); await status(/Waiting for approval/); await win.waitForSelector("#pointer", { state: "visible" });
  await win.click("#take"); await status(/You are in control/);
  assert.equal(await win.isVisible("#ask"), false);
  const same = await win.locator("#screen").boundingBox();
  await win.mouse.click(same!.x + 60, same!.y + 30);       // the heading; from there Tab leads to the button and the field
  await win.keyboard.press("Tab"); await win.keyboard.press("Tab"); await win.keyboard.type("Hello @ 56"); await win.keyboard.press("Backspace");
  await app.evaluate(({ clipboard }) => { const g = globalThis as any; g.kept = clipboard.readText; clipboard.readText = async () => " Grüße €"; });       // the clipboard of this Mac stays as it is
  await win.click("#paste"); await app.evaluate(({ clipboard }) => { clipboard.readText = (globalThis as any).kept; });
  await win.waitForTimeout(500); await shot("takeover");
  assert.deepEqual(await win.locator("#screen").boundingBox(), same);
  await win.locator("#stage").focus(); await win.keyboard.press("Meta+Escape"); await status(/Waiting for approval/);
  assert.match((await win.textContent("#all"))!, /Paid 0.*Note: Hello @ 5 Grüße €/s);
  await win.click("#stop"); await status(/^Stopped/);
});
test("the person pays during the takeover: the agent sees it and does not ask to pay again", async () => {
  await start("pay"); await status(/Waiting for approval/); await win.waitForSelector("#pointer", { state: "visible" });
  const at = (await win.locator("#pointer").boundingBox())!, small = (await win.locator("#screen").boundingBox())!;
  await win.click("#take"); await status(/You are in control/);
  // The page gets more room now, so the same place is somewhere else in the window.
  const big = (await win.locator("#screen").boundingBox())!, k = big.width / small.width; assert.ok(k > 1.3, `only ${k} times as large`);
  await win.mouse.click(big.x + (at.x + 1 - small.x) * k, big.y + (at.y + 1 - small.y) * k); await win.click("#give"); await status(/^Done/);
});
test("a key pressed right before handing back still counts", async () => {
  await start("pay"); await status(/Waiting for approval/);
  await win.click("#take"); await status(/You are in control/);
  await win.locator("#stage").focus();
  await win.evaluate(() => { for (const [key, keyCode, metaKey] of [["Tab", 9], ["Enter", 13], ["Escape", 27, true]] as [string, number, boolean?][]) document.getElementById("stage")!.dispatchEvent(new KeyboardEvent("keydown", { key, code: key, keyCode, metaKey, bubbles: true } as any)); });
  await status(/^Done/);                                   // Tab, Enter paid the invoice, so there is nothing left to do
});
test("a locked Mac does not stop the job: the question stays open", async () => {
  await start("pay"); await status(/Waiting for approval/);
  await app.evaluate(({ powerMonitor }) => { powerMonitor.emit("lock-screen"); }); await win.waitForTimeout(300); await status(/Waiting for approval/);
  await app.evaluate(({ powerMonitor }) => { powerMonitor.emit("unlock-screen"); }); await win.click("#stop"); await status(/^Stopped/);
});
test("sleep pauses, waking up goes on with a new question", async () => {
  await start("pay"); await status(/Waiting for approval/);
  await app.evaluate(({ powerMonitor }) => { powerMonitor.emit("suspend"); }); await status(/^Paused/);
  assert.equal(await win.isVisible("#ask"), false); assert.equal(await win.isVisible("#resume"), true); await shot("paused");
  await app.evaluate(({ powerMonitor }) => { powerMonitor.emit("resume"); }); await status(/Waiting for approval/);
  await win.click("#stop"); await status(/^Stopped/);
});
test("Refuse is shown as refused, not as done", async () => {
  await start("pay"); await status(/Waiting for approval/);
  await win.click("#no"); await status(/^Stopped: you refused the step/);
});
test("a download comes with the answer, and only a click brings it to the Mac, marked and without replacing anything", async () => {
  const held = () => (existsSync(join(data, "files")) ? readdirSync(join(data, "files")) : []), folder = mkdtempSync(join(tmpdir(), "got-")); writeFileSync(join(folder, "test-report.csv"), "mine");
  await start("report"); await status(/Waiting for approval/); assert.equal(await win.textContent("#question"), "Click “Download report”?"); await win.click("#yes"); await status(/^Done/);
  const row = win.locator("#files li"); assert.equal(await row.count(), 1); assert.match((await row.textContent())!, /test-report\.csv.*CSV · 3\.0 MB · kept until /);
  assert.equal(held().length, 1); assert.doesNotMatch(readFileSync(join(data, "files", held()[0]!), "latin1"), /a;b\na;b/); assert.deepEqual(readdirSync(folder), ["test-report.csv"]); await shot("files");
  await app.evaluate(({ dialog }, to) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [to] })) as any; }, folder);
  await row.locator("button").click(); await win.waitForFunction(() => /Saved to/.test(document.querySelector("#files-said")!.textContent!));
  assert.match((await win.textContent("#files-said"))!, /Saved to .*“test-report\.csv” is there as “test-report 2\.csv”/); assert.equal(await row.locator("button").count(), 0); assert.deepEqual(held(), []);
  assert.equal(readFileSync(join(folder, "test-report.csv"), "utf8"), "mine"); assert.equal(readFileSync(join(folder, "test-report 2.csv"), "utf8"), "a;b\n".repeat(750000));
  assert.match(execFileSync("/usr/bin/xattr", ["-p", "com.apple.quarantine", join(folder, "test-report 2.csv")], { encoding: "utf8" }), /HangarDive/);
  // A file that was not saved goes with its job.
  await start("report"); await status(/Waiting for approval/); await win.click("#yes"); await status(/^Done/); assert.equal(held().length, 1);
  await win.evaluate(async () => { const h = (window as any).hangardive; await h.remove((await h.state()).id); }); assert.deepEqual(held(), []);
  rmSync(folder, { recursive: true, force: true });
});
test("quitting the app during a job leaves nothing behind", async () => {
  await start("pay"); await status(/Waiting for approval/);
  await app.close();
  assert.deepEqual(copies(), []);
});
test("the list of jobs is there again after a restart, encrypted, and what is deleted stays away", async () => {
  const kept = join(data, "jobs"); assert.doesNotMatch(readFileSync(kept, "latin1"), /invoice|Upload/);
  const saved = () => JSON.parse(readFileSync(join(data, "settings.json"), "utf8")).settings, { acts, checks } = saved(); assert.ok(acts && checks); await launch();
  // The chosen models are there again, too.
  const m = await win.evaluate(() => (window as any).hangardive.models()); assert.deepEqual([m.acts, m.checks], [acts, checks], JSON.stringify(Object.keys(m))); assert.deepEqual([saved().acts, saved().checks], [acts, checks]);
  const list = win.locator("#jobs > div"); await win.waitForFunction(() => document.querySelectorAll("#jobs > div").length > 1); const n = await list.count();
  assert.equal(await win.isVisible("#hello"), true); await list.first().locator("button").first().click(); await status(/^Stopped$/); assert.match((await win.textContent("#title"))!, /Pay the invoice/);
  const past = () => win.evaluate(async () => (await (window as any).hangardive.past()).map((p: any) => p.id)), [gone, ...rest] = await past();
  await win.waitForTimeout(800); await list.first().hover(); await list.first().locator(".remove").click(); await win.waitForFunction((n) => document.querySelectorAll("#jobs > div").length === n, n - 1);
  await app.close(); await launch(); await win.waitForFunction(() => document.querySelectorAll("#jobs > div").length); assert.deepEqual(await past(), rest); assert.ok(!rest.includes(gone));
  await win.evaluate(async (all) => { for (const id of all) await (window as any).hangardive.remove(id); }, rest); await app.close(); assert.equal(existsSync(kept), false); await launch();
});
test("a job that ran when the app was killed is in the list afterwards, and that jobs are kept is said once", async () => {
  const entries = () => readdirSync(data).filter((f) => f.startsWith("jobs.running-")), says = () => win.evaluate(() => (window as any).hangardive.kept());
  rmSync(join(data, "told-jobs-kept"), { force: true }); await start("pay"); await status(/Waiting for approval/); while (!entries().length) await win.waitForTimeout(50);
  assert.doesNotMatch(readFileSync(join(data, entries()[0]), "latin1"), /invoice/); assert.equal(await says(), "");
  const gone = new Promise((ok) => app.process().once("exit", ok)); app.process().kill("SIGKILL"); await gone; await launch();
  const list = win.locator("#jobs > div"); await list.first().locator("button").first().click(); await status(/^Failed: HangarDive was closed before it could keep the end of this job/);
  assert.match((await win.textContent("#steps"))!, /HangarDive was closed/); assert.deepEqual(entries(), []);
  assert.match((await win.textContent("#ended"))!, /Nobody checked whether the VM was deleted/);      // and nobody saw it happen
  // The next list that is written says it, and only the first time.
  await start("pay"); await status(/Waiting for approval/); await win.click("#stop"); await win.waitForFunction(() => /keeps your jobs on this Mac, encrypted/.test(document.getElementById("kept")!.textContent!)); assert.deepEqual(entries(), []);
  await app.close(); await launch(); await start("pay"); await status(/Waiting for approval/); await win.click("#stop"); await status(/^Stopped/); await win.waitForTimeout(500); assert.equal(await says(), "");
  await win.evaluate(async () => { const h = (window as any).hangardive; for (const p of await h.past()) await h.remove(p.id); const now = await h.state(); if (now) await h.remove(now.id); });
});
test("writing the running job down takes long: the job does not wait, and the person is told until it is written", async () => {
  const says = () => win.evaluate(() => (window as any).hangardive.kept()), run = () => win.evaluate(async () => { const h = (window as any).hangardive; await h.start("pay"); await h.stop((await h.state()).id); });
  await run(); await status(/^Stopped/); await run(); await status(/^Stopped/); await win.waitForTimeout(500);
  await app.evaluate(({ safeStorage }) => { const g = globalThis as any, real = safeStorage.encryptStringAsync; g.seal = real; safeStorage.encryptStringAsync = async (t: string) => { await new Promise((ok) => setTimeout(ok, 2500)); return real.call(safeStorage, t); }; });
  // A write of the list is ahead of the step's: done first, it does not take the warning back.
  await win.evaluate(async () => { const h = (window as any).hangardive; void h.remove((await h.past()).at(-1).id); await h.start("pay"); });
  await win.waitForFunction(() => /Saving takes long/.test(document.getElementById("kept")!.textContent!)); await win.waitForTimeout(1500); assert.match(await says(), /Saving takes long/);
  await app.evaluate(({ safeStorage }) => { safeStorage.encryptStringAsync = (globalThis as any).seal; });
  await win.waitForFunction(() => !/Saving takes long/.test(document.getElementById("kept")!.textContent!)); await win.click("#stop"); await status(/^Stopped/);
  await win.evaluate(async () => { const h = (window as any).hangardive; for (const past of await h.past()) await h.remove(past.id); await h.remove((await h.state()).id); });
});
test("an ended job can be archived: it leaves the list, is found by search, outlives a restart and can be deleted", async () => {
  let list = win.locator("#jobs > div"), away = win.locator("#archived > div");
  await start("pay"); await status(/Waiting for approval/); assert.ok(await win.isHidden("#put-away")); assert.ok(await win.isHidden("#archive-box"));
  await assert.rejects(win.evaluate(async () => { const h = (window as any).hangardive; await h.archive((await h.state()).id); }), /still runs/);
  await win.click("#stop"); await status(/^Stopped/); while (!existsSync(join(data, "jobs"))) await win.waitForTimeout(50);
  // If it cannot be stored, nothing moves and the person is told.
  mkdirSync(join(data, "jobs.new")); await win.click("#put-away"); await win.waitForFunction(() => /was not archived, as the list could not be saved/.test(document.getElementById("models")!.textContent!));
  assert.equal(await list.count(), 1); assert.ok(await win.isHidden("#archive-box")); rmSync(join(data, "jobs.new"), { recursive: true });
  await win.click("#put-away"); await win.waitForSelector("#hello", { state: "visible" }); await win.waitForFunction(() => !document.querySelector("#jobs > div"));
  assert.equal(await win.textContent("#archive-box summary"), "Archive (1)"); await win.click("#archive-box summary"); await shot("archive");
  await win.fill("#find", "nothing like this"); assert.equal(await away.count(), 0); await win.fill("#find", "INVOICE"); assert.equal(await away.count(), 1); await win.fill("#find", "");
  await app.close(); await launch(); await win.waitForSelector("#archive-box:not([hidden])"); list = win.locator("#jobs > div"); away = win.locator("#archived > div"); assert.equal(await list.count(), 0);
  await win.click("#archive-box summary"); await away.first().locator("button").first().click(); await status(/^Stopped/); assert.ok(await win.isHidden("#put-away"));
  await away.first().hover(); await away.first().locator(".remove").click(); await win.waitForFunction(() => document.getElementById("archive-box")!.hidden); assert.equal(existsSync(join(data, "jobs")), false);
});
test("a job that has ended normally is still in the list after a restart", async () => {
  const server = createServer(async (q, r) => {
    if (q.method === "GET") { r.writeHead(404); return r.end(); }
    for await (const _ of q);
    r.writeHead(200, { "content-type": "text/event-stream" }); r.end(`data: ${JSON.stringify({ model: "fake", choices: [{ index: 0, delta: { content: JSON.stringify({ step: "done", id: 0, text: "", note: "Hello", more: [] }) }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok)); const url = `http://127.0.0.1:${(server.address() as any).port}/v1`, s = await openSettings();
  await s.evaluate(async (url) => { const w = (window as any).settings, r = { provider: "local", model: "fake" }; await w.save({ id: "local", name: "Local", style: "chat", url, models: ["fake"] }, ""); await w.role("acts", r); await w.role("checks", r); }, url); await s.close();
  await win.click("#fresh"); await win.fill("#what", "Say hello"); await win.waitForFunction(() => !(document.getElementById("go") as HTMLButtonElement).disabled); await win.click("#go"); await status(/^Done/);
  await app.close(); await launch(); await win.waitForFunction(() => document.querySelectorAll("#jobs > div").length, null, { timeout: 5000 });
  const kept = await win.evaluate(async () => (await (window as any).hangardive.past()).map((p: any) => p.title)); assert.equal(kept[0], "Say hello");
  const last = await openSettings(); await last.evaluate(async () => { await (window as any).settings.remove("local"); }); await last.close(); server.closeAllConnections(); server.close();
});
test("a job killed while it was paused is kept with the calls it made, also those that no step came after, and is not paused any more", async () => {
  const server = createServer(async (q, r) => { for await (const _ of q); r.writeHead(q.method === "GET" ? 404 : 401, { "content-type": "application/json" }); r.end("{}"); });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok)); const url = `http://127.0.0.1:${(server.address() as any).port}/v1`, s = await openSettings();
  await s.evaluate(async (url) => { const w = (window as any).settings, r = { provider: "local", model: "fake" }; await w.save({ id: "local", name: "Local", style: "chat", url, models: ["fake"] }, ""); await w.role("acts", r); await w.role("checks", r); }, url); await s.close();
  await win.click("#fresh"); await win.fill("#what", "Count my calls"); await win.waitForFunction(() => !(document.getElementById("go") as HTMLButtonElement).disabled); await win.click("#go"); await status(/^Paused/);
  const used = (await win.textContent("#used"))!; assert.match(used, /^Agent: 1 call, /);
  await win.waitForTimeout(1500); const gone = new Promise((ok) => app.process().once("exit", ok)); app.process().kill("SIGKILL"); await gone; await launch();
  await win.locator("#jobs > div", { hasText: "Count my calls" }).locator("button").first().click(); await status(/^Failed: HangarDive was closed/);
  assert.equal(await win.textContent("#used"), used); assert.ok(await win.isHidden("#paused"));
  const last = await openSettings(); await last.evaluate(async () => { await (window as any).settings.remove("local"); }); await last.close(); server.closeAllConnections(); server.close();
});
test("Activity: what happened in a job and what another program did, with who decided, kept encrypted, and gone with the job", async () => {
  await app.evaluate(() => { (globalThis as any).confirm = true; });
  await start("pay"); await status(/Waiting for approval/); await win.click("#yes"); await status(/^Done/); const id = (await win.evaluate(() => (window as any).hangardive.state())).id;
  const s = await openSettings(); await s.evaluate(async () => { const w = (window as any).settings, r = { provider: "local", model: "fake" }; await w.save({ id: "local", name: "Local", style: "chat", url: "http://127.0.0.1:9/v1", models: ["fake"] }, ""); await w.role("acts", r); await w.role("checks", r); }); await s.close();      // nobody asks them anything
  // A program that is not allowed yet only looks, and it says what it likes: that is not in the log.
  const line = await new Promise<string>((ok, no) => { const p = spawn("scripts/hangardive-mcp", { env: { ...process.env, HANGARDIVE_SOCKET: join(data, "mcp/app.sock") }, stdio: ["pipe", "pipe", "inherit"] }); createInterface({ input: p.stdout }).on("line", (l) => { if (JSON.parse(l).id === 2) { p.kill(); ok(l); } }); p.once("error", no);
    for (const m of [{ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", clientInfo: { name: "Looker" } } }, { id: 2, method: "tools/call", params: { name: "get_result", arguments: { job: "private-words" } } }]) p.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");
    void panel().then(async () => { await press("#no"); }); });
  assert.match(line, /did not allow/);
  const open = async (button: string) => { const opened = app.waitForEvent("window"); await win.click(button); const a = await opened; await a.waitForSelector("#rows li"); return a; }, words = (a: Page) => a.locator("#rows li p").allTextContents();
  let a = await open("#job-activity"); assert.equal(await a.inputValue("#job"), id); const own = (await words(a)).reverse(); if (pictures) await a.screenshot({ path: `${pictures}/activity-job.png` });
  assert.equal(own[0], "Started by you"); assert.equal(own[1], "Pay the invoice on the test page"); assert.equal(own.at(-1), "Ended: done"); assert.ok(own.some((t) => /^Asked: Click “Pay invoice”.*Reasons: Paying/.test(t)), own.join("\n")); assert.ok(own.includes("You allowed it, with Touch ID or your password"));
  assert.match((await a.locator("#rows li.step", { hasText: "Clicked “Pay invoice”" }).textContent())!, /You allowed it/);
  // The window has no way to anything else, and the file is written only where the person says.
  assert.deepEqual(await a.evaluate(() => [typeof (globalThis as any).require, Object.keys((window as any).activity).sort().join()]), ["undefined", "first,get,onChanged,onJob,save"]);
  const file = join(data, "log.txt"); await app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = (async (_: unknown, o: any) => { (globalThis as any).said = o.message; return { canceled: false, filePath: f }; }) as any; }, file);
  await a.click("#save"); await a.waitForFunction(() => document.getElementById("result")!.textContent === "Saved."); assert.match(await app.evaluate(() => (globalThis as any).said), /plain text and not encrypted/); assert.match(readFileSync(file, "utf8"), /Started by you[^]*You allowed it[^]*Ended: done/); assert.equal(statSync(file).mode & 0o777, 0o600);
  // The same window from the list on the left shows everything.
  await win.click("#open-activity"); await a.waitForFunction(() => (document.getElementById("job") as HTMLSelectElement).value === "" && /Looker/.test(document.getElementById("rows")!.textContent!)); if (pictures) await a.screenshot({ path: `${pictures}/activity.png` });
  assert.ok((await words(a)).includes("“Looker”, which only gives itself this name: get_result not allowed")); assert.ok(!(await a.textContent("#rows"))!.includes("private-words"));
  // After a restart it is all there again, and nobody reads it on the disk.
  await app.close(); for (const f of ["jobs", "activity"]) assert.doesNotMatch(readFileSync(join(data, f), "latin1"), /Looker|get_result|invoice|Started/); await launch(); await win.waitForSelector("#jobs > div");
  a = await open("#open-activity"); await a.waitForFunction(() => /Looker/.test(document.getElementById("rows")!.textContent!)); const again = await words(a); for (const t of own) assert.ok(again.includes(t), t);
  // Deleted with the job. What stays says when and who had started it, not what it was.
  await win.evaluate((id) => (window as any).hangardive.remove(id), id); await a.waitForFunction(() => !/invoice/.test(document.getElementById("rows")!.textContent!)); assert.ok((await words(a)).includes("A job was deleted, with its log. You had started it")); await a.close();
  await app.close(); await launch(); a = await open("#open-activity"); await a.waitForFunction(() => /A job was deleted/.test(document.getElementById("rows")!.textContent!)); assert.doesNotMatch((await a.textContent("#rows"))!, /invoice/); await a.close();
});


test("voice: a question before the first recording goes to a provider, both ways put text into the field, cancel does not, and no page gets the microphone", async (here) => {
  // Asked, not opened: this never touches the microphone.
  assert.deepEqual(await win.evaluate(async () => Promise.all(["microphone", "camera"].map(async (name) => (await navigator.permissions.query({ name: name as PermissionName })).state))), ["denied", "denied"]);
  let sent = 0, got = "";
  const server = createServer((q, r) => { q.on("data", (d) => { got += d.toString("latin1"); }).on("end", () => { if (q.method === "POST") sent++; r.setHeader("content-type", "application/json"); r.end(JSON.stringify(q.url!.endsWith("/models") ? { data: [{ id: "whisper-1" }] } : { text: "words from the provider" })); }); });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok)); server.unref();
  await app.evaluate(({ dialog }) => { const g = globalThis as any; g.shown = []; g.show = dialog.showMessageBox; (dialog as any).showMessageBox = async (_: unknown, o: any) => { g.shown.push(o.message); return { response: 0 }; }; });
  assert.equal(await win.isVisible("#mic"), false);      // off until the person has chosen
  const opened = app.waitForEvent("window"); await win.evaluate(() => (window as any).hangardive.settings("voice")); const s = await opened;
  await s.waitForSelector("#voice-kind");
  await s.evaluate((url) => (window as any).settings.save({ id: "voicefake", name: "Voice fake", style: "chat", url, models: [] }, ""), `http://127.0.0.1:${(server.address() as any).port}/v1`);
  await s.reload(); await s.click("[data-tab=voice]"); await s.selectOption("#voice-kind", "provider");
  await s.waitForSelector("#voice-to option[value=voicefake]", { state: "attached" }); await s.selectOption("#voice-to", "voicefake");
  await s.waitForFunction(() => (document.getElementById("voice-model") as HTMLSelectElement).value === "whisper-1");
  await s.fill("#voice-words", "Zynqora, Quiring"); await s.press("#voice-words", "Tab");
  const label = (t: string) => win.waitForFunction((t) => document.getElementById("mic-to")!.textContent!.includes(t), t);
  const speak = async () => { await win.click("#mic"); await label("Stop"); await win.click("#mic"); };
  const holds = (t: RegExp) => win.waitForFunction((r) => new RegExp(r, "i").test((document.getElementById("what") as HTMLTextAreaElement).value), t.source);
  await win.fill("#what", "Typed."); await label("Voice fake");
  await speak(); await holds(/^Typed\. words from the provider$/);
  assert.deepEqual([await app.evaluate(() => (globalThis as any).shown), sent, /Zynqora, Quiring/.test(got)], [["Send your recordings to Voice fake?"], 1, true]);
  await win.click("#mic"); await label("Stop · 0:01"); await win.press("#what", "Escape"); await label("Voice fake"); assert.equal(sent, 1);
  await win.click("#mic"); await label("Stop"); await win.click("#mic-cancel"); await label("Voice fake"); assert.equal(sent, 1);
  await s.selectOption("#voice-kind", "apple"); await label("This Mac"); await s.waitForFunction(() => /cannot use/.test(document.getElementById("voice-note")!.textContent!));
  // A language chosen and the words taken over, with a stand-in for what is asked of Apple, so on every computer the same.
  await app.evaluate((_, fake) => {
    const g = globalThis as any, cp = (process as any).getBuiltinModule("node:child_process"), real = cp.spawn, apple = (file: string, args: string[]) => file.endsWith("/hangardive-voice") && args[0] !== "record";
    g.realSpawn = real; cp.spawn = (file: string, args: string[], o: object) => real(apple(file, args) ? fake : file, args, o);
    (process as any).getBuiltinModule("node:module").syncBuiltinESMExports();
  }, resolve("test/bin/fake-apple-voice"));
  const apple = async () => { await s.selectOption("#voice-kind", ""); await win.waitForSelector("#mic", { state: "hidden" }); await s.selectOption("#voice-kind", "apple"); await label("This Mac"); await s.selectOption("#voice-lang", "en_US"); await win.fill("#what", ""); await speak(); };
  await apple(); await holds(/^words from Apple's stand-in in en_US$/);
  await app.evaluate(() => { (process as any).getBuiltinModule("node:child_process").spawn = (globalThis as any).realSpawn; (process as any).getBuiltinModule("node:module").syncBuiltinESMExports(); });
  // Apple's own recognition, wherever it has a language: asked of the program itself, not of the window. A virtual Mac such as GitHub's has none.
  const languages = JSON.parse(execFileSync(".build/release/hangardive-voice", ["languages"], { encoding: "utf8" })).languages as string[];
  if (languages.length) { await apple(); await holds(/open the orders page/); }
  else here.diagnostic("not checked here: Apple's speech recognition has no language on this computer");
  // A model on this Mac: without it nothing is recorded. It is downloaded with its size on show, and can be deleted there.
  await s.selectOption("#voice-kind", "model"); await s.waitForSelector("#voice-get", { state: "visible" });
  await win.click("#mic"); await win.waitForFunction(() => /Download the speech model/.test(document.getElementById("models")!.textContent!));
  assert.match((await s.textContent("#voice-load-about"))!, /0 MB to download/); await s.click("#voice-get"); await s.waitForFunction(() => document.getElementById("voice-get")!.textContent === "Delete");
  // The new model is made ready right away, not on the first words.
  const runs = () => { try { return readFileSync(join(data, "recognised.log"), "utf8").length / 4; } catch { return 0; } };
  for (let i = 0; i < 100 && !runs(); i++) await win.waitForTimeout(100);
  assert.equal(runs(), 1);
  await win.fill("#what", ""); await speak(); await holds(/words heard on this Mac, with Zynqora, with Quiring/);
  await s.click("#voice-get"); await s.waitForFunction(() => document.getElementById("voice-get")!.textContent === "Download"); assert.ok(!existsSync(join(data, "speech", "tiny")));
  await s.selectOption("#voice-kind", ""); await win.waitForSelector("#mic", { state: "hidden" });
  await win.fill("#what", ""); await s.evaluate(() => (window as any).settings.remove("voicefake")); await s.close();
  await app.evaluate(({ dialog }) => { (dialog as any).showMessageBox = (globalThis as any).show; });
});
test("voice: a change, a lock, a new question or quitting throws the recording away, and words for a job that ended start nothing", async () => {
  let sent = 0, refuse: (() => void) | null = null;
  const server = createServer((q, r) => { q.resume().on("end", () => { if (q.url!.includes("/chat/")) { refuse = () => { r.writeHead(401); r.end("{}"); }; return; } if (q.method === "POST") sent++; r.setHeader("content-type", "application/json"); r.end(JSON.stringify(q.url!.includes("/models") ? { data: [{ id: "gpt-6-luna" }, { id: "whisper-1" }] } : { text: "words for that job" })); }); });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok)); server.unref();
  await app.evaluate(({ dialog }) => { const g = globalThis as any; g.show = dialog.showMessageBox; (dialog as any).showMessageBox = async () => ({ response: 0 }); });
  await win.click("#fresh"); await win.fill("#what", "");
  const opened = app.waitForEvent("window"); await win.evaluate(() => (window as any).hangardive.settings("voice")); const s = await opened;
  await s.waitForSelector("#voice-kind");
  await s.evaluate((url) => (window as any).settings.save({ id: "voicetwo", name: "Voice two", style: "chat", url, models: [] }, ""), `http://127.0.0.1:${(server.address() as any).port}/v1`);
  const choose = async () => { await s.evaluate(() => (window as any).settings.voiceSet({ kind: "provider", to: "voicetwo", model: "whisper-1" })); };
  // With both models chosen a job could start: so the last part shows that it is the ended job that stops Enter.
  await win.evaluate(async () => { for (const which of ["acts", "checks"]) await (window as any).hangardive.role(which, { provider: "voicetwo", model: "gpt-6-luna" }, true, ""); });
  await choose();
  const label = (t: string) => win.waitForFunction((t) => document.getElementById("mic-to")!.textContent!.includes(t), t);
  const record = async () => { await win.click("#mic"); await label("Stop"); };
  const gone = async (what: string) => { await label("Voice two").catch(() => assert.fail(`${what}: still recording`)); assert.equal(sent, 0, what); };
  await label("Voice two");
  await record(); await s.evaluate(() => (window as any).settings.voiceSet({ words: ["Zynqora"] })); await gone("another list of words");
  await record(); await app.evaluate(({ powerMonitor }) => { (powerMonitor as any).emit("lock-screen"); }); await gone("a locked Mac");
  await app.evaluate(({ powerMonitor }) => { (powerMonitor as any).emit("unlock-screen"); });
  // A dialog of the app, opened the usual way and closed again at once: `show` is the app's own, from before the stand-in.
  await record(); await app.evaluate(async ({ BrowserWindow }) => { const c = new AbortController(), box = (globalThis as any).show(BrowserWindow.getAllWindows()[0], { message: "A test", signal: c.signal }); setTimeout(() => c.abort(), 300); await box; }); await gone("a dialog");
  // Restart Now for an update.
  await app.evaluate(({ autoUpdater }) => { autoUpdater.setFeedURL = autoUpdater.quitAndInstall = () => {}; autoUpdater.checkForUpdates = () => { autoUpdater.emit("update-downloaded"); }; });
  const told = (r: RegExp) => win.waitForFunction((r) => new RegExp(r).test(document.querySelector("#update p")!.textContent!), r.source), had = asked;
  await win.evaluate(() => (window as any).hangardive.updateLook()); await told(/is available$/); await win.click("#update-go"); for (const end = Date.now() + 10000; asked === had && Date.now() < end;) await win.waitForTimeout(50); more(); await told(/is ready$/);
  await record(); await win.evaluate(() => (window as any).hangardive.restart()); await gone("a restart for an update");
  await win.click("#mic"); await win.waitForTimeout(500); assert.equal(await win.textContent("#mic-to"), "Voice two");      // nothing is recorded while the app is closing
  await app.evaluate(({ autoUpdater }) => { autoUpdater.emit("error", new Error("disk full")); });
  await record(); await start("pay"); await win.waitForSelector("#yes", { state: "visible", timeout: 60000 }); await gone("a new question");
  // Speaking while the question is already open is fine. The job then ends during the recording.
  await record(); await win.click("#stop"); await win.waitForFunction(() => document.getElementById("stop")!.offsetParent === null); await win.click("#mic");
  await win.waitForFunction(() => (document.getElementById("what") as HTMLTextAreaElement).value === "words for that job");
  await win.waitForFunction(() => !(document.getElementById("go") as HTMLButtonElement).disabled); await win.press("#what", "Enter"); await win.waitForFunction(() => /That job has ended/.test(document.getElementById("models")!.textContent!));
  assert.equal(await win.inputValue("#what"), "words for that job"); await win.fill("#what", "");
  // A job pauses, as at its limit of calls or money: there is a button to press then.
  await win.click("#fresh"); await win.fill("#what", "Wait here"); await win.waitForFunction(() => !(document.getElementById("go") as HTMLButtonElement).disabled); await win.click("#go");
  while (!refuse) await win.waitForTimeout(100);
  sent = 0; await record(); (refuse as () => void)(); await win.waitForSelector("#resume", { state: "visible", timeout: 60000 }); await gone("a paused job");
  await win.click("#stop"); await win.waitForFunction(() => document.getElementById("stop")!.offsetParent === null); await win.fill("#what", "");
  sent = 0; await record(); await app.evaluate(({ app }) => { app.emit("before-quit", { preventDefault() {} }); }); await gone("quitting");
  await win.click("#mic"); await win.waitForTimeout(500); assert.equal(await win.textContent("#mic-to"), "Voice two"); assert.equal(sent, 0);
  await s.close(); await app.evaluate(({ dialog }) => { (dialog as any).showMessageBox = (globalThis as any).show; });
});
