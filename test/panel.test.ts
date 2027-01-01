// The words of a question, and what the small window does with them. The page is the real one in a browser, the app behind it is played. Needs CHROMIUM.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { chromium, type Browser, type Page } from "playwright-core";

const words = createContext({ URL }); for (const f of ["src/text/en.js", "src/text/text.js", "src/app/words.js"]) runInContext(readFileSync(f, "utf8"), words);
const say = (code: string, a: object) => { words.a = a; return JSON.parse(runInContext(`JSON.stringify(${code})`, words)); };
const headline = (a: object): string => say("headline(a)", a), glance = (a: object): [string, string][] => say("glance(a.facts, a.act, a.reasons, a.has)", a), rows = (a: object): [string, string][] => say("rows(a.facts, a.act, a.has)", a);
const ask = (facts: object, act: object = { do: "click" }) => ({ id: "1", second: "", heavy: false, reasons: [], act, facts: { label: "Save", role: "button", type: "submit", secret: false, disabled: false, page: "https://shop.example/orders", query: "", href: "", submits_to: "", form: [], dialog: "", near: "", same: "", choice: "", ...facts } });
const machine = (type: string, role = "", label = "Report") => ask({ label, type, role, page: "", screen: "Report" });

let browser: Browser, page: Page;
before(async () => {
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM!, args: ["--use-mock-keychain"] }); page = await browser.newPage({ viewport: { width: 372, height: 900 } });
  await page.addInitScript(() => { (window as any).panel = { onAsk: (f: unknown) => { (window as any).show = f; }, onPicture() {}, get: async () => null, drawn: async () => {}, answer: async () => true }; });
  await page.goto(pathToFileURL(resolve("src/app/panel.html")).href);
});
after(() => browser?.close());
const allows = async (r: object) => { await page.evaluate((r) => (window as any).show({ id: "1", kind: "step", ...r }), r); return page.isVisible("#yes"); };

