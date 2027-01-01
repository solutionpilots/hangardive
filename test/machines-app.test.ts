// Machines in the real app window, with stand-ins for the virtual machine and the job on it. Needs no VM image. Run: npm run test:app
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { chmodSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { after, before, test } from "node:test";
import { _electron, type ElectronApplication, type Page } from "playwright-core";

let app: ElectronApplication, win: Page, settings: Page;
const folder = (name: string) => realpathSync(mkdtempSync(join(tmpdir(), name)));     // as the app names them
const data = folder("hangardive-"), work = folder("work-"), files = folder("files-");
const machines = join(data, "machines"), shared = join(files, "Shared"), trash = join(files, "trash");
const pictures = process.env.PICTURES;                     // a folder, to look at the windows afterwards
/** A disk with an old-fashioned partition table, which says nothing about the processor. */
const disk = Buffer.alloc(4096); disk.writeUInt16LE(0xaa55, 510);
/** The last bytes of a disk, which may be far bigger than the memory. */
const end = (path: string) => { const fd = openSync(path, "r"), b = Buffer.alloc(100); readSync(fd, b, 0, 100, Math.max(0, fstatSync(fd).size - 100)); closeSync(fd); return b.toString("latin1"); };
/** Both looks of a window. */
async function shot(page: Page, name: string) {
  if (!pictures) return;
  for (const mode of ["light", "dark"] as const) {
    await app.evaluate(({ nativeTheme }, m) => { nativeTheme.themeSource = m; }, mode);
    await page.waitForFunction((d) => matchMedia("(prefers-color-scheme: dark)").matches === d, mode === "dark");
    await page.waitForTimeout(120);
    await page.screenshot({ path: `${pictures}/${name}-${mode}.png` });
  }
}
/** Stands for the dialogs of the Mac and the Trash. `answers`: the button pressed, one after the other; without one the default. */
async function launch() {
  app = await _electron.launch({ args: [".", "--background", "--use-mock-keychain", `--user-data-dir=${data}`], colorScheme: null,
    env: { ...process.env, HANGARDIVE_TEST_PAGE: "1", HANGARDIVE_WORK: work, HANGARDIVE_TEST_MACHINE: resolve("test/fake-machine.ts"), HANGARDIVE_TEST_DESKTOP: resolve("test/fake-desktop.ts") } as Record<string, string> });
  app.context().setDefaultTimeout(20000); win = await app.firstWindow();
  // Whether the window is in front must not depend on what else happens on this Mac.
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0] as any; w.isFocused = () => false; w.emit("blur"); });
  await app.evaluate(({ dialog, shell }, trash) => {
    const g = globalThis as any, fs = (process as any).getBuiltinModule("node:fs"), path = (process as any).getBuiltinModule("node:path");
    g.boxes = []; g.details = []; g.answers = []; g.checked = false; g.pick = ""; g.hold = ""; g.release = null;
    // A question with `hold` in it stays open until the test answers it with `release`.
    dialog.showMessageBox = (async (...a: any[]) => {
      const o = a.at(-1); g.boxes.push(o.message); g.details.push(o.detail);
      if (g.hold && o.message.includes(g.hold)) return new Promise((ok) => (g.release = (response: number) => ok({ response, checkboxChecked: false })));
      return { response: g.answers.length ? g.answers.shift() : o.defaultId ?? 0, checkboxChecked: g.checked };
    }) as any;
    dialog.showOpenDialog = (async () => ({ canceled: !g.pick, filePaths: g.pick ? [g.pick] : [] })) as any;
    shell.trashItem = async (p: string) => { fs.mkdirSync(trash, { recursive: true }); fs.renameSync(p, path.join(trash, path.basename(p))); };
  }, trash);
  // A program that wants to hand over jobs is asked about in the panel, as nobody has the window in front here. It answers like the dialogs.
  const here = app; let done = "";
  const look = async () => {
    if (here !== app) return; const p = here.windows().find((w) => w.url().endsWith("/panel.html")), q = await p?.evaluate(async () => { const r = await (window as any).panel.get(); return r?.kind === "program" ? r : null; }).catch(() => null);
    if (p && q && q.id !== done) { done = q.id; await p.waitForSelector("#yes:enabled"); const no = await here.evaluate((_, q) => { const g = globalThis as any; g.boxes.push(q.title); g.details.push(q.text); return g.answers.length ? g.answers.shift() : 1; }, q); await p.click(no ? "#no" : "#yes"); }
    setTimeout(() => void look().catch(() => {}), 100);
  };
  void look().catch(() => {});
}
const dialogs = (o: { answers?: number[]; checked?: boolean; pick?: string; hold?: string } = {}) => app.evaluate((_, o) => { Object.assign(globalThis as any, { boxes: [], details: [], answers: [], checked: false, pick: "", hold: "" }, o); }, o);
const details = () => app.evaluate(() => (globalThis as any).details as string[]);
/** The guest changes its disk. */
const types = (text: string) => app.evaluate((_, text) => (globalThis as any).fakeMachines.at(-1).input([{ t: "text", text }]), text);
const asked = () => app.evaluate(() => (globalThis as any).boxes as string[]);
/** The newest machine that was started, and what was asked of it. */
const fake = () => app.evaluate(() => { const m = (globalThis as any).fakeMachines?.at(-1); return m && { o: m.o, asked: m.asked as string[] }; });
const finish = (why: string) => app.evaluate((_, why) => (globalThis as any).fakeMachines.at(-1).finish(why), why);
const spec = (name: string) => readdirSync(machines).filter((f) => !f.startsWith(".")).map((f) => JSON.parse(readFileSync(join(machines, f, "machine.json"), "utf8"))).find((m) => m.name === name);
const until = async (f: () => unknown) => { for (let n = 0; n < 200; n++) { if (await f()) return; await new Promise((r) => setTimeout(r, 50)); } assert.fail(`did not happen: ${f}`); };
/** Clicks "Set Up" and waits for the machine itself: the card says "Being set up" a moment earlier. */
const starts = async (button: { click: () => Promise<void> }) => {
  const count = () => app.evaluate(() => (globalThis as any).fakeMachines?.length ?? 0) as Promise<number>, before = await count();
  await button.click(); await until(async () => (await count()) > before);
};
/** A file of the machine's current state. */
const current = (name: string, root = machines) => { const m = spec(name); return join(root, m.id, m.state, "disk.raw"); };
const card = (name: string) => settings.locator(".machine").filter({ has: settings.locator("summary b", { hasText: new RegExp(`^${name}$`) }) });
const says = (name: string, t: RegExp) => until(async () => t.test((await card(name).locator("summary small").textContent())!));
const open = async () => { const opened = app.waitForEvent("window"); await win.evaluate(() => (window as any).hangardive.settings("machines")); settings = await opened; await settings.waitForSelector(".machine"); };
const status = (t: RegExp) => win.waitForFunction((r) => new RegExp(r).test(document.getElementById("status")!.textContent!), t.source);

before(async () => {
  writeFileSync(join(work, "desktop.raw"), disk); writeFileSync(join(work, "desktop.raw.efi"), "efi"); mkdirSync(shared);
  // As make-desktop.sh notes it: the desktop is from the version of the script and of the reader that this app has.
  writeFileSync(join(work, "desktop.version"), createHash("sha256").update(readFileSync("scripts/make-desktop.sh")).update(readFileSync("guest/controls.py")).digest("hex"));
  // Two copies for browser jobs that were left: one of a process that is gone, one without a note, as an earlier version made them.
  for (const [name, note] of [["job-dead00", "999999 Thu Jan  1 00:00:00 2026"], ["job-nonote", ""]]) {
    const dir = join(work, name); mkdirSync(dir); writeFileSync(join(dir, "disk.raw"), disk); if (note) writeFileSync(join(dir, "owner"), note); utimesSync(dir, new Date(0), new Date(0));
  }
  await launch();
});
after(async () => { await app.close(); for (const d of [data, work, files]) rmSync(d, { recursive: true, force: true }); });

