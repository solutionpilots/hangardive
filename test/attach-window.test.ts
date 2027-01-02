// The + beside the field, the files in it, dropping, and the question before a website gets a file. The real page, the app behind it is played.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import { chromium, type Browser, type Page } from "playwright-core";

let browser: Browser;
before(async () => { browser = await chromium.launch({ executablePath: process.env.CHROMIUM!, args: ["--use-mock-keychain"] }); });
after(() => browser.close());

async function open(): Promise<Page> {
  const win = await browser.newPage();
  await win.addInitScript(() => {
    const quiet = () => {}, w = window as any; w.said = []; w.next = 0; w.unqueued = []; w.names = {};
    w.texts = { language: () => "en", phrase: () => null, onLanguage: (f: unknown) => { w.speak = f; } };
    // The app lists a file at once and says later what became of it.
    const some = (names: string[]) => ({ files: names.map((name) => { const id = `f${++w.next}`; w.names[id] = name; return { id, name }; }), no: [] as string[] });
    w.hangardive = new Proxy({
      onState: (f: unknown) => { w.sendState = f; }, onQueue: (f: unknown) => { w.sendQueue = f; }, onMachines: (f: unknown) => { w.sendMachines = f; },
      image: async () => ({ state: "ready" }), machines: async () => ({ machines: [{ id: "m", name: "Linux", ready: true, mode: "usual" }], computers: [{ id: "c", name: "Office PC", local: true, mode: "ask" }], spaces: [], working: "" }),
      models: async () => ({ providers: [], text: "Local.", mode: "usual", agreed: "yes" }), past: async () => [], queue: async () => ({ jobs: [], paused: false, keep: false, unclear: [] }), kept: async () => "", state: async () => null, update: async () => ({}), offer: async () => null,
      attachPick: async (held: string[]) => { w.said.push(["pick", held]); return some(["invoice.pdf"]); },
      attachDrop: async (files: File[], held: string[]) => { w.said.push(["drop", files.map((f) => f.name), held]); return some(files.map((f) => f.name)); },
      attachCopied: async (id: string) => (w.names[id] === "Folder" ? { no: "“Folder” is a folder or a package." } : { file: { id, name: w.names[id], size: 1500 } }),
      attachRemove: async (id: string) => { w.said.push(["remove", id]); }, job: async (...a: unknown[]) => { w.said.push(["job", a[0], a[2], a[3]]); return false; },
      unqueue: async (...a: unknown[]) => { w.unqueued.push(a); return { what: "waiting words", on: "", place: "", files: [{ id: "q1", name: "waiting.pdf", size: 3 }] }; },
    } as any, { get: (t, k) => t[k] ?? quiet });
  });
  await win.goto(pathToFileURL(resolve("src/app/window.html")).href);
  await win.waitForFunction(() => document.getElementById("models")!.textContent !== "");
  return win;
}
const said = (win: Page) => win.evaluate(() => (window as any).said.splice(0));
const chips = (win: Page) => win.locator("#held li span").allTextContents();
/** A drag of files over the element, as far as a page can play one: what the handlers say to it. */
const drag = (win: Page, to: string, names: string[]) => win.evaluate(([to, names]) => {
  const data = new DataTransfer(); for (const n of names as string[]) data.items.add(new File(["x"], n));
  const at = document.querySelector(to as string)!, over = new DragEvent("dragover", { dataTransfer: data, bubbles: true, cancelable: true }), drop = new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true });
  at.dispatchEvent(over); at.dispatchEvent(drop);
  return { over: over.defaultPrevented, drop: drop.defaultPrevented };
}, [to, names] as const);

test("the + stands beside the recording button, shows the files and the limits before Start, and sends them with the job", async () => {
  const win = await open();
  try {
    assert.equal(await win.evaluate(() => [...document.getElementById("attach")!.parentElement!.children].map((e) => e.id).join(" ")), "machine acts checks finish stop attach mic-cancel mic go");
    await win.evaluate(() => { document.getElementById("mic")!.hidden = false; });
    const [plus, mic] = [await win.locator("#attach").boundingBox(), await win.locator("#mic").boundingBox()];
    assert.ok(mic!.x - (plus!.x + plus!.width) >= 0 && mic!.x - (plus!.x + plus!.width) < 12, "side by side");
    await win.click("#attach"); await win.waitForSelector("#held li");
    assert.deepEqual(await said(win), [["pick", []]]);
    assert.deepEqual(await chips(win), ["invoice.pdf"]); assert.equal(await win.textContent("#held li small"), "2 KB");
    assert.match((await win.textContent("#held-note"))!, /Up to 10 files, 100 MB together.*model providers get their names.*only after your yes/);
    await win.click("#held li button"); assert.deepEqual(await said(win), [["remove", "f1"]]); assert.equal(await win.isVisible("#held"), false);
    await win.click("#attach"); await win.waitForSelector("#held li"); await said(win);
    await win.fill("#what", "Upload it"); await win.click("#go"); await win.waitForFunction(() => !document.querySelector("#held li"));
    assert.deepEqual(await said(win), [["job", "Upload it", "", ["f2"]]]);
  } finally { await win.close(); }
});