test("on a machine a double click, a triple click and another button are named, in the question and under Details", () => {
  for (const [type, role, says] of [["double click", "", "Double click"], ["triple click", "", "Triple click"], ["", "right mouse button", "Right click"], ["double click", "right mouse button", "Right double click"]] as const) {
    const a = machine(type, role); assert.equal(headline(a), `${says} “Report”?`); assert.equal(headline(machine(type, role, "")), `${says} the marked place?`);
    assert.equal(new Map(rows(a)).get("Click"), says.toLowerCase());
  }
  assert.equal(headline(machine("")), "Click “Report”?"); assert.equal(new Map(rows(machine(""))).has("Click"), false);
  assert.equal(headline(ask({})), "Click “Save”?"); assert.equal(new Map(rows(ask({}))).has("Click"), false);      // in the browser type and role are those of the element
});
test("a step on something without a name says so", () => {
  const no = (act: object, href = "") => { const a = ask({}) as any; return headline({ ...a, act, facts: { ...a.facts, label: "", href } }); };
  assert.equal(no({ do: "click" }, "https://a.example/x"), "Click a link without a name?"); assert.equal(no({ do: "click" }), "Click a button without a name?"); assert.equal(no({ do: "type", text: "x" }), "Type into a field without a name?");
});
test("only on a machine does typing a line break press Enter", () => {
  const type = (text: string, label = "", screen?: string) => ask({ label, screen }, { do: "type", text });
  assert.equal(headline(type("git push\n", "", "")), "Type this text and press Enter?");
  assert.equal(headline(type("git push\n", "Terminal", "Report")), "Type into “Terminal” and press Enter?");
  assert.equal(headline(type("git push", "", "")), "Type this text?");
  assert.equal(headline(type("a\nb", "Note")), "Type into “Note”?");
  for (const show of [glance, rows]) {
    assert.equal(new Map(show(type("a\nb\n", "", ""))).get("Text"), "a⏎\nb⏎\n");
    assert.equal(new Map(show(type("a\nb", "Note"))).get("Text"), "a\nb");
  }
});
test("a form that goes to the same path with other details says where it goes", () => {
  const to = (submits_to: string, query = "") => new Map(glance(ask({ submits_to, query }))).get("Sends to");
  assert.equal(to("https://shop.example/orders?action=delete"), "shop.example/orders with details in the address"); assert.equal(to("https://shop.example/orders?account=2", "?account=1"), "shop.example/orders with details in the address");
  assert.equal(to("https://shop.example/pay"), "shop.example/pay"); assert.equal(to("https://shop.example/orders"), undefined); assert.equal(to("https://shop.example/orders?account=1", "?account=1#top"), undefined);
  for (const signin of ["form", ""]) {                     // a login goes to exactly this address, so it is named also within one site
    const login = (submits_to: string) => new Map(glance(ask({ submits_to, query: "?account=2", signin, choice: "password" }, { do: "login", text: "Shop" }))).get("Sends to");
    assert.equal(login("https://shop.example/orders?account=3"), "shop.example/orders with details in the address"); assert.equal(login("https://shop.example/session"), "shop.example/session"); assert.equal(login("https://shop.example/orders?account=2"), undefined);
  }
});
test("the panel allows only what it shows: not an address with details, and no machine or program whose name is cut off", async () => {
  assert.equal(await allows({ ask: ask({}) }), true); assert.equal(await allows({ ask: ask({ submits_to: "https://shop.example/orders?action=delete" }) }), false); assert.equal(await page.isVisible("#review"), true);
  assert.equal(await allows({ ask: ask({ submits_to: "https://shop.example/orders?account=3", query: "?account=2", signin: "form" }, { do: "login", text: "Shop" }) }), false);
  const about = { ask: ask({}), machine: "Office with a rather long name", client: "A program with a rather long name, too" };
  assert.equal(await allows(about), true); assert.equal(await page.evaluate(() => { const e = document.getElementById("from")!; return e.scrollWidth <= e.clientWidth && e.scrollHeight <= e.clientHeight + 1; }), true);
  assert.equal(await allows({ ...about, client: "long name ".repeat(40) }), false);
});
test("a filled hidden field is named as such without blocking approval", async () => {
  const form = [["otp", "<hidden>"], ["empty", ""]];
  for (const act of [{ do: "click" }, { do: "login", text: "Shop" }]) {
    assert.equal(await allows({ ask: ask({ form, signin: "form" }, act) }), true);
    assert.match((await page.textContent("#facts"))!, /1 hidden secret field/);
  }
  assert.equal(await allows({ ask: ask({ form: [...form, ["code", "<hidden>"]] }) }), true);
  assert.match((await page.textContent("#facts"))!, /2 hidden secret fields/);
  await allows({ ask: ask({ form: [["empty", ""]] }) });
  assert.doesNotMatch((await page.textContent("#facts"))!, /hidden secret/);
});
test("the question about a new website names every receiver and shows the whole text, and the step itself is no part of it", async () => {
  const text = "a".repeat(1500) + " end", to = ["https://shop.example"], field = { label: "Note", type: "text", goes: "https://forms.example/in?x=1", top: "https://www.example/" };
  const one = { ...ask({ ...field, goes: "" }, { do: "type", text }), to }, two = { ...ask(field, { do: "type", text }), to: [...to, "https://forms.example"] }, shown = (a: object): Map<string, string> => new Map(say("entering(a)", a));
  assert.equal(headline(one), "Let shop.example receive this text?"); assert.equal(headline(two), "Let shop.example and forms.example receive this text?"); assert.equal(headline({ ...one, to: ["http://old.example"] }), "Let http://old.example receive this text?");
  assert.deepEqual([...shown(two)], [["Site", "shop.example, embedded in www.example"], ["Form sends to", "forms.example"], ["Text", text], ["Field", "Note"]]); assert.equal(shown(one).has("Form sends to"), false);
  assert.equal(say("consent(a)", { ...one }), "Allow Once"); assert.match(say("because(a)", one), /the step itself is checked as usual/);
  assert.equal(shown({ ...ask({ goes: "", choice: "b\u200b-1" }, { do: "choose", text: "Berlin" }), to }).get("Value"), "b‹U+200B›-1"); assert.equal(shown({ ...one, act: { do: "type", text: "a\u00adb\n c" } }).get("Text"), "a‹U+00AD›b\n c");
  const send = { ...ask({ submits_to: "https://shop.example/x", form: [["note", "cut…"], ["key", "<hidden>"]], texts: [["note", text], ["to", "Bob"]] }), to };
  assert.deepEqual([...shown(send)], [["Site", "shop.example"], ["note", text], ["to", "Bob"], ["Form", "1 hidden secret field"], ["Button", "Save"]]);
  const open = { ...ask({ label: "evil.example", href: `https://evil.example/?q=${"b".repeat(300)}` }, { do: "open", text: "" }), to: ["https://evil.example"] };
  assert.equal(headline(open), "Let evil.example receive this address?"); assert.deepEqual([...shown(open)], [["Address", (open.facts as any).href]]); assert.match(say("because(a)", open), /wrote this address itself/);
  // In the small window: a short one can be allowed once, one that does not fit only in the big window.
  assert.equal(await allows({ ask: { ...one, act: { do: "type", text: "Hello" } } }), true); assert.equal(await page.textContent("#yes"), "Allow Once"); assert.match((await page.textContent("#facts"))!, /TextHello/);
  assert.equal(await allows({ ask: { ...one, act: { do: "type", text: text.repeat(3) } } }), false);
});
test("the small window names the file and the website before a file is given, and only the big one when not all of it fits", async () => {
  // The rest of the question can carry the words for a saved login, the file's name and website never do.
  const file = (name: string, more: object = {}) => ({ ...ask({ type: "file", role: "input", label: "Invoice", page: "https://forms.<user name>.example/x" }, { do: "attach", text: name }), file: { name, size: 1500, site: "https://forms.other.example", top: "https://shop.example", ...more }, reasons: ["Uploading"] });
  assert.equal(await allows({ ask: file("invoice.pdf") }), true);
  assert.equal(await page.textContent("#question"), "Give “invoice.pdf” to forms.other.example?"); assert.equal(await page.textContent("#yes"), "Give File");
  assert.match((await page.textContent("#facts"))!, /Fileinvoice\.pdfSize2 KBWebsiteforms\.other\.example, embedded in shop\.example/);
  assert.equal(await allows({ ask: file("invoice.pdf", { to: ["https://collect.example"], also: ["terms.pdf"] }) }), true);
  assert.match((await page.textContent("#why"))!, /form can send to collect\.example, which then gets the file, too/);
  assert.match((await page.textContent("#facts"))!, /Form sends tocollect\.exampleAlso stays in the fieldterms\.pdf/);
  assert.match((await page.textContent("#why"))!, /Every hand-over asks\./);
  // Without https a website never reads like the one with it.
  assert.equal(await allows({ ask: file("invoice.pdf", { site: "http://portal.example", top: "http://shop.example", to: ["https://portal.example", "http://collect.example"] }) }), true);
  assert.equal(await page.textContent("#question"), "Give “invoice.pdf” to http://portal.example?");
  assert.match((await page.textContent("#facts"))!, /Websitehttp:\/\/portal\.example, embedded in http:\/\/shop\.example.*Form sends toportal\.example and http:\/\/collect\.example/);
  assert.match((await page.textContent("#why"))!, /can send to portal\.example and http:\/\/collect\.example/);
  assert.equal(await allows({ ask: file(`${"long name ".repeat(60)}.pdf`) }), false);
});
test("the big window: allowed for the job says what that covers, and with everything allowed it says that nothing asks about new websites", async () => {
  const win = await browser.newPage();
  try {
    await win.addInitScript(() => {
      const quiet = () => {}, w = window as any; w.replies = [];
      w.hangardive = new Proxy({ onState: (f: unknown) => { w.sendState = f; }, image: async () => ({ state: "ready" }), machines: async () => ({ machines: [], computers: [], spaces: [] }), models: async () => ({ providers: [], text: "Local.", mode: "all", newSites: true }), past: async () => [], queue: async () => ({ jobs: [], paused: false, keep: false, unclear: [] }), kept: async () => "", state: async () => null, update: async () => ({}), offer: async () => null, reply: async (...a: unknown[]) => { w.replies.push(a); return true; } } as any, { get: (t, k) => t[k] ?? quiet });
    });
    await win.goto(pathToFileURL(resolve("src/app/window.html")).href);
    await win.waitForFunction(() => document.getElementById("models")!.textContent !== ""); assert.equal(await win.textContent("#models"), "Local. Everything is allowed, text to new websites too. Saved logins may still ask.");
    const text = "x".repeat(3000) + "end", a = { ...ask({ label: "Note", goes: "" }, { do: "type", text }), to: ["https://shop.example"], repeat: true }, send = (x: object) => win.evaluate((s) => (window as any).sendState({ id: "1", title: "Pay", allowed: [], hosts: [], steps: [], why: "", answer: "", mode: "usual", status: "waiting", ...s }), x);
    await send({ ask: a }); assert.equal(await win.textContent("#question"), "Let shop.example receive this text?"); assert.ok((await win.textContent("#facts"))!.includes(text));
    assert.equal(await win.textContent("#yes"), "Allow Once"); assert.equal(await win.textContent("#counts"), "Counts for this one time only."); assert.match((await win.textContent("#repeat"))!, /Allow any text to shop\.example for the rest of the job/);
    await win.check("#for-job"); assert.equal(await win.textContent("#yes"), "Allow for This Job"); assert.match((await win.textContent("#counts"))!, /from other websites is included\. The usual questions stay/);
    await send({ ask: { ...a, id: "2", repeat: false, to: ["http://old.example"] } }); assert.equal(await win.isVisible("#repeat"), false); assert.equal(await win.textContent("#yes"), "Allow Once");
    await send({ ask: { ...ask({}), id: "3", repeat: true } }); assert.equal(await win.textContent("#yes"), "Save"); await win.check("#for-job"); assert.equal(await win.textContent("#yes"), "Save"); assert.match((await win.textContent("#counts"))!, /The same step/);
    for (const [mode, newSites, says] of [["all", true, /text to new websites too/], ["all", false, /Everything is allowed\. Saved/], ["usual", true, /^Local\.$/]] as const) { await send({ id: `${mode} ${newSites}`, status: "running", ask: null, mode, newSites }); assert.match((await win.textContent("#models"))!, says); }
  } finally { await win.close(); }
});
test("the big window: Continue counts for the pause that was on show when it was pressed", async () => {
  const win = await browser.newPage();
  try {
    await win.addInitScript(() => {
      const quiet = () => {}, w = window as any; w.resumed = [];
      w.hangardive = new Proxy({ onState: (f: unknown) => { w.sendState = f; }, image: async () => ({ state: "ready" }), machines: async () => ({ machines: [], computers: [], spaces: [] }), models: async () => ({ providers: [], text: "Local." }), past: async () => [], queue: async () => [], kept: async () => "", state: async () => null, update: async () => ({}), offer: async () => null, resume: async (...a: unknown[]) => { w.resumed.push(a); } } as any, { get: (t, k) => t[k] ?? quiet });
    });
    await win.goto(pathToFileURL(resolve("src/app/window.html")).href);
    await win.waitForFunction(() => document.getElementById("models")!.textContent !== "");
    const pause = (n: number) => win.evaluate((n) => (window as any).sendState({ id: "1", title: "Pay", allowed: [], hosts: [], steps: [], why: "", answer: "", mode: "usual", status: "paused", ask: null, notice: `Limit ${n}.`, pause: n }), n);
    const resumed = () => win.evaluate(() => (window as any).resumed.splice(0));
    await pause(1); const at = (await win.locator("#resume").boundingBox())!;
    await win.mouse.move(at.x + at.width / 2, at.y + at.height / 2); await win.mouse.down(); await pause(2); await win.mouse.up(); assert.deepEqual(await resumed(), [], "mouse");
    await win.focus("#resume"); await win.keyboard.down("Space"); await pause(3); await win.keyboard.up("Space"); assert.deepEqual(await resumed(), [], "space");
    // A key that is held down presses once: it cannot go on to the next pause by itself.
    await win.focus("#resume"); await win.keyboard.down("Enter"); await pause(4); await win.keyboard.down("Enter"); await win.keyboard.up("Enter"); assert.deepEqual(await resumed(), [["1", 3]], "enter");
    await win.click("#resume"); assert.deepEqual(await resumed(), [["1", 4]]);
  } finally { await win.close(); }
});
test("the panel: a press counts only for the question that was there when the button went down", async () => {
  await page.evaluate(() => { const w = window as any; w.answered = []; w.panel.answer = async (...a: unknown[]) => { w.answered.push(a); return true; }; });
  const show = async (id: string) => { await page.evaluate((id) => (window as any).show({ id, kind: "program", title: "A program wants to connect", text: "Allow it?" }), id); await page.waitForSelector("#yes:enabled"); };
  const answered = () => page.evaluate(() => (window as any).answered.splice(0));
  for (const [button, what] of [["#yes", "yes"], ["#no", "no"], ["#review", "open"], ["#close", "close"]]) {
    await show(`${what} A`); const at = (await page.locator(button!).boundingBox())!;
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2); await page.mouse.down(); await show(`${what} B`); await page.mouse.up();
    assert.deepEqual(await answered(), [], button);
    await page.click(button!); assert.deepEqual(await answered(), [[`${what} B`, what]], button);
  }
});
test("the big window: Allow, Refuse and Take Over count only for what was on show when they were pressed", async () => {
  const win = await browser.newPage();
  try {
    await win.addInitScript(() => {
      const quiet = () => {}, w = window as any; w.done = [];
      w.hangardive = new Proxy({ onState: (f: unknown) => { w.sendState = f; }, image: async () => ({ state: "ready" }), machines: async () => ({ machines: [], computers: [], spaces: [] }), models: async () => ({ providers: [], text: "Local." }), past: async () => [], queue: async () => [], kept: async () => "", state: async () => null, update: async () => ({}), offer: async () => null, reply: async (...a: unknown[]) => { w.done.push(a); return true; }, take: async () => { w.done.push("take"); } } as any, { get: (t, k) => t[k] ?? quiet });
    });
    await win.goto(pathToFileURL(resolve("src/app/window.html")).href);
    await win.waitForFunction(() => document.getElementById("models")!.textContent !== "");
    const send = (s: object) => win.evaluate((s) => (window as any).sendState({ title: "Pay", allowed: [], hosts: [], steps: [], why: "", answer: "", mode: "usual", ask: null, ...s }), s);
    const asks = (n: number) => send({ id: "1", status: "waiting", ask: { ...ask({}), id: `${n}` } }), runs = (id: string) => send({ id, status: "running" });
    const done = () => win.evaluate(() => (window as any).done.splice(0));
    /** Presses, lets something else come up, and lets go. */
    const across = async (button: string, then: () => Promise<unknown>, key?: string) => {
      if (key) { await win.focus(button); await win.keyboard.down(key); await then(); await win.keyboard.up(key); return done(); }
      const at = (await win.locator(button).boundingBox())!; await win.mouse.move(at.x + at.width / 2, at.y + at.height / 2); await win.mouse.down(); await then(); await win.mouse.up(); return done();
    };
    let n = 0;
    for (const [button, yes] of [["#yes", true], ["#no", false]] as const) for (const key of [undefined, "Space"]) {
      await asks(++n); assert.deepEqual(await across(button, () => asks(++n), key), [], `${button} ${key}`);
      await win.click(button); assert.deepEqual(await done(), [yes ? [`${n}`, true, false] : [`${n}`, false]]);
    }
    await runs("1"); assert.deepEqual(await across("#take", () => runs("2")), []); await win.click("#take"); assert.deepEqual(await done(), ["take"]);
  } finally { await win.close(); }
});
test("the panel names the job’s workspace and the program", async () => {
  const main = readFileSync("src/app/main.ts", "utf8");
  const waiting = main.match(/function waiting\(\)[^]*?\n}/)![0];
  const job = { state: { title: "Pay", client: "Tester", ask: ask({}) } };
  const r = runInContext(stripTypeScriptTypes(waiting) + "\nwaiting()", createContext({ job, program: null, where: () => undefined, last: null, spaceName: () => "Accounting" }));
  assert.equal(await allows(r), true);
  assert.equal(await page.textContent("#from"), "In Accounting · From Tester");
  assert.equal(await allows({ ...r, space: "Long name ".repeat(40) }), false);
});
test("a connected computer: the panel says that it is a real one, names wheel and pointer, and a paused job goes on only in the window", async () => {
  const at = (act: object, label: string) => ask({ label, page: "", screen: "Report", type: "", role: "" }, act);
  assert.equal(headline(at({ do: "scroll", text: "down 2" }, "")), "Scroll down 2 at the marked place?"); assert.equal(headline(at({ do: "move", text: "" }, "Save")), "Move the pointer to “Save”?"); assert.equal(new Map(rows(at({ do: "scroll", text: "down 2" }, ""))).get("Turns the wheel"), "down 2");
  assert.equal(await allows({ machine: "Lab", real: true, ask: at({ do: "move", text: "" }, "Save") }), true); assert.match((await page.textContent("#from"))!, /^On Lab, a real computer/);
  const paused = { kind: "paused", ask: undefined, text: "The connection was lost.", machine: "Lab" }; assert.equal(await allows(paused), true); assert.equal(await allows({ ...paused, real: true }), false); assert.equal(await page.isVisible("#review"), true);
});
test("a long job is marked as shortened and can still be allowed", async () => {
  const r = { ask: ask({}), job: "Pay the invoice" };
  assert.equal(await allows(r), true);
  const height = () => page.locator("section").evaluate((e) => e.clientHeight);
  const short = await height();
  assert.equal(await allows({ ...r, job: r.job.repeat(40) }), true);
  assert.match(await page.innerText("section"), /Job shortened/);
  assert.ok(await height() > short);
  assert.equal(await allows(r), true);
  assert.doesNotMatch(await page.innerText("section"), /Job shortened/);
  assert.equal(await height(), short);
});
test("an unclear outcome shows the last step and asks the person to check it", async () => {
  const win = await browser.newPage();
  try {
    await win.addInitScript(() => {
      (window as any).hangardive = {
        onState: (f: unknown) => { (window as any).sendState = f; },
        onScreen() {}, onMachines() {}, onImage() {}, onFar() {}, onModels() {}, onPast() {}, onUpdate() {},
        image: async () => ({ state: "ready" }), machines: async () => ({ machines: [], computers: [], spaces: [] }),
        models: async () => ({ providers: [], text: "Local.", mode: "usual" }),
        past: async () => [], state: async () => null, update: async () => ({}), offer: async () => null,
      };
    });
    await win.goto(pathToFileURL(resolve("src/app/window.html")).href);
    const show = (s: object) => win.evaluate((s) => (window as any).sendState({ id: "1", title: "Pay", allowed: [], hosts: [], steps: [], why: "", answer: "", mode: "usual", ...s }), s);
    await show({ status: "running" }); assert.equal(await win.isVisible("#unclear"), false);
    await show({ status: "unclear", why: "it is unclear whether the last step happened", unclear: "Clicked “Pay now” on shop.example" });
    assert.equal(await win.isVisible("#unclear"), true); assert.equal(await win.textContent("#unclear-step"), "Clicked “Pay now” on shop.example");
    assert.match(await win.innerText("#unclear"), /Check whether this happened[^]*before you start the job again/i);
    assert.equal(await win.textContent("#status"), "Outcome unclear"); assert.equal(await win.isVisible("#stop"), false); assert.equal(await win.isVisible("#jobs i"), true);
    await show({ id: "2", status: "failed", why: "the VM is not reachable" }); assert.equal(await win.isVisible("#unclear"), false); assert.equal(await win.isVisible("#jobs i"), false);
  } finally { await win.close(); }
});
test("the window: a refused address can be added quietly, and its button stays where it is while the list grows", async () => {
  const win = await browser.newPage();
  try {
    await win.addInitScript(() => {
      const quiet = () => {}, w = window as any; w.added = []; w.say = "";
      w.hangardive = new Proxy({ onState: (f: unknown) => { w.sendState = f; }, image: async () => ({ state: "ready" }), machines: async () => ({ machines: [], computers: [], spaces: [] }), models: async () => ({ providers: [], text: "Local.", mode: "usual" }), past: async () => [], queue: async () => ({ jobs: [], paused: false, keep: false, unclear: [] }), kept: async () => "", state: async () => null, update: async () => ({}), offer: async () => null,
        addRefused: async (...a: unknown[]) => { w.added.push(a); w.meanwhile?.(); return w.say; } } as any, { get: (t, k) => t[k] ?? quiet });
    });
    await win.goto(pathToFileURL(resolve("src/app/window.html")).href);
    const send = (x: object) => win.evaluate((s) => (window as any).sendState({ id: "1", title: "Pay", status: "running", allowed: [], steps: [], ...s }), x), rows = () => win.locator("#sites li").evaluateAll((all) => all.map((l) => [l.firstChild!.textContent, !!l.querySelector("button:not([hidden])"), l.querySelector("small")?.textContent ?? ""]));
    const hosts = ["shop.example", "login.example:443 (blocked)", "192.168.1.1:80 (blocked)"], offers = [{ what: "login.example:443", added: false }];
    await send({ hosts, offers }); assert.equal(await win.textContent("#sites summary"), "1 site contacted, 2 refused"); assert.equal(await win.isVisible("#sites li"), false, "folded up"); await win.click("#sites summary");
    assert.deepEqual(await rows(), [["shop.example", false, ""], ["login.example:443 (blocked)", true, ""], ["192.168.1.1:80 (blocked)", false, ""]]);
    const b = win.getByRole("button", { name: "Add login.example:443 to this workspace…" }); assert.equal(await b.textContent(), "Add to this workspace…"); assert.equal(await b.evaluate((e) => e.classList.contains("go")), false);
    // The list grows while the button is held down.
    await b.hover(); await win.mouse.down(); await send({ hosts: [...hosts, "cdn.example"], offers, unlisted: { refused: true } }); await win.mouse.up(); assert.deepEqual(await win.evaluate(() => (window as any).added), [["1", "login.example:443"]]);
    assert.deepEqual((await rows()).map((r) => r[0]), [...hosts, "cdn.example", "and more that were refused"]);
    await win.evaluate(() => { (window as any).say = "login.example could not be found just now. Nothing was added."; }); await b.click(); await win.getByText("could not be found just now").waitFor(); assert.equal(await b.isEnabled(), true);
    // Entered in the settings while the name is still being looked up: a late failure does not deny it.
    await win.evaluate((s) => { (window as any).meanwhile = () => (window as any).sendState(s); }, { id: "1", title: "Pay", status: "running", allowed: [], steps: [], hosts, offers: [{ what: "login.example:443", added: true }] }); await b.click(); await win.waitForTimeout(100); assert.equal((await rows())[1][2], "Added, counts from the next job on"); await send({ hosts, offers });
    // The new state comes before the answer, as in the app, and what it says stays.
    await win.evaluate((s) => { const w = window as any; w.say = ""; w.meanwhile = () => w.sendState(s); }, { id: "1", title: "Pay", status: "running", allowed: [], steps: [], hosts, offers: [{ what: "login.example:443", added: true }] }); await b.click(); await win.waitForTimeout(100); assert.deepEqual((await rows())[1], ["login.example:443 (blocked)", false, "Added, counts from the next job on"]);
    await send({ hosts, offers }); assert.deepEqual((await rows())[1], ["login.example:443 (blocked)", true, ""], "taken out again in the settings"); await send({ hosts, offers: [] }); assert.equal(await b.count(), 0);
    await send({ id: "2", hosts: ["login.example:443 (blocked)"] }); assert.deepEqual(await rows(), [["login.example:443 (blocked)", false, ""]]);
    await send({ id: "3", machine: { name: "Linux" }, hosts: ["db.example:1433", "10.1.1.1:80 (blocked)"], offers: [] }); assert.equal(await win.textContent("#sites summary"), "1 contacted, 1 refused"); assert.equal(await win.locator("#sites button").count(), 0);
  } finally { await win.close(); }
});
test("the window follows the running job’s mode even when the job stays the same", async () => {
  const win = await browser.newPage();
  try {
    await win.addInitScript(() => {
      (window as any).hangardive = {
        onState: (f: unknown) => { (window as any).sendState = f; },
        onScreen() {}, onMachines() {}, onImage() {}, onFar() {}, onModels() {}, onPast() {}, onUpdate() {},
        image: async () => ({ state: "ready" }), machines: async () => ({ machines: [], computers: [], spaces: [] }),
        models: async () => ({ providers: [], text: "Local.", mode: "all" }),
        past: async () => [], state: async () => null, update: async () => ({}), offer: async () => null,
      };
    });
    await win.goto(pathToFileURL(resolve("src/app/window.html")).href);
    const show = async (mode: string, id = "1", machine?: { id: string; name: string }) => {
      await win.evaluate((s) => (window as any).sendState({ title: "Pay", status: "running", allowed: [], hosts: [], steps: [], ...s }), { id, mode, machine });
      return await win.textContent("#models");
    };
    assert.match((await show("all"))!, /Everything is allowed.*saved logins/i);
    assert.match((await show("ask"))!, /asks about every step/);
    assert.equal(await show("usual"), "Local.");
    assert.match((await show("all"))!, /Everything is allowed.*saved logins/i);
    assert.equal(await show("all", "2", { id: "m", name: "Linux" }), "Local. Everything is allowed.");      // a machine has no saved logins
  } finally { await win.close(); }
});
test("what else a click sets off is named, at a glance and under Details", () => {
  const a = ask({ label: "View invoice", also: [["button", "Pay now"], ["link", "Orders"]] });
  assert.equal(new Map(glance(a)).get("Also presses"), "Pay now, Orders"); assert.equal(new Map(rows(a)).get("Also presses"), "Pay now\nOrders"); assert.equal(new Map(glance(ask({}))).has("Also presses"), false);
  const to = { ...a, to: ["https://forms.example"] }; assert.equal(new Map(say("entering(a)", to) as [string, string][]).get("Also presses"), "Pay now\nOrders");      // also where the question is who gets a text
});