test("start page: Browser is chosen, the ready Linux desktop is one click away and works without settings", async () => {
  assert.equal(await win.textContent("#machine b"), "Browser");
  await win.waitForSelector("#setup", { state: "visible" });             // the browser's machine is not set up here
  await win.click("#machine");
  assert.deepEqual(await win.locator(".places button span").evaluateAll((l) => l.map((e) => e.firstChild!.textContent)), ["Browser", "Linux desktop", "Manage Machines…"]);
  assert.equal(await win.locator(".places em").textContent(), "Get");
  await shot(win, "start-get");
  await win.locator(".places button", { hasText: "Linux desktop" }).click();
  await win.waitForFunction(() => document.querySelector("#machine b")!.textContent === "Linux desktop");
  assert.equal(await win.isVisible("#setup"), false); assert.equal(await win.getAttribute("#what", "placeholder"), "Describe a job for Linux desktop");
  const m = spec("Linux desktop");
  assert.deepEqual([m.ready, m.after, m.network, m.folders, m.kind], [true, "reset", "off", [], "own"]);
  await win.click("#machine"); assert.equal(await win.locator(".places em").count(), 0); await shot(win, "start-places");
  await win.locator(".places button", { hasText: "Browser" }).click();
  await win.waitForSelector("#setup", { state: "visible" }); assert.equal(await win.textContent("#machine b"), "Browser");
  // While a desktop is being built, the browser's machine can still be set up.
  await win.evaluate("places.working = 'Preparing the Linux desktop'; setup()");
  assert.equal(await win.isVisible("#build"), true);
  await win.evaluate("places.working = ''; setup()");
});

test("a setup that failed offers its log, and a new try takes the offer away", async () => {
  const log = join(work, "setup-failed.log"); writeFileSync(log, "broken");
  await app.evaluate(({ shell }) => { shell.openPath = async (p: string) => { (globalThis as any).opened = p; return ""; }; });
  const tells = (s: object) => app.evaluate(({ BrowserWindow }, s) => { BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("/window.html"))!.webContents.send("image", s); }, s);
  await tells({ state: "missing", text: "The setup failed: no reason given", log: true }); await win.waitForSelector("#setup-log", { state: "visible" }); await shot(win, "setup-failed");
  await win.click("#setup-log"); await until(async () => (await app.evaluate(() => (globalThis as any).opened)) === log);
  await tells({ state: "building", text: "Preparing" }); await win.waitForSelector("#setup-log", { state: "hidden" });
  await tells({ state: "missing", text: "" }); await win.waitForSelector("#build", { state: "visible" }); assert.equal(await win.isVisible("#setup-log"), false); rmSync(log);
});

test("the Machines page: the ready desktop first, one's own machines folded below", async () => {
  await win.click("#machine");
  const opened = app.waitForEvent("window");
  await win.locator(".places button", { hasText: "Manage Machines" }).click();
  settings = await opened; await settings.waitForSelector("[data-page=machines] .machine");
  assert.equal(await settings.getAttribute("[data-tab=machines]", "aria-current"), "true");
  assert.equal(await settings.isVisible("#ready"), false); assert.equal(await settings.isVisible("#own section"), false);
  assert.equal(await card("Linux desktop").locator("summary small").textContent(), "Reset after each job, no network");
  await shot(settings, "machines-one");
  await settings.click("#own summary");
  // An ISO the person chose. An Intel one is refused with a sentence.
  const iso = (arch: string) => { const src = join(files, arch); mkdirSync(join(src, "EFI/BOOT"), { recursive: true }); writeFileSync(join(src, `EFI/BOOT/BOOT${arch}.EFI`), "x"); execFileSync("/usr/bin/hdiutil", ["makehybrid", "-quiet", "-iso", "-joliet", "-o", join(files, `${arch.toLowerCase()}-system.iso`), src]); return join(files, `${arch.toLowerCase()}-system.iso`); };
  await dialogs({ pick: iso("X64") }); await settings.click("[data-add=iso]");
  await until(async () => /Intel processors/.test((await settings.textContent("#machine-status p"))!)); await shot(settings, "machines-intel");
  await dialogs({ pick: iso("AA64") }); await settings.click("[data-add=iso]");
  await card("aa64-system").waitFor(); await says("aa64-system", /Installation disk in/);
  await until(() => card("aa64-system").locator("details").getAttribute("open").then((v) => v !== null));
});

test("options: each is saved at once, the folder only through the dialog of the Mac", async () => {
  const c = card("aa64-system");
  await c.locator("[name=name]").fill("Office"); await c.locator("[name=name]").press("Enter"); await card("Office").waitFor();
  const o = card("Office");
  await o.locator("[name=after]").selectOption("keep"); await o.locator("[name=network]").selectOption("all");
  await o.locator("[name=memoryMb]").selectOption("2048"); await o.locator("[name=cpus]").selectOption("1"); await o.locator("[name=screen]").selectOption("1920x1080");
  await until(() => spec("Office")?.width === 1920);
  assert.deepEqual([spec("Office").after, spec("Office").network, spec("Office").memoryMb, spec("Office").cpus, spec("Office").height], ["keep", "all", 2048, 1, 1080]);
  assert.match((await o.locator("small.network").textContent())!, /internet and your internal network, not your Mac itself/);
  await dialogs({ pick: shared }); await o.locator("[name=share]").click(); await until(() => spec("Office").folders.length);
  assert.equal(spec("Office").folders[0].use, "write"); assert.match((await o.locator(".folders li small").textContent())!, /empty folder in its place/);
  await o.locator(".folders select").selectOption("both"); await until(() => spec("Office").folders[0].use === "both"); assert.match((await o.locator(".folders li small").textContent())!, /not marked as downloaded/);
  // The window cannot name a folder itself.
  await settings.evaluate((id) => (window as any).settings.update(id, { share: "/", folders: [{ path: "/", is: 2, use: "both" }], folder: { path: "/", use: "both" } }), spec("Office").id);
  assert.deepEqual(spec("Office").folders.map((f: any) => f.path), [shared]);
  await dialogs({ pick: data }); await o.locator("[name=share]").click(); await until(async () => /own files/.test((await settings.textContent("#machine-status p"))!));
  await o.locator("[name=name]").fill("Linux desktop"); await o.locator("[name=name]").press("Enter"); await until(async () => /already a machine/.test((await settings.textContent("#machine-status p"))!));
  await until(async () => (await o.locator("[name=name]").inputValue()) === "Office");
  await shot(settings, "machines-options");
  await settings.evaluate(() => { document.querySelector("main")!.scrollTop = 10000; }); await shot(settings, "machines-options-end");
});

test("the network: a list of targets, for a machine and for the browser", async () => {
  const o = card("Office"), b = settings.locator("#browser"), problem = (t: RegExp) => until(async () => t.test((await settings.textContent("#machine-status p"))!)), rows = (c: typeof o) => c.locator(".targets b").allTextContents();
  assert.equal(await o.locator(".targets").isVisible(), false); await o.locator("[name=network]").selectOption("only"); await until(() => spec("Office").network === "only"); await o.locator(".targets").waitFor();
  const add = async (c: typeof o, t: string) => { await c.locator("[name=target]").fill(t); await c.locator("[name=target]").press("Enter"); };
  await add(o, "10.1.2.3/16:1433,8000-8100"); await until(async () => (await rows(o)).length === 1);
  await add(o, "*.example.com"); await until(async () => (await rows(o)).length === 2);
  await add(o, "https://example.com"); await problem(/without https/); assert.equal(await o.locator("[name=target]").inputValue(), "https://example.com");
  await o.locator("[name=target]").fill("");
  assert.deepEqual(spec("Office").targets, [{ to: "10.1.0.0/16", ports: "1433,8000-8100", inside: false }, { to: "*.example.com", ports: "", inside: false }]);
  assert.equal(await o.locator(".inside").first().isVisible(), false); await o.locator(".inside input").nth(1).check(); await until(() => spec("Office").targets[1].inside);
  await shot(settings, "machines-targets");
  await o.locator("[aria-label='Remove 10.1.0.0/16']").click(); await until(() => spec("Office").targets.length === 1); assert.deepEqual(await rows(o), ["*.example.com"]);
  await o.locator("[name=network]").selectOption("all"); await until(() => spec("Office").network === "all"); assert.equal(spec("Office").targets.length, 1, "the list stays");
  // The browser: the public web until the person says otherwise, kept in the settings.
  const kept = () => { try { return JSON.parse(readFileSync(join(data, "settings.json"), "utf8")).more.browser; } catch { return null; } };
  assert.equal(await b.locator("summary small").textContent(), "Reaches public websites"); await b.locator("summary").click(); assert.equal(await b.locator("[name=network]").inputValue(), "internet");
  await b.locator("[name=network]").selectOption("only"); await b.locator(".targets").waitFor(); await add(b, "10.9.8.7:443"); await until(async () => (await rows(b)).length === 1);
  assert.deepEqual(kept(), { mode: "only", only: [{ to: "10.9.8.7", ports: "443", inside: false }] }); assert.equal(await b.locator("summary small").textContent(), "Reaches only chosen targets");
  await b.scrollIntoViewIfNeeded(); await shot(settings, "machines-browser");
  assert.match(await settings.evaluate(async () => (await (window as any).settings.browser({ network: "off" })).error), /no such choice/);
  await b.locator("[name=network]").selectOption("internet"); await until(() => kept().mode === "internet"); await b.locator("summary").click();
});