test("another language while a job is written: the words and the files stay", async () => {
  const win = await open();
  try {
    await win.click("#attach"); await win.waitForSelector("#held li"); await win.fill("#what", "Upload the invoice");
    await win.evaluate(() => (window as any).speak("de"));
    assert.equal(await win.inputValue("#what"), "Upload the invoice"); assert.deepEqual(await chips(win), ["invoice.pdf"]);
    assert.match((await win.textContent("#held-note"))!, /^Bis zu 10 Dateien, zusammen 100 MB\./); assert.match((await win.getAttribute("#go", "title") ?? await win.textContent("#go"))!, /Starten/);
    await win.evaluate(() => (window as any).speak("en")); assert.match((await win.textContent("#held-note"))!, /^Up to 10 files/); assert.equal(await win.inputValue("#what"), "Upload the invoice");
  } finally { await win.close(); }
});

test("files dropped on the field are attached, dropped anywhere else they open nothing", async () => {
  const win = await open();
  try {
    assert.deepEqual(await drag(win, "#what", ["a.csv", "Folder"]), { over: true, drop: true }); await win.waitForFunction(() => document.querySelector("#models")!.textContent!.includes("Folder"));
    assert.deepEqual(await said(win), [["drop", ["a.csv", "Folder"], []]]); assert.deepEqual(await chips(win), ["a.csv"], "the one that was refused is not listed any more");
    assert.match((await win.textContent("#models"))!, /folder or a package/);
    for (const to of ["#thread", "body", "#jobs-title"]) assert.deepEqual(await drag(win, to, ["b.csv"]), { over: true, drop: true }, to);       // the browser would else open the file
    assert.deepEqual(await said(win), []);
  } finally { await win.close(); }
});

test("on a machine, over VNC and while a job runs the + says why, and takes nothing", async () => {
  const win = await open();
  try {
    await win.click("#attach"); await win.waitForSelector("#held li"); await said(win);
    for (const [place, why] of [["Linux", /No files on a machine yet: there the app cannot tell which website/], ["Office PC", /connected over VNC/]] as const) {
      await win.click("#machine"); await win.click(`[role=menuitemradio]:has-text("${place}")`);
      assert.equal(await win.getAttribute("#attach", "aria-disabled"), "true"); assert.match((await win.getAttribute("#attach", "title"))!, why);
      await win.click("#attach", { force: true }); assert.match((await win.textContent("#models"))!, why);      // it can be pressed, to say why
      await drag(win, "#what", ["a.csv"]); assert.deepEqual(await said(win), []);
      assert.match((await win.textContent("#held-note"))!, why, "what is in the field already is not forgotten, and it says so");
    }
    await win.click("#machine"); await win.click('[role=menuitemradio]:has-text("Browser")');
    assert.equal(await win.getAttribute("#attach", "aria-disabled"), "false");
    const running = (id: string) => win.evaluate((id) => (window as any).sendState({ id, title: "Pay", status: "running", allowed: [], hosts: [], steps: [], why: "", answer: "", mode: "usual", ask: null, attached: [{ id: "x", name: "given.pdf", size: 3 }] }), id);
    await running("1"); assert.equal(await win.textContent("#attached"), "", "a job that comes forward does not take the files out of sight"); assert.equal(await win.isVisible("#held"), true);
    await win.click("#held li button"); await said(win); await running("2");
    assert.equal(await win.textContent("#attached"), "Attached: given.pdf (3 B)"); assert.equal(await win.isVisible("#held"), false);
    await win.click("#attach", { force: true }); assert.match((await win.textContent("#models"))!, /only when a job starts/); assert.deepEqual(await said(win), []);
  } finally { await win.close(); }
});

