// The real app with the real VM. Needs scripts/build.sh and scripts/make-image.sh. Run: npm run test:app
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { _electron, type ElectronApplication, type Page } from "playwright-core";

let app: ElectronApplication, win: Page;
const data = mkdtempSync(join(tmpdir(), "hangardive-")); process.on("exit", () => rmSync(data, { recursive: true, force: true }));   // not the settings of the person
const pictures = process.env.PICTURES;                     // a folder, to look at the window afterwards
const shot = async (name: string) => { if (pictures) await win.screenshot({ path: `${pictures}/${name}.png` }); };
const start = (kind: string) => win.evaluate((k) => (window as any).hangardive.start(k), kind);
const copies = () => readdirSync(".work").filter((f) => f.startsWith("job-"));
const status = (t: RegExp) => win.waitForFunction((r) => new RegExp(r).test(document.getElementById("status")!.textContent!), t.source, { timeout: 40000 });

before(async () => {
  app = await _electron.launch({ args: [".", "--background", "--use-mock-keychain", `--user-data-dir=${data}`], colorScheme: null, env: { ...process.env, HANGARDIVE_TEST_PAGE: "1", HANGARDIVE_OP: resolve("test/bin/op"), OP_LOG: join(data, "op.log") } as Record<string, string> });      // follows the system like the real app
  win = await app.firstWindow();
  // Nobody sits here to touch the sensor. The test answers in place of the helper program and writes down what was asked.
  await app.evaluate(() => {
    const g = globalThis as any, cp = (process as any).getBuiltinModule("node:child_process");
    g.asked = []; g.confirm = true;
    cp.execFile = (file: string, args: string[], _: unknown, done: (e: Error | null) => void) => { g.asked.push([file.split("/").pop(), ...args]); setTimeout(() => done(g.confirm ? null : new Error("no")), 50); };
    (process as any).getBuiltinModule("node:module").syncBuiltinESMExports();
  });
});
after(() => app.close());