test("set up: its own window, network only if switched on, and afterwards what is left to ask", async () => {
  const o = card("Office");
  await dialogs({ answers: [1] }); await o.locator("[name=setup]").click(); await until(async () => (await asked()).length === 1);
  assert.equal(await fake(), undefined);                     // cancelled: nothing started
  assert.match((await details())[0], /It has no network meanwhile/);
  await o.locator("[name=during]").selectOption("internet"); await dialogs(); await starts(o.locator("[name=setup]")); assert.match((await details())[0], /but not your internal network/);
  await says("Office", /Being set up/);
  const run = (await fake())!;
  assert.deepEqual([run.o.interactive, run.o.show, run.o.net, run.o.memoryMb, run.o.cdrom.endsWith("install.iso"), run.o.title], [true, true, { mode: "internet", only: [{ to: "*.example.com", ports: "", inside: true }] }, 2048, true, "Office"]);
  assert.equal(await o.locator("[name=after]").isDisabled(), true); assert.equal(await o.locator("[name=setup]").textContent(), "Show Window");
  await shot(settings, "machines-setup");
  await o.locator("[name=setup]").click(); await until(async () => (await fake())!.asked.includes("show true"));
  await types("a system"); await finish("shutdown");
  await until(async () => (await asked()).includes("Is the system on “Office” installed?"));
  await says("Office", /Keeps changes, internet and internal network/); await until(async () => !(await o.locator(".installing").isVisible())); assert.equal(await o.locator("[name=back] option").count(), 2);
  // Back before the installation: said before, no job starts there, and the installation disk can be put in again.
  await dialogs({ answers: [0] }); await o.locator("[name=back]").selectOption({ index: 1 });
  await says("Office", /Not installed yet/); assert.match((await details())[0], /No system was installed yet.*kept as a restore point/);
  assert.equal(await o.locator("[name=setup]").isDisabled(), true); await o.locator(".blank").waitFor(); await shot(settings, "machines-blank");
  await win.click("#machine"); assert.match((await win.locator(".places button", { hasText: "Office" }).textContent())!, /Not installed yet/); await win.keyboard.press("Escape");
  await dialogs({ pick: join(files, "aa64-system.iso") }); await o.locator("[name=attach]").click(); await says("Office", /Installation disk in/);
  // Taking it out asks first.
  await dialogs({ answers: [1] }); await o.locator("[name=eject]").click(); await until(async () => (await asked()).length === 1); await says("Office", /Installation disk in/);
  await dialogs({ answers: [0] }); await o.locator("[name=eject]").click(); await until(async () => !(await o.locator(".installing").isVisible()));
  await says("Office", /Not installed yet/);                 // nothing was written to the disk, whatever the person said
  await dialogs({ pick: join(files, "aa64-system.iso") }); await o.locator("[name=attach]").click(); await says("Office", /Installation disk in/);
  await dialogs(); await starts(o.locator("[name=setup]")); await says("Office", /Being set up/); await types("a system"); await finish("shutdown");
  await until(async () => (await asked()).includes("Is the system on “Office” installed?")); await says("Office", /Keeps changes/);
  // Not shut down cleanly: the app says so and offers the way back.
  await o.locator("[name=during]").selectOption("off"); await dialogs({ answers: [0, 1] }); await starts(o.locator("[name=setup]")); await says("Office", /Being set up/); assert.equal((await fake())!.o.net, false);
  // Its restore points are the way back now, so the list of what takes space offers no way to them.
  const points = settings.locator(`#storage .row[data-id="points:${spec("Office").id}"]`);
  await until(async () => /in use, leave them/.test((await points.textContent())!)); assert.equal(await points.locator("button").count(), 0);
  await types("half"); await finish("The machine stopped");
  await until(async () => (await asked()).includes("“Office” was not shut down cleanly"));
  await says("Office", /not shut down cleanly\. Review the restore points, the newest is from \d/); await shot(settings, "machines-unclean");
  await dialogs({ answers: [1] }); await o.locator("[name=back]").selectOption({ index: 1 }); await until(async () => (await asked()).some((m) => /^Go back to/.test(m)));
  await says("Office", /not shut down cleanly/);             // cancelled
  await dialogs({ answers: [0] }); await o.locator("[name=back]").selectOption({ index: 1 }); await says("Office", /Keeps changes/);
});

test("delete goes to the Trash, after a question", async () => {
  await dialogs({ pick: join(work, "desktop.raw") }); await settings.click("[data-add=image]"); await card("desktop").waitFor();
  const id = spec("desktop").id, state = spec("desktop").state;
  await dialogs({ answers: [1] }); await card("desktop").locator("[name=remove]").click(); await until(async () => (await asked()).length === 1); assert.ok(existsSync(join(machines, id)));
  await dialogs({ answers: [0] }); await card("desktop").locator("[name=remove]").click(); await until(async () => (await card("desktop").count()) === 0);
  assert.ok(existsSync(join(trash, id, state, "disk.raw"))); assert.equal(existsSync(join(machines, id)), false);
});

test("at the start a left-over copy of the browser's machine goes; the page says what takes space and what stays", async () => {
  assert.equal(existsSync(join(work, "job-dead00")), false);
  assert.equal(existsSync(join(work, "job-nonote", "disk.raw")), true);
  const row = (id: string) => settings.locator(`#storage .row[data-id="${id}"]`), office = spec("Office").id;
  await settings.click("[data-tab=machines]");
  await row("copy:job-nonote").waitFor();
  assert.match((await row("copy:job-nonote").textContent())!, /cannot tell whether something still uses it.*\d MB/);
  assert.match((await row("desktop").textContent())!, /Safe to delete/);
  assert.match((await row(`machine:${office}`).textContent())!, /Machine “Office”/);
  assert.equal(await row(`machine:${office}`).locator("button").count(), 0, "a machine is deleted in its card");
  assert.match((await settings.textContent("#storage-total"))!, /^Up to .* altogether/);
  await app.evaluate(({ shell }) => { shell.showItemInFolder = (p: string) => { (globalThis as any).shown = p; }; });
  const shows = async (id: string, path: string) => { await row(id).locator("button").click(); await until(async () => (await app.evaluate(() => (globalThis as any).shown)) === path); };
  await shows("copy:job-nonote", join(work, "job-nonote")); await shows("desktop", join(work, "desktop.raw")); await shows(`points:${office}`, join(machines, office, "restore"));
  // A folder that happens to be called like a row does not take its place.
  mkdirSync(join(machines, "desktop")); writeFileSync(join(machines, "desktop", "machine.json"), "{}");
  await shows("copy:job-nonote", join(work, "job-nonote")); await shows("desktop", join(work, "desktop.raw")); rmSync(join(machines, "desktop"), { recursive: true });
  await shot(settings, "machines-space");
  await row("copy:job-nonote").scrollIntoViewIfNeeded(); await shot(settings, "machines-space-end");
});