test("a waiting job that is changed brings its files back into the field, one that is removed does not", async () => {
  const win = await open();
  try {
    const queue = () => win.evaluate(() => (window as any).sendQueue({ jobs: [{ id: "next 1", title: "waiting words", on: "", problem: "", files: 1 }], paused: false, keep: false, unclear: [] }));
    await queue(); assert.match((await win.textContent("#next"))!, /With 1 file/);
    await win.click("#next .remove"); assert.deepEqual(await win.evaluate(() => (window as any).unqueued.splice(0)), [["next 1"]]);
    await win.click("#next [role=listitem] > button:first-child"); await win.waitForSelector("#held li");
    assert.deepEqual(await win.evaluate(() => (window as any).unqueued.splice(0)), [["next 1", true]]);
    assert.deepEqual(await chips(win), ["waiting.pdf"]); assert.equal(await win.inputValue("#what"), "waiting words");
  } finally { await win.close(); }
});

test("the question before a website gets a file names the file and the website of the frame that receives it", async () => {
  const win = await open();
  try {
    const facts = { label: "Invoice", role: "input", type: "file", secret: false, disabled: false, page: "https://forms.<user name>.example/x", top: "https://<user name>.example/upload", query: "", href: "", submits_to: "", form: [], dialog: "", near: "", same: "", choice: "" };
    const a = { id: "1", act: { do: "attach", text: "invoice.pdf" }, file: { name: "invoice.pdf", size: 262155, site: "https://forms.other.example", top: "https://portal.example", to: ["https://collect.example"] }, facts, second: "", reasons: ["Uploading"], heavy: false, repeat: false };
    await win.evaluate((a) => (window as any).sendState({ id: "1", title: "Pay", status: "waiting", allowed: [], hosts: [], steps: [], why: "", answer: "", mode: "all", ask: a }), a);
    assert.equal(await win.textContent("#question"), "Give “invoice.pdf” to forms.other.example?"); assert.equal(await win.textContent("#yes"), "Give File");
    const shown = (await win.textContent("#facts"))!; assert.match(shown, /invoice\.pdf/); assert.match(shown, /262 KB/); assert.match(shown, /forms\.other\.example, embedded in portal\.example/);
    assert.equal(await win.textContent("#reasons"), "The website can read the whole file at once. Its form can send to collect.example, which then gets the file, too."); assert.match(shown, /Form sends tocollect\.example/);
    assert.equal(await win.isVisible("#repeat"), false); assert.equal(await win.textContent("#counts"), "Counts for this one time only.");
    // Without https a website never reads like the one with it, also in the details.
    const bare = { ...a, id: "2", file: { name: "invoice.pdf", size: 3, site: "http://portal.example", to: ["https://portal.example"] }, facts: { ...facts, page: "http://portal.example/upload", top: "", origin: "http://portal.example", submits_to: "https://portal.example/take" } };
    await win.evaluate((a) => (window as any).sendState({ id: "1", title: "Pay", status: "waiting", allowed: [], hosts: [], steps: [], why: "", answer: "", mode: "all", ask: a }), bare);
    assert.equal(await win.textContent("#question"), "Give “invoice.pdf” to http://portal.example?");
    assert.match((await win.textContent("#facts"))!, /Websitehttp:\/\/portal\.example.*Form sends toportal\.example/);
    assert.match((await win.textContent("#all"))!, /Websitehttp:\/\/portal\.exampleAddresshttp:\/\/portal\.example\/upload.*Form sends tohttps:\/\/portal\.example\/take/);
  } finally { await win.close(); }
});

