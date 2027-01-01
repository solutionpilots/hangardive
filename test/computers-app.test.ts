// A connected computer in the real app window: the real helper and a small VNC server of the test, with a stand-in for the job. Run: npm run test:app
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { _electron, type ElectronApplication, type Page } from "playwright-core";
import { buildRdp, fakeRdp, noRust, printOf } from "./fake-rdp.ts";
import { fakeVnc } from "./fake-vnc.ts";

const models = createServer((_, r) => { r.writeHead(404); r.end(); });      // two models have to be chosen, and nobody asks them anything
let app: ElectronApplication, win: Page, settings: Page, vnc: Awaited<ReturnType<typeof fakeVnc>>;
const folder = (name: string) => realpathSync(mkdtempSync(join(tmpdir(), name))), data = folder("hangardive-"), pictures = process.env.PICTURES;
const shot = async (page: Page, name: string) => { if (pictures) await page.screenshot({ path: `${pictures}/${name}.png` }); };
const boxes = (answers: number[] = []) => app.evaluate((_, a) => { const g = globalThis as any, was = g.boxes ?? []; g.boxes = []; g.answers = a; return was as { message: string; detail: string }[]; }, answers);
const until = async (f: () => unknown) => { for (let n = 0; n < 200; n++) { if (await f()) return; await new Promise((r) => setTimeout(r, 50)); } assert.fail(`did not happen: ${f}`); };
const says = (t: RegExp) => settings.waitForFunction((r) => new RegExp(r).test([...document.querySelectorAll(".computer .result")].at(-1)?.textContent ?? ""), t.source);
before(async () => {
  vnc = await fakeVnc({ width: 640, height: 400 });
  app = await _electron.launch({ args: [".", "--background", "--use-mock-keychain", `--user-data-dir=${data}`], colorScheme: null, env: { ...process.env, HANGARDIVE_TEST_PAGE: "1", HANGARDIVE_WORK: folder("work-"), HANGARDIVE_TEST_DESKTOP: resolve("test/fake-desktop.ts") } as Record<string, string> });
  app.context().setDefaultTimeout(20000); win = await app.firstWindow();
  await app.evaluate(({ dialog }) => { const g = globalThis as any; g.boxes = []; g.answers = []; dialog.showMessageBox = (async (...a: any[]) => { const o = a.at(-1); g.boxes.push({ message: o.message, detail: o.detail ?? "" }); return { response: g.answers.length ? g.answers.shift() : o.defaultId ?? 0, checkboxChecked: false }; }) as any; });
});
after(async () => { await app?.close(); models.close(); vnc?.close(); });