test("a job on a machine: from the window on a copy, from another program by name", async () => {
  const server = createServer((_, r) => { r.writeHead(404); r.end(); });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok)); const url = `http://127.0.0.1:${(server.address() as any).port}/v1`;
  await settings.evaluate(async (url) => { const w = (window as any).settings, r = { provider: "local", model: "fake" }; await w.save({ id: "local", name: "Local", style: "chat", url, models: ["fake"] }, ""); await w.role("acts", r); await w.role("checks", r); }, url);
  await settings.close();
  await win.waitForFunction(() => /What the agent sees goes|Both models are reached/.test(document.getElementById("models")!.textContent!));
  await win.click("#machine"); await win.locator(".places button", { hasText: "Linux desktop" }).click();
  await win.fill("#what", "Write a note"); assert.equal(await win.isDisabled("#go"), false); await win.click("#go"); await status(/^Running/);
  await win.waitForFunction(() => (document.getElementById("screen") as HTMLImageElement).naturalWidth > 0);
  assert.equal(await win.textContent("#from"), "On Linux desktop"); assert.equal(await win.isVisible("#machine"), false);
  const run = (await fake())!;
  assert.deepEqual([run.o.net, run.o.folders, run.o.interactive], [false, [], undefined]); assert.ok(run.o.disk.startsWith(join(machines, ".jobs")));
  assert.match(readFileSync(run.o.disk, "latin1"), /Write a note$/);
  await shot(win, "job-running");
  await win.fill("#what", "finish"); await win.press("#what", "Enter"); await status(/^Done/);
  assert.equal(await win.textContent("#ended"), "Done. The copy of “Linux desktop” and its data are deleted.");
  assert.deepEqual(readdirSync(join(machines, ".jobs")), []); assert.doesNotMatch(readFileSync(current("Linux desktop"), "latin1"), /Write a note/);

  const p = spawn("scripts/hangardive-mcp", { env: { ...process.env, HANGARDIVE_SOCKET: join(data, "mcp/app.sock") }, stdio: ["pipe", "pipe", "inherit"] }), wait = new Map<number, (x: any) => void>(); let n = 0;
  createInterface({ input: p.stdout }).on("line", (l) => { const m = JSON.parse(l); wait.get(m.id)?.(m); });
  const ask = (method: string, params: object) => new Promise<any>((ok) => { const id = ++n; wait.set(id, ok); p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); });
  const call = async (name: string, args: object = {}) => { const { result: r } = await ask("tools/call", { name, arguments: args }); return r.isError ? r.content[0].text : JSON.parse(r.content[0].text); };
  await ask("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "Tester" } });
  const tools = (await ask("tools/list", {})).result.tools;
  assert.deepEqual(tools.map((t: any) => t.name).filter((t: string) => /machine|set.?up|create|delete/i.test(t)), []);
  assert.ok(tools.find((t: any) => t.name === "start_job").inputSchema.properties.machine);
  await dialogs({ answers: [0] });
  assert.match(await call("start_job", { task: "x", machine: "Nothing" }), /no machine with this name/);
  assert.match(await call("start_job", { task: "x", machine: "Browser" }), /VM is not set up/);         // the browser, as ever
  // The permission the program has is for the browser. This machine is not open to it until the person says so.
  assert.match(await call("start_job", { task: "x", machine: "office" }), /no machine with this name that other programs may use/);
  await open(); await card("Office").locator("summary").click();
  assert.equal(await card("Office").locator("[name=others]").inputValue(), "no");
  await card("Office").locator("[name=others]").selectOption("yes"); await until(() => spec("Office").others); await settings.close();
  const j = await call("start_job", { task: "Keep this", machine: "office" }); assert.equal(j.status, "starting");
  await status(/^Running/); assert.equal(await win.textContent("#from"), "On Office · From Tester");
  const own = (await fake())!;
  assert.deepEqual([own.o.disk, own.o.net.mode, own.o.folders[0].write], [current("Office"), "all", true]);
  // What it contacted is there on demand, what was refused with it.
  await app.evaluate(() => { const { seen } = (globalThis as any).fakeMachines.at(-1).o; seen("db.example.com:1433", true); seen("192.168.1.1:80", false); });
  await win.waitForFunction(() => document.querySelector("#sites summary")!.textContent === "1 contacted, 1 refused"); assert.equal(await win.isVisible("#sites li"), false);
  await win.click("#sites summary"); assert.deepEqual(await win.locator("#sites li").allTextContents(), ["db.example.com:1433", "192.168.1.1:80 (blocked)"]); await shot(win, "job-contacted"); await win.click("#sites summary");
  await call("send_instruction", { job: j.job, instruction: "finish" }); await status(/^Done/);
  assert.deepEqual((await fake())!.asked, ["shutdown"]);     // a machine that keeps is shut down, not switched off
  assert.equal(await win.textContent("#ended"), "Done. Everything stays on “Office”.");
  assert.match(end(current("Office")), /Keep this/);
  // The program's permission includes what the browser reached then. More needs a new yes, less does not.
  await open(); const browser = (x: object) => settings.evaluate(async (x) => (await (window as any).settings.browser(x)).ok.browser.mode, x);
  await settings.locator("#browser summary").click(); await settings.locator("#browser [name=network]").selectOption("all");
  await until(async () => /Any page the browser opens can then send requests to the devices in your internal network/.test((await settings.textContent("#browser small.network.warn").catch(() => ""))!)); await settings.locator("#browser").scrollIntoViewIfNeeded(); await shot(settings, "machines-browser-all");
  await dialogs({ answers: [1] }); assert.match(await call("list_jobs"), /did not allow/); assert.match((await details())[0], /those in your internal network\. Any page it opens can then send requests to devices there/);
  await browser({ network: "only", targets: [] }); await dialogs(); assert.ok(Array.isArray(await call("list_jobs"))); assert.deepEqual(await asked(), []);
  await browser({ network: "all" }); await dialogs({ answers: [0] }); assert.ok(Array.isArray(await call("list_jobs"))); assert.equal((await asked()).length, 1); assert.ok(Array.isArray(await call("list_jobs"))); assert.equal((await asked()).length, 1);
  await browser({ network: "internet" }); await settings.close();
  p.kill(); server.closeAllConnections(); server.close();
});

