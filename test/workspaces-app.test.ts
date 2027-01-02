// Workspaces in the real app window: settings, the choice next to the job, and jobs from another program, with test/bin/run-vm in place of the VM. Run: npm run test:app
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { after, afterEach, before, test } from "node:test";
import { _electron, type ElectronApplication, type Page } from "playwright-core";
import { fakeVm } from "./fake-vm.ts";
import { tidy } from "./tidy.ts";

let app: ElectronApplication, win: Page, s: Page, server: Server;
const shares = realpathSync(mkdtempSync(join(tmpdir(), "shares-"))), data = mkdtempSync(join(tmpdir(), "hangardive-")), log = join(data, "claude.log"), pictures = process.env.PICTURES; process.on("exit", () => { for (const d of [data, shares]) rmSync(d, { recursive: true, force: true }); });
const more = () => JSON.parse(readFileSync(join(data, "settings.json"), "utf8")).more, space = (name: string) => more().spaces.find((w: any) => w.name === name);
const until = async (f: () => unknown) => { for (let n = 0; n < 400; n++) { if (await f()) return; await new Promise((r) => setTimeout(r, 50)); } assert.fail(`did not happen: ${f}`); };
const status = (t: RegExp) => win.waitForFunction((r) => new RegExp(r).test(document.getElementById("status")!.textContent!), t.source, { timeout: 40000 });
const shot = async (p: Page, name: string) => { if (pictures) for (const mode of ["light", "dark"] as const) { await app.evaluate(({ nativeTheme }, m) => { nativeTheme.themeSource = m; }, mode); await p.waitForTimeout(150); await p.screenshot({ path: `${pictures}/${name}-${mode}.png` }); } };
/** Which button the next dialogs get, whether the sensor is touched, and what was asked so far. */
const answers = (press: number, confirm = true) => app.evaluate((_, o) => { Object.assign(globalThis as any, { boxes: [], asked: [], ...o }); }, { press, confirm });
const boxes = () => app.evaluate(() => (globalThis as any).boxes as string[]), sensor = () => app.evaluate(() => ((globalThis as any).asked as string[][]).map((a) => a[1]));
let tried = 0; const pages: any[] = [], heard: { model: string; job: string }[] = [];
const card = (name: string) => s.locator(".space").filter({ has: s.locator("summary b", { hasText: new RegExp(`^${name}$`) }) });
const update = (name: string, x: object) => s.evaluate(async ([id, x]) => { const r = await (window as any).settings.spaceUpdate(id, x); return r.error ?? ""; }, [space(name)?.id ?? "", x] as const);