test("a computer is added only after the notice, a test and a look at its screen", async () => {
  const opened = app.waitForEvent("window"); await win.evaluate(() => (window as any).hangardive.settings("machines")); settings = await opened;
  await settings.click("#computer-add"); const c = settings.locator(".computer"), e = (n: string) => c.locator(`[name=${n}]`);
  await e("name").fill("Lab"); await e("host").fill("localhost"); await e("port").fill(String(vnc.port)); await e("password").fill("wrong"); assert.ok(await c.locator(".save").isDisabled());
  await c.locator(".test").click(); await says(/Not connected/); assert.equal(vnc.connections(), 0, "nothing goes out before the notice is confirmed"); assert.match((await boxes([0]))[0].detail, /^This is a real computer, not an isolated machine\./);
  await c.locator(".test").click(); await says(/password/i); assert.ok(await c.locator(".save").isDisabled());
  await e("password").fill("secret12"); await c.locator(".test").click(); await says(/connection works/); await c.locator(".seen img").waitFor(); assert.match((await c.locator(".seen small").textContent())!, /640 × 400/); await shot(settings, "computer-test");
  await until(() => vnc.open() === 0); await c.locator(".save").click(); await settings.waitForFunction(() => document.querySelector(".computer summary b")?.textContent === "Lab"); assert.ok(!readFileSync(join(data, "computers.json"), "utf8").includes("secret12"));
  await settings.waitForFunction(() => !(document.getElementById("computer-add") as HTMLElement).hidden); await shot(settings, "computers");
});
test("a job on it is marked as one on a real computer, offers no other mode, and Stop disconnects", async () => {
  await new Promise<void>((r) => models.listen(0, "127.0.0.1", r));
  await settings.evaluate(async (url) => { const w = (window as any).settings, r = { provider: "local", model: "fake" }; await w.save({ id: "local", name: "Local", style: "chat", url, models: ["fake"] }, ""); await w.role("acts", r); await w.role("checks", r); }, `http://127.0.0.1:${(models.address() as AddressInfo).port}`);
  await win.click("#machine"); await win.locator(".places button", { hasText: "Lab" }).click(); await shot(win, "computer-chosen"); assert.match((await win.locator("#models").textContent())!, /every step asks/);
  vnc.heard.length = 0; await win.fill("#what", "ab"); await win.click("#go");
  await until(() => vnc.heard.filter((h) => "key" in h).length >= 4); await win.locator("#real").waitFor(); assert.match((await win.locator("#real").textContent())!, /not isolated.*cannot tell/); assert.ok(await win.locator("#mode").isHidden()); await shot(win, "computer-job");
  await settings.waitForFunction(() => (document.querySelector(".computer .test") as HTMLButtonElement).disabled && /A job is using it/.test(document.querySelector(".computer summary small")!.textContent!));
  await win.click("#stop"); await until(() => vnc.open() === 0); await win.waitForFunction(() => /keeps running/.test(document.body.innerText)); await shot(win, "computer-stopped"); assert.ok(await win.locator("#real").isHidden());
  // A template cannot run there: saved from this job, the person has to choose where. It is never the browser by itself.
  const d = win.locator("#templates"); await win.click("#to-template"); await d.locator("#t-edit").waitFor(); assert.equal(await d.locator("#t-place").inputValue(), ""); await d.locator(".back:visible").click(); await d.locator("#t-close").click();
  const id = JSON.parse(readFileSync(join(data, "computers.json"), "utf8")).computers[0].id;
  await assert.rejects(win.evaluate((place) => (window as any).hangardive.templateSave({ name: "n", text: "t", place, acts: { provider: "local", model: "fake" }, checks: { provider: "local", model: "fake" }, want: "", columns: [] }), id), /cannot run on a connected computer/);
});
test("a job that waits does not start at another address than the one it was written for, and does not end the job before it", async () => {
  type Shown = { id: string; status: string }; type Waits = { jobs: { id: string; title: string; on: string; problem: string }[] };
  const call = <T>(name: string, ...a: unknown[]) => win.evaluate(([n, a]) => (window as any).hangardive[n as string](...(a as unknown[])), [name, a] as const) as Promise<T>, waits = async () => (await call<Waits>("queue")).jobs, job = () => call<Shown>("state");
  const write = async (what: string) => { await win.click("#machine"); await win.locator(".places button", { hasText: "Lab" }).click(); await win.fill("#what", what); await win.click("#go"); await until(async () => (await waits()).some((j) => j.title === what)); };
  const other = await fakeVnc({ width: 640, height: 400 }); try {
    await call("pauseQueue", true); await write("cd"); assert.deepEqual((await waits()).map((j) => [j.on, j.problem]), [["Lab", ""]]);
    const c = settings.locator(".computer"), e = (n: string) => c.locator(`[name=${n}]`); await boxes([0]); await c.locator("summary").click(); await e("port").fill(String(other.port)); await e("password").fill("secret12"); await c.locator(".test:enabled").click(); await says(/connection works/); await until(() => other.open() === 0); await c.locator(".save:enabled").click();
    await until(() => JSON.parse(readFileSync(join(data, "computers.json"), "utf8")).computers[0].port === other.port); const first = vnc.connections();
    // One written after the change goes first, gives its answer and stays open. The older one is then refused and leaves it alone.
    await write("ef"); await call("moveQueued", (await waits())[1].id, true); await call("pauseQueue", false); await until(async () => (await job())?.status === "running" && (await waits()).length === 1);
    const before = await job(), connections = other.connections(); assert.equal(other.open(), 1); other.heard.length = 0; await call("instruct", "answer", before.id); await until(async () => (await waits())[0]?.problem);
    assert.match((await waits())[0].problem, /The address of “Lab” was changed after you wrote this job/); assert.deepEqual([vnc.connections(), other.connections(), other.open(), other.heard.length], [first, connections, 1, 0]); const still = await job(); assert.deepEqual([still.id, still.status], [before.id, "open"]);
    await call("unqueue", (await waits())[0].id); await until(async () => !(await waits()).length); await call("stop", before.id); await until(() => other.open() === 0); await c.locator("summary").click();
  } finally { other.close(); }
});
test("it can be removed", async () => {
  await boxes([0]); const c = settings.locator(".computer"); await c.locator("summary").click(); await c.locator(".remove:enabled").click(); await until(async () => (await c.count()) === 0); assert.match((await boxes())[0].message, /Remove “Lab”/); assert.deepEqual(JSON.parse(readFileSync(join(data, "computers.json"), "utf8")).computers, []);
});
test("a Windows computer: its certificate is confirmed first, and a job on it says that the connection is encrypted", { skip: noRust }, async () => {
  const bin = folder("rdp-"); buildRdp(bin); const rdp = await fakeRdp(bin); try {
    await settings.click("#computer-add"); const c = settings.locator(".computer"), e = (n: string) => c.locator(`[name=${n}]`); assert.ok(await e("user").isHidden()); assert.ok(await e("password").isVisible());
    await e("kind").selectOption("rdp"); assert.equal(await e("port").getAttribute("placeholder"), "3389"); assert.ok(await c.getByText("Often only the first 8 characters count").isHidden()); await e("name").fill("Windows"); await e("host").fill("localhost"); await e("port").fill(String(rdp.port)); await e("user").fill("tester"); await e("password").fill("right");
    await boxes([0]); await c.locator(".test").click(); await says(/Not connected/); const asked = await boxes([0]); assert.equal(asked.length, 2); assert.match(asked[1].message, /Is this the certificate of “Windows”/); assert.ok(asked[1].detail.replace(/\n/g, "-").includes(printOf(bin))); assert.ok(!rdp.heard.some((v) => "client" in v), "nobody signed in");
    await c.locator(".test:enabled").click(); await says(/connection works/); assert.match((await c.locator(".seen small").textContent())!, /1280 × 800/); await shot(settings, "computer-windows"); await c.locator(".save:enabled").click(); await settings.waitForFunction(() => /encrypted/.test(document.querySelector(".computer summary small")?.textContent ?? "")); assert.ok(!/right|not encrypted/.test(await c.locator("summary").textContent() ?? "")); assert.ok(!readFileSync(join(data, "computers.json"), "utf8").includes('"right"'));
    await until(() => rdp.heard.some((v) => v.gone)); rdp.heard.length = 0; await win.click("#machine"); await win.locator(".places button", { hasText: "Windows" }).click(); await win.fill("#what", "ab"); await win.click("#go"); await until(() => rdp.heard.filter((v) => "unicode" in v).length >= 4);
    await win.locator("#real").waitFor(); assert.match((await win.locator("#real").textContent())!, /not isolated\. The connection is encrypted\./); await shot(win, "computer-windows-job"); await win.click("#stop"); await until(() => rdp.heard.some((v) => v.gone));
    await boxes([0]); if (!await c.locator(".remove").isVisible()) await c.locator("summary").click(); await c.locator(".remove:enabled").click(); await until(async () => (await c.count()) === 0);
  } finally { rdp.close(); }
});