test("everything allowed: only after the warning and Touch ID, and again when the machine can reach more", async () => {
  // Nobody sits here to touch the sensor. The test answers in place of the helper program and writes down what was asked.
  await app.evaluate(() => {
    const g = globalThis as any, cp = (process as any).getBuiltinModule("node:child_process"), real = cp.execFile; g.touched = []; g.confirm = false;
    cp.execFile = (file: string, args: string[], o: unknown, done: (e: Error | null) => void) => { if (!file.endsWith("/HangarDive")) return real(file, args, o, done); g.touched.push(args[0]); setTimeout(() => done(g.confirm ? null : new Error("no")), 20); };
    (process as any).getBuiltinModule("node:module").syncBuiltinESMExports();
  });
  const touch = (confirm: boolean) => app.evaluate((_, c) => { Object.assign(globalThis as any, { confirm: c, touched: [] }); }, confirm), touched = () => app.evaluate(() => (globalThis as any).touched as string[]);
  await open(); const c = card("Linux desktop"), mode = c.locator("[name=mode]"); await c.locator("summary").click(); assert.equal(await mode.inputValue(), "usual");
  const settled = async (m: string) => { await until(async () => (await mode.inputValue()) === m); assert.equal(spec("Linux desktop").mode ?? "usual", m); };
  await dialogs({ answers: [1] }); await touch(true); await mode.selectOption("all"); await until(async () => (await asked()).length === 1); await settled("usual"); assert.deepEqual(await touched(), []);
  await dialogs({ answers: [0] }); await touch(false); await mode.selectOption("all"); await until(async () => (await touched()).length === 1); await settled("usual");
  await dialogs({ answers: [0] }); await touch(true); await mode.selectOption("all"); await until(() => spec("Linux desktop").mode === "all"); await settled("all"); assert.deepEqual(await touched(), ["allow everything on “Linux desktop”"]);
  assert.deepEqual(await asked(), ["Allow everything on “Linux desktop”?"]); for (const t of [/deletes, sends, pays, installs/, /no network/, /no folder of your Mac/, /reset after each job/]) assert.match((await details())[0], t);
  await c.locator("[name=mode]").scrollIntoViewIfNeeded(); await shot(settings, "machines-mode");
  // Whether the machine also says which controls it shows: on for the Linux desktop, and no choice where nobody could say it.
  const names = c.locator("[name=controls]"); assert.equal(await names.inputValue(), "yes"); await names.selectOption("no"); await until(() => spec("Linux desktop").controls === false); await until(async () => (await names.inputValue()) === "no");
  await dialogs({ answers: [1] }); await c.locator("[name=network]").selectOption("internet"); await until(async () => (await asked()).length === 1); assert.match((await details())[0], /reaches the internet, but not your internal network/); assert.equal(spec("Linux desktop").network, "off");
  await until(async () => (await c.locator("[name=network]").inputValue()) === "off");
  // A list of targets is more than nothing, and one more target is more again. Taking one away is not.
  const update = (x: object) => settings.evaluate(async ([id, x]) => (await (window as any).settings.update(id, x)).ok.machines.find((m: any) => m.id === id), [spec("Linux desktop").id, x] as const), db = { to: "10.1.2.3", ports: "1433", inside: false }, shop = { to: "shop.example.com", ports: "", inside: false };
  await dialogs({ answers: [0] }); await touch(true); assert.equal((await update({ network: "only", targets: [db] })).network, "only"); assert.match((await details())[0], /only the one target you listed/);
  await dialogs({ answers: [1] }); assert.equal((await update({ targets: [db, shop] })).targets.length, 1); assert.match((await details())[0], /only the 2 targets/);
  await dialogs(); assert.equal((await update({ targets: [] })).targets.length, 0); assert.equal((await update({ network: "off" })).network, "off"); assert.deepEqual(await asked(), []);
  // The browser has its own choice, and stricter needs no confirmation.
  await settings.click("[data-tab=asks]"); await dialogs({ answers: [0] }); await touch(true); await settings.selectOption("#browser-mode", "all"); await until(async () => /deletes, sends/.test((await settings.textContent("#browser-mode-about"))!)); assert.deepEqual(await asked(), ["Allow everything in the browser?"]); assert.match((await details())[0], /every public website\./);
  const browser = (x: object) => settings.evaluate(async (x) => (await (window as any).settings.browser(x)).ok.browser.mode, x); await dialogs({ answers: [1] }); assert.equal(await browser({ network: "all" }), "internet"); assert.match((await details())[0], /those in your internal network/);
  // On all its ports a name is more than the public web, which is two ports. On one of those it is less.
  await dialogs({ answers: [1] }); assert.equal(await browser({ network: "only", targets: [shop] }), "internet"); assert.equal((await asked()).length, 1);
  await dialogs(); assert.equal(await browser({ network: "only", targets: [{ ...shop, ports: "443" }] }), "only"); assert.deepEqual(await asked(), []); await dialogs({ answers: [0] }); assert.equal(await browser({ network: "internet", targets: [] }), "internet"); assert.equal((await asked()).length, 1); await shot(settings, "settings-mode");
  await dialogs(); await settings.selectOption("#browser-mode", "ask"); await until(async () => /Every step/.test((await settings.textContent("#browser-mode-about"))!)); await settings.selectOption("#browser-mode", "usual"); await until(async () => /Harmless/.test((await settings.textContent("#browser-mode-about"))!)); assert.deepEqual(await asked(), []);

  // During a job: shown, stricter at once, freer only with the same warning.
  const finishes = async () => { await win.fill("#what", "finish"); await win.press("#what", "Enter"); await status(/^Done/); }, now = () => win.inputValue("#mode");
  await win.click("#fresh"); await write("Linux desktop", "Tidy up"); await status(/^Running/); assert.equal(await win.isVisible("#mode"), true); assert.equal(await now(), "all"); await shot(win, "job-mode");
  await win.selectOption("#mode", "usual"); await until(async () => (await win.evaluate(async () => (await (window as any).hangardive.state()).mode)) === "usual"); assert.deepEqual(await asked(), []);
  await dialogs({ answers: [1] }); await win.selectOption("#mode", "all"); await until(async () => (await asked()).length === 1); await until(async () => (await now()) === "usual");
  await dialogs({ answers: [0] }); await win.selectOption("#mode", "all"); await until(async () => (await win.evaluate(async () => (await (window as any).hangardive.state()).mode)) === "all"); await finishes(); assert.equal(await win.isVisible("#mode"), false);

  // Another program never chooses it, and gets it only if the person said so for the program, too.
  await settings.click("[data-tab=machines]"); await c.locator("[name=others]").selectOption("yes"); await until(() => spec("Linux desktop").others);
  const p = spawn("scripts/hangardive-mcp", { env: { ...process.env, HANGARDIVE_SOCKET: join(data, "mcp/app.sock") }, stdio: ["pipe", "pipe", "inherit"] }), wait = new Map<number, (x: any) => void>(); let n = 0;
  createInterface({ input: p.stdout }).on("line", (l) => { const m = JSON.parse(l); wait.get(m.id)?.(m); });
  const ask = (method: string, params: object) => new Promise<any>((ok) => { const id = ++n; wait.set(id, ok); p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); });
  await ask("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "Tester" } });
  assert.ok(!/mode|question/i.test(JSON.stringify((await ask("tools/list", {})).result.tools.map((t: any) => t.inputSchema))));
  const start = async (more = {}) => (await ask("tools/call", { name: "start_job", arguments: { task: "x", machine: "Linux desktop", ...more } })).result, no = await start({ mode: "all" }); assert.ok(no.isError); assert.match(no.content[0].text, /has no "mode"/);
  const job = async () => { const r = await start(); assert.ok(!r.isError, r.content[0].text); await status(/^Running/); const m = await now(); await finishes(); return m; };
  assert.equal(await job(), "usual");
  await settings.click("[data-tab=programs]"); await dialogs({ answers: [0] }); await touch(true); const may = settings.locator("#clients select"); await may.selectOption("yes"); await until(async () => (await asked()).length === 1); await until(async () => (await settings.evaluate(async () => (await (window as any).settings.get()).ok.clients[0].all)) === true); await shot(settings, "settings-programs");
  assert.equal(await job(), "all");
  p.kill(); await settings.click("[data-tab=machines]"); await mode.selectOption("usual"); await until(() => spec("Linux desktop").mode === "usual"); await settings.close();
});

/** A job from the window on a saved machine, up to running. */
async function write(name: string, text: string) {
  await win.click("#machine"); await win.locator(".places button", { hasText: name }).click();
  await win.fill("#what", text); await win.click("#go");
}

test("go back after an unclean Set up: what a later job did is said before it is lost", async () => {
  await open(); await card("Office").locator("summary").click();
  await dialogs({ answers: [0], hold: "not shut down cleanly" });
  await starts(card("Office").locator("[name=setup]")); await says("Office", /Being set up/);
  await types("broken"); await finish("The machine stopped");
  await until(async () => (await asked()).includes("“Office” was not shut down cleanly"));
  assert.match((await details()).at(-1)!, /1 Set Up/); assert.doesNotMatch((await details()).at(-1)!, /job/);
  // The question stays open, and a job does its work meanwhile.
  await write("Office", "Later work"); await status(/^Running/);
  await win.fill("#what", "finish"); await win.press("#what", "Enter"); await status(/^Done/);
  await app.evaluate(() => { (globalThis as any).answers = [1]; (globalThis as any).release(0); });    // "Go Back", then "Cancel"
  await until(async () => (await asked()).some((m) => /^Go back to/.test(m)));
  assert.match((await details()).at(-1)!, /1 Set Up and 1 job/);
  assert.match(end(current("Office")), /Later work/, "nothing was thrown away");
  await settings.close();
});

test("a job whose machine did not shut down cleanly says so and offers the way back", async () => {
  await write("Office", "Keep more"); await status(/^Running/);
  await finish("The machine stopped");
  await win.fill("#what", "finish"); await win.press("#what", "Enter"); await status(/^Done/);
  assert.match((await win.textContent("#ended"))!, /“Office” was not shut down cleanly\. Review its restore points/); assert.doesNotMatch((await win.textContent("#ended"))!, /Everything stays/);
  assert.equal(await win.textContent("#back"), "Review Restore Points");
  await shot(win, "job-unclean");
  const opened = app.waitForEvent("window"); await win.click("#back"); settings = await opened; await says("Office", /not shut down cleanly/);
  await settings.close();
});