before(async () => {
  // Pays the invoice of the test page. The person is asked for that, except where everything is allowed.
  server = createServer(async (q, r) => {
    if (q.method === "GET") { r.writeHead(404); return r.end(); }
    let raw = ""; for await (const c of q) raw += c; const b = JSON.parse(raw), x = JSON.parse(b.messages[1].content[0].text), judge = b.response_format.json_schema.name === "judgement"; heard.push({ model: b.model, job: x.job }); if (x.job === "Slow job") return;      // no answer: the request is open until it is broken off
    const field = x.page?.elements.find((o: any) => o.label === "Bill file")?.id, seen = JSON.stringify(x.page ?? {}); if (x.job.includes("Send my bill") && !judge) pages.push(x.page);
    // Looks for the bill in the folder, wants to give it to the page and downloads the report.
    const bill = seen.includes("test-report.csv") ? { step: "done", id: 0, text: "", note: "Sent." } : !x.page?.folder_files ? { step: "list_files", id: 0, text: "bill", note: "" } : tried++ ? { step: "click", id: x.page?.elements.find((o: any) => o.label === "Download report")?.id, text: "", note: "" } : { step: "attach", id: field, text: x.page.folder_files[0].files[0].name, note: "" };
    const out = x.job.includes("Send my bill") && !judge ? bill : judge ? { level: "important", covered: true, why: "Pays." } : x.page.elements.some((o: any) => /^Paid [1-9]/.test(o.label)) ? { step: "done", id: 0, text: "", note: "Paid." } : { step: "click", id: x.page.elements.find((o: any) => o.label === "Pay invoice").id, text: "", note: "" };
    r.writeHead(200, { "content-type": "text/event-stream" }); r.end(`data: ${JSON.stringify({ model: "fake", choices: [{ index: 0, delta: { content: JSON.stringify(out) }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  // One older list of jobs that cannot be read: schedules start only once the person has seen that.
  writeFileSync(join(data, "jobs.unreadable-1"), "nonsense");
  app = await _electron.launch({ args: [".", "--background", "--use-mock-keychain", `--user-data-dir=${data}`], colorScheme: null, env: { ...process.env, ...fakeVm().env, HANGARDIVE_TEST_PAGE: "1", HANGARDIVE_OP: resolve("test/bin/op"), HANGARDIVE_PROGRAMS: resolve("test/bin/programs"), PROGRAMS_LOG: log } as Record<string, string> });
  app.context().setDefaultTimeout(20000); win = await app.firstWindow();
  await app.evaluate(({ BrowserWindow, dialog }) => {
    const g = globalThis as any, w = BrowserWindow.getAllWindows()[0] as any, cp = (process as any).getBuiltinModule("node:child_process"); w.isFocused = () => false; w.emit("blur");
    Object.assign(g, { boxes: [], asked: [], press: 0, confirm: true });
    dialog.showMessageBox = (async (...a: any[]) => { g.boxes.push(a.at(-1).message); return { response: g.press }; }) as any;
    cp.execFile = (file: string, args: string[], _: unknown, done: (e: Error | null) => void) => { g.asked.push([file.split("/").pop(), ...args]); setTimeout(() => done(g.confirm ? null : new Error("no")), 50); };
    (process as any).getBuiltinModule("node:module").syncBuiltinESMExports();
  });
  const opened = app.waitForEvent("window"); await win.evaluate(() => (window as any).hangardive.settings("spaces")); s = await opened; await s.waitForSelector(".space");
  await s.evaluate(async (url) => { const w = (window as any).settings, r = { provider: "local", model: "one" }; await w.save({ id: "local", name: "Local", style: "chat", url, models: ["one", "two"] }, ""); await w.role("acts", r); await w.role("checks", r); const l = await w.login({ source: "1password", name: "Shop", sites: ["https://shop.example"], ref: "abc", vault: "v1" }); if (l.error) throw new Error(l.error); }, `http://127.0.0.1:${(server.address() as any).port}/v1`);
  await s.reload(); await s.evaluate(() => (document.querySelector("[data-tab=spaces]") as HTMLElement).click());
});
after(async () => { await app.close(); server.closeAllConnections(); server.close(); });
afterEach((t: any) => tidy(app, win, t.name, [s]));      // a test that fails on the way must not take the next ones with it

test("the settings are drawn every time, also when the app answers before the page has loaded all its scripts", async () => {
  for (let n = 0; n < 15; n++) { await s.close(); const opened = app.waitForEvent("window"); await win.evaluate(() => (window as any).hangardive.settings("spaces")); s = await opened; await s.waitForSelector(".space", { timeout: 5000 }); }
});
test("only Default at first: nothing about workspaces in the menu, and its own page has no second copy of the other settings", async () => {
  assert.deepEqual(await s.locator(".space summary b").allTextContents(), ["Default"]); await card("Default").locator("summary").click();
  assert.equal(await card("Default").locator("select[name=network], select[name=mode], button[name=remove]").count(), 0);
  await win.click("#machine"); assert.doesNotMatch(await win.locator(".places").innerText(), /Workspace/); await win.keyboard.press("Escape");
});
test("a new workspace: public web, Auto, every login asks; what is entered counts, what is refused goes back", async () => {
  await s.fill("#space-new input", "Accounting"); await s.click("#space-new button"); const c = card("Accounting"); await c.locator("[name=instructions]").waitFor({ state: "visible" });
  const id = more().logins[0].id; assert.deepEqual({ ...space("Accounting"), id: 0 }, { id: 0, name: "Accounting", browser: { mode: "internet", only: [] }, mode: "usual", words: [], instructions: "", logins: { [id]: "ask" }, stay: false, remember: false, hide: true, newSites: false, receivers: [], folders: [], models: null, others: [] });
  for (const [name, why] of [["accounting", /already/], ["Browser", /taken/], ["x".repeat(61), /60/]] as const) assert.match(await s.evaluate(async (n) => (await (window as any).settings.spaceAdd(n)).error, name), why);
  await c.locator("[name=instructions]").fill("Begin at login.example."); await c.locator("[name=words]").fill("Falcon, Osprey"); await c.locator("[name=words]").blur(); await until(() => space("Accounting").words.length === 2); assert.equal(space("Accounting").instructions, "Begin at login.example.");
  await c.locator("[name=network]").selectOption("only"); await c.locator("[name=target]").fill("shop.example"); await c.locator("[name=allow]").click(); await until(() => space("Accounting").browser.only.length === 1); assert.equal(space("Accounting").browser.mode, "only");
  assert.match(await c.locator("small.hide").innerText(), /pictures the agent asks for can still show them/); await c.locator("[name=hide]").selectOption("no"); await until(() => space("Accounting").hide === false); assert.match(await c.locator("small.hide").innerText(), /as they stand/); assert.equal(more().base.hide ?? true, true);
  // Text to new websites: the list shows only while the question is on, and takes only exact websites.
  assert.equal(await c.locator("[name=receivers]").isVisible(), false); await c.locator("[name=newSites]").selectOption("yes"); await until(() => space("Accounting").newSites === true); const list = c.locator("[name=receivers]"); await list.fill("Example.com, www.example.com"); await list.blur(); await until(() => space("Accounting").receivers.length === 2);
  assert.deepEqual(space("Accounting").receivers, ["https://example.com", "https://www.example.com"]); await list.fill("*.example.com"); await list.blur(); await until(async () => (await list.inputValue()) === "example.com, www.example.com"); assert.equal(space("Accounting").receivers.length, 2); assert.equal(more().base.newSites ?? false, false);
  // Models of its own, chosen on the card. The general choice stays.
  await c.locator("[name=own]").selectOption("yes"); await c.locator(".acts").click(); await s.keyboard.type("two"); await s.keyboard.press("Enter"); await until(() => space("Accounting").models?.acts.model === "two"); assert.equal(space("Accounting").models.checks.model, "one");
  assert.equal(await s.evaluate(async () => (await (window as any).settings.get()).ok.acts.model), "one"); await shot(s, "workspace");
});
test("shared folders: each with its choice, one takes the downloads, and only the dialog brings one in", async () => {
  const c = card("Accounting"), [inbox, reports] = ["Invoices", "Reports"].map((n) => { const d = join(shares, n); mkdirSync(d); return d; }), pick = (path: string) => app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = (async () => ({ canceled: !p, filePaths: p ? [p] : [] })) as any; }, path), rows = c.locator(".folders li"), kept = () => space("Accounting").folders.map((f: any) => [f.path, f.use, !!f.downloads]);
  await pick(inbox); await c.locator("[name=share]").click(); await until(async () => (await rows.count()) === 1); assert.deepEqual(kept(), [[inbox, "write", true]]); assert.match(await rows.first().innerText(), /Invoices\s+Downloads are saved here by themselves.*do not see what is in it/s); assert.equal(await rows.first().locator(".aim").isVisible(), false);
  await rows.first().locator("select").selectOption("read"); await until(() => kept()[0][1] === "read"); assert.deepEqual(kept(), [[inbox, "read", false]]); assert.match(await rows.first().innerText(), /so does your model provider\. A website gets a file only after your yes/);
  await pick(reports); await c.locator("[name=share]").click(); await until(async () => (await rows.count()) === 2); await rows.first().locator("select").selectOption("both"); await until(() => kept()[0][1] === "both"); assert.deepEqual(kept().map((f: any) => f[2]), [false, true]);
  await rows.first().locator(".aim input").check(); await until(() => kept()[0][2] === true); assert.deepEqual(kept().map((f: any) => f[2]), [true, false]); await rows.first().scrollIntoViewIfNeeded(); await shot(s, "folders");
  await c.locator("[name=share]").click(); await until(async () => /in the list already/.test((await s.textContent("#space-notice"))!)); await pick(data); await c.locator("[name=share]").click(); await until(async () => /own files/.test((await s.textContent("#space-notice"))!)); assert.equal(await rows.count(), 2);
  await rows.last().locator("button").click(); await until(async () => (await rows.count()) === 1); assert.deepEqual(kept(), [[inbox, "both", true]]); assert.deepEqual(more().base.folders ?? [], []);
});
test("keeping sign-ins, everything allowed and a login without asking need Touch ID; without it nothing changes", async () => {
  const c = card("Accounting"), id = more().logins[0].id, file = () => join(data, "sessions", space("Accounting").id);
  await answers(0, false); await c.locator("[name=stay]").selectOption("yes"); await until(async () => (await sensor()).length === 1); await until(async () => await c.locator("[name=stay]").inputValue() === "no"); assert.equal(space("Accounting").stay, false);
  assert.equal(await update("Accounting", { login: id, use: "alone" }), ""); assert.equal(space("Accounting").logins[id], "ask"); assert.deepEqual(more().opened, []);
  await answers(1); assert.equal(await update("Accounting", { mode: "all" }), ""); assert.equal(space("Accounting").mode, "usual"); assert.deepEqual([await boxes().then((b) => b.length), await sensor()], [1, []]);
  await answers(0); await c.locator("[name=stay]").selectOption("yes"); await until(() => space("Accounting").stay); await update("Accounting", { login: id, use: "alone" }); await update("Accounting", { mode: "all", remember: true });
  assert.deepEqual([space("Accounting").mode, space("Accounting").logins[id], space("Accounting").remember, more().opened.length], ["all", "alone", true, 1]); assert.equal((await sensor()).length, 3); assert.match((await sensor())[0], /keep sign-ins in “Accounting”/); assert.deepEqual(more().released, []);
  // Wider while everything is allowed is asked again, and switching something off deletes what was kept.
  await answers(1); await update("Accounting", { network: "all" }); assert.equal(space("Accounting").browser.mode, "only"); assert.equal((await boxes()).length, 1); await answers(0);
  const plant = () => { mkdirSync(join(data, "sessions"), { recursive: true }); writeFileSync(file(), "x"); };
  plant(); await s.evaluate(() => (window as any).settings.get()); await s.reload(); await s.click("[data-tab=spaces]"); await card("Accounting").locator("summary").click(); await card("Accounting").locator("[name=forget]").click(); await until(() => !existsSync(file()));
  plant(); await update("Accounting", { login: id, use: "off" }); assert.equal(existsSync(file()), false); assert.deepEqual([space("Accounting").logins, more().opened], [{}, []]);
  plant(); await update("Accounting", { stay: false }); assert.equal(existsSync(file()), false); await update("Accounting", { mode: "usual" });
});
test("the job runs in the chosen workspace: its instructions, its models, its name; another place stays as it was", async () => {
  await win.click("#machine"); await win.locator(".places button", { hasText: "Accounting" }).click(); assert.match((await win.textContent("#machine"))!, /Accounting/); await until(async () => (await win.evaluate(async () => (await (window as any).hangardive.models(true, `space:${(await (window as any).hangardive.machines()).spaces[0].id}`)).acts.model)) === "two"); await shot(win, "chosen");
  heard.length = 0; await win.fill("#what", "Pay the invoice"); await win.click("#go"); await status(/Waiting for approval/); assert.match((await win.textContent("#from"))!, /In Accounting/);
  assert.equal(heard[0].model, "two"); assert.ok(heard.some((h) => h.model === "one")); assert.ok(heard.every((h) => h.job.includes("Begin at login.example.") && h.job.includes("accept that"))); assert.equal(await win.textContent("#title").catch(() => "Pay the invoice"), "Pay the invoice"); await shot(win, "running");
  // Deleted meanwhile: the job goes on with what it had, but gets no login any more.
  await win.evaluate(() => (window as any).hangardive.stop()); await status(/^Stopped/);
  await win.click("#fresh"); await win.click("#machine"); await win.locator(".places button", { hasText: "Browser" }).first().click(); heard.length = 0; await win.fill("#what", "Pay the invoice"); await win.click("#go"); await status(/Waiting for approval/);
  assert.deepEqual([...new Set(heard.map((h) => `${h.model} ${h.job}`))], ["one Pay the invoice"]); assert.doesNotMatch((await win.textContent("#from"))!, /In /); await win.evaluate(() => (window as any).hangardive.stop()); await status(/^Stopped/);
});
test("a job finds a file in a shared folder, a page that is no website gets none, and its download is in the folder with the answer", async () => {
  const dir = space("Accounting").folders[0].path; writeFileSync(join(dir, "bill.txt"), "42 euro"); writeFileSync(join(dir, "salary.txt"), "private"); writeFileSync(join(dir, "test-report.csv"), "mine"); await answers(0); await update("Accounting", { mode: "all" });
  await win.click("#fresh"); await win.click("#machine"); await win.locator(".places button", { hasText: "Accounting" }).click(); await win.fill("#what", "Send my bill"); await win.click("#go"); await status(/^Done/); await shot(win, "folder-done"); assert.equal(tried, 2);
  assert.deepEqual(readdirSync(dir).sort(), ["bill.txt", "salary.txt", "test-report 2.csv", "test-report.csv"]); assert.equal(readFileSync(join(dir, "test-report.csv"), "utf8"), "mine"); assert.equal(readFileSync(join(dir, "test-report 2.csv"), "utf8"), "a;b\n".repeat(750000));
  assert.match(execFileSync("/usr/bin/xattr", ["-p", "com.apple.quarantine", join(dir, "test-report 2.csv")], { encoding: "utf8" }), /HangarDive/); assert.ok(!existsSync(join(data, "files")) || !readdirSync(join(data, "files")).length);
  // The page of these tests lies in the VM itself. What a website gets is in folders-job.test.ts and vm.test.ts.
  assert.ok(pages.every((p) => !/42 euro/.test(JSON.stringify(p)))); assert.deepEqual(pages.at(-1).folder_files, [{ folder: "Invoices", files: [{ name: "Invoices/bill.txt", size: "7 B" }] }]); const told = JSON.stringify([pages, heard]); for (const no of [shares, "salary", "private"]) assert.ok(!told.includes(no), no);
  assert.match(await win.locator("#files").innerText(), /test-report\.csv[^]*Invoices/); await update("Accounting", { mode: "usual" });
});
test("an address the job was refused is added from the list, after the question of the app, for the next job", async () => {
  // Jobs in these tests have no network, so the relay's word is played, and so is the name server.
  await app.evaluate(() => { const dns = (process as any).getBuiltinModule("node:dns/promises"); dns.lookup = async () => [{ address: "93.184.215.14", family: 4 }]; (process as any).getBuiltinModule("node:module").syncBuiltinESMExports(); const E = (process as any).getBuiltinModule("node:events").prototype, real = E.emit; E.emit = function (name: string, ...a: unknown[]) { if (name === "state" && this.contacted) (globalThis as any).running = this; return real.call(this, name, ...a); }; });
  const only = () => space("Accounting").browser.only.map((t: any) => `${t.to}:${t.ports}`), before = only(), rows = () => win.locator("#sites li").evaluateAll((all) => all.map((l) => [l.firstChild!.textContent, !!l.querySelector("button:not([hidden])")])), more = win.getByRole("button", { name: "Add login.example:443 to this workspace…" });
  await win.click("#fresh"); await win.click("#machine"); await win.locator(".places button", { hasText: "Accounting" }).click(); await win.fill("#what", "Pay the invoice"); await win.click("#go"); await status(/Waiting for approval/);
  await app.evaluate(() => { const j = (globalThis as any).running; j.contacted("shop.example", true); for (const w of ["login.example:443", "192.168.1.1:80", "*.example:443"]) j.contacted(w, false); });
  await win.locator("#sites summary", { hasText: "1 site contacted, 3 refused" }).click(); assert.deepEqual(await rows(), [["shop.example", false], ["login.example:443 (blocked)", true], ["192.168.1.1:80 (blocked)", false], ["*.example:443 (blocked)", false]]); await shot(win, "refused");
  await answers(1); await more.click(); await until(async () => (await boxes()).length === 1); assert.deepEqual(await boxes(), ["Add login.example:443 to “Accounting”?"]); await until(() => more.isEnabled()); assert.deepEqual(only(), before);
  await answers(0); await more.click(); await win.getByText("Added, counts from the next job on").waitFor(); assert.deepEqual(only(), [...before, "login.example:443"]); assert.equal(await more.count(), 0);
  // The settings that are open show it at once.
  await until(async () => (await card("Accounting").locator(".targets li b").allTextContents()).includes("login.example")); const names = await card("Accounting").locator(".targets li b").allTextContents(); assert.equal(names.length, before.length + 1);
  // Only what this job was refused, and only this job.
  const add = (id: string | null, what: string) => win.evaluate(async ([id, what]) => (window as any).hangardive.addRefused(id ?? (await (window as any).hangardive.state()).id, what), [id, what] as const);
  for (const [id, what] of [[null, "other.example:443"], ["another", "login.example:443"]] as const) assert.match(await add(id, what), /no longer there/); assert.match(await add(null, "*.example:443"), /only be entered in the settings/); assert.equal((await boxes()).length, 1);
  // Taken out in the settings, it can be added again.
  await update("Accounting", { targets: space("Accounting").browser.only.slice(0, -1) }); await more.waitFor(); assert.deepEqual(only(), before);
  await win.evaluate(() => (window as any).hangardive.stop()); await status(/^Stopped/);
  // Default without Only these offers nothing.
  await win.click("#fresh"); await win.click("#machine"); await win.locator(".places button", { hasText: "Browser" }).first().click(); await win.fill("#what", "Pay the invoice"); await win.click("#go"); await status(/Waiting for approval/);
  await app.evaluate(() => (globalThis as any).running.contacted("login.example:443", false)); await win.locator("#sites li", { hasText: "login.example:443 (blocked)" }).waitFor({ state: "attached" }); assert.equal(await win.locator("#sites button").count(), 0);
  await win.evaluate(() => (window as any).hangardive.stop()); await status(/^Stopped/);
});
test("another program may use a workspace only with its own key and after the person allowed it there; the name alone is nothing", async () => {
  await s.evaluate(() => (window as any).settings.connect("claude", true)); const key = readFileSync(log, "utf8").split("\n")[1].replace("HANGARDIVE_KEY=", ""), link = more().links[0].id;
  const program = (key?: string) => {
    const p = spawn("scripts/hangardive-mcp", { env: { ...process.env, HANGARDIVE_SOCKET: join(data, "mcp/app.sock"), ...(key ? { HANGARDIVE_KEY: key } : {}) }, stdio: ["pipe", "pipe", "inherit"] }), wait = new Map<number, (x: any) => void>(); let n = 0;
    createInterface({ input: p.stdout }).on("line", (l) => { const m = JSON.parse(l); wait.get(m.id)?.(m); });
    const ask = (method: string, params: object) => new Promise<any>((ok) => { const id = ++n; wait.set(id, ok); p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); });
    void ask("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "claude-code" } });
    return { p, call: async (name: string, args: object = {}) => { const { result: r } = await ask("tools/call", { name, arguments: args }); return r.isError ? r.content[0].text as string : JSON.parse(r.content[0].text); } };
  };
  const answer = async (yes: boolean) => { for (;;) { const p = app.windows().find((w) => w.url().endsWith("/panel.html")), q = await p?.evaluate(async () => { const r = await (window as any).panel.get(); return r?.kind === "program" ? r.title : ""; }).catch(() => ""); if (p && q) { await p.waitForSelector("#yes:enabled"); await p.click(yes ? "#yes" : "#no"); await until(async () => (await p.evaluate(async () => (await (window as any).panel.get())?.title ?? "")) !== q); return q as string; } await new Promise((ok) => setTimeout(ok, 50)); } };
  const real = program(key), poser = program();
  let r = real.call("start_job", { task: "Pay", workspace: "Accounting" }); assert.equal(await answer(true), "Let “Claude Code” hand over jobs?"); assert.match(await r, /no workspace with this name that you may use\. The person can allow one/);
  const c = card("Accounting"); await s.reload(); await s.click("[data-tab=spaces]"); await c.locator("summary").click(); await c.locator(".others select").selectOption("yes"); await until(() => space("Accounting").others.length === 1); assert.deepEqual(space("Accounting").others[0].id, link);
  r = real.call("start_job", { task: "Pay", workspace: "accounting" }); assert.equal(await answer(false), "Let “Claude Code” hand over jobs in “Accounting”?"); assert.match(await r, /did not allow/);
  r = real.call("start_job", { task: "Pay", workspace: "Accounting" }); await answer(true); const j = await r; assert.equal(j.status, "starting"); await status(/Waiting for approval/); assert.match((await win.textContent("#from"))!, /In Accounting.*From Claude Code|From Claude Code.*In Accounting/);
  // The same name without the key: told apart, no workspace, and the job of the other one is not its own.
  r = poser.call("list_jobs"); assert.match(await answer(true), /\(not the connected one\)/); assert.deepEqual(await r, []); assert.match(await poser.call("get_result", { job: j.job }), /no such job|There is no/i);
  assert.match(await poser.call("start_job", { task: "Pay", workspace: "Accounting" }), /connects your program with the button/); assert.match(await real.call("start_job", { task: "x", workspace: "Accounting", machine: "Linux" }), /takes no workspace/);
  assert.equal(await real.call("start_job", { task: "x", workspace: "Nothing" }), "There is no workspace with this name that you may use. You may use “Accounting”.");
  await real.call("stop_job", { job: j.job }); await status(/^Stopped/);
  // No second question while nothing changed. Other models or a wider reach are asked again.
  assert.equal((await real.call("start_job", { task: "Pay", workspace: "Accounting" })).status, "starting"); await status(/Waiting for approval/); await win.evaluate(() => (window as any).hangardive.stop()); await status(/^Stopped/);
  await update("Accounting", { network: "internet" }); r = real.call("start_job", { task: "Pay", workspace: "Accounting" }); assert.match(await answer(false), /in “Accounting”/); await r;
  // Disconnecting takes everything away.
  assert.ok(more().clients.some((c: any) => c.name === "claude-code" && !c.id));      // the one without a key, allowed above
  await s.evaluate(() => (window as any).settings.connect("claude", false)); assert.deepEqual([more().links, more().clients, space("Accounting").others], [[], [], []]);
  real.p.kill(); poser.p.kill();
});
test("deleting asks first, takes the kept sign-ins along, and the window chooses no other place by itself", async () => {
  const id = space("Accounting").id, file = join(data, "sessions", id); mkdirSync(join(data, "sessions"), { recursive: true }); writeFileSync(file, "x");
  await win.evaluate(() => (document.getElementById("fresh") as HTMLElement)?.click()); await win.click("#machine"); await win.locator(".places button", { hasText: "Accounting" }).click();
  await answers(1); await card("Accounting").locator("[name=remove]").click(); await until(async () => (await boxes()).length === 1); assert.ok(space("Accounting")); assert.ok(existsSync(file));
  await answers(0); await card("Accounting").locator("[name=remove]").click(); await until(() => !space("Accounting")); assert.equal(existsSync(file), false); assert.equal(await card("Accounting").count(), 0);
  await until(async () => /Choose where/.test((await win.textContent("#machine"))!)); await win.fill("#what", "Pay"); assert.equal(await win.isDisabled("#go"), true);
  assert.match(await win.evaluate(async (id) => (window as any).hangardive.job("Pay", "", `space:${id}`).then(() => "started", (e: Error) => e.message), id), /was deleted/);
});
test("a template is saved, filled in and started with its own models, asks as usual, and says what is missing", async () => {
  const d = win.locator("#templates"); await win.click("#open-templates"); assert.equal(await d.locator("#t-close").isVisible(), true); await d.locator("#t-new").click();
  await d.locator("#t-name").fill("Pay a bill"); await d.locator("#t-text").fill("Pay the invoice of {provider}"); await d.locator("#t-place").selectOption("browser");
  await d.locator("#t-acts").selectOption(JSON.stringify(["local", "two"])); await d.locator("#t-checks").selectOption(JSON.stringify(["local", "one"])); await d.locator("#t-columns").fill("Date, Amount"); await shot(win, "template-edit");
  await d.locator("#t-edit").evaluate((f: any) => { f.requestSubmit(); f.requestSubmit(); });      // a second press is not a second template
  const row = d.locator("#t-own li", { hasText: "Pay a bill" }); await row.first().waitFor(); await win.waitForTimeout(300); assert.equal(await d.locator("#t-own li").count(), 1); assert.doesNotMatch(readFileSync(join(data, "templates"), "latin1"), /Pay the invoice/); await shot(win, "template-list");
  await row.getByRole("button", { name: "Use" }).click(); assert.equal(await d.locator("#t-start").isDisabled(), true); await d.locator("#t-fields input").fill("Acme");
  await until(() => d.locator("#t-start").isEnabled()); assert.match((await d.locator("#t-finished").textContent())!, /^Pay the invoice of Acme\nToday is \d{4}-\d\d-\d\d\.\nGive the result as a table/); assert.match((await d.locator("#t-sees").textContent())!, /this Mac|127\.0\.0\.1|Local/); assert.match((await d.locator("#t-sees").textContent())!, /^Runs in: Browser\. Acts: two\. Checks: one\. The job asks as with Auto\./); await shot(win, "template-use");
  // The test before left words in the job field, and the news of a new job can reach the window after the answer to its start. It comes to the front anyway, and asks.
  assert.equal(await win.inputValue("#what"), "Pay");
  await app.evaluate(({ BrowserWindow }) => { const c = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("/window.html"))!.webContents as any, send = c.send.bind(c); (globalThis as any).inTime = () => { c.send = send; }; c.send = (n: string, ...a: unknown[]) => { if (n === "state") setTimeout(() => send(n, ...a), 300); else send(n, ...a); }; });
  heard.length = 0; await d.locator("#t-start").click(); await status(/Waiting for approval/); assert.equal(await d.isVisible(), false);      // nothing is approved by a template
  await app.evaluate(() => (globalThis as any).inTime());
  assert.equal(heard[0].model, "two"); assert.ok(heard.every((h) => h.job.startsWith("Pay the invoice of Acme\nToday is ")));
  await win.click("#yes"); await win.waitForFunction(() => /Missing: the table with Date, Amount\./.test(document.getElementById("missing")!.textContent!)); await shot(win, "template-answer");
  await win.click("#to-template"); await d.locator("#t-edit").waitFor(); assert.equal(await d.locator("#t-text").inputValue(), "Pay the invoice of Acme"); assert.equal(await d.locator("#t-columns").inputValue(), "Date, Amount");
  assert.equal(await d.locator("#t-acts").inputValue(), JSON.stringify(["local", "two"])); assert.equal(await d.locator("#t-place").inputValue(), "browser"); await d.locator(".back:visible").click(); await d.locator("#t-close").click();
  // Opening, closing and starting a template end a recording, as any dialog does: its words were meant for the field behind.
  const spoken = () => win.evaluate("voicing = { stage: 'recording' }"), dropped = () => win.evaluate("const d = !!voicing.dropped; voicing = null; d");
  await spoken(); await win.click("#open-templates"); assert.equal(await dropped(), true);
  await spoken(); await d.locator("#t-close").click(); assert.equal(await dropped(), true);
  await spoken(); await win.click("#to-template"); await d.locator("#t-edit").waitFor(); assert.equal(await dropped(), true); await d.locator(".back:visible").click(); await d.locator("#t-close").click();
  // While another job runs, it waits its turn and keeps its own models. This is the start without the window that shows it.
  await win.click("#fresh"); assert.equal(await win.inputValue("#what"), "Pay");      // the words are still there
  await win.click("#machine"); await win.locator(".places button", { hasText: "Browser" }).first().click(); await win.fill("#what", "Pay the invoice"); await win.click("#go"); await status(/Waiting for approval/);
  assert.equal(await win.evaluate(async () => { const h = (window as any).hangardive, id = (await h.templates()).list.find((x: any) => x.name === "Pay a bill").id, p = await h.templatePreview(id, { provider: "Waiting" }); return h.templateStart(id, { provider: "Waiting" }, p.shown); }), true);
  heard.length = 0; await win.evaluate(() => (window as any).hangardive.stop()); await until(() => heard.some((h) => h.job.startsWith("Pay the invoice of Waiting"))); assert.equal(heard.find((h) => h.job.startsWith("Pay the invoice of Waiting"))!.model, "two");
  await until(async () => (await win.evaluate(async () => (await (window as any).hangardive.state()).title)).startsWith("Pay the invoice of Waiting")); await status(/Waiting for approval/); await win.evaluate(() => (window as any).hangardive.stop()); await status(/^Stopped/);
  // How much it asks is part of what was seen: changed before the start, it does not start.
  const mode = async (m: string) => { await answers(0); assert.equal(await s.evaluate(async (m) => (await (window as any).settings.mode(m)).error ?? "", m), ""); };
  const look = () => win.evaluate(async () => { const h = (window as any).hangardive, id = (await h.templates()).list.find((x: any) => x.name === "Pay a bill").id; return { id, shown: (await h.templatePreview(id, { provider: "Waiting" })).shown }; });
  const start = (p: { id: string; shown: string }) => win.evaluate(async (p) => { try { return await (window as any).hangardive.templateStart(p.id, { provider: "Waiting" }, p.shown); } catch (e) { return (e as Error).message; } }, p);
  const old = await look(); await mode("ask"); assert.match(String(await start(old)), /changed meanwhile/);
  // A waiting one keeps its models when it is filled in again, gets the date of its start, and never asks less.
  await win.click("#fresh"); await win.fill("#what", "Pay the invoice"); await win.click("#go"); await status(/Waiting for approval/); assert.equal(await start(await look()), true);
  // Filled in again after the setting was made laxer: it still asks about every step, and says so before Start.
  await mode("usual"); await spoken(); await win.locator("#next [role=listitem] button").first().click(); await d.locator("#t-use").waitFor(); assert.equal(await dropped(), true); assert.equal(await d.locator("#t-fields input").inputValue(), "Waiting");
  assert.equal(await d.locator("#t-fields input").inputValue(), "Waiting");
  await d.locator("#t-fields input").fill("Later on"); await until(async () => (await d.locator("#t-finished").textContent())!.includes("Later on") && await d.locator("#t-start").isEnabled()); assert.match((await d.locator("#t-sees").textContent())!, /asks about every step/);
  await spoken(); await d.locator("#t-start").click(); await until(async () => !(await d.isVisible())); assert.equal(await dropped(), true);
  await app.evaluate(() => { const g = globalThis as any, Real = g.Date; g.RealDate = Real; g.Date = class extends Real { constructor(...a: any[]) { if (a.length) super(...(a as [number])); else super(2031, 0, 2); } }; });
  heard.length = 0; await win.evaluate(() => (window as any).hangardive.stop()); await until(() => heard.some((h) => h.job.startsWith("Pay the invoice of Later on")));
  await app.evaluate(() => { const g = globalThis as any; g.Date = g.RealDate; });
  const got = heard.find((h) => h.job.startsWith("Pay the invoice of Later on"))!; assert.equal(got.model, "two"); assert.match(got.job, /Today is 2031-01-02\./);
  assert.equal(await win.evaluate(async () => (await (window as any).hangardive.state()).mode), "ask"); await status(/Waiting for approval/); await win.evaluate(() => (window as any).hangardive.stop()); await status(/^Stopped/);
  // What the workspace adds to every job is shown before Start. Changed since, it does not start unseen, at once or after waiting.
  const tell = async (t: string) => { await answers(0); assert.equal(await s.evaluate(async (t) => (await (window as any).settings.spaceUpdate("", { instructions: t })).error ?? "", t), ""); };
  await tell("Use account A."); const seen = await look(); await tell("Use account B."); assert.match(String(await start(seen)), /changed meanwhile/);
  await win.click("#open-templates"); await d.locator("#t-own li", { hasText: "Pay a bill" }).getByRole("button", { name: "Use" }).click(); await d.locator("#t-fields input").fill("Acme"); await until(async () => /Added by the workspace: Use account B\./.test((await d.locator("#t-sees").textContent())!)); await d.locator("#t-close").click();
  await win.click("#fresh"); await win.fill("#what", "Pay the invoice"); await win.click("#go"); await status(/Waiting for approval/); assert.equal(await start(await look()), true); await tell("Use account C.");
  heard.length = 0; await win.evaluate(() => (window as any).hangardive.stop()); await until(async () => (await win.locator("#next small").allTextContents()).some((x) => /workspace adds to a job changed/.test(x))); assert.ok(!heard.some((h) => h.job.includes("of Waiting")));
  await win.locator("#next .remove").click(); await win.evaluate(() => (window as any).hangardive.stop()); await tell("Use account A.");
  // Saved while the start waits for the keys, its last wait: the job does not run with what nobody saw. The third key read is the first of the start itself.
  await s.evaluate(async (url) => (window as any).settings.save({ id: "local", name: "Local", style: "chat", url, models: ["one", "two"] }, "made-up-key"), `http://127.0.0.1:${(server.address() as any).port}/v1`);
  const late = await look(); await win.click("#fresh");
  await app.evaluate(({ safeStorage, BrowserWindow }) => {
    const g = globalThis as any, real = safeStorage.decryptStringAsync; let n = 0; g.changed = false;
    safeStorage.decryptStringAsync = async (b) => { if (++n === 3) { await BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("/settings.html"))!.webContents.executeJavaScript(`settings.spaceUpdate("", { instructions: "Use account B." })`); g.changed = true; safeStorage.decryptStringAsync = real; } return real.call(safeStorage, b); };
  });
  heard.length = 0; assert.match(String(await start(late)), /workspace adds to a job changed/); assert.equal(await app.evaluate(() => (globalThis as any).changed), true); assert.deepEqual(heard, []); await tell("");
  // A job is found again by the id of its workspace, not by its name. One whose workspace is gone leaves the choice to the person.
  await s.evaluate(() => (window as any).settings.spaceAdd("Twin")); const twin = `space:${space("Twin").id}`;
  await win.evaluate(async (place) => { const h = (window as any).hangardive, m = await h.models(true, place); return h.job("Pay the invoice", m.agreed, place); }, twin); await status(/Waiting for approval/);
  const from = () => win.evaluate(async () => { const h = (window as any).hangardive; return (await h.templateFrom((await h.state()).id)).place; });
  await s.evaluate(async (id) => (window as any).settings.spaceUpdate(id, { name: "Renamed" }), twin.slice(6)); assert.equal(await from(), twin);
  await s.evaluate(async (id) => (window as any).settings.spaceRemove(id), twin.slice(6)); await s.evaluate(() => (window as any).settings.spaceAdd("Twin")); assert.equal(await from(), null);
  await win.evaluate(() => (window as any).hangardive.stop()); await status(/^Stopped/);
  // A place that was chosen and is gone is not preselected as the browser.
  await win.click("#fresh"); await win.click("#machine"); await win.locator(".places button", { hasText: "Twin" }).click();
  await s.evaluate(async (id) => (window as any).settings.spaceRemove(id), space("Twin").id); await win.waitForTimeout(500);
  await win.click("#open-templates"); await d.locator("#t-new").click(); assert.equal(await d.locator("#t-place").inputValue(), ""); await d.locator(".back:visible").click(); await d.locator("#t-close").click();
  // A workspace that is gone is said before the start, and no other one is taken.
  await s.evaluate(() => (window as any).settings.spaceAdd("Later")); await win.click("#open-templates"); await d.locator("#t-own li", { hasText: "Pay a bill" }).getByRole("button", { name: "Change" }).click(); await d.locator("#t-close").click();
  await win.evaluate(async () => { const h = (window as any).hangardive, t = (await h.templates()).list.find((x: any) => x.name === "Pay a bill"); await h.templateSave({ ...t, place: `space:${(await h.machines()).spaces.find((w: any) => w.name === "Later").id}` }); });
  await s.evaluate(async (id) => (window as any).settings.spaceRemove(id), space("Later").id); await until(() => !space("Later"));
  await win.click("#open-templates"); const gone = d.locator("#t-own li", { hasText: "Pay a bill" }); await until(async () => /“Later” was deleted/.test((await gone.textContent())!)); assert.equal(await gone.getByRole("button", { name: "Use" }).isDisabled(), true);
  await gone.getByRole("button", { name: "Delete" }).click(); await gone.getByRole("button", { name: "Really Delete?" }).click(); await until(async () => await d.locator("#t-own li").count() === 0); assert.equal(await d.locator("#t-examples li").count(), 3); await d.locator("#t-close").click();
  await win.evaluate(() => (window as any).hangardive.stop());
  // A bar in a cell, a cell too many, and the note that stays at the first answer. The window draws what it is told.
  await win.evaluate(() => (window as any).state({ id: "drawn", status: "done", title: "Bills", page: "", ask: null, help: "", notice: "", why: "", allowed: [], hosts: [], added: [], mode: "usual", client: "", answer: "Yes.", missing: "Missing column: Date.",
    steps: [{ kind: "answer", text: "| Name | Amount |\n|---|---|\n| A \\| B | 3 | more |" }, { kind: "person", text: "Sure?" }] }));
  assert.deepEqual(await win.locator("#earlier td").allTextContents(), ["A | B", "3", "more"]); assert.equal(await win.locator("#earlier td.extra").textContent(), "more");
  assert.equal(await win.locator("#earlier .turn .missing").textContent(), "Missing column: Date."); assert.equal(await win.locator("#missing").textContent(), "");
  // One row with a great many cells stays short, and a tab in a cell does not become a second cell of a spreadsheet.
  const answer = `| Name | Amount |\n|---|---|\n| Acme\t=1+1 | 12 |\n| B | 1 |${" x |".repeat(900)}`;
  await win.evaluate((answer) => { (window as any).state({ id: "wide", status: "done", title: "Bills", page: "", ask: null, help: "", notice: "", why: "", allowed: [], hosts: [], added: [], mode: "usual", client: "", answer, steps: [] }); navigator.clipboard.writeText = async (t) => { (window as any).copied = t; }; }, answer);
  assert.equal(await win.locator("#result tr").nth(1).locator("td").count(), 2); assert.equal(await win.locator("#result tr").nth(2).locator("td").count(), 8); assert.equal(await win.locator("#result tr").nth(2).locator("td").last().textContent(), "… 895 more cells");
  await win.click("#copy"); assert.equal(await win.evaluate(() => (window as any).copied), answer.replace("\t", " "));
});
test("a schedule starts a template by itself, approves nothing, ends after 24 hours and stops when the template changed", async () => {
  const d = win.locator("#schedules"), H = 3600000, h = () => win.evaluate(async () => (await (window as any).hangardive.schedules()).list[0]), job = () => win.evaluate(async () => (window as any).hangardive.state());
  /** The clock of the app moves on, and the app looks, as it does when the Mac is unlocked. */
  const later = (ahead: number) => app.evaluate(({ powerMonitor }, a) => { (globalThis as any).ahead = a; powerMonitor.emit("unlock-screen"); }, ahead);
  // An unclear job from before a restart has no place in the list of waiting jobs, and still the button to say it was checked. Once said, it is gone.
  const unclear = (checked: boolean) => win.evaluate((checked) => (window as any).state({ id: `before ${checked}`, status: "unclear", unclear: "Clicked “Pay”", title: "Pay", page: "", ask: null, help: "", notice: "", why: "", allowed: [], hosts: [], added: [], mode: "usual", client: "", answer: "", steps: [], ...(checked ? { checked } : {}) }), checked);
  await win.evaluate(() => (document.getElementById("fresh") as HTMLElement).click()); await win.fill("#what", "");
  await unclear(false); await until(() => win.isVisible("#unclear-end")); await win.evaluate(() => (document.getElementById("fresh") as HTMLElement).click()); await unclear(true); assert.equal(await win.isVisible("#unclear-end"), false);
  // A workspace that allows everything: a scheduled run still asks as with Auto.
  await answers(0); await s.evaluate(() => (window as any).settings.spaceAdd("Nightly")); assert.equal(await update("Nightly", { mode: "all" }), ""); assert.equal(space("Nightly").mode, "all");
  await win.evaluate(async (place) => { const r = { provider: "local", model: "one" }; await (window as any).hangardive.templateSave({ id: "", name: "Weekly bill", text: "Pay the invoice of {provider}", place, acts: r, checks: r, want: "", columns: [] }); }, `space:${space("Nightly").id}`);
  await win.evaluate(() => (document.getElementById("fresh") as HTMLElement).click()); await win.click("#open-schedules"); assert.match((await d.locator("#s-list").textContent())!, /only while HangarDive is open and your Mac is awake/);
  await d.locator("#s-new").click(); await d.locator("#s-template").selectOption({ label: "Weekly bill" }); const day = (new Date().getDay() + 3) % 7; await d.locator("#s-day").selectOption(String(day)); await d.locator("#s-time").fill("09:00"); assert.equal(await d.locator("#s-save").isDisabled(), true);
  await d.locator("#s-fields input").fill("Acme"); await until(() => d.locator("#s-save").isEnabled()); assert.match((await d.locator("#s-sees").textContent())!, /Runs in: Nightly\..*asks as with Auto.*model calls.*at your provider.*waits 24 hours/); await shot(win, "schedule-new");
  await d.locator("#s-save").click(); await d.locator("#s-own li").waitFor(); assert.match((await d.locator("#s-own li").textContent())!, /Weekly bill, .*at 09:00.*Acme.*Next:/); assert.doesNotMatch(readFileSync(join(data, "schedules"), "latin1"), /Acme|Weekly bill/); await shot(win, "schedule-list");
  // One older list could not be read at the start: nothing starts until the person has seen the note about it.
  assert.match((await d.locator("#s-lost").textContent())!, /could not be read/); await d.getByRole("button", { name: "Run Now" }).click(); await until(async () => /could not be read/.test((await d.locator("#s-problem").textContent())!));
  await d.getByRole("button", { name: "I Have Looked" }).click(); await until(async () => !(await d.locator("#s-lost").isVisible()));
  // Run Now: nobody is there, so it waits for an answer.
  heard.length = 0; await d.getByRole("button", { name: "Run Now" }).click(); await status(/Waiting for approval/); assert.equal((await job()).mode, "usual"); assert.equal(await win.locator("#mode option[value=all]").isDisabled(), true); assert.match(heard[0]!.job, /^Pay the invoice of Acme\n/);
  await until(async () => !(await d.isVisible())); await win.click("#open-schedules"); await until(() => d.getByRole("button", { name: "Run Now" }).isDisabled()); await d.locator("#s-close").click();
  assert.match(await win.evaluate(async (id) => (window as any).hangardive.scheduleRun(id).then(() => "started", (e: Error) => e.message), (await h()).id), /still waiting or running/);
  await later(23 * H); await win.waitForTimeout(500); assert.equal((await job()).status, "waiting");
  await later(24 * H + 60000); await status(/^Stopped/); await until(async () => (await h()).last?.how === "stopped"); assert.match((await h()).last.why, /24 hours/); assert.equal((await win.locator("#next [role=listitem]").count()), 0);
  // The 24 hours also count right after sleep, before a model is asked again, and before an answer counts that comes before the app has looked.
  const id = (await h()).id, run = () => win.evaluate((id) => (window as any).hangardive.scheduleRun(id), id);
  heard.length = 0; await run(); await status(/Waiting for approval/); const asked = heard.length;
  await app.evaluate(({ powerMonitor }, a) => { powerMonitor.emit("suspend"); (globalThis as any).ahead = a; powerMonitor.emit("resume"); }, 49 * H);
  await status(/^Stopped/); await until(async () => !(await h()).run); await win.waitForTimeout(500); assert.equal(heard.length, asked, "no model was asked after the time was over");
  await run(); await status(/Waiting for approval/); await app.evaluate((_, a) => { (globalThis as any).ahead = a; }, 74 * H); await win.click("#yes"); await status(/^Stopped/); await until(async () => !(await h()).run); assert.match((await h()).last.why, /24 hours/);
  // Its time comes: it starts by itself, with the date of that day, and ends after the answer.
  const due = async () => { const next = (await h()).next; heard.length = 0; await later(next - Date.now() + 60000); await status(/Waiting for approval/); await win.click("#yes"); await status(/^Done/); await until(async () => !(await h()).run); return next; };
  const next = await due(), date = new Date(next), two = (n: number) => String(n).padStart(2, "0"); assert.equal(date.getDay(), day); assert.ok(heard[0]!.job.includes(`Today is ${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}.`)); assert.equal((await h()).last.how, "done");
  await due(); assert.equal((await h()).last.how, "same");
  // Long past: shown, not made up for.
  const missed = (await h()).next; heard.length = 0; await later(missed - Date.now() + H); await until(async () => (await h()).skipped?.at === missed); await win.waitForTimeout(500); assert.equal(heard.length, 0);
  // Behind a job of the person it waits its turn. Paused, it leaves the line; the template changed, it stops.
  await win.evaluate(() => (document.getElementById("fresh") as HTMLElement).click()); await win.click("#machine"); await win.locator(".places button", { hasText: "Browser" }).first().click(); await win.fill("#what", "Pay the invoice"); await win.click("#go"); await status(/Waiting for approval/);
  await run(); await until(async () => /Scheduled/.test((await win.locator("#next").textContent())!)); await win.evaluate((id) => (window as any).hangardive.schedulePause(id, true), id); await until(async () => await win.locator("#next [role=listitem]").count() === 0);
  await win.evaluate((id) => (window as any).hangardive.schedulePause(id, false), id); await run(); await until(async () => await win.locator("#next [role=listitem]").count() === 1);
  await win.evaluate(async () => { const a = (window as any).hangardive, t = (await a.templates()).list.find((x: any) => x.name === "Weekly bill"); await a.templateSave({ ...t, text: "Pay every invoice of {provider}" }); });
  await until(async () => /changed since you confirmed/.test((await h()).stopped ?? "")); assert.equal(await win.locator("#next [role=listitem]").count(), 0);
  heard.length = 0; await win.evaluate(() => (window as any).hangardive.stop()); await status(/^Stopped/); await later((await h()).skipped.at + 14 * 24 * H - Date.now()); await win.waitForTimeout(500); assert.ok(!heard.some((x) => x.job.includes("of Acme")));
  await later(0); await win.click("#open-schedules"); const row = d.locator("#s-own li"); assert.equal(await row.getByRole("button", { name: "Run Now" }).isDisabled(), true);
  await row.getByRole("button", { name: "Change" }).click(); await until(() => d.locator("#s-save").isEnabled()); await d.locator("#s-save").click(); await until(async () => !(await h()).stopped);
  await row.getByRole("button", { name: "Delete" }).click(); await row.getByRole("button", { name: "Really Delete?" }).click(); await until(async () => await d.locator("#s-own li").count() === 0); await d.locator("#s-close").click();
});
test("what a broken-off request reports after the next job began is counted for its own job", async () => {
  // The report of the request that Stop breaks off is held back until the next job runs.
  await app.evaluate(() => { const g = globalThis as any, f = g.fetch; g.fetch = async (...a: any[]) => { try { return await f(...a); } catch (e) { await new Promise((r) => setTimeout(r, 15000)); throw e; } }; });
  const first = () => win.evaluate(async () => (await (window as any).hangardive.past()).find((j: any) => j.title === "Slow job")?.used.acts.tokens);
  heard.length = 0; await win.click("#fresh"); await win.click("#machine"); await win.locator(".places button", { hasText: "Browser" }).first().click(); await win.fill("#what", "Slow job"); await win.click("#go"); await until(() => heard.some((h) => h.job === "Slow job"));
  await win.evaluate(() => (window as any).hangardive.stop()); await status(/^Stopped/);
  await win.click("#fresh"); await win.fill("#what", "Pay the invoice"); await win.click("#go"); await until(async () => await first() !== undefined); assert.equal(await first(), 0);      // the next job has begun, the report is still out
  await status(/Waiting for approval/);
  await until(async () => (await first())! > 0);
  await win.evaluate(() => (window as any).hangardive.stop()); await status(/^Stopped/);
});