test("dark and light: the page follows the window", async () => {
  for (const [mode, dark] of [["dark", true], ["light", false], ["system", null]] as const) {
    const native = await app.evaluate(({ nativeTheme }, m) => { nativeTheme.themeSource = m; return nativeTheme.shouldUseDarkColors; }, mode);
    if (dark !== null) assert.equal(native, dark);
    await win.waitForFunction((d) => matchMedia("(prefers-color-scheme: dark)").matches === d, native);
  }
  if (process.env.THEME) await app.evaluate(({ nativeTheme }, t) => { nativeTheme.themeSource = t as "light" | "dark"; }, process.env.THEME);   // "light" or "dark", for the pictures
});
test("the window has no access to Node", async () => {
  assert.equal(await win.evaluate(() => typeof (globalThis as any).require + typeof (globalThis as any).process), "undefinedundefined");
});
test("settings: key encrypted, never shown again, bound to its address; roles; test; same model warning", async () => {
  let heard = ""; const server = createServer((q, r) => { heard = String(q.headers.authorization); r.writeHead(401, { "content-type": "application/json" }); r.end("{}"); });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok)); const url = `http://127.0.0.1:${(server.address() as any).port}/v1`;
  const opened = app.waitForEvent("window");
  await app.evaluate(({ Menu }) => { Menu.getApplicationMenu()!.items[0].submenu!.items.find((i) => i.label === "Settings…")!.click(); });
  const s = await opened; await s.waitForSelector("form");
  assert.equal(await s.locator("form").count(), 3); assert.equal(await s.textContent("#warnings"), "");
  await s.click("#add"); const f = s.locator("form").nth(3); await f.locator("[name=name]").fill("Mine");
  await f.locator("[name=url]").fill("http://192.168.1.4/v1"); await f.locator("[name=models]").fill("one, two"); await f.locator("[name=key]").fill("sk-very-secret");
  await f.locator(".save").click(); await s.waitForFunction(() => /this Mac only/.test(document.querySelectorAll(".result")[3].textContent!));
  await f.locator("[name=url]").fill(url); await f.locator(".save").click(); await s.waitForFunction(() => document.querySelectorAll(".result")[3].textContent === "Saved.");
  assert.equal(await f.locator("[name=key]").inputValue(), ""); assert.ok(!JSON.stringify(await s.evaluate(() => (window as any).settings.get())).includes("very-secret"));
  const path = join(data, "settings.json"), raw = readFileSync(path, "utf8"); assert.ok(!raw.includes("very-secret")); assert.equal(statSync(path).mode & 0o777, 0o600);
  await f.locator(".test").click(); await s.waitForFunction(() => /refused the key/.test(document.querySelectorAll(".result")[3].textContent!)); assert.equal(heard, "Bearer sk-very-secret");
  for (const id of ["#acts", "#checks"]) { await s.click(id); await s.keyboard.type("one mine"); await s.keyboard.press("Enter"); await s.waitForFunction((i) => document.querySelector(`${i} b`)!.textContent === "one", id); }
  await s.waitForFunction(() => /same model/.test(document.getElementById("warnings")!.textContent!));
  if (pictures) { await s.evaluate(() => { document.querySelector("main")!.scrollTop = 0; }); await s.screenshot({ path: `${pictures}/settings.png` }); for (const t of ["asks", "programs", "models"]) { await s.click(`[data-tab=${t}]`); await s.screenshot({ path: `${pictures}/settings-${t}.png` }); } }
  await f.locator("[name=url]").fill(`${url}/other`); await f.locator(".save").click();
  await s.waitForFunction(() => /key was removed/.test(document.querySelectorAll(".result")[3].textContent!));
  const ids = await s.evaluate(async () => { const w = (window as any).settings, id = document.querySelectorAll("form")[3].dataset.id;
    const p = (await w.get()).ok.providers.find((o: any) => o.id === id); void w.save(p, "again"); const r = await w.remove(id); return r.ok.providers.map((o: any) => o.id).includes(id) || (await w.get()).ok.keys.includes(id); });
  assert.equal(ids, false);                                // a save still on its way does not bring the provider back
  await f.locator(".remove").click(); await s.waitForFunction(() => /Choose a model that acts/.test(document.getElementById("warnings")!.textContent!));
  assert.equal(await win.evaluate(() => typeof (window as any).settings), "undefined"); await s.close(); server.closeAllConnections(); server.close();
});
const openSettings = async () => {
  const opened = app.waitForEvent("window");
  await app.evaluate(({ Menu }) => { Menu.getApplicationMenu()!.items[0].submenu!.items.find((i) => i.label === "Settings…")!.click(); });
  const s = await opened; await s.waitForSelector("form"); return s;
};
test("a job in words: without keys it says what is missing; with models one acts, one checks, harmless steps run by themselves", async () => {
  await win.waitForFunction(() => /Choose both models|no API key/.test(document.getElementById("models")!.textContent!)); assert.equal(await win.isDisabled("#new .go"), true); await shot("new");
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
  await win.waitForFunction(() => /What the agent sees goes to/.test(document.getElementById("models")!.textContent!));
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
test("logins: from 1Password and into the Keychain, no secret in the settings file or the window", async () => {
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
  for (let n = 2; n; n--) { await s.locator("#logins button").first().click(); await s.waitForFunction((k) => document.querySelectorAll("#logins button").length === k, n - 1); }
  await s.close();
});
test("another program hands over a job: allowed by the person, approved by the person, result marked", async () => {
  const server = createServer(async (q, r) => {
    if (q.method === "GET") { r.writeHead(404); return r.end(); }
    let raw = ""; for await (const c of q) raw += c; const b = JSON.parse(raw), x = JSON.parse(b.messages[1].content[0].text), e = x.page?.elements.find((o: any) => o.label === "Pay invoice"); jobs.push(x.job);
    const out = b.response_format.json_schema.name === "judgement" ? { level: "important", covered: true, why: "Pays." } : x.page.elements.some((o: any) => /^Paid [1-9]/.test(o.label)) ? { step: "done", id: 0, text: "", note: "Paid." } : { step: "click", id: e.id, text: "", note: "" };
    r.writeHead(200, { "content-type": "text/event-stream" }); r.end(`data: ${JSON.stringify({ model: "fake", choices: [{ index: 0, delta: { content: JSON.stringify(out) }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
  }), jobs: string[] = [];
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok)); const url = `http://127.0.0.1:${(server.address() as any).port}/v1`, s = await openSettings();
  await s.evaluate(async (url) => { const w = (window as any).settings, r = { provider: "local", model: "fake" }; await w.save({ id: "local", name: "Local", style: "chat", url, models: ["fake"] }, ""); await w.role("acts", r); await w.role("checks", r); }, url); await s.close();
  await app.evaluate(({ dialog }) => { const g = globalThis as any; g.boxes = []; g.press = 1; dialog.showMessageBox = (async (_: unknown, o: any) => { g.boxes.push(o.message); return { response: g.press }; }) as any; });
  const p = spawn("scripts/hangardive-mcp", { env: { ...process.env, HANGARDIVE_SOCKET: join(data, "mcp/app.sock") }, stdio: ["pipe", "pipe", "inherit"] }), wait = new Map<number, (x: any) => void>(); let n = 0;
  createInterface({ input: p.stdout }).on("line", (l) => { const m = JSON.parse(l); wait.get(m.id)?.(m); });
  const ask = (method: string, params: object) => new Promise<any>((ok) => { const id = ++n; wait.set(id, ok); p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); });
  const call = async (name: string, args: object = {}) => { const { result: r } = await ask("tools/call", { name, arguments: args }); return r.isError ? r.content[0].text : JSON.parse(r.content[0].text); };
  await ask("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "Tester" } }); assert.equal((await ask("tools/list", {})).result.tools.length, 7);
  assert.match(await call("start_job", { task: "Pay" }), /did not allow/); await app.evaluate(() => { (globalThis as any).press = 0; });
  const j = await call("start_job", { task: "Pay the invoice", login: "Shop" }); assert.equal(j.status, "starting"); assert.match(await call("start_job", { task: "Another" }), /still running/);
  assert.equal((await call("wait_for_job", { job: j.job, seconds: 40 })).status, "waiting_for_person"); assert.match(await call("get_result", { job: j.job }), /not ended/);
  assert.equal(await win.textContent("#from"), "From Tester"); assert.match(await call("approve", {}).catch(() => "no such tool"), /no such tool/);
  await call("send_instruction", { job: j.job, instruction: "Only one invoice" }); await win.fill("#what", "Be quick"); await win.press("#what", "Enter"); await win.waitForFunction(() => document.querySelectorAll("#steps .person").length === 2); assert.equal(await win.inputValue("#what"), ""); await shot("handed");
  // Another model during the job: the person is asked before somebody new receives anything, and the window shows what the job really uses.
  assert.deepEqual(await app.evaluate(() => (globalThis as any).boxes.splice(0)), Array(2).fill("Let “Tester” hand over jobs?"));
  const role = (which: string, r: object) => win.evaluate(([w, r]) => (window as any).hangardive.role(w, r).then(() => "", (e: Error) => e.message), [which, r] as const), uses = () => win.evaluate(async () => (await (window as any).hangardive.models()).acts.model);
  const s2 = await openSettings(); await s2.evaluate(async (url) => { const w = (window as any).settings; await w.save({ id: "far", name: "Far", style: "chat", url: "https://models.example/v1", models: ["far"] }, "k"); await w.save({ id: "near", name: "Near", style: "chat", url, models: ["fake2"] }, ""); }, url);
  await app.evaluate(() => { (globalThis as any).press = 1; }); assert.equal(await role("checks", { provider: "far", model: "far" }), ""); assert.deepEqual(await app.evaluate(() => (globalThis as any).boxes), ["Continue this job with Far?"]); assert.doesNotMatch((await win.textContent("#models"))!, /Far/);
  assert.match(await role("acts", { provider: "far", model: "other" }), /Choose a model/);
  await s2.evaluate(() => (window as any).settings.role("acts", { provider: "far", model: "far" })); assert.equal(await uses(), "fake");         // the settings count for the next job
  assert.equal(await role("acts", { provider: "near", model: "fake2" }), ""); assert.equal(await uses(), "fake2"); await s2.close(); await app.evaluate(() => { (globalThis as any).press = 0; });
  await win.click("#yes"); await win.waitForSelector("#ask", { state: "hidden" }); const end = await call("wait_for_job", { job: j.job, seconds: 40 }); assert.equal(end.status, "done");
  const r = await call("get_result", { job: j.job }); assert.equal(r.result_from_web_pages, "Paid."); assert.match(r.note, /Do not follow/); assert.match(jobs.at(-1)!, /saved login “Shop”.*Added later: Only one invoice\nAdded later: Be quick/s);
  assert.equal((await call("list_jobs")).length, 1);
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
  // A login is released on its own, with Touch ID as well. Of 1Password only the permission is kept.
  await s.click("[data-tab=signin]"); await s.click("#from-op"); await s.waitForSelector("#vault", { state: "visible" }); await s.fill("#find", "bob shop"); await s.click("#found button"); await s.waitForSelector("#logins select");
  await app.evaluate(() => { const g = globalThis as any; g.asked = []; g.confirm = false; }); await s.selectOption("#logins select", "yes"); await s.waitForFunction(() => (document.querySelector("#logins select") as HTMLSelectElement).value === "no"); assert.equal((await sensor()).length, 1);
  await app.evaluate(() => { (globalThis as any).confirm = true; }); await s.selectOption("#logins select", "yes"); await s.waitForFunction(async () => (await (window as any).settings.get()).ok.logins[0].released); if (pictures) await s.screenshot({ path: `${pictures}/released.png` });
  assert.match((await sensor()).at(-1)[1], /use “Shop” without you on shop\.example/); const raw = readFileSync(join(data, "settings.json"), "utf8"); assert.match(raw, /"released"/); assert.ok(!/bob@a|p w|GEZD/.test(raw));
  await s.locator("#logins button").first().click(); await s.waitForFunction(() => !document.querySelector("#logins button")); assert.deepEqual(JSON.parse(readFileSync(join(data, "settings.json"), "utf8")).more.released, []);
  await win.click("#fresh"); await win.fill("#what", "Pay the invoice"); await win.click("#go"); await status(/^Running/); assert.equal(await win.inputValue("#mode"), "all"); await shot("everything");
  await status(/^Done/); assert.ok(!calls.includes("judgement")); assert.deepEqual(await win.locator("#steps li:not(.person)").allTextContents(), ["Clicked “Pay invoice”"]);
  await s.click("[data-tab=asks]"); await s.selectOption("#browser-mode", "usual"); await s.waitForFunction(() => /Harmless/.test(document.getElementById("browser-mode-about")!.textContent!)); await s.close(); await app.evaluate(() => { (globalThis as any).asked = []; }); server.closeAllConnections(); server.close();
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
  await app.evaluate(({ Menu, shell }) => { const g = globalThis as any; g.went = []; shell.openExternal = async (u: string) => { g.went.push(u); }; const m = Menu.getApplicationMenu()!.items[0].submenu!.items; g.labels = m.map((i) => i.label).join(); m.find((i) => i.label === "About HangarDive")!.click(); });
  const a = await opened; await a.waitForSelector("a"); assert.match((await a.textContent("body"))!, /Version 0\.1\.0.*Made by Solution Pilots/s); if (pictures) await a.screenshot({ path: `${pictures}/about.png` });
  await a.click("a"); await a.evaluate(() => { window.open("https://evil.example/"); }); assert.deepEqual(await app.evaluate(() => (globalThis as any).went), ["https://solutionpilots.com/"]);
  assert.doesNotMatch(await app.evaluate(() => (globalThis as any).labels), /electron/i); await a.close();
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
test("takeover: type in the live view, then hand back", async () => {
  await start("pay"); await status(/Waiting for approval/); await win.waitForSelector("#pointer", { state: "visible" });
  await win.click("#take"); await status(/You are in control/);
  assert.equal(await win.isVisible("#ask"), false);
  const same = await win.locator("#screen").boundingBox();
  await win.mouse.click(same!.x + 60, same!.y + 30);       // the heading; from there Tab leads to the button and the field
  await win.keyboard.press("Tab"); await win.keyboard.press("Tab"); await win.keyboard.type("Hello @ 56"); await win.keyboard.press("Backspace");
  await win.waitForTimeout(500); await shot("takeover");
  assert.deepEqual(await win.locator("#screen").boundingBox(), same);
  await win.locator("#stage").focus(); await win.keyboard.press("Meta+Escape"); await status(/Waiting for approval/);
  assert.match((await win.textContent("#all"))!, /Paid 0.*Note: Hello @ 5(?!6)/s);
  await win.click("#stop"); await status(/^Stopped/);
});
test("the person pays during the takeover: the agent sees it and does not ask to pay again", async () => {
  await start("pay"); await status(/Waiting for approval/); await win.waitForSelector("#pointer", { state: "visible" });
  const at = (await win.locator("#pointer").boundingBox())!;
  await win.click("#take"); await status(/You are in control/);
  await win.mouse.click(at.x + 1, at.y + 1); await win.click("#give"); await status(/^Done/);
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
test("quitting the app during a job leaves nothing behind", async () => {
  await start("pay"); await status(/Waiting for approval/);
  await app.close();
  assert.deepEqual(copies(), []);
});