test("a deleted machine never turns a written job into a browser job", async () => {
  await open(); await settings.click("#own summary");
  await dialogs({ pick: join(work, "desktop.raw") }); await settings.click("[data-add=image]"); await card("desktop").waitFor();
  await win.click("#fresh");
  await win.click("#machine"); await win.locator(".places button", { hasText: /^desktop/ }).click();
  await win.fill("#what", "Meant for that machine");
  const before = await app.evaluate(() => (globalThis as any).fakeMachines.length);
  await dialogs({ answers: [0] }); await card("desktop").locator("[name=remove]").click();
  await win.waitForFunction(() => document.querySelector("#machine b")!.textContent === "Choose where");
  assert.equal(await win.inputValue("#what"), "Meant for that machine"); assert.equal(await win.isDisabled("#go"), true);
  assert.match((await win.textContent("#setup-text"))!, /“desktop” was deleted/);
  await shot(win, "start-gone");
  await win.press("#what", "Enter"); await win.waitForTimeout(200);
  assert.equal(await win.inputValue("#what"), "Meant for that machine"); assert.equal(await app.evaluate(() => (globalThis as any).fakeMachines.length), before);
  await win.click("#machine"); assert.equal(await win.locator(".places [aria-checked=true]").count(), 0);
  await win.locator(".places button", { hasText: "Linux desktop" }).click();
  assert.equal(await win.isDisabled("#go"), false); assert.equal(await win.inputValue("#what"), "Meant for that machine");
  await win.fill("#what", ""); await settings.close();
});

test("a part that fails after the machine started leaves nothing running", async () => {
  await write("Linux desktop", "no reader");
  await win.waitForFunction(() => /text recognition/.test(document.getElementById("models")!.textContent!));
  await until(async () => (await fake())!.asked.includes("end"));
  await until(() => readdirSync(join(machines, ".jobs")).length === 0);
  await win.fill("#what", "");
});

test("quitting shuts down a machine that is being set up; after a crash the app says what happened", async () => {
  await open();
  await dialogs({ answers: [0] }); await card("Office").locator("summary").click(); await starts(card("Office").locator("[name=setup]")); await says("Office", /Being set up/);
  await app.close();
  let m = spec("Office");
  assert.equal(existsSync(join(machines, m.id, "lock")), false); assert.equal(existsSync(join(machines, m.id, m.state, "open")), false);
  // The app is killed while the machine runs.
  await launch(); await open();
  await dialogs({ answers: [0] }); await card("Office").locator("summary").click(); await starts(card("Office").locator("[name=setup]")); await says("Office", /Being set up/);
  await types("cut");
  const dead = new Promise((ok) => app.process().once("exit", ok)); app.process().kill("SIGKILL"); await dead;
  assert.equal(existsSync(join(machines, m.id, "lock")), true);
  const copy = join(machines, ".jobs", randomUUID());
  mkdirSync(copy, { recursive: true });
  await launch(); await open();
  await says("Office", /not shut down cleanly/);
  assert.equal(existsSync(copy), false); assert.equal(existsSync(join(machines, m.id, "lock")), false);
  assert.equal(await card("Office").locator("details").getAttribute("open"), null);
});

/** Copies on this Mac take as long as they are let. `copies`: how many were begun. `stoppable`: a call off ends them at once. */
const slowCopies = (seconds = 60, stoppable = true) => app.evaluate((_, [seconds, stoppable]) => {
  const g = globalThis as any, cp = (process as any).getBuiltinModule("node:child_process"), real = cp.execFile; g.copies = 0;
  cp.execFile = (file: string, args: string[], o: unknown, done: unknown) => { if (file !== "/bin/cp") return real(file, args, o, done); g.copies++; return real("/bin/sleep", [String(seconds)], stoppable ? o : {}, done); };
  (process as any).getBuiltinModule("node:module").syncBuiltinESMExports();
}, [seconds, stoppable] as const);
const copies = () => app.evaluate(() => (globalThis as any).copies as number);
const closes = async () => { const t = Date.now(); await app.close(); assert.ok(Date.now() - t < 10000, "quitting did not take long"); };
const left = () => { const all = readdirSync(machines).filter((f) => !f.startsWith(".")); return [readdirSync(machines).filter((f) => f.startsWith(".new")), readdirSync(join(machines, ".jobs")), all.filter((f) => existsSync(join(machines, f, "lock"))), all.flatMap((f) => existsSync(join(machines, f, "restore")) ? readdirSync(join(machines, f, "restore")).filter((p) => p.startsWith(".")) : [])]; };

test("the one job is taken before its machine is prepared, the second one waits", async () => {
  await slowCopies();
  const answers = await win.evaluate(async () => {
    const h = (window as any).hangardive, { agreed } = await h.models(), m = (await h.machines()).machines.find((m: any) => m.ready);
    return (await Promise.allSettled([h.job("first", agreed, m.id), h.job("second", agreed, m.id)])).map((r) => r.status === "fulfilled" ? "started" : String(r.reason).replace(/^.*Error: /, ""));
  });
  assert.deepEqual(answers, ["started", "started"]); assert.deepEqual((await win.evaluate(() => (window as any).hangardive.queue())).jobs.map((q: any) => [q.title, q.problem]), [["second", ""]]);
  assert.equal(await copies(), 1); assert.equal(readdirSync(join(machines, ".jobs")).length, 1);
  // Quitting would lose the second one, so the person is asked. Called off, everything goes on.
  await dialogs({ answers: [1] }); await app.evaluate(({ app }) => app.quit()); await until(async () => (await asked()).length === 1); assert.deepEqual(await asked(), ["A job is still waiting. Quit anyway?"]); assert.match((await details())[0], /gone after you quit\. The job that runs now is stopped/);
  await win.waitForTimeout(100); assert.equal((await win.evaluate(() => (window as any).hangardive.queue())).jobs.length, 1); await dialogs({ answers: [0] });
  await closes();                                            // while the copy for the job is still being made
  assert.deepEqual(left(), [[], [], [], []]);
  await launch();
});