test("a file that is being copied is listed with a ×: Start waits for it, and × ends the waiting", async () => {
  const win = await open();
  try {
    // The app copies until the test says that a file is done.
    await win.evaluate(() => { const w = window as any; w.done = {};
      w.hangardive = new Proxy(w.hangardive, { get: (t, k) => (k !== "attachCopied" ? t[k] : (id: string) => new Promise((r) => (w.done[id] = () => r({ file: { id, name: w.names[id], size: 1500 } })))) }); });
    const done = async (id: string) => { await win.waitForFunction((id) => (window as any).done[id], id); await win.evaluate((id) => (window as any).done[id](), id); };
    const sizes = () => win.locator("#held li small").allTextContents();
    await win.fill("#what", "Upload it"); await drag(win, "#what", ["a.csv"]); await win.waitForSelector("#held li");
    assert.deepEqual([await chips(win), await sizes()], [["a.csv"], ["Copying…"]]);
    await win.press("#what", "Enter");
    assert.match((await win.textContent("#models"))!, /still being copied/); assert.equal(await win.inputValue("#what"), "Upload it");
    await drag(win, "#what", ["b.csv"]); await done("f2"); await win.waitForFunction(() => document.querySelectorAll("#held li small")[1]?.textContent === "2 KB");
    assert.deepEqual(await said(win), [["drop", ["a.csv"], []], ["drop", ["b.csv"], ["f1"]]], "no job yet");
    await win.evaluate(() => (window as any).sendQueue({ jobs: [{ id: "next 1", title: "waiting words", on: "", problem: "", files: 1 }], paused: false, keep: false, unclear: [] }));
    await win.click("#next [role=listitem] > button:first-child"); assert.deepEqual(await win.evaluate(() => (window as any).unqueued), [], "a waiting job does not take over the field meanwhile");
    await win.click('#held button[aria-label="Remove a.csv"]'); assert.deepEqual(await said(win), [["remove", "f1"]]); assert.deepEqual(await chips(win), ["b.csv"]);
    await done("f1"); assert.deepEqual(await chips(win), ["b.csv"], "what arrives late does not come back");
    await win.press("#what", "Enter"); await win.waitForFunction(() => !document.querySelector("#held li"));
    assert.deepEqual(await said(win), [["job", "Upload it", "", ["f2"]]]);
  } finally { await win.close(); }
});

test("while a job starts or a waiting job is opened, the field takes no files and gives none up", async () => {
  const win = await open();
  try {
    await win.evaluate(() => { const w = window as any; w.jobs = [];
      const held: Record<string, unknown> = { job: (...a: unknown[]) => new Promise((r, no) => { w.jobs.push(a[3]); w.started = () => r(true); w.failed = () => no(new Error("The browser is not set up.")); }), unqueue: () => new Promise((r) => (w.opened = () => r({ what: "waiting words", on: "", place: "", files: [{ id: "q1", name: "waiting.pdf", size: 3 }] }))) };
      w.hangardive = new Proxy(w.hangardive, { get: (t, k) => held[k as string] ?? t[k] }); });
    const nothing = async (why: RegExp) => { await drag(win, "#what", ["late.csv"]); assert.match((await win.textContent("#models"))!, why); await win.click("#attach", { force: true }); assert.deepEqual(await said(win), []); };
    await win.fill("#what", "Upload it"); await win.click("#attach"); await win.waitForSelector("#held li"); await said(win);
    await win.press("#what", "Enter"); await win.waitForFunction(() => (window as any).started);
    await nothing(/The job is starting/); assert.deepEqual(await chips(win), ["invoice.pdf"]);
    // The job has its files by now: × takes none, so a start that fails finds the field as the app holds it.
    const remove = win.locator("#held li button"); assert.equal(await remove.isDisabled(), true);
    await remove.click({ force: true }); assert.deepEqual([await said(win), await chips(win)], [[], ["invoice.pdf"]]);
    await win.evaluate(() => (window as any).failed()); await win.waitForFunction(() => !document.querySelector<HTMLButtonElement>("#held li button")!.disabled);
    assert.match((await win.textContent("#models"))!, /not set up/); assert.deepEqual(await chips(win), ["invoice.pdf"]);
    await win.press("#what", "Enter"); await win.waitForFunction(() => (window as any).jobs.length === 2);
    assert.deepEqual(await win.evaluate(() => (window as any).jobs), [["f1"], ["f1"]], "the next start has the file, too");
    await win.evaluate(() => (window as any).started()); await win.waitForFunction(() => !document.querySelector("#held li"));
    await win.evaluate(() => (window as any).sendQueue({ jobs: [{ id: "next 1", title: "waiting words", on: "", problem: "", files: 1 }], paused: false, keep: false, unclear: [] }));
    await win.click("#next [role=listitem] > button:first-child"); await win.waitForFunction(() => (window as any).opened);
    await nothing(/waiting job is being opened/);
    await win.evaluate(() => (window as any).opened()); await win.waitForSelector("#held li");
    assert.deepEqual(await chips(win), ["waiting.pdf"]);
    await drag(win, "#what", ["more.csv"]); await win.waitForFunction(() => document.querySelectorAll("#held li").length === 2);
  } finally { await win.close(); }
});