test("the queue: order, pause, an unclear outcome, the page of an answer, other programs and a logout", async () => {
  type Q = { jobs: { title: string }[]; paused: boolean; keep: boolean; unclear: { title: string; step: string }[] };
  console.log("STEP 2");
  const queue = () => win.evaluate(() => (window as any).hangardive.queue()) as Promise<Q>, state = () => win.evaluate(() => (window as any).hangardive.state()), rows = () => win.locator("#next > div > button:first-child span").allTextContents();
  console.log("STEP 3");
  const give = (...all: string[]) => win.evaluate(async (all) => { const h = (window as any).hangardive, { agreed } = await h.models(true), m = (await h.machines()).machines.find((m: any) => m.ready); for (const t of all) await h.job(t, agreed, m.id); }, all);
  console.log("STEP 4");
  const says = (text: string) => win.evaluate(async (t) => { const h = (window as any).hangardive; await h.instruct(t, (await h.state()).id); }, text), runs = (t: string, how = "running") => until(async () => { const s = await state(); return s.title === t && s.status === how; }), row = (t: string) => win.locator("#next > div", { hasText: t });
  console.log("STEP 5");
  await give("one", "two", "three", "four"); await runs("one"); assert.deepEqual(await rows(), ["two", "three", "four"].map((t) => `${t}On Linux desktop`));
  console.log("STEP 6");
  await row("four").locator("[title='Move up']").click(); await until(async () => (await rows())[1]?.startsWith("four")); await win.keyboard.press("Enter"); await until(async () => (await rows())[0]?.startsWith("four")); assert.equal(await row("four").locator("[title='Move up']").isDisabled(), true);
  // Paused, the running job ends and no other one starts.
  console.log("STEP 8");
  await win.click("#pause"); await until(async () => (await queue()).paused); await shot(win, "queue-paused"); await says("finish"); await runs("one", "done"); await win.waitForTimeout(400); assert.equal((await state()).title, "one"); assert.equal((await queue()).jobs.length, 3);
  console.log("STEP 9");
  await win.click("#pause"); await runs("four");
  // Nobody knows whether the last step happened: the next job waits until the person has checked it, also a new one.
  console.log("STEP 11");
  await says("unclear"); await runs("four", "unclear"); await give("five"); await win.waitForTimeout(400); assert.equal((await state()).title, "four"); assert.deepEqual((await queue()).unclear.map((u) => [u.title, u.step]), [["four", "Clicked “Send”"]]);
  console.log("STEP 12");
  assert.match((await win.textContent("#checks-first"))!, /“four” happened:Clicked “Send”/); assert.equal(await win.isVisible("#checked"), true); await shot(win, "queue-unclear"); await win.click("#checked"); await runs("two"); assert.equal(await win.isVisible("#checks-first p"), false); assert.equal(await win.isVisible("#checked"), false);
  // The page of an answer stays, if the person wants that, until they press Finish. A question about it goes first.
  console.log("STEP 14");
  await win.selectOption("#keep-page", "keep"); await until(async () => (await queue()).keep); assert.equal(JSON.parse(readFileSync(join(data, "settings.json"), "utf8")).more.keep, true);
  console.log("STEP 15");
  await says("answer"); await runs("two", "open"); await win.waitForTimeout(400); assert.equal((await state()).title, "two"); await says("and more?"); await runs("two"); await says("answer"); await runs("two", "open");
  console.log("STEP 16");
  await win.evaluate(async () => { const h = (window as any).hangardive; await h.stop((await h.state()).id); }); await runs("three"); assert.deepEqual((await rows()).length, 1);
  console.log("STEP 17");
  await says("answer"); await runs("three", "open"); await win.waitForTimeout(300); assert.equal((await state()).title, "three"); await win.selectOption("#keep-page", ""); await runs("five");      // right away again: that also counts for the page that is open now
  // Paused or taken out while its machine is being prepared: it does not start.
  console.log("STEP 19");
  await give("six"); await app.evaluate(() => { (globalThis as any).quick = (process as any).getBuiltinModule("node:child_process").execFile; }); await slowCopies();
  console.log("STEP 20");
  await app.evaluate(({ BrowserWindow }) => { const cp = (process as any).getBuiltinModule("node:child_process"), slow = cp.execFile, w = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("/window.html"))!; cp.execFile = (file: string, ...a: unknown[]) => { if (file === "/bin/cp") void w.webContents.executeJavaScript("hangardive.pauseQueue(true)"); return slow(file, ...a); }; (process as any).getBuiltinModule("node:module").syncBuiltinESMExports(); });
  console.log("STEP 21");
  await says("finish"); await until(async () => (await queue()).paused); await win.waitForTimeout(700); assert.equal(await copies(), 1); assert.equal((await state()).title, "five"); assert.deepEqual((await queue()).jobs.map((q: any) => [q.title, q.problem]), [["six", ""]]); assert.deepEqual(left()[1], []);
  console.log("STEP 22");
  await app.evaluate(() => { (process as any).getBuiltinModule("node:child_process").execFile = (globalThis as any).quick; (process as any).getBuiltinModule("node:module").syncBuiltinESMExports(); });
  console.log("STEP 23");
  await row("six").locator(".remove").click(); await until(async () => !(await queue()).jobs.length); assert.equal(await win.isVisible("#pause"), true);
  // Other programs get a clear answer, also with an empty list. The one whose job ended unclear waits for the check, another one does not.
  console.log("STEP 25");
  const program = (client: string) => { const s = connect(join(data, "mcp/app.sock")), wait: ((x: any) => void)[] = []; createInterface({ input: s }).on("line", (l) => { const r = JSON.parse(l); wait.shift()!(r.error ?? r.ok); }); return { s, call: (tool: string, args = {}) => new Promise<any>((ok) => { console.log("CALL", client, tool); wait.push((r) => { console.log("REPLY", client, tool, JSON.stringify(r).slice(0, 200)); ok(r); }); s.write(JSON.stringify({ id: 1, client, tool, args }) + "\n"); }) }; };
  console.log("STEP 26");
  await dialogs({ answers: [0, 0] }); const a = program("Tester"), b = program("Second"); await a.call("list_jobs"); await b.call("list_jobs"); const office = { machine: "Office" };
  console.log("STEP 27");
  assert.match(await a.call("start_job", { task: "x", ...office }), /has paused their list/); assert.deepEqual([(await b.call("check_job", office)).reason, (await b.call("check_job", office)).why], ["busy", "The person has paused their list of jobs. Try again later."]); await win.click("#pause"); await until(async () => !(await queue()).paused);
  console.log("STEP 28");
  const sent = { task: "send it", request_id: "r1", ...office }, j = await a.call("start_job", sent); assert.equal(j.status, "starting", String(j)); await runs("send it"); await says("unclear"); await runs("send it", "unclear");
  console.log("STEP 29");
  assert.match(await a.call("start_job", { task: "send it", ...office }), /has to check it in the app first/); assert.equal((await a.call("check_job", office)).reason, "busy"); const again = await a.call("start_job", sent); assert.deepEqual([again.job, again.status], [j.job, "unclear"]); assert.match(await a.call("start_job", { ...sent, task: "other" }), /other content/);
  console.log("STEP 30");
  assert.equal((await b.call("check_job", office)).can_start, true); assert.equal((await b.call("start_job", { task: "by another", ...office })).status, "starting"); await runs("by another");
  console.log("STEP 31");
  await win.locator("#jobs button", { hasText: "send it" }).first().click();
  console.log("STEP 32");
  await win.waitForFunction((id) => document.getElementById("checked")!.dataset.job === id, j.job); assert.equal(await win.evaluate(() => { const old = document.getElementById("checked")!; old.focus(); return document.activeElement === old; }), true); await win.keyboard.down("Space");
  console.log("STEP 33");
  await says("unclear"); await runs("by another", "unclear"); await win.waitForFunction((id) => document.getElementById("checked")!.dataset.job !== id, j.job); await win.keyboard.up("Space"); await win.waitForTimeout(150); assert.deepEqual((await queue()).unclear.map((u) => u.title), ["send it", "by another"], "a key held since the job before confirms nothing"); assert.match(await a.call("start_job", { task: "x", ...office }), /has to check it/);
  console.log("STEP 34");
  for (const n of [1, 0]) { await win.locator("#checks-first button").click(); await until(async () => (await queue()).unclear.length === n); } assert.equal((await a.call("check_job", office)).can_start, true); a.s.destroy(); b.s.destroy();
  // A logout is not held up by a question, also not by one that is open already.
  console.log("STEP 36");
  await give("seven", "eight"); await dialogs({ hold: "Quit anyway" }); await app.evaluate(({ app }) => app.quit()); await until(async () => (await asked()).length === 1);
  console.log("STEP 37");
  const gone = new Promise((ok) => app.process().once("exit", ok));
  await app.evaluate(({ app }) => { const g = globalThis as any, t = Date.now(); g.seen = []; for (const n of ["browser-window-focus", "before-quit", "will-quit", "window-all-closed"]) app.on(n as any, (e: any) => g.seen.push([n, Date.now() - t, !!e?.defaultPrevented])); });
  await app.evaluate(({ app, powerMonitor }) => { powerMonitor.emit("shutdown" as any); setTimeout(() => app.quit(), 50); }).catch(() => {}); console.log("STEP wait-for-exit");
  if (!(await Promise.race([gone.then(() => true), new Promise((ok) => setTimeout(ok, 15000, false))]))) { console.log("HUNG", JSON.stringify(await app.evaluate(({ BrowserWindow }) => ({ seen: (globalThis as any).seen, boxes: (globalThis as any).boxes, windows: BrowserWindow.getAllWindows().map((w) => [w.webContents.getURL().split("/").pop(), w.isVisible()]) })))); app.process().kill("SIGKILL"); }
  await gone; console.log("STEP exited"); await launch(); console.log("STEP launched");
});

test("quitting while something is copied or saved stops it, waits and leaves nothing half made", async () => {
  await open(); await settings.click("#own summary"); await card("Office").locator("summary").click(); await slowCopies();
  await dialogs({ pick: join(work, "desktop.raw"), answers: [0] });
  await card("Office").locator("[name=setup]").click(); await until(async () => (await copies()) === 1);      // the restore point from before
  await settings.click("[data-add=image]"); await until(async () => (await copies()) === 2);
  await closes();
  assert.deepEqual(left(), [[], [], [], []]);
  await launch();
});

test("asking to quit again does not cut the waiting short", async () => {
  await open(); await settings.click("#own summary"); await slowCopies(2, false);
  await dialogs({ pick: join(work, "desktop.raw") });
  await settings.click("[data-add=image]"); await until(async () => (await copies()) === 1);
  const began = Date.now(), gone = new Promise((ok) => app.process().once("exit", ok));
  await app.evaluate(({ app }) => { setTimeout(() => app.quit(), 20); setTimeout(() => app.quit(), 300); });
  await gone;
  assert.ok(Date.now() - began > 1500, "it waited for the copy to be called off and cleaned up");
  assert.deepEqual(left(), [[], [], [], []]);
  await launch();
});

test("after a logout that was called off, Quit stops and waits again", async () => {
  for (const how of ["time passes", "a window gets the focus"]) {
    await app.evaluate(({ app, powerMonitor }, how) => {
      const real = globalThis.setTimeout;
      if (how === "time passes") (globalThis as any).setTimeout = (f: () => void, ms: number, ...a: unknown[]) => real(f, ms === 60000 ? 20 : ms, ...a);
      powerMonitor.emit("shutdown");
      globalThis.setTimeout = real;
      if (how !== "time passes") app.emit("browser-window-focus");
    }, how);
    await win.waitForTimeout(200);
    await write("Office", "Still here"); await status(/^Running/);
    const m = spec("Office"); assert.equal(existsSync(join(machines, m.id, "lock")), true);
    await app.close();
    // The job was stopped, its machine shut down properly and the app waited for that.
    assert.equal(existsSync(join(machines, m.id, "lock")), false, how); assert.equal(existsSync(join(machines, m.id, m.state, "open")), false, how);
    await launch();
  }
});

test("a machine that cannot be read is not called deleted, and a newer ready desktop is offered", async () => {
  await write("Linux desktop", "x"); await status(/^Running/); await win.fill("#what", "finish"); await win.press("#what", "Enter"); await status(/^Done/);
  await win.click("#fresh"); await win.click("#machine"); await win.locator(".places button", { hasText: "Office" }).click();
  await win.fill("#what", "Meant for the office");
  const file = join(machines, spec("Office").id, "machine.json"), id = spec("Office").id;
  chmodSync(file, 0o000);
  try {
    await win.evaluate("loadPlaces()");
    await win.waitForFunction(() => document.querySelector("#machine b")!.textContent === "Choose where");
    assert.match((await win.textContent("#setup-text"))!, /“Office” cannot be read right now\. Its files are still there/);
    writeFileSync(join(work, "desktop.version"), "from before");
    const opened = app.waitForEvent("window"); await win.evaluate(() => (window as any).hangardive.settings("machines")); settings = await opened;
    await settings.locator("#damaged").waitFor(); await settings.locator("#renew").waitFor();
    assert.match((await settings.textContent("#renew"))!, /yours stay as they are/);
    await app.evaluate(({ shell }) => { shell.showItemInFolder = (p: string) => { (globalThis as any).shown = p; }; });
    await settings.locator("#damaged button").click(); await until(async () => (await app.evaluate(() => (globalThis as any).shown)) === join(machines, id));
    await shot(settings, "machines-damaged");
  } finally { chmodSync(file, 0o600); }
  // A folder that is not in use, as a step cut short can leave: it stays, is named and can be looked at.
  const spare = join(machines, id, `state-${randomUUID()}`); mkdirSync(spare);
  await settings.close();
  const again = app.waitForEvent("window"); await win.evaluate(() => (window as any).hangardive.settings("machines")); settings = await again;
  await settings.locator("#damaged .row", { hasText: "“Office” has files that are not used" }).locator("button").click();
  await until(async () => (await app.evaluate(() => (globalThis as any).shown)) === spare);
  await shot(settings, "machines-spare");
  await settings.close(); await win.fill("#what", "");
  // A job can start without the settings having been seen.
  await win.evaluate("loadPlaces()"); await win.click("#machine"); await win.locator(".places button", { hasText: "Linux desktop" }).click();
  assert.match((await win.textContent("#models"))!, /Files saved inside “Linux desktop” are gone after the job\./);
  await shot(win, "start-reset");
  await win.click("#machine"); await win.locator(".places button", { hasText: "Browser" }).click();
  assert.doesNotMatch((await win.textContent("#models"))!, /gone after the job/);
});

test("a desktop that could not be built offers its log in the settings, and the browser its own on the start page", async () => {
  // The scripts that would load and install a system fail at once, and leave a log as the real ones do.
  await app.evaluate(({ shell }) => {
    const g = globalThis as any, get = (process as any).getBuiltinModule, cp = get("node:child_process"), real = cp.spawn; g.opened = [];
    cp.spawn = (file: string, args: string[], o: object) => { const name = /make-(image|desktop)\.sh$/.exec(args?.[0] ?? "")?.[1]; return real(file, name ? ["-c", `${g.quiet ? "" : `echo broken > "$HD_WORK/${name === "image" ? "setup" : "desktop"}-failed.log";`} echo The disk had an error. >&2; exit 1`] : args, o); };
    get("node:module").syncBuiltinESMExports(); shell.openPath = async (p: string) => { g.opened.push(p); return ""; };
  });
  const opened = () => app.evaluate(() => (globalThis as any).opened as string[]), failed = () => win.waitForFunction(() => /The disk had an error/.test(document.querySelector("#setup-text")!.textContent!) && !(document.querySelector("#build") as HTMLElement).hidden);
  assert.equal(await win.isVisible("#setup-log"), false); await win.click("#build"); await failed(); await win.waitForSelector("#setup-log", { state: "visible" }); await shot(win, "setup-failed");
  await win.click("#setup-log"); await until(async () => (await opened()).length === 1); assert.deepEqual(await opened(), [join(work, "setup-failed.log")]);
  await win.evaluate(() => (window as any).hangardive.getDesktop().catch(() => {})); const w = app.waitForEvent("window"); await win.evaluate(() => (window as any).hangardive.settings("machines")); settings = await w;
  await settings.waitForSelector("#machine-log", { state: "visible" }); assert.match((await settings.textContent("#machine-status p"))!, /The disk had an error/); await shot(settings, "machines-failed");
  await settings.click("#machine-log"); await until(async () => (await opened()).length === 2); assert.equal((await opened())[1], join(work, "desktop-failed.log"));
  // A try that did not get as far as the VM has no log. The one from before is not offered for it.
  await app.evaluate(() => { (globalThis as any).quiet = true; }); await win.click("#build"); await win.waitForSelector("#setup-log", { state: "hidden" }); await failed(); assert.equal(await win.isVisible("#setup-log"), false);
  await win.evaluate(() => (window as any).hangardive.getDesktop().catch(() => {})); await settings.waitForSelector("#machine-log", { state: "hidden" }); assert.match((await settings.textContent("#machine-status p"))!, /The disk had an error/);
  await settings.close();
});

test("a damaged settings file never opens what the person had closed for the browser", async () => {
  const path = join(data, "settings.json"), db = { to: "10.9.8.7", ports: "443", inside: false }, now = async () => { await launch(); await open(); const r = await settings.evaluate(async () => { const s = (window as any).settings; return { browser: (await s.machines()).ok.browser, notice: (await s.get()).ok.notice }; }); await app.close(); return r; };
  await app.close(); const file = JSON.parse(readFileSync(path, "utf8"));
  writeFileSync(path, JSON.stringify({ ...file, more: { ...file.more, browser: { mode: "only", only: [db] }, logins: [{ name: 7 }] } }));
  let r = await now(); assert.deepEqual(r.browser, { mode: "only", only: [db] }); assert.match(r.notice, /were damaged.*saved logins.*ask about every step.*only the targets listed for it/);
  // What was left is saved, so it is told once. From then on jobs ask about everything, and the damaged file is kept.
  r = await now(); assert.equal(r.notice, ""); assert.equal(JSON.parse(readFileSync(path, "utf8")).more.mode, "ask"); assert.match(readFileSync(`${path}.broken`, "utf8"), /"name":7/);
  writeFileSync(path, "{ half a fi"); await launch(); await dialogs(); await app.evaluate(({ BrowserWindow }) => { for (const w of BrowserWindow.getAllWindows()) { w.emit("show"); w.emit("show"); } });
  assert.deepEqual(await asked(), ["The settings were damaged"]); await app.close(); writeFileSync(path, "{ half a fi"); r = await now(); assert.deepEqual(r.browser, { mode: "only", only: [] }); assert.match(r.notice, /only the targets/);
  writeFileSync(path, JSON.stringify(file)); r = await now(); assert.deepEqual([r.browser.mode, r.notice], ["internet", ""]); await launch();
});
