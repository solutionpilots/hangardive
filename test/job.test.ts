// The job without a VM: a guest played by this file, over a pipe in memory.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { duplexPair, type Duplex } from "node:stream";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { test } from "node:test";
import { together } from "../src/core/work.ts";
import { Job, type Extra, type Judge, type Opinion, type Planner, type Status } from "../src/core/job.ts";
import { counted, judgeWith, planWith, type Ask } from "../src/core/engine.ts";
import type { Priced } from "../src/core/work.ts";
import { ModelError, type Patience } from "../src/core/models.ts";

const facts = { label: "Pay", role: "button", type: "", secret: false, disabled: false, page: "p", query: "", href: "", submits_to: "", form: [], dialog: "", near: "", same: "", choice: "" };
function setup(answers: Record<string, object> = {}, planner?: Planner, parkMs?: number, second?: Judge, linger = 0, extra: Extra = {}) {
  const [host, guest] = duplexPair() as [Duplex, Duplex];
  const seen: string[] = [], inputs: any[] = [], acts: any[] = []; let key: Buffer, run = "", ended = 0, gone = () => {};
  guest.on("error", () => {}); host.on("error", () => {});
  createInterface({ input: guest }).on("line", (l) => {
    const m = JSON.parse(l);
    if (!run) { key = Buffer.from(m.key, "hex"); run = m.run; return; }
    const b = JSON.parse(m.body); seen.push(b.do); if (b.do === "input") inputs.push(...b.events); if (b.do === "prepare") acts.push(b.act);
    const plain: Record<string, object> = { view: { title: "", page: "p", doc: "d", text: String(seen.length), elements: [{ id: 1, label: "Pay" }] }, screen: { jpeg: "AAAA", point: [0.5, 0.5] }, prepare: { nonce: "n", facts }, commit: {} };
    if ((answers[b.do] as any)?.silent) return;
    const body = JSON.stringify({ ok: true, ...plain[b.do], ...answers[b.do] });
    const say = () => guest.write(JSON.stringify({ run, seq: m.seq, body, mac: createHmac("sha256", key).update(`guest|${run}|${m.seq}|${body}`).digest("hex") }) + "\n");
    const ms = (answers[b.do] as any)?.ms; if (ms) setTimeout(say, ms); else say();
  });
  const vm = { line: host, gone: new Promise<void>((r) => (gone = r)), end: () => { ended++; host.destroy(); gone(); } };
  const job = new Job("test", () => vm, planner ?? (async (_, last) => (last ? null : { id: 1 })), 5, parkMs, second ?? null, false, { linger, ...extra });
  const until = async (s: Status) => { while (job.state.status !== s) await once(job, "state"); };
  return { job, seen, acts, inputs, until, host, answers, ended: () => ended };
}

test("an approved click is done once and the VM ends", async () => {
  const t = setup(); await t.until("waiting");
  assert.equal(t.job.state.ask!.facts.label, "Pay");
  assert.equal(t.job.reply(t.job.state.ask!.id, true, true), true);
  await t.job.finished;
  assert.equal(t.job.state.status, "done"); assert.ok(t.ended() >= 1);
  assert.equal(t.seen.filter((x) => x === "commit").length, 1);
});
test("a long instruction is rejected in full, and one at the limit stays whole", async () => {
  const t = setup(); await t.until("waiting");
  const ask = t.job.state.ask, text = "a".repeat(3990) + "Do not pay";
  const rejected = t.job.instruct(text + "!"), same = t.job.state.ask === ask;
  const accepted = t.job.instruct(text);
  t.job.stop(); await t.job.finished;
  assert.equal(rejected, false); assert.ok(same); assert.equal(accepted, true); assert.deepEqual(t.job.state.added, [text]);
});
function withHistory(linger = 0) {
  const log: string[] = [];
  const plan = planWith({ provider: { id: "p", name: "P", style: "chat", url: "https://a.example", models: ["m"] }, model: "m", key: "" }, "test", log,
    async () => log.length ? { step: "done", id: 0, text: "", note: "done" } : { step: "click", id: 1, text: "", note: "" });
  const t = setup({ view: { elements: [{ id: 1, label: "Pay", role: "button", type: "", href: "" }] }, commit: { ms: 50 } }, plan, undefined, undefined, linger);
  return { ...t, log };
}
for (const how of ["pause", "takeover", "instruction", "mode", "stop"]) test(`while keeping sign-ins, ${how} drops the planned second click`, async () => {
  let release = () => {}, saving = 0;
  const kept = { load: async () => "", save: async () => { if (!saving++) await new Promise<void>((r) => { release = r; }); } };
  const log: string[] = [];
  const plan = planWith({ provider: { id: "p", name: "P", style: "chat", url: "https://a.example", models: ["m"] }, model: "m", key: "" }, "test", log,
    async () => log.length ? { step: "done", id: 0, text: "", note: "done" } : { step: "click", id: 1, text: "", note: "", more: [{ step: "click", id: 1, text: "" }] });
  const t = setup({ view: { elements: [{ id: 1, label: "Pay", role: "button", type: "", href: "" }] }, cookies: { cookies: [] } }, plan, undefined, undefined, 0, { mode: "all", kept });
  t.job.on("state", (s) => { if (s.steps.length && !saving) Object.assign(t.job, { saved: 0 }); });
  while (!saving) await new Promise((r) => setTimeout(r, 2));
  if (how === "pause") t.job.pause("wait");
  if (how === "takeover") t.job.take();
  if (how === "instruction") t.job.instruct("Do not click again.");
  if (how === "mode") t.job.setMode("ask");
  if (how === "stop") t.job.stop();
  release();
  await new Promise((r) => setTimeout(r, 30));
  const status = t.job.state.status;
  if (how === "pause") t.job.resume();
  if (how === "takeover") t.job.give();
  if (t.job.state.ask) t.job.stop();
  await t.job.finished;
  assert.equal(t.seen.filter((s) => s === "commit").length, 1);
  assert.equal(t.seen.filter((s) => s === "prepare").length, 2);
  if (how === "pause" || how === "takeover") assert.equal(status, how === "pause" ? "paused" : "takeover");
  if (how !== "stop") assert.equal(t.job.state.answer, "done");
});
test("a new instruction during a click keeps the result in the planner's history", async () => {
  const t = withHistory(), { log } = t;
  await Promise.race([t.until("waiting"), t.job.finished]); assert.equal(t.job.state.status, "waiting", t.job.state.why);
  t.job.reply(t.job.state.ask!.id, true, true);
  while (!t.seen.includes("commit")) await new Promise((r) => setTimeout(r, 2));
  t.job.instruct("Now check the receipt."); await t.job.finished;
  assert.match(log[0], /Click on "Pay".*Done.*new instruction/); assert.doesNotMatch(log[0], /took over/);
});
test("an instruction during a takeover keeps the takeover in the history", async () => {
  const t = withHistory(60000); await t.until("waiting"); t.job.reply(t.job.state.ask!.id, true, true);
  await t.until("open"); t.job.take(); t.job.instruct("Now check the receipt."); t.job.give();
  await t.until("open"); t.job.stop(); await t.job.finished;
  assert.match(t.log.at(-1)!, /Done.*took over and handed back/);
});
for (const how of ["takeover", "instruction", "mode"]) test(`a question withdrawn by ${how} is not a refusal`, async () => {
  const t = withHistory(); await t.until("waiting");
  if (how === "takeover") { t.job.take(); t.job.give(); }
  if (how === "instruction") t.job.instruct("Check the receipt.");
  if (how === "mode") t.job.setMode("ask");
  await t.job.finished;
  assert.ok(!t.seen.includes("commit")); assert.match(t.log[0], /the question was withdrawn/); assert.doesNotMatch(t.log[0], /refused/);
});
test("pictures keep coming while the person decides, but none between the last look and the click", async () => {
  const t = setup(); await t.until("waiting");
  await once(t.job, "screen"); const [s] = await once(t.job, "screen");
  assert.deepEqual(s, { jpeg: "AAAA", point: [0.5, 0.5] });
  t.job.reply(t.job.state.ask!.id, true, true); await t.job.finished;
  const c = t.seen.indexOf("commit"); assert.equal(t.seen[c - 1], "prepare");
});
test("a refusal ends without a click", async () => {
  const t = setup(); await t.until("waiting");
  t.job.reply(t.job.state.ask!.id, false); await t.job.finished;
  assert.ok(!t.seen.includes("commit")); assert.equal(t.job.state.status, "stopped"); assert.match(t.job.state.why, /refused/);
});
test("an answer to another question, or a second answer, does not count", async () => {
  const t = setup(); await t.until("waiting"); const id = t.job.state.ask!.id;
  assert.equal(t.job.reply("old", true), false);
  assert.equal(t.job.reply(id, false), true); assert.equal(t.job.reply(id, true), false);
  await t.job.finished; assert.ok(!t.seen.includes("commit"));
});
test("stop while a question is open: no click, VM gone, no late approval", async () => {
  const t = setup(); await t.until("waiting"); const id = t.job.state.ask!.id;
  t.job.stop(); assert.equal(t.job.reply(id, true), false);
  await t.job.finished; assert.equal(t.job.state.status, "stopped"); assert.ok(!t.seen.includes("commit"));
});
test("stop during the start works at once", async () => {
  const t = setup({ view: { elements: [] } }); t.job.stop(); await t.job.finished;
  assert.equal(t.job.state.status, "stopped");
});
test("a click with an unclear result ends the job and says so", async () => {
  const t = setup({ commit: { ok: false, unsure: true, why: "x" } }, async () => ({ id: 1 })); await t.until("waiting");
  t.job.reply(t.job.state.ask!.id, true, true); await t.job.finished;
  assert.equal(t.job.state.status, "unclear"); assert.match(t.job.state.why, /unclear/); assert.equal(t.job.state.unclear, "Clicked “Pay”");
  assert.equal(t.seen.filter((x) => x === "commit").length, 1);
});
test("stop while the click is on its way says that the result is unclear", async () => {
  const t = setup({ commit: { silent: true } }); await t.until("waiting");
  t.job.reply(t.job.state.ask!.id, true, true);
  while (!t.seen.includes("commit")) await new Promise((r) => setTimeout(r, 5));
  t.job.stop(); await t.job.finished;
  assert.equal(t.job.state.status, "unclear"); assert.match(t.job.state.why, /unclear/); assert.equal(t.job.state.unclear, "Clicked “Pay”");
});
const move = (n: number) => ({ t: "move", x: n, y: 0, button: -1, buttons: 0, clicks: 0, mods: 0 }) as const;
test("taking over closes the question, blocks the agent, and only then lets input through", async () => {
  const t = setup(); await t.until("waiting"); const id = t.job.state.ask!.id;
  t.job.input([move(1)]); t.job.take();
  assert.equal(t.job.state.status, "takeover"); assert.equal(t.job.reply(id, true), false);
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(!t.seen.includes("input")); const asked = t.seen.filter((x) => x === "prepare").length;
  t.job.input([move(0.1), move(0.2)]); await new Promise((r) => setTimeout(r, 50));
  assert.equal(t.seen.filter((x) => x === "input").length, 1); assert.equal(t.seen.filter((x) => x === "prepare").length, asked);
  t.job.give(); t.job.input([move(1)]);
  await t.job.finished;                                    // this planner is done after one result
  assert.equal(t.seen.filter((x) => x === "input").length, 1); assert.ok(!t.seen.includes("commit"));
});
test("after handing back the agent looks again and asks a new question", async () => {
  const t = setup({}, async (_, last) => (last?.result === "done" ? null : { id: 1 })); await t.until("waiting"); const id = t.job.state.ask!.id;
  t.job.take(); t.job.give(); await t.until("waiting");
  assert.notEqual(t.job.state.ask!.id, id); assert.equal(t.job.reply(id, true), false);
  t.job.reply(t.job.state.ask!.id, true, true); await t.job.finished; assert.equal(t.job.state.status, "done");
});
test("give and take again at once: the agent stays quiet", async () => {
  const t = setup(); await t.until("waiting"); t.job.take(); t.job.give(); await t.until("running"); t.job.take();
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(t.job.state.status, "takeover"); assert.equal(t.job.state.ask, null);
  t.job.stop(); await t.job.finished;
});
test("what the person did before handing back arrives first, and a held mouse button is released", async () => {
  const t = setup(); await t.until("waiting"); t.job.take();
  t.job.input([{ ...move(0.3), t: "down", button: 0, buttons: 1, clicks: 1 }]); t.job.input([{ ...move(0.4), buttons: 1 }]);
  t.job.give(); t.job.input([move(0.9)]);
  assert.equal(t.job.state.status, "takeover"); await t.until("running");
  assert.deepEqual(t.inputs.map((e) => [e.t, e.x]), [["down", 0.3], ["move", 0.4], ["up", 0.4]]);
  const views = t.seen.lastIndexOf("input"); await t.job.finished; assert.ok(t.seen.indexOf("view", views) > views);
});
for (const how of ["take", "pause", "pause and resume"]) test(`${how} after the approval, before the click has left: no click, and a new question`, async () => {
  const t = setup({ prepare: { nonce: "n", facts, ms: 60 } }, async (_, last) => (last?.result === "done" ? null : { id: 1 }));
  await t.until("waiting"); const id = t.job.state.ask!.id, before = t.seen.filter((x) => x === "prepare").length;
  t.job.reply(id, true, true);
  while (t.seen.filter((x) => x === "prepare").length === before) await new Promise((r) => setTimeout(r, 2));
  if (how === "take") t.job.take(); else t.job.pause("x");
  if (how === "pause and resume") t.job.resume(); else { await t.until(how === "take" ? "takeover" : "paused"); assert.ok(!t.seen.includes("commit")); if (how === "take") t.job.give(); else t.job.resume(); }
  await t.until("waiting"); assert.notEqual(t.job.state.ask!.id, id); assert.ok(!t.seen.includes("commit"));
  t.job.stop(); await t.job.finished;
});
test("taking over once the click has left waits for its result", async () => {
  const t = setup({ commit: { ms: 60 } }); await t.until("waiting"); t.job.reply(t.job.state.ask!.id, true, true);
  while (!t.seen.includes("commit")) await new Promise((r) => setTimeout(r, 2));
  t.job.take(); assert.equal(t.job.state.status, "running"); await t.until("takeover");
  t.job.give(); await t.job.finished; assert.equal(t.job.state.status, "done"); assert.equal(t.seen.filter((x) => x === "commit").length, 1);
});
test("a click that never works ends in a call for help, not in an endless loop", async () => {
  const t = setup({ prepare: { facts: {} } }, async () => ({ id: 1 })); await t.until("waiting");
  assert.match(t.job.state.help, /five times/); assert.equal(t.seen.filter((x) => x === "prepare").length, 5);
  t.job.stop(); await t.job.finished; assert.equal(t.job.state.status, "stopped");
});
test("the agent can ask for help, and goes on after the person handed back", async () => {
  const t = setup({}, async (_, last) => (last ? null : { help: "Please solve the captcha" })); await t.until("waiting");
  assert.equal(t.job.state.help, "Please solve the captcha"); assert.equal(t.job.state.ask, null);
  t.job.take(); assert.equal(t.job.state.help, ""); t.job.give(); await t.job.finished; assert.equal(t.job.state.status, "done");
});
const pageNow = (doc: string, text = "") => ({ title: "", page: `https://a.example/${doc}`, doc, text, elements: [{ id: 1, label: "Pay" }] });
test("mouse and wheel from the person: what came in meanwhile goes out as one, and clicks and keys keep their place", () => {
  const move = (x: number) => ({ t: "move", x, y: 0, button: -1, buttons: 0, clicks: 0, mods: 0 }) as const, wheel = (dy: number, mods = 0, x = 0.5) => ({ t: "wheel", x, y: 0, dx: 1, dy, mods }) as const, down = { t: "down", x: 0, y: 0, button: 0, buttons: 1, clicks: 1, mods: 0 } as const;
  assert.deepEqual(together([move(1), move(2), down, move(3), wheel(5), wheel(6), wheel(7, 2), move(4)]), [move(2), down, move(3), { ...wheel(6), dx: 2, dy: 11 }, wheel(7, 2), move(4)]);
  // Another direction or another place is another thing: the first list goes down, the second one up.
  const two = [wheel(120), wheel(-120), wheel(-120, 0, 0.9)]; assert.deepEqual(together(two), two);
});
/** A list of `all` entries: `have` of them are on the page, five more come with each move, and the window shows four. */
function listOf(all: number, have: number, part = false) {
  let top = 0, n = have, done = 0, said: object = {}; const calls: number[] = [], answers: Record<string, object> = {};
  const v = () => ({ title: "", page: "p", doc: "d", text: Array.from({ length: n }, (_, i) => `Entry ${i}`).join(" "), elements: [{ id: 1, label: "Pay" }] });
  Object.defineProperty(answers, "view", { get: v, enumerable: true });
  Object.defineProperty(answers, "scroll", { get: () => { const now = t.seen.filter((x) => x === "scroll").length; if (now === done) return said; done = now; return (said = move()); }, enumerable: true });
  const move = () => { if (top + 4 >= n) return { ok: false, why: "there is nothing more in this direction" }; top += 4; if (top + 8 >= n) n = Math.min(all, n + 5); return {}; };
  const t = setup(answers, async (_, last) => { calls.push(n); return last?.result === "changed" ? null : { scroll: "down", ...(part ? { part } : {}) }; });
  return { t, calls, n: () => n };
}
test("scrolling through a list asks the model only when something new shows up, and misses nothing", async () => {
  const whole = listOf(40, 40); await whole.t.job.finished; assert.equal(whole.calls.length, 2); assert.equal(whole.t.job.state.status, "done"); assert.equal(whole.t.job.state.steps.filter((s) => /Scrolled/.test(s.text)).length, 1);
  const grows = listOf(40, 20); await grows.t.job.finished; assert.equal(grows.n(), 40); assert.deepEqual(grows.calls, [20, 25, 30, 35, 40, 40]);
  // A model that gets only a part of the text looks at every view.
  const part = listOf(40, 40, true); await part.t.job.finished; assert.ok(part.calls.length >= 9);
});
test("while scrolling, a new choice in a list and a cut embedded page go to the model at once, and the end of the list that was meant ends it", async () => {
  const go = async (change: (n: number) => object, id?: number, scroll = "down") => { let n = 0, asked = 0; const answers: Record<string, object> = { scroll: {} }; Object.defineProperty(answers, "view", { get: () => ({ title: "", page: "p", doc: "d", text: "same", elements: [], ...change(n = t?.seen.filter((x) => x === "scroll").length ?? 0) }), enumerable: true }); let t: ReturnType<typeof setup> | undefined; t = setup(answers, async () => (asked++ ? null : { scroll: scroll as "down", ...(id ? { id } : {}) })); await t.job.finished; return t.seen.filter((x) => x === "scroll").length; };
  assert.equal(await go((n) => ({ elements: [{ id: 1, label: "Country", options: n ? ["A", "B"] : ["A"] }] })), 1);
  assert.equal(await go(() => ({ frames: [{ page: "f", text: "x".repeat(1500) }] })), 1);
  assert.equal(await go((n) => ({ elements: [{ id: 1, label: "Row", more: n < 3 }] }), 1), 3);
  assert.equal(await go(() => ({ elements: [{ id: 1, label: "Row", more: true }] }), 1, "up"), 1);
});
test("a page between two others: the agent waits, sees the next one and asks nobody", async () => {
  const answers: Record<string, object> = { view: pageNow("callback", "Connecting to Sign in") }, saw: string[] = []; let asked = false;
  const t = setup(answers, async (v) => { saw.push(v.doc); if (v.doc === "home") return null; setTimeout(() => { answers.view = pageNow("home"); }, 40); return { wait: true }; });
  t.job.on("state", (s) => { asked ||= s.status === "waiting" || !!s.help; });
  await t.job.finished; assert.equal(t.job.state.status, "done"); assert.deepEqual(saw, ["callback", "home"]); assert.equal(asked, false);
});
test("a page that never gets ready: after some waiting the person is asked, and only then", async () => {
  let n = 0; const t = setup({ view: pageNow("callback") }, async () => { n++; return { wait: true }; });
  await t.until("waiting"); assert.match(t.job.state.help, /does not get ready/); assert.equal(n, 9); t.job.stop(); await t.job.finished;
});
test("waiting ends at once when the person takes over", async () => {
  const t = setup({ view: pageNow("callback") }, async (_, last) => (last?.takeover ? null : { wait: true })); await t.until("running"); await new Promise((r) => setTimeout(r, 30));
  t.job.take(); await t.until("takeover"); t.job.give(); await t.job.finished; assert.equal(t.job.state.status, "done");
});
test("a call for help goes away when another page opens by itself, but not because a text changed, and not without end", async () => {
  const answers: Record<string, object> = { view: pageNow("callback", "Connecting") }; let last: any, n = 0;
  const t = setup(answers, async (v, l) => { last = l; n++; return v.doc === "home" ? null : { help: "The sign-in is stuck" }; });
  await t.until("waiting"); answers.view = pageNow("callback", "Still connecting"); await new Promise((r) => setTimeout(r, 120)); assert.equal(t.job.state.help, "The sign-in is stuck"); assert.equal(n, 1);
  answers.view = pageNow("home"); await t.job.finished; assert.equal(t.job.state.status, "done"); assert.equal(t.job.state.help, ""); assert.match(last.why, /changed by itself/);
  // Also after the person chose other questions meanwhile.
  const again: Record<string, object> = { view: pageNow("callback", "Connecting") }, c = setup(again, async (v) => (v.doc === "home" ? null : { help: "Stuck" })); await c.until("waiting"); c.job.setMode("ask"); again.view = pageNow("home"); await c.job.finished; assert.equal(c.job.state.status, "done");
  // A page that opens anew all the time does not call the model for ever.
  let d = 0, calls = 0; const always: Record<string, object> = {}; Object.defineProperty(always, "view", { get: () => pageNow(`p${d++}`), enumerable: true });
  const b = setup(always, async () => { calls++; return { help: "x" }; }); while (calls < 6) await new Promise((r) => setTimeout(r, 5)); await new Promise((r) => setTimeout(r, 200)); assert.equal(calls, 6); assert.equal(b.job.state.status, "waiting"); b.job.stop(); await b.job.finished;
});
const signsIn = { title: "Shop", page: "https://shop.example/account", doc: "d", text: "", elements: [{ id: 1, label: "E-mail", role: "input", type: "email" }, { id: 2, label: "Password", role: "input", type: "password", secret: true }] };
test("a login can be saved at the sign-in form the agent needs it for, and the agent goes on", async () => {
  const saved: any[] = [], asked: any[] = [], add = { may: () => true, save: async (site: string, x: object, still: () => boolean) => { assert.equal(still(), true); saved.push([site, x]); return "n"; } };
  const t = setup({ view: signsIn }, async (_, last) => { asked.push(last?.why); return asked.length > 1 ? null : { help: "A login is needed." }; }, undefined, undefined, 0, { add });
  await t.until("waiting"); assert.equal(t.job.state.login, "https://shop.example"); const x = { user: "u", password: "p", code: "" };
  await assert.rejects(t.job.addLogin("https://evil.example", x), /Nothing was saved/); assert.equal(saved.length, 0);
  await t.job.addLogin("https://shop.example", x); assert.deepEqual(saved, [["https://shop.example", x]]); await t.job.finished;
  assert.match(asked[1], /just saved a login/); assert.ok(!JSON.stringify(t.job.state).includes('"p"')); await assert.rejects(t.job.addLogin("https://shop.example", x), /Nothing was saved/);
  // The store refuses: the question stays.
  const b = setup({ view: signsIn }, async () => ({ help: "x" }), undefined, undefined, 0, { add: { may: () => true, save: async (): Promise<string> => { throw new Error("no"); } } }); await b.until("waiting"); await assert.rejects(b.job.addLogin("https://shop.example", x), /no/); assert.equal(b.job.state.help, "x"); b.job.stop(); await b.job.finished;
});
test("a login that was just entered goes in once without a question, only on that page and with nothing in between", async () => {
  const login = { id: "n", name: "shop", sites: ["https://shop.example"], source: "keychain" as const, ref: "n", has: ["user" as const, "password" as const] }, field = { ...facts, label: "E-mail", role: "input", type: "email", page: signsIn.page, submits_to: "https://shop.example/in", choice: "user", signin: "f1", alone: true };
  const run = async (o: { extra?: Extra; view?: object; facts?: object; between?: (j: Job) => void } = {}) => {
    const answers: Record<string, object> = { view: signsIn, prepare: { nonce: "n", facts: { ...field, ...o.facts } } }; let on = false, n = 0;
    const add = { may: () => true, save: async () => { on = true; return "n"; } };
    const t = setup(answers, async () => { if (!n++) return { help: "x" }; if (n === 2 && o.between) { o.between(t.job); } return n > (o.between ? 3 : 2) ? { help: "end" } : { id: 1, act: { do: "login", text: "shop" } }; }, undefined, undefined, 0, { add, logins: () => (on ? [login] : []), read: async () => "secret", ...o.extra });
    while (!t.job.state.login) await once(t.job, "state");
    await t.job.addLogin("https://shop.example", { user: "u", password: "p", code: "" }); if (o.view) answers.view = { ...signsIn, ...o.view };
    while (!t.job.state.ask && t.job.state.help !== "end") await once(t.job, "state");
    const asked = !!t.job.state.ask; t.job.stop(); await t.job.finished; return asked;
  };
  assert.equal(await run(), false); assert.equal(await run({ extra: { mode: "all" } }), false);
  assert.equal(await run({ view: { doc: "other" } }), true); assert.equal(await run({ facts: { signin: undefined } }), true); assert.equal(await run({ facts: { alone: false } }), true); assert.equal(await run({ facts: { page: "https://shop.example/else" } }), true); assert.equal(await run({ facts: { query: "?account=B" } }), true); assert.equal(await run({ facts: { top: "https://shop.example/account" } }), true); assert.equal(await run({ extra: { mode: "ask" } }), true); assert.equal(await run({ extra: { client: "Tester", mode: "all" } }), true); assert.equal(await run({ between: (j) => j.instruct("Something else") }), true);
});
test("a login that was just entered goes in although it is not released for use without a question", async () => {
  const login = { id: "n", name: "shop", sites: ["https://shop.example"], source: "keychain" as const, ref: "n", has: ["user" as const, "password" as const] }, field = { ...facts, label: "E-mail", role: "input", type: "email", page: signsIn.page, submits_to: "https://shop.example/in", choice: "user", signin: "f1", alone: true };
  let on = false, n = 0; const reads: string[] = [], after: any[] = [], add = { may: () => true, save: async () => { on = true; return "n"; } };
  const t = setup({ view: signsIn, prepare: { nonce: "n", facts: field } }, async (_, last) => { if (n++ === 2) after.push(last); return n === 2 ? { id: 1, act: { do: "login", text: "shop" } } : { help: n === 1 ? "x" : "end" }; }, undefined, undefined, 0, { add, logins: () => (on ? [login] : []), read: async (_, part) => { reads.push(part); return "secret"; }, release: async () => false, released: () => false });
  while (!t.job.state.login) await once(t.job, "state");
  await t.job.addLogin("https://shop.example", { user: "u", password: "p", code: "" }); while (t.job.state.help !== "end" && !t.job.state.ask) await once(t.job, "state");
  const { ask } = t.job.state; t.job.stop(); await t.job.finished; assert.equal(ask, null); assert.deepEqual(reads, ["user"]); assert.equal(after[0].result, "done", after[0].why);
});
test("nothing is saved when the page is another one by the time the person presses the button", async () => {
  const answers: Record<string, object> = { view: signsIn }, saved: string[] = [], t = setup(answers, async () => ({ help: "x" }), undefined, undefined, 0, { add: { may: () => true, save: async (s) => { saved.push(s); return "n"; } } });
  await t.until("waiting"); answers.view = { ...signsIn, doc: "other", page: "https://evil.example/login" }; await assert.rejects(t.job.addLogin("https://shop.example", { user: "u", password: "p", code: "" }), /Nothing was saved/); assert.deepEqual(saved, []); t.job.stop(); await t.job.finished;
});
test("saving a login is offered only where somebody can sign in and none is known", async () => {
  const add = { may: (s: string) => s !== "https://known.example", save: async () => "n" }, [mail, pass] = signsIn.elements, text = (label: string) => ({ ...mail, label, type: "text" });
  for (const [view, site] of [[{ elements: [mail] }, "https://shop.example"], [{ elements: [pass], page: "https://shop.example/x" }, "https://shop.example"], [{ page: "https://known.example/login" }, ""], [{ page: "http://shop.example/login" }, ""], [{ page: "https://shop.example/", elements: [text("Search")] }, ""],
    [{ page: "https://shop.example/", elements: signsIn.elements.map((e) => ({ ...e, frame: "https://other.example/login" })) }, ""], [{ page: "about:blank" }, ""], [{ elements: signsIn.elements.map((e) => ({ ...e, disabled: true })) }, ""]] as const) {
    const t = setup({ view: { ...signsIn, ...view } }, async () => ({ help: "x" }), undefined, undefined, 0, { add }); await t.until("waiting"); assert.equal(t.job.state.login, site, JSON.stringify(view)); t.job.stop(); await t.job.finished;
  }
});
test("stop works while the person is in control and while the agent waits for help", async () => {
  const a = setup(); await a.until("waiting"); a.job.take(); a.job.stop(); await a.job.finished; assert.equal(a.job.state.status, "stopped");
  const b = setup({}, async () => ({ help: "x" })); await b.until("waiting"); b.job.stop(); await b.job.finished; assert.equal(b.job.state.status, "stopped");
});
test("a heavy step needs the person's presence, refusing does not", async () => {
  const t = setup(); await t.until("waiting"); const a = t.job.state.ask!;
  assert.equal(a.heavy, true); assert.deepEqual(a.reasons, ["Paying"]);
  assert.equal(t.job.reply(a.id, true), false); assert.equal(t.job.state.status, "waiting");
  assert.equal(t.job.reply(a.id, false), true); await t.job.finished; assert.ok(!t.seen.includes("commit"));
});
test("input that did not arrive keeps the person in control until they hand back again", async () => {
  const t = setup({ input: { ok: false, why: "x" } }); await t.until("waiting"); t.job.take();
  t.job.input([move(0.1)]); await new Promise((r) => setTimeout(r, 20)); t.job.input([move(0.2)]); t.job.give(); await new Promise((r) => setTimeout(r, 60));
  assert.equal(t.job.state.status, "takeover"); assert.match(t.job.state.notice, /did not reach/);
  t.job.give(); await t.job.finished; assert.equal(t.job.state.status, "done");
});
test("too much input at once is not dropped silently", async () => {
  const t = setup(); await t.until("waiting"); t.job.take();
  t.job.input(Array(2001).fill(move(0.1))); assert.match(t.job.state.notice, /did not reach/);
  t.job.stop(); await t.job.finished;
});
test("paste types the clipboard only while the person is in control, and asks before a line break", async () => {
  const t = setup(), got: any[] = [], notice = () => t.job.state.notice, asked: string[] = [], how = (x: "keep" | "join" | null) => async () => { asked.push(String(x)); return x; };
  (t.job as any).pass = async (e: unknown[]) => { got.push(...e); }; const typed = () => got.splice(0).filter((e) => e.down).map((e) => (e.key === "Enter" ? `<${e.mods}>` : e.text)).join(""), quiet = () => new Promise((r) => setTimeout(r, 20));
  await t.until("waiting"); await t.job.paste("no", how("keep")); await quiet(); assert.equal(typed(), "");
  t.job.take(); await t.job.paste("Grüße 😀\tx\u0007\r\n", how("keep")); await quiet(); assert.equal(typed(), "Grüße 😀 x"); assert.deepEqual(asked, []);
  await t.job.paste("a\r\n  b\n", how("keep")); await quiet(); assert.equal(typed(), "a<8>  b"); await t.job.paste("a\n\n b", how("join")); await quiet(); assert.equal(typed(), "a b");
  await t.job.paste("a\nb", how(null)); await quiet(); assert.equal(typed(), ""); assert.equal(asked.length, 3);
  await t.job.paste("\n", how("keep")); assert.match(notice(), /no text/); await t.job.paste("x".repeat(4001), how("keep")); assert.match(notice(), /too long/);
  // A long one goes in whole, and what is typed right after it comes behind it.
  const long = t.job.paste("x".repeat(4000), how("keep")); t.job.input([{ t: "key", down: true, key: "y", code: "", vk: 0, text: "y", repeat: false, mods: 0 }]); await long; await quiet(); assert.equal(typed(), `${"x".repeat(4000)}y`); assert.equal(notice(), "");
  // Only one at a time, and a flood of keys after it is still refused.
  await t.job.paste("😀".repeat(4000), how("keep")); await t.job.paste("again", how("keep")); assert.match(notice(), /still being typed/);
  while ((t.job as any).pasting) await quiet(); await quiet(); assert.equal(typed(), "😀".repeat(4000)); t.job.input(Array(2001).fill(move(0.1))); assert.match(notice(), /did not reach/); t.job.give(); await quiet(); got.length = 0;
  // Given back while the question about the lines is open: nothing arrives.
  await t.job.paste("a\nb", async () => { t.job.give(); return "keep"; }); await quiet(); assert.equal(typed(), ""); t.job.stop(); await t.job.finished;
});
const again: Planner = async (_, last) => (last?.result === "done" ? null : { id: 1 });
test("pause: the question goes away, nothing happens, no input; continue asks anew", async () => {
  const t = setup({}, again); await t.until("waiting"); const id = t.job.state.ask!.id;
  t.job.pause("locked"); assert.equal(t.job.state.status, "paused"); assert.equal(t.job.state.notice, "locked");
  assert.equal(t.job.reply(id, true, true), false); t.job.input([move(0.1)]); t.job.give();
  await new Promise((r) => setTimeout(r, 50)); assert.equal(t.job.state.status, "paused"); assert.ok(!t.seen.includes("input"));
  t.job.resume(); await t.until("waiting"); assert.notEqual(t.job.state.ask!.id, id);
  t.job.reply(t.job.state.ask!.id, true, true); await t.job.finished; assert.equal(t.job.state.status, "done");
});
test("a pause during the start or while handing back takes effect right after", async () => {
  const a = setup({}, again); a.job.pause("x"); await a.until("paused"); assert.ok(!a.seen.includes("prepare")); a.job.stop(); await a.job.finished;
  const b = setup({}, again); await b.until("waiting"); b.job.take(); b.job.give(); b.job.pause("x"); await b.until("paused"); assert.equal(b.job.state.ask, null); b.job.stop(); await b.job.finished;
  const c = setup({}, again); c.job.pause("x"); c.job.resume(); await c.until("waiting"); c.job.stop(); await c.job.finished;
});
test("a pause does not take control away from the person; from a pause they can take over", async () => {
  const t = setup({}, again); await t.until("waiting"); t.job.take(); t.job.pause("x"); assert.equal(t.job.state.status, "takeover");
  t.job.give(); await t.until("waiting"); t.job.pause("x"); t.job.take(); assert.equal(t.job.state.status, "takeover");
  t.job.give(); await t.until("waiting"); t.job.stop(); await t.job.finished;
});
test("a question or a call for help nobody answers pauses the job", async () => {
  const a = setup({}, again, 40); await a.until("waiting"); await a.until("paused"); assert.match(a.job.state.notice, /Nobody answered/); a.job.stop(); await a.job.finished;
  const b = setup({}, async () => ({ help: "x" }), 40); await b.until("waiting"); await b.until("paused"); b.job.stop(); await b.job.finished;
});
test("facts in the wrong shape never become a question", async () => {
  const t = setup({ prepare: { facts: { ...facts, submits_to: {} } } }); await t.job.finished;
  assert.equal(t.job.state.status, "done"); assert.ok(!t.seen.includes("commit"));
});
const upload = { ...facts, label: "Upload" };
const until3 = (): Planner => { let n = 0; return async (_, last) => (last?.result === "done" && ++n === 3 ? null : { id: 1 }); };
test("approved for the job: the same action runs without asking, and it ends with the job", async () => {
  const t = setup({ prepare: { nonce: "n", facts: upload } }, until3()); let asks = 0, id = "";
  t.job.on("state", (s) => { if (s.ask && s.ask.id !== id) { id = s.ask.id; asks++; } });
  await t.until("waiting"); assert.equal(t.job.reply(t.job.state.ask!.id, true, false, true), true); assert.deepEqual(t.job.state.allowed, ["Upload"]);
  await t.job.finished; assert.equal(asks, 1); assert.equal(t.seen.filter((x) => x === "commit").length, 3); assert.deepEqual(t.job.state.allowed, []);
});
test("a single approval does not cover the next click", async () => {
  const t = setup({ prepare: { nonce: "n", facts: upload } }, until3()); await t.until("waiting"); const id = t.job.state.ask!.id;
  t.job.reply(id, true); await t.until("running"); await t.until("waiting"); assert.notEqual(t.job.state.ask!.id, id); t.job.stop(); await t.job.finished;
});
test("a heavy step can not be approved for the job, also not after Touch ID", async () => {
  const t = setup(); await t.until("waiting"); const id = t.job.state.ask!.id;
  assert.equal(t.job.reply(id, true, true, true), false); assert.equal(t.job.state.status, "waiting"); assert.deepEqual(t.job.state.allowed, []); t.job.stop(); await t.job.finished;
});
test("taking an approval back brings the question back, also right before the click", async () => {
  const t = setup({ prepare: { nonce: "n", facts: upload, ms: 40 } }, until3()); await t.until("waiting"); const id = t.job.state.ask!.id;
  t.job.reply(id, true, false, true); await new Promise((r) => setTimeout(r, 10)); t.job.forget();
  await t.until("waiting"); assert.notEqual(t.job.state.ask!.id, id); assert.ok(!t.seen.includes("commit")); t.job.stop(); await t.job.finished;
});
test("after 50 clicks an approval for the job is asked for again", async () => {
  const t = setup({ prepare: { nonce: "n", facts: upload } }, async () => ({ id: 1 })); await t.until("waiting");
  t.job.reply(t.job.state.ask!.id, true, false, true); await t.until("running"); await t.until("waiting");
  assert.equal(t.seen.filter((x) => x === "commit").length, 50); t.job.stop(); await t.job.finished;
});
const show = { ...facts, label: "Show details" };
const thinks = (o: Partial<Opinion>): Judge => async () => ({ level: "harmless", covered: true, why: "w", ...o });
const run = (f: object, j: Judge, p: Planner = until3()) => setup({ prepare: { nonce: "n", facts: f } }, p, undefined, j);
test("level 1: harmless and part of the job runs without a question", async () => {
  const t = run(show, thinks({})); let asked = false; t.job.on("state", (s) => { asked ||= !!s.ask; });
  await t.job.finished; assert.equal(asked, false); assert.equal(t.seen.filter((x) => x === "commit").length, 3);
});
test("a harmless click that only shows something on the same website runs, even if the job may not need it", async () => {
  for (const f of [{ ...show, label: "14" }, { ...show, page: "https://a.example/", href: "https://a.example/inbox" }]) { const t = run(f, thinks({ covered: false })); let asked = false; t.job.on("state", (s) => { asked ||= !!s.ask; }); await t.job.finished; assert.equal(asked, false); }
});
test("the second model can only add questions: a rule still asks, not covered asks, severe needs presence", async () => {
  for (const [f, o, heavy] of [[upload, {}, false], [facts, {}, true], [{ ...show, page: "https://a.example/", href: "https://b.example/?q=1" }, { covered: false }, false], [{ ...show, submits_to: "https://a.example/x" }, { covered: false }, false], [{ ...show, page: "https://ads.example/", top: "https://a.example/" }, { covered: false }, false], [{ ...show, page: "about:srcdoc", top: "about:srcdoc", href: "mailto:x@y.example" }, { covered: false }, false], [show, { level: "important", covered: false }, false], [show, { level: "important" }, false], [show, { level: "severe" }, true]] as const) {
    const t = run(f, thinks(o)); await t.until("waiting"); const a = t.job.state.ask!;
    assert.equal(a.second, "w"); assert.equal(a.heavy, heavy, JSON.stringify([f, o])); if (heavy) assert.equal(a.repeat, false); t.job.stop(); await t.job.finished; assert.ok(!t.seen.includes("commit"));
  }
});
test("approved for the job, but the second model finds one that does not fit: asks", async () => {
  let n = 0; const t = run(upload, async () => ({ level: n < 2 ? "important" : "harmless", covered: ++n !== 3, why: "wrong recipient" })); await t.until("waiting");
  t.job.reply(t.job.state.ask!.id, true, false, true); await t.until("running"); await t.until("waiting");
  assert.equal(t.job.state.ask!.second, "wrong recipient"); assert.equal(t.seen.filter((x) => x === "commit").length, 2); t.job.stop(); await t.job.finished;
});
test("after 50 harmless clicks in a row it asks once", async () => {
  const t = run(show, thinks({}), async () => ({ id: 1 })); await t.until("waiting");
  assert.equal(t.seen.filter((x) => x === "commit").length, 50); assert.match(t.job.state.ask!.reasons.join(), /in a row/); t.job.stop(); await t.job.finished;
});
test("Stop, a takeover and a pause do not wait for a model; its late answer counts for nothing", async () => {
  const never = () => new Promise<never>(() => {});
  const a = run(show, never); while (!a.seen.includes("prepare")) await new Promise((r) => setTimeout(r, 2)); a.job.stop(); await a.job.finished; assert.equal(a.job.state.status, "stopped");
  let signal: AbortSignal | undefined; const b = run(show, thinks({}), (_, __, s) => { signal = s; return never(); }); while (!signal) await new Promise((r) => setTimeout(r, 2)); b.job.stop(); await b.job.finished; assert.equal(signal.aborted, true);
  let answer: (o: Opinion) => void = () => {}, asked = 0; const c = run(show, () => { asked++; return new Promise((r) => (answer = r)); });
  while (!asked) await new Promise((r) => setTimeout(r, 2)); c.job.take(); assert.equal(c.job.state.status, "takeover"); c.job.give(); answer({ level: "harmless", covered: true, why: "" });
  while (asked < 2) await new Promise((r) => setTimeout(r, 2)); assert.ok(!c.seen.includes("commit")); c.job.stop(); await c.job.finished;
});
test("a VM that dies while a question is open ends the job", async () => {
  const t = setup(); await t.until("waiting"); t.host.destroy();
  await Promise.race([t.job.finished, new Promise((_, no) => setTimeout(() => no(new Error("still open")), 2000))]);
  assert.equal(t.job.state.status, "failed"); assert.equal(t.job.state.ask, null);
});

test("typing asks with its text, runs once, and the text cannot change after the approval", async () => {
  const act = { do: "type", text: "Hello" } as any; const t = setup({}, async (_, last) => (last ? null : { id: 1, act })); await t.until("waiting");
  assert.deepEqual(t.job.state.ask!.act, { do: "type", text: "Hello" }); act.text = "other"; assert.deepEqual(t.job.state.ask!.act, { do: "type", text: "Hello" });
  t.job.reply(t.job.state.ask!.id, true); await t.job.finished; assert.equal(t.job.state.status, "done");
  assert.deepEqual(t.acts, [{ do: "type", text: "Hello" }, { do: "type", text: "Hello" }]);
});
test("harmless typing that fits the job runs without a question, scrolling never asks, and endless scrolling asks for help", async () => {
  let n = 0; const t = setup({}, async () => (n++ ? { scroll: "down" } : { id: 1, act: { do: "type", text: "x" } }), undefined, async (_, __, act) => ({ level: "harmless", covered: act.do === "type", why: "" }));
  await t.until("waiting"); assert.match(t.job.state.help, /scrolled 30 times/); assert.equal(t.seen.filter((x) => x === "commit").length, 1); assert.equal(t.seen.filter((x) => x === "scroll").length, 30);
  t.job.stop(); await t.job.finished;
});

test("an address whose opening is unclear ends the job, it is neither repeated nor called done", async () => {
  const t = setup({ open: { ok: false, unsure: true, why: "x" } }, async (_, last) => (last ? null : { id: 0, act: { do: "open", text: "https://a.example/x" } })); await t.until("waiting");
  assert.equal(t.job.state.ask!.facts.page, "p"); t.job.reply(t.job.state.ask!.id, true); await t.job.finished;
  assert.equal(t.job.state.status, "unclear"); assert.match(t.job.state.why, /unclear/); assert.equal(t.job.state.unclear, "Opened a.example/x"); assert.equal(t.seen.filter((x) => x === "open").length, 1);
});
test("a page that did not open: the job goes on, but the agent hears that the website may have got the request", async () => {
  const heard: any[] = []; const t = setup({ open: { ok: false, why: "the page did not open: net::ERR_ABORTED" } }, async (_, last) => { heard.push(last); return last ? { done: "ok" } : { id: 0, act: { do: "open", text: "https://a.example/x" } }; }); await t.until("waiting");
  t.job.reply(t.job.state.ask!.id, true); await t.job.finished; assert.equal(t.job.state.status, "done"); assert.deepEqual(heard[1], { result: "changed", why: "the page did not open: net::ERR_ABORTED", unsure: true });
});
test("an address that is on its way when the job is stopped is unclear, too", async () => {
  const t = setup({ open: { silent: true } }, async (_, last) => (last ? null : { id: 0, act: { do: "open", text: "https://a.example/x" } })); await t.until("waiting"); t.job.reply(t.job.state.ask!.id, true);
  while (!t.seen.includes("open")) await new Promise((r) => setTimeout(r, 5));
  t.job.stop(); await t.job.finished; assert.equal(t.job.state.status, "unclear"); assert.equal(t.job.state.unclear, "Opened a.example/x");
});
test("an approved step that was still in line when the job was stopped has not happened: it is stopped, not unclear", async () => {
  // A picture is on its way, and the address waits behind it.
  const answers: Record<string, object> = {}, t = setup(answers, async (_, last) => (last ? null : { id: 0, act: { do: "open", text: "https://a.example/x" } })); await t.until("waiting");
  answers.screen = { silent: true }; const n = t.seen.length; while (t.seen.length <= n) await new Promise((r) => setTimeout(r, 2)); const before = t.seen.length;
  t.job.reply(t.job.state.ask!.id, true); await new Promise((r) => setTimeout(r, 20)); t.job.stop(); await t.job.finished;
  assert.equal(t.seen.length, before); assert.ok(!t.seen.includes("open")); assert.equal(t.job.state.status, "stopped"); assert.equal(t.job.state.unclear, undefined);
});
test("an answer stays after the job", async () => {
  const t = setup({}, async () => ({ done: "1903" })); await t.job.finished; assert.equal(t.job.state.status, "done"); assert.equal(t.job.state.answer, "1903");
});
test("an approved address counts for the job only from the same page", async () => {
  let n = 0; const here = { page: "p", query: "?id=1" }, t = setup({ open: {}, view: here }, async () => { if (++n === 2) here.query = "?id=2"; return n <= 3 ? { id: 0, act: { do: "open", text: "https://a.example/x" } } : null; }); await t.until("waiting");
  const first = t.job.state.ask!.id; t.job.reply(first, true, false, true); await t.until("running"); await t.until("waiting");
  assert.equal(n, 3); assert.equal(t.seen.filter((x) => x === "open").length, 2); assert.equal(t.job.state.ask!.facts.query, "?id=2");      // the second ran by itself, the third asks
  t.job.stop(); await t.job.finished;
});

test("the planner sees a page only when it has loaded, but a page that never finishes does not stop the job", async () => {
  const v: any = { loading: true }; let saw: any = null; const t = setup({ view: v }, async (x) => { saw = x.loading; return null; });
  setTimeout(() => { assert.equal(saw, null); v.loading = false; }, 400); await t.job.finished; assert.equal(saw, false);
  const u = setup({ view: { loading: true } }, async (x) => { saw = x.loading; return null; }); (u.job as any).settleMs = 300; await u.job.finished; assert.equal(saw, true); assert.equal(u.job.state.status, "done");
  const w = setup({ view: { loading: true } }); await w.until("running"); w.job.stop(); await w.job.finished; assert.equal(w.job.state.status, "stopped");
});

test("a pause while a page loads: the agent does not look again", async () => {
  const t = setup({ view: { loading: true } }); await t.until("running"); await new Promise((r) => setTimeout(r, 200)); t.job.pause("x"); await new Promise((r) => setTimeout(r, 20));
  const n = t.seen.filter((x) => x === "view").length; await new Promise((r) => setTimeout(r, 400)); assert.equal(t.seen.filter((x) => x === "view").length, n); t.job.stop(); await t.job.finished;
});

test("the contacted list: refused junk cannot hide what was reached, a flood does not redraw each time, and what is left out is said", async () => {
  const t = setup(); await t.until("waiting"); let drawn = 0; t.job.on("state", () => drawn++);
  for (let i = 0; i < 3000; i++) t.job.contacted(`10.0.${i >> 8}.${i & 255}:80`, false);
  for (const h of ["db.example.com:1433", "db.example.com:1433", "shop.example.com:443"]) t.job.contacted(h, true);
  await new Promise((r) => setTimeout(r, 250)); const { hosts, unlisted } = t.job.state;
  assert.equal(hosts.length, 502); assert.deepEqual(hosts.slice(-2), ["db.example.com:1433", "shop.example.com:443"]); assert.deepEqual(unlisted, { refused: true }); assert.ok(drawn <= 3, `${drawn}`);
  t.job.stop(); await t.job.finished;
});
test("after an answer everything stays for a while: ask more, take over, finish, or let the time run out", async () => {
  let n = 0; const told: any[] = [], say: Planner = async (_, last) => { told.push(last); return { done: `answer ${++n}` }; };
  const t = setup({}, say, undefined, undefined, 60000); await t.until("open"); assert.equal(t.job.state.answer, "answer 1"); assert.equal(t.ended(), 0);
  assert.equal(t.job.instruct("And the rest?"), true); assert.equal(t.job.state.status, "running"); await t.until("open");
  assert.deepEqual([t.job.state.answer, t.job.state.added, t.job.state.steps.map((s) => [s.kind, s.text])], ["answer 2", ["And the rest?"], [["answer", "answer 1"], ["person", "And the rest?"]]]); assert.ok(!told[1].takeover);
  t.job.take(); assert.equal(t.job.state.status, "takeover"); assert.equal(t.job.state.steps.at(-1)!.text, "answer 2"); t.job.give(); await t.until("open"); assert.equal(t.job.state.answer, "answer 3");
  t.job.stop(); await t.job.finished; assert.deepEqual([t.job.state.status, t.job.state.why, t.job.state.answer], ["done", "", "answer 3"]); assert.ok(t.ended() >= 1); assert.equal(t.job.instruct("more"), false); assert.equal(told[2].takeover, true);
  const u = setup({}, say, undefined, undefined, 30); await u.job.finished; assert.equal(u.job.state.status, "done");
  const v = setup({}, say, undefined, undefined, 60000); await v.until("open"); v.host.destroy(); await v.job.finished; assert.equal(v.job.state.status, "done"); assert.match(v.job.state.answer, /^answer/);      // the machine is lost, the answer is not
});
test("stopped while a scrolled list settles: no question afterwards", async () => {
  let n = 0; const seen: string[] = [], t = setup({}, async () => (n++, { scroll: "down" })); t.job.on("state", (s: any) => { if (seen.at(-1) !== s.status) seen.push(s.status); if (n === 30 && s.status === "running") setTimeout(() => t.job.stop(), 1); });
  const timer = setInterval(() => { if (t.seen.filter((x) => x === "scroll").length >= 30) t.job.stop(); }, 1); await t.job.finished; clearInterval(timer); assert.ok(!seen.slice(seen.indexOf("stopping")).includes("waiting"), seen.join()); assert.equal(t.job.state.status, "stopped");
});

/** The planner with a model that does not answer for as long as `down` says so. Then it clicks once and is done. */
function flaky(down: (asked: number) => ModelError | null, patience: Patience = { pauses: [1, 1, 1], most: 5000 }) {
  const log: string[] = [], by: string[] = [], model = (name: string) => ({ provider: { id: "p", name: "P", style: "chat" as const, url: "https://a.example", models: [name] }, model: name, key: "" });
  let asked = 0, clicked = false, current = model("first");
  const plan = planWith(() => current, "test", log, async (m) => {
    by.push(m.model); const e = down(++asked); if (e) throw e;
    if (clicked) return { step: "done", id: 0, text: "", note: "done" };
    clicked = true; return { step: "click", id: 1, text: "", note: "" };
  });
  const t = setup({ view: { elements: [{ id: 1, label: "Pay", role: "button", type: "", href: "" }] } }, plan, undefined, undefined, 0, { mode: "all", patience });
  const count = (what: string) => t.seen.filter((x) => x === what).length;
  return { ...t, log, by, count, asked: () => asked, use: (name: string) => (current = model(name)) };
}
const busy = () => new ModelError("P: too many requests (429).", true);
const later = (ms: number) => new Promise((r) => setTimeout(r, ms));
test("a single 429 or timeout of the model does not end a job", async () => {
  const t = flaky((n) => (n === 1 ? busy() : null)); await t.job.finished;
  assert.equal(t.job.state.status, "done", t.job.state.why); assert.equal(t.job.state.answer, "done"); assert.equal(t.asked(), 3); assert.equal(t.count("commit"), 1);
});
test("each try gets the page as it is by then", async () => {
  const pages: string[] = []; let n = 0;
  const t = setup({ view: { get text() { return `read ${n}`; } } }, async (view) => { pages.push(view.text); if (++n < 3) throw busy(); return { done: view.text }; }, undefined, undefined, 0, { patience: { pauses: [1, 1], most: 5000 } });
  await t.job.finished; assert.equal(t.job.state.answer, "read 2"); assert.deepEqual(pages, ["read 0", "read 1", "read 2"]);
});
test("a picture is taken again for the next try, and after a takeover the old one is gone", async () => {
  for (const take of [false, true]) {
    const got: (string | undefined)[] = []; let n = 0;
    const t = setup({ view: { text: "x" }, screen: { get jpeg() { return `AAA${n}`; } } }, async (_, __, ___, picture) => {
      got.push(picture); n++; if (n === 1) return { look: true }; if (n === 2) throw busy(); return { done: "ok" };
    }, undefined, undefined, 0, { patience: { pauses: [take ? 60000 : 1], most: 120000 } });
    if (take) { while (n < 2) await later(2); t.job.take(); await later(20); t.job.give(); }
    await t.job.finished; assert.equal(t.job.state.answer, "ok"); assert.deepEqual(got, [undefined, "AAA1", take ? undefined : "AAA2"]);
  }
});
test("only the call to the model is repeated, never a step on the page", async () => {
  const t = flaky((n) => (n === 2 || n === 3 ? busy() : null)); await t.job.finished;
  assert.equal(t.job.state.status, "done", t.job.state.why); assert.equal(t.asked(), 4); assert.equal(t.count("prepare"), 2); assert.equal(t.count("commit"), 1);      // one click prepares twice
  assert.deepEqual(t.log, ['Click on "Pay": Done.']);
});
test("a model that keeps failing pauses the job and keeps its VM; Continue asks again, also another model", async () => {
  let broken = true; const t = flaky((n) => (n > 1 && broken ? busy() : null));
  await t.until("paused");
  assert.equal(t.job.state.notice, "P: too many requests (429). Continue tries again. You can choose another model first."); assert.equal(t.asked(), 5); assert.equal(t.ended(), 0);
  broken = false; t.use("second"); t.job.resume(); await t.job.finished;
  assert.equal(t.job.state.status, "done", t.job.state.why); assert.equal(t.by.at(-1), "second"); assert.equal(t.count("commit"), 1);
  assert.deepEqual(t.log, ['Click on "Pay": Done.', "Now the job was paused."]);
});
test("what waiting cannot fix pauses at once, and so does an answer nobody can use", async () => {
  for (const e of [new ModelError("P: The provider refused the key (401)."), new ModelError("P: The model did not answer in the requested form.")]) {
    const t = flaky(() => e); await t.until("paused"); await later(20);
    assert.equal(t.asked(), 1); assert.equal(t.ended(), 0); assert.ok(t.job.state.notice.startsWith(e.message));
    t.job.stop(); await t.job.finished; assert.equal(t.job.state.status, "stopped"); assert.equal(t.job.state.why, "");
  }
});
test("Stop during the wait for the model ends the job at once", async () => {
  const t = flaky(busy, { pauses: [60000], most: 120000 }); while (!t.asked()) await later(2);
  const start = performance.now(); t.job.stop(); await t.job.finished;
  assert.ok(performance.now() - start < 1000); assert.equal(t.job.state.status, "stopped"); assert.equal(t.job.state.why, ""); assert.equal(t.asked(), 1);
});
test("Take Over during the wait for the model works at once, and nothing is asked until they give back", async () => {
  let broken = true; const t = flaky(() => (broken ? busy() : null), { pauses: [30, 30, 30], most: 5000 }); while (!t.asked()) await later(2);
  t.job.take(); assert.equal(t.job.state.status, "takeover"); await later(80); assert.equal(t.asked(), 1);
  broken = false; t.job.give(); await t.job.finished; assert.equal(t.job.state.status, "done", t.job.state.why);
});
test("another model chosen during the wait is asked at the next try", async () => {
  const t = flaky((n) => (n === 1 ? busy() : null), { pauses: [40], most: 5000 }); while (!t.asked()) await later(2);
  t.use("second"); await t.job.finished; assert.deepEqual(t.by.slice(0, 2), ["first", "second"]);
});
test("what goes to disk is without what a login filled in, also if the answer repeats it", async () => {
  const t = setup({}, async () => ({ done: "Signed in as p4ssw0rd-x" })); (t.job as any).veil.add("p4ssw0rd-x", "password"); (t.job as any).note("Typed p4ssw0rd-x");
  await t.job.finished; assert.equal(t.job.state.answer, "Signed in as p4ssw0rd-x"); const l = t.job.listed();
  assert.equal(l.answer, "Signed in as <password>"); assert.doesNotMatch(JSON.stringify(l), /p4ssw0rd/); assert.equal(l.id, t.job.state.id); assert.equal(l.status, "done");
});
/** A page that says something else after the click. */
function shop(after: string, planner: Planner, extra: Extra = {}, linger = 0) {
  const view: any = { page: "https://shop.example/cart", text: "Your cart: 2 tickets, 30 €" }, t = setup({ view, prepare: { facts: { ...facts, page: "https://shop.example/cart" } } }, planner, undefined, async () => ({ level: "important", covered: true, why: "" }), linger, extra);
  let once = false; t.job.on("state", (s) => { if (!once && s.steps.some((x: any) => x.text === "Clicked “Pay”")) once = true, Object.assign(view, { page: "https://shop.example/orders/8812345678", text: after }); }); return { ...t, view };
}
test("an answer has the quotes that stood on a page, and says which step the website confirmed", async () => {
  const given: any[] = [], t = shop("Thank you, your order was placed", async (v, last) => { given.push(v.actions); return last ? { done: "Two tickets are ordered.", quotes: [{ text: "2 tickets, 30 €", action: 0 }, { text: "Delivery is free", action: 0 }, { text: "your order was placed", action: 1 }] } : { id: 1 }; });
  await t.until("waiting"); t.job.reply(t.job.state.ask!.id, true, true); await t.job.finished;
  assert.deepEqual(given, [undefined, [{ n: 1, step: "Clicked “Pay”" }]]);
  assert.deepEqual(t.job.state.proof, { quotes: [{ text: "2 tickets, 30 €", at: "shop.example/cart" }], deeds: [{ step: "Clicked “Pay”", sure: true, confirmed: { text: "your order was placed", at: "shop.example/orders/…" } }], more: 0 });
  assert.deepEqual(t.job.listed().proof, t.job.state.proof);
});
test("without a quote the answer says so, and a step nobody confirmed stays open, also with everything allowed", async () => {
  const t = shop("Your cart: 2 tickets, 30 €", async (_, last) => (last ? { done: "Ordered.", quotes: [{ text: "your order was placed", action: 1 }] } : { id: 1 }), { mode: "all" });
  await t.job.finished; assert.equal(t.job.state.answer, "Ordered."); assert.deepEqual(t.job.state.proof, { quotes: [], deeds: [{ step: "Clicked “Pay”", sure: true, confirmed: null }], more: 0 });
});
test("a step that went out with a reservation is open, and a harmless one is not listed", async () => {
  const run = async (commit: object, level: Opinion["level"], label: string) => { const t = setup({ commit, prepare: { facts: { ...facts, label } } }, async (_, last) => (last ? { done: "ok" } : { id: 1 }), undefined, async () => ({ level, covered: true, why: "" })); t.job.on("state", (s) => { if (s.ask) t.job.reply(s.ask.id, true, true); }); await t.job.finished; return t.job.state.proof!.deeds; };
  assert.deepEqual((await run({ note: "the form was not sent" }, "important", "Go there")).map((d) => [d.step, d.sure]), [["Clicked “Pay”, but the form was not sent", false]]);
  assert.deepEqual(await run({}, "harmless", "More about us"), []);
});
for (const [how, did] of [["clicked", [{ t: "down", x: 0.5, y: 0.5, button: 0, buttons: 1, clicks: 1, mods: 0 }, { t: "up", x: 0.5, y: 0.5, button: 0, buttons: 0, clicks: 1, mods: 0 }]], ["scrolled", [{ t: "wheel", x: 0.5, y: 0.5, dx: 0, dy: 300, mods: 0 }]], ["only moved the pointer", [{ t: "move", x: 0.5, y: 0.5, button: 0, buttons: 0, clicks: 0, mods: 0 }]]] as [string, any[]][]) test(`after the person ${how}, new words ${how.startsWith("only") ? "still" : "no longer"} confirm the step before`, async () => {
  let ready = false; const t = shop("Your cart", async (_, last) => (!last ? { id: 1 } : ready ? { done: "Ordered.", quotes: [{ text: "your order was placed", action: 1 }] } : { help: "Please solve the puzzle" }));
  await t.until("waiting"); t.job.reply(t.job.state.ask!.id, true, true); while (!t.job.state.help) await once(t.job, "state");
  t.job.take(); t.job.input(did); ready = true; Object.assign(t.view, { text: "your order was placed" }); while (!t.inputs.length) await new Promise((r) => setTimeout(r, 2)); t.job.give();
  await t.job.finished; assert.equal(!!t.job.state.proof!.deeds[0].confirmed, how.startsWith("only"));
});
const placed = { done: "Ordered.", quotes: [{ text: "your order was placed", action: 1 }] };
test("words that came while the question was open do not confirm the step", async () => {
  const t = shop("Ready. your order was placed", async (_, last) => (last ? placed : { id: 1 }));
  await t.until("waiting"); Object.assign(t.view, { text: "Your cart. your order was placed" }); t.job.reply(t.job.state.ask!.id, true, true);
  await t.job.finished; assert.deepEqual(t.job.state.proof!.deeds, [{ step: "Clicked “Pay”", sure: true, confirmed: null }]);
});
test("what a page says after a further step, also a harmless one, does not confirm the step before", async () => {
  let n = 0; const t = shop("Your cart", async () => (++n === 1 ? { id: 1 } : n === 2 ? { id: 0, act: { do: "open", text: "https://shop.example/past-orders" } } : placed), { mode: "all" });
  t.job.on("state", (s) => { if (s.steps.some((x: any) => x.text.startsWith("Opened"))) Object.assign(t.view, { doc: "e", page: "https://shop.example/past-orders", text: "In May your order was placed" }); });
  await t.job.finished; assert.equal(n, 3, t.job.state.why); assert.deepEqual(t.job.state.proof!.deeds.map((d) => [d.step, d.confirmed]), [["Clicked “Pay”", null]]);
});
test("a step that opens an address shows only its safe parts", async () => {
  const t = setup({ view: { page: "https://shop.example/", text: "Shop" } }, async (_, last) => (last ? { done: "Deleted." } : { id: 0, act: { do: "open", text: "https://shop.example/delete/aa9daa5ce0e34fbba5?key=s3cret" } }), undefined, undefined, 0, { mode: "all" });
  await t.job.finished; assert.deepEqual(t.job.state.proof!.deeds.map((d) => d.step), ["Opened shop.example/delete/…"]);
});
test("a page the model did not read for an answer is no source for it", async () => {
  const run = async (got?: object) => { const t = setup({ view: { page: "https://shop.example/", text: "Open on Sunday. Only outside the visible part" } }, async () => ({ done: "ok", quotes: [{ text: "Only outside the visible part", action: 0 }], ...(got === undefined ? {} : { got }) })); await t.job.finished; return t.job.state.proof!.quotes.length; };
  assert.deepEqual([await run(), await run({ text: "Open on Sunday. " }), await run({})], [1, 0, 0]);
});
test("each answer keeps its own quotes when the person asks more", async () => {
  let n = 0; const t = shop("", async () => ({ done: `Answer ${++n}`, quotes: n === 1 ? [{ text: "2 tickets, 30 €", action: 0 }] : [] }), {}, 60000);
  await t.until("open"); t.job.instruct("And now?"); while (n < 2) await once(t.job, "state"); await t.until("open"); t.job.stop(); await t.job.finished;
  const first = t.job.state.steps.find((x) => x.kind === "answer")!; assert.equal(first.text, "Answer 1"); assert.equal(first.proof!.quotes.length, 1); assert.deepEqual(t.job.state.proof, { quotes: [], deeds: [], more: 0 });
});
test("what the VM adds to the facts of an element is left out, also what only a machine has", async () => {
  let seen: any; const { job } = setup({ prepare: { nonce: "n", facts: { ...facts, screen: "made up", window: "made up", cut: "AAAA", other: 1, ticks: 1, top: "p" } } }, undefined, undefined, async (f) => { seen = f; return { level: "harmless", covered: true, why: "" }; });
  job.on("state", (s) => { if (s.ask) { seen = s.ask.facts; setImmediate(() => job.reply(s.ask!.id, true, true)); } }); await job.finished;
  assert.deepEqual(Object.keys(seen).sort(), [...new Set([...Object.keys(facts), "ticks", "top"])].sort()); assert.equal(seen.ticks, 0, "counted here, not by the VM"); assert.equal(job.state.status, "done", job.state.why);
});
test("the unclear step goes to disk without what a login filled in, also if the page shows it in capitals", async () => {
  const label = "Continue as max with P4SSW0RD-X", t = setup({ view: { elements: [{ id: 1, label }] }, commit: { ok: false, unsure: true, why: "x" } }, async () => ({ id: 1 }), undefined, undefined, 0, { mode: "all" });
  (t.job as any).veil.add("p4ssw0rd-x", "password"); (t.job as any).veil.add("Max", "user name"); await t.job.finished;
  assert.equal(t.job.state.status, "unclear"); assert.equal(t.job.state.unclear, "Clicked “Continue as max with <password>”"); assert.equal(t.job.listed().unclear, t.job.state.unclear);
});

const IBAN = "DE89 3704 0044 0532 0130 00", CARD = "4111 1111 1111 1111", hidden = (x: unknown) => { const t = JSON.stringify(x); assert.ok(!/0532|4111/.test(t), t); return t; };
const bank = (more: object = {}) => ({ view: { title: `Bill ${IBAN}`, page: "https://a.example/", query: `?to=${IBAN.replaceAll(" ", "")}`, doc: "d", text: `Pay to ${IBAN} or by ${CARD}`, frames: [{ page: "p", text: CARD }], elements: [{ id: 1, label: `Pay ${IBAN}`, value: IBAN, options: ["None", `Giro ${IBAN}`] }], ...more }, prepare: { nonce: "n", facts: { ...facts, label: `Pay ${IBAN}`, near: CARD, form: [["to", IBAN]] } } });
test("bank and card numbers reach neither model, and the person sees them all the same", async () => {
  const seen: unknown[] = [], t = setup(bank(), async (v, last) => { seen.push([v, last]); return last ? null : { id: 1, act: { do: "choose", text: "Giro <IBAN 1>" } }; }, undefined, async (f, _, act) => { seen.push([f, act]); return { level: "important", covered: true, why: "" }; }, 0, { hide: { given: "" } });
  await t.until("waiting"); const ask = t.job.state.ask!; assert.equal(ask.facts.label, `Pay ${IBAN}`); assert.equal(ask.facts.form[0][1], IBAN); assert.deepEqual(ask.act, { do: "choose", text: `Giro ${IBAN}` });
  t.job.reply(ask.id, true, true); await t.job.finished; assert.equal(t.job.state.status, "done"); assert.deepEqual(t.acts[0], { do: "choose", text: `Giro ${IBAN}` }, "the page gets its own entry");
  assert.ok(seen.length >= 3); for (const x of seen) hidden(x); assert.match(hidden(seen[0]), /Pay to <IBAN 1> or by <card number 1>/); assert.match(hidden(seen[1]), /"text":"Giro <IBAN 1>"/); assert.match(t.job.state.steps[0].text, /Chose “Giro DE89/);
});
test("quotes and confirmations show the person the number, and no model and no other program gets it back", async () => {
  const label = `Transfer the whole amount of this bill right now, please, to ${IBAN}`, answers: any = bank({ page: "https://a.example/pay", text: `Pay to ${IBAN} by Friday`, frames: [], elements: [{ id: 1, label }] }), seen: unknown[] = [];
  answers.prepare.facts = { ...facts, page: "https://a.example/pay", label };
  const says: any[] = [{ id: 1 }, { done: "Paid to <IBAN 1>.", quotes: [{ text: "Pay to <IBAN 1> by Friday", action: 0 }, { text: "Paid to <IBAN 1>", action: 1 }] }, { done: "Still paid.", quotes: [] }];
  const t = setup(answers, async (v, last, _, __, hide) => { seen.push([v, last, hide!(IBAN)]); return says.shift(); }, undefined, async (f, _, act) => { seen.push([f, act]); return { level: "important", covered: true, why: "" }; }, 60000, { hide: { given: "" } });
  t.job.on("state", (s) => { if (s.ask) setImmediate(() => { t.job.reply(s.ask!.id, true, true); }); if (s.steps.some((x: any) => x.text.startsWith("Clicked"))) answers.view = { ...answers.view, text: `Paid to ${IBAN.replaceAll(" ", "")}` }; });
  await t.until("open"); const { quotes, deeds } = t.job.state.proof!; assert.deepEqual(quotes, [{ text: `Pay to ${IBAN} by Friday`, at: "a.example/pay" }]); assert.equal(deeds[0].confirmed!.text, `Paid to ${IBAN.replaceAll(" ", "")}`); assert.equal(deeds[0].sure, true);
  const out = t.job.forPrograms()!; hidden(out); assert.equal(out.quotes[0].text, "Pay to <IBAN 1> by Friday"); assert.equal(out.deeds[0].confirmed!.text, "Paid to <IBAN 1>"); assert.ok(!/DE89|3704/.test(JSON.stringify(out)), "nor the beginning of one in a name that was cut");
  t.job.instruct("And now?"); while (says.length) await once(t.job, "state"); await t.until("open"); t.job.stop(); await t.job.finished;
  for (const x of seen) assert.ok(!/DE89|3704/.test(hidden(x))); assert.ok(seen.some((x) => /"actions":\[\{"n":1/.test(JSON.stringify(x)))); assert.ok(t.job.state.steps.some((x) => x.proof?.quotes[0]?.text.includes(IBAN)), "the person still sees it below the earlier answer");
  // After the end the names are gone. What another program gets stays hidden, with the names the answer has.
  const u = setup(bank({ title: "Bill of GB82 WEST 1234 5698 7654 32" }), async () => ({ done: "x", quotes: [{ text: "Pay to <IBAN 2>", action: 0 }] }), undefined, undefined, 0, { hide: { given: "" } }); await u.job.finished; assert.equal(u.job.state.proof!.quotes[0].text, `Pay to ${IBAN}`); assert.equal(u.job.forPrograms()!.quotes[0].text, "Pay to <IBAN 2>"); assert.equal(u.job.listed().proof!.quotes[0].text, `Pay to ${IBAN}`);
  const off = setup(bank(), async () => ({ done: "x", quotes: [{ text: `Pay to ${IBAN}`, action: 0 }] })); await off.job.finished; assert.equal(off.job.forPrograms()!.quotes[0].text, `Pay to ${IBAN}`, "switched off");
});
test("a user name that is a few digits of a bank number breaks it up neither in a quote nor in a step", async () => {
  const label = `Pay 3704 to ${IBAN}`, answers: any = bank({ page: "https://a.example/pay", text: `3704, pay to ${IBAN} by Friday`, frames: [], elements: [{ id: 1, label }] }), seen: unknown[] = []; answers.prepare.facts = { ...facts, page: "https://a.example/pay", label };
  const says: any[] = [{ id: 1 }, { done: "Paid.", quotes: [{ text: "pay to <IBAN 1> by Friday", action: 0 }, { text: "Paid to <IBAN 1>", action: 1 }] }];
  const t = setup(answers, async (v, last) => { seen.push([v, last]); return says.shift(); }, undefined, async (f, _, act) => { seen.push([f, act]); return { level: "important", covered: true, why: "" }; }, 0, { hide: { given: "" } });
  (t.job as any).veil.add("3704", "user name");
  t.job.on("state", (s) => { if (s.ask) setImmediate(() => t.job.reply(s.ask!.id, true, true)); if (s.steps.some((x: any) => x.text.startsWith("Clicked"))) answers.view = { ...answers.view, text: `Paid to ${IBAN}` }; });
  await t.job.finished; const p = t.job.state.proof!; assert.deepEqual(p.quotes.map((q) => q.text), [`pay to ${IBAN} by Friday`]); assert.equal(p.deeds[0].step, `Clicked “Pay <user name> to ${IBAN}”`); assert.equal(p.deeds[0].confirmed!.text, `Paid to ${IBAN}`);
  for (const x of [...seen, t.job.forPrograms()]) assert.doesNotMatch(JSON.stringify(x), /DE89|3704|0044|0532/); assert.match(JSON.stringify(seen.at(-1)), /"step":"Clicked “Pay <user name> to <IBAN 1>”"/); assert.equal(t.job.forPrograms()!.quotes[0].text, "pay to <IBAN 1> by Friday");
});
test("a number with spaces behind an address in a name goes with the address, and nothing of it stays in the step", async () => {
  for (const [name, is] of [[`https://a.example/users/${IBAN} now`, "a.example/users/… now"], [`https://a.example/4111 1111 1111 1111`, "a.example/…"], [`https://${IBAN}`, "…"], ["http://4111.1111.1111.1111€ now", "… now"], ["https://a.example/4111-1111-1111-1111/help", "a.example/…"], [`https://a.example/orders?to=${IBAN}, https://b.ex/help`, "a.example/orders/…, b.ex/help"], [`${IBAN} https://a.example/help`, `${IBAN} a.example/help`]]) {
    const label = `Pay ${name}`, answers: any = bank({ page: "https://a.example/pay", text: "Pay", frames: [], elements: [{ id: 1, label }] }), seen: unknown[] = []; answers.prepare.facts = { ...facts, page: "https://a.example/pay", label };
    const t = setup(answers, async (v, last) => { seen.push([v, last]); return last ? { done: "Paid." } : { id: 1 }; }, undefined, undefined, 0, { hide: { given: "" }, mode: "all" }); await t.job.finished;
    assert.equal(t.job.state.proof!.deeds[0].step, `Clicked “Pay ${is}”`); assert.equal(seen.length, 2); for (const x of [...seen, t.job.forPrograms()]) assert.doesNotMatch(JSON.stringify(x), /3704|0044|1111/);
  }
});
test("a page that did not open after a step with an effect is open, not carried out, and confirms nothing", async () => {
  const run = async (open: object, url: string) => { let n = 0; const view: any = { page: "https://shop.example/", text: "Shop" }, t = setup({ view, open }, async () => (n++ ? { done: "Deleted.", quotes: [{ text: "Entry deleted", action: 1 }] } : { id: 0, act: { do: "open", text: url } }), undefined, undefined, 0, { mode: "all" }); t.job.on("state", () => { if (t.seen.includes("open")) view.text = "Entry deleted"; }); await t.job.finished; return t.job.state; };
  const lost = await run({ ok: false, why: "the page did not open: net::ERR_ABORTED" }, "https://shop.example/delete/entry"); assert.equal(lost.status, "done", lost.why);
  assert.deepEqual(lost.proof!.deeds, [{ step: "Opened shop.example/delete/entry, but the page did not open", sure: false, confirmed: null }]); assert.ok(lost.steps.some((x) => /but the page did not open/.test(x.text)));
  assert.deepEqual((await run({ ok: false, why: "another page is open" }, "https://shop.example/delete/entry")).proof!.deeds, [], "this one had not left");
  assert.deepEqual((await run({ ok: false, why: "the page did not open: net::ERR_ABORTED" }, "https://shop.example/help")).proof!.deeds, [], "without an effect it is not listed");
});
test("a step of unclear outcome is not among those that were carried out, and earlier answers keep their quotes", async () => {
  let n = 0; const t = shop("Shop", async () => (n++ ? { id: 1 } : { done: "Two tickets.", quotes: [{ text: "2 tickets, 30 €", action: 0 }] }), { mode: "all" }, 60000);
  await t.until("open"); (t as any).answers.commit = { ok: false, unsure: true, why: "x" }; t.job.instruct("Pay"); await t.job.finished;
  const s = t.job.state; assert.equal(s.status, "unclear"); assert.equal(s.unclear, "Clicked “Pay” on shop.example"); assert.equal(s.proof, undefined); assert.ok(!s.steps.some((x) => x.kind === "step" && x.text.startsWith("Clicked"))); assert.equal(s.steps.find((x) => x.kind === "answer")!.proof!.quotes.length, 1);
  const l = t.job.listed(); assert.equal(l.unclear, s.unclear); assert.equal(l.steps.find((x) => x.kind === "answer")!.proof!.quotes.length, 1);
});
test("switched off, or written into the job or its workspace by the person, the models get a number as it stands there", async () => {
  for (const [hide, title, got] of [[undefined, "test", 2], [{ given: "" }, "test", 0], [{ given: `Our bank: ${IBAN}` }, "test", 1]] as const) {
    let text = ""; const t = setup(bank(), async (v) => { text = v.text; return { done: title }; }, undefined, undefined, 0, { hide }); await t.job.finished; assert.equal([IBAN, CARD].filter((n) => text.includes(n)).length, got);
  }
  const texts: string[] = [], t = setup(bank(), async (v) => { texts.push(v.text); return { done: "x" }; }, undefined, undefined, 60000, { hide: { given: "" } });
  await t.until("open"); t.job.instruct(`Pay to ${IBAN}`); while (texts.length < 2) await new Promise((r) => setTimeout(r, 2)); t.job.stop(); await t.job.finished; assert.ok(!texts[0].includes(IBAN)); assert.ok(texts[1].includes(IBAN)); assert.ok(!texts[1].includes(CARD));
});
test("what stands for a number is never entered, and there is no picture of a page that shows one", async () => {
  const why: unknown[] = [], steps = [{ id: 1, act: { do: "type", text: "<IBAN 1>" } }, { id: 0, act: { do: "open", text: "https://a.example/?q=%3CIBAN%201%3E" } }, { look: true }] as any[];
  const t = setup(bank(), async (_, last, __, picture) => { assert.equal(picture, undefined); why.push(last?.why); return steps.shift() ?? { done: "x" }; }, undefined, undefined, 0, { hide: { given: "" }, mode: "all" });
  await t.job.finished; assert.equal(t.job.state.answer, "x"); assert.ok(!t.seen.includes("commit") && !t.seen.includes("open")); assert.match(String(why[1]), /hides bank and card numbers/); assert.match(String(why[3]), /no pictures of a page/);
  // The number came while the picture was taken.
  const late = bank(), plain = { ...late.view, title: "", query: "", text: "Loading", frames: [], elements: [] }, answers: any = { view: plain }, got: unknown[] = [];
  const u = setup(answers, async (_, last, __, picture) => { got.push([picture, last?.why]); if (got.length > 1) return { done: "x" }; answers.view = late.view; return { look: true }; }, undefined, undefined, 0, { hide: { given: "" } });
  await u.job.finished; assert.equal((got[1] as any)[0], undefined); assert.match((got[1] as any)[1], /no pictures of a page/);
  const v = setup({ view: plain }, async (_, __, ___, picture) => (picture ? { done: picture } : { look: true }), undefined, undefined, 0, { hide: { given: "" } }); await v.job.finished; assert.equal(v.job.state.answer, "AAAA");
});
test("entries that look the same once their numbers are hidden are never mixed up", async () => {
  const options = [`Giro ${IBAN}`, `Giro ${IBAN.replaceAll(" ", "")}`], elements = [{ id: 1, label: "From", options }], why: unknown[] = [];
  const t = setup(bank({ elements }), async (_, last) => { why.push(last?.why); return last ? { done: "x" } : { id: 1, act: { do: "choose", text: "Giro <IBAN 1>" } }; }, undefined, undefined, 0, { hide: { given: "" }, mode: "all" });
  await t.job.finished; assert.ok(!t.seen.includes("commit")); assert.match(String(why[1]), /look the same/);
  // A plain message, or a question that was cut off, is not one that can be answered.
  const ask = `Pay from ${IBAN}?`, asked = [{ kind: "alert", text: ask.replaceAll(" 0", "0"), answer: "OK" }, { kind: "confirm", text: ask, answer: "Cancel" }];
  const u = setup(bank({ asked }), async (_, last) => (last ? null : { id: 1, act: { do: "confirm", text: "Pay from <IBAN 1>?" } }), undefined, undefined, 0, { hide: { given: "" }, mode: "all" }); await u.job.finished; assert.deepEqual(u.acts[0], { do: "confirm", text: ask });
});
test("there is no picture of a page with a field for a card, whose number the text never has", async () => {
  for (const [label, type, got] of [["Numéro de carte", "text", undefined], ["", "tel", undefined], ["Password", "password", "AAAA"]] as const) {
    let picture: unknown, n = 0; const view = { title: "", query: "", text: "Pay", frames: [], elements: [{ id: 1, label, type, secret: true }] };
    const t = setup({ view }, async (_, __, ___, p) => { picture = p; return n++ ? { done: "x" } : { look: true }; }, undefined, undefined, 0, { hide: { given: "" } }); await t.job.finished; assert.equal(picture, got, label);
  }
});
test("a text with a hidden number that stands for nothing on the page does nothing, and a number the job does not have is never entered", async () => {
  const alert = [{ kind: "alert", text: `Paid from ${IBAN}`, answer: "OK" }], cut = [{ kind: "confirm", text: `Pay from ${IBAN}`, answer: "Cancel", cut: true }];
  for (const act of [{ do: "confirm", text: "Paid from <IBAN 1>" }, { do: "confirm", text: "Pay from <IBAN 1>" }, { do: "choose", text: "Other <IBAN 1>" }, { do: "type", text: IBAN }, { do: "open", text: `https://a.example/?to=${encodeURIComponent(IBAN)}` }, { do: "open", text: "https://a.example/?to=DE8937\t0400440\n532013000" }, { do: "open", text: "https://a.example/?c=41111\t11111111\t111" }] as any[]) {
    const why: unknown[] = [], t = setup(bank({ asked: act.text.startsWith("Paid") ? alert : cut }), async (_, last) => { why.push(last?.why); return last ? { done: "x" } : { id: act.do === "open" ? 0 : 1, act }; }, undefined, undefined, 0, { hide: { given: "" }, mode: "all" });
    await t.job.finished; assert.ok(!t.seen.includes("commit") && !t.seen.includes("open"), JSON.stringify(act)); assert.match(String(why[1]), /the app hides/);
  }
});
test("the name of a login may hold a number, and what a login filled in stays hidden beside one", async () => {
  const name = `${IBAN.replaceAll(" ", "").toLowerCase()}.example`, login = { id: "n", name, sites: ["https://shop.example"], source: "keychain" as const, ref: "n", has: ["user" as const, "password" as const] }, entry = `max.muster@shop.example ${IBAN}`;
  const field = { ...facts, label: "E-mail", role: "input", type: "email", page: signsIn.page, submits_to: "https://shop.example/in", choice: "user", signin: "f1", alone: true }, answers: Record<string, any> = { view: { ...signsIn, elements: [{ id: 1, label: "E-mail", options: [entry] }] }, prepare: { nonce: "n", facts: field } }, seen: unknown[] = []; let n = 0, option = "";
  const t = setup(answers, async (v, last) => {
    seen.push([v, last]); if (!n++) { assert.equal(v.logins![0].name, "<IBAN 1>.example"); return { id: 1, act: { do: "login", text: v.logins![0].name } }; }
    if (n > 2) return null; answers.prepare = { nonce: "n", facts: { ...facts, label: "Account" } }; option = v.elements[0].options![0]; return { id: 1, act: { do: "choose", text: option } };
  }, undefined, async (f, _, act) => { seen.push([f, act]); return { level: "important", covered: true, why: "" }; }, 0, { hide: { given: "" }, logins: () => [login], read: async () => "max.muster@shop.example" });
  await t.until("waiting"); t.job.reply(t.job.state.ask!.id, true, true); while (t.job.state.ask?.act.do !== "choose") await once(t.job, "state");
  assert.equal(option, "<user name> <IBAN 1>"); assert.equal((t.job.state.ask.act as any).text, entry); t.job.reply(t.job.state.ask.id, true, true); await t.job.finished;
  assert.deepEqual(t.acts.at(-1), { do: "choose", text: entry }); assert.equal(seen.length, 4); for (const x of seen.slice(1)) assert.ok(!hidden(x).includes("max.muster"), JSON.stringify(x));
});
test("at the limit of model calls the job pauses, nothing more is sent, and only the person's Continue goes on", async (c) => {
  let sent = 0, plans = 0, t!: ReturnType<typeof setup>;
  const model = (role: "acts" | "checks") => ({ provider: { id: "p", name: "P", style: "chat" as const, url: "https://a.example", models: ["m"] }, model: "m", key: "", spend: () => t.job.spend(role) }), log: string[] = [];
  const send: Ask = async (m, q) => { m.spend?.(); sent++; return q.name === "judgement" ? { level: "important", covered: true, why: "Pays." } : ++plans < 3 ? { step: "click", id: 1, text: "", note: "" } : { step: "done", id: 0, text: "", note: "Paid." }; };
  t = setup({ view: { elements: [{ id: 1, label: "Pay", role: "button", type: "", href: "" }] } }, planWith(() => model("acts"), "test", log, send), undefined, (f, signal, act) => judgeWith(model("checks"), () => "test", log, send)(f, signal, act), 0, { calls: 1 }); c.after(() => t.job.stop());      // a paused job would hold the run open
  const stands = async (limit: number, calls: number) => {
    await t.until("paused");
    assert.equal(t.job.state.notice, `This job reached its limit of ${limit} model call${limit === 1 ? "" : "s"}. Continue allows 1 more.`);
    // Waking up, unlocking, another program and a change of the questions: none of them ends this pause.
    const went = new Set<Status>(), look = () => { went.add(t.job.state.status); }; t.job.on("state", look);
    t.job.resume(); t.job.instruct("Go on."); t.job.setMode("ask"); t.job.setMode("usual"); await new Promise((r) => setTimeout(r, 30));
    assert.deepEqual([...went, t.job.state.status, sent], ["paused", "paused", calls]); t.job.off("state", look);
  };
  await stands(1, 1); assert.deepEqual(t.job.state.used, { acts: { calls: 1, tokens: 0, cost: 0, unpriced: 0, guessed: 0 }, checks: { calls: 0, tokens: 0, cost: 0, unpriced: 0, guessed: 0 } });
  // Taking over and giving back does not raise the limit either.
  t.job.take(); t.job.give(); await t.until("paused"); await stands(1, 1);
  t.job.goOn(); await t.until("running"); await stands(2, 2);
  t.job.goOn(); await t.job.finished;
  assert.deepEqual([t.job.state.status, t.job.state.answer, sent], ["done", "Paid.", 3]); assert.deepEqual(t.job.state.used, { acts: { calls: 3, tokens: 0, cost: 0, unpriced: 0, guessed: 0 }, checks: { calls: 0, tokens: 0, cost: 0, unpriced: 0, guessed: 0 } }); assert.ok(!t.seen.includes("commit"));
});
function priced(money: number | undefined, price: () => { input: number; output: number } | null, sends = false, cost?: number) {
  let t!: ReturnType<typeof setup>, sent = 0;
  const planner: Planner = async () => { const took = t.job.spend("acts", { name: "m1", price, sends }); sent++; took({ input: 1_000_000, output: 0, ...(cost === undefined ? {} : { cost }) }); return sent < 5 ? { id: 1 } : { done: "Read." }; };
  t = setup({ view: { elements: [{ id: 1, label: "Pay", role: "button", type: "", href: "" }] } }, planner, undefined, undefined, 0, { mode: "all", money });
  const stands = async (notice: string, calls: number) => { await t.until("paused"); assert.equal(t.job.state.notice, notice); t.job.resume(); assert.deepEqual([t.job.state.status, sent], ["paused", calls]); };
  return { ...t, stands, sent: () => sent };
}
test("the limit in money: the cost adds up by estimate, and at the limit only the person allows as much again", async (c) => {
  const t = priced(1, () => ({ input: 0.5, output: 2 })); c.after(() => t.job.stop());
  await t.stands("This job reached its limit of $1.00: about $1.00 by estimate. Continue allows $1.00 more.", 2);
  t.job.goOn(); await t.until("running");
  await t.stands("This job reached its limit of $2.00: about $2.00 by estimate. Continue allows $1.00 more.", 4);
  t.job.goOn(); await t.job.finished;
  assert.deepEqual([t.job.state.status, t.job.state.used!.acts], ["done", { calls: 5, tokens: 5_000_000, cost: 2.5, unpriced: 0, guessed: 0 }]);
});
const NO_PRICE = "No price is known for m1, so the limit of $1.00 cannot be kept. Enter its price under Settings, Models, then press Continue. Without a price, Continue goes on with the limit of model calls only.";
test("no price and a limit in money: nothing is sent until the person has seen it; Continue then drops the limit in money only", async (c) => {
  const t = priced(1, () => null); c.after(() => t.job.stop());
  await t.stands(NO_PRICE, 0);
  t.job.goOn(); await t.job.finished;
  assert.deepEqual([t.job.state.status, t.sent(), t.job.state.used!.acts.unpriced], ["done", 5, 5]);
  assert.ok(t.job.state.steps.some((s) => s.text === "The limit in money no longer holds for this job: no price is known for m1."));
});
test("a price the person enters while the job waits keeps the limit in money", async (c) => {
  let price: { input: number; output: number } | null = null; const t = priced(1, () => price); c.after(() => t.job.stop());
  await t.stands(NO_PRICE, 0);
  price = { input: 0.5, output: 0 }; t.job.goOn(); await t.until("running");
  await t.stands("This job reached its limit of $1.00: about $1.00 by estimate. Continue allows $1.00 more.", 2);
});
test("a provider that sends the cost counts it as sent; a request whose cost nobody knows pauses a job with a limit in money", async (c) => {
  const t = priced(1, () => null, true, 0.4); c.after(() => t.job.stop());
  await t.stands("This job reached its limit of $1.00: about $1.20 by estimate. Continue allows $1.00 more.", 3);
  const v = priced(1, () => ({ input: 0.5, output: 0 }), false, 100); c.after(() => v.job.stop());    // a cost from a provider that is not known to send dollars
  await v.stands("This job reached its limit of $1.00: about $1.00 by estimate. Continue allows $1.00 more.", 2);
  const u = priced(1, () => null, true); c.after(() => u.job.stop());
  await u.stands(NO_PRICE, 1);
  u.job.goOn(); await u.job.finished; assert.equal(u.job.state.used!.acts.unpriced, 5);
});
test("what a request took is counted also when it says so only after the job has ended", async () => {
  let t!: ReturnType<typeof setup>, late!: ReturnType<ReturnType<typeof setup>["job"]["spend"]>;
  t = setup({}, async () => { late = t.job.spend("acts"); return { done: "Read." }; }); await t.job.finished;
  late({ input: 70, output: 5 });
  assert.equal(t.job.listed().used!.acts.tokens, 75);
});

/** A job with a limit that the check runs into: the step is planned, and then the second model wants a call that is not allowed any more. */
function stoppedCheck(extra: Extra = { calls: 1 }) {
  let t!: ReturnType<typeof setup>, plans = 0, checks = 0;
  const planner: Planner = async () => { t.job.spend("acts"); return ++plans === 1 ? { id: 1 } : { done: "Done." }; };
  const second: Judge = async () => { t.job.spend("checks"); checks++; return { level: "harmless", covered: true, why: "" }; };
  t = setup({ view: { elements: [{ id: 1, label: "Details", role: "button", type: "", href: "" }] }, prepare: { nonce: "n", facts: { ...facts, label: "Details" } } }, planner, undefined, second, 0, extra);
  /** Continue, until the job stands again or has ended. */
  const on = async () => { t.job.goOn(); while (t.job.state.status === "running" || t.job.state.status === "waiting") await once(t.job, "state"); };
  return { ...t, on, done: () => [plans, checks, t.seen.filter((x) => x === "commit").length, t.job.state.status] };
}
test("a check that the limit stopped is made after Continue, on the same step, without planning it again", { timeout: 8000 }, async (c) => {
  const t = stoppedCheck(); c.after(() => t.job.stop());
  await t.until("paused"); assert.deepEqual(t.done(), [1, 0, 0, "paused"]);
  await t.on(); assert.deepEqual(t.done(), [1, 1, 1, "paused"]);     // the step went out; now the next plan wants a call
  await t.on(); assert.deepEqual(t.done(), [2, 1, 1, "done"]);
});
test("a step that waited at a limit does not go out if the page has changed meanwhile", { timeout: 8000 }, async (c) => {
  const t = stoppedCheck({ calls: 2 }); c.after(() => t.job.stop()); t.job.spend("acts");      // one call is used up: the check finds none left
  await t.until("paused"); assert.deepEqual(t.done(), [1, 0, 0, "paused"]);
  t.answers.prepare = { nonce: "n", facts: { ...facts, label: "Pay" } };
  await t.on(); assert.deepEqual(t.done().slice(1, 3), [1, 0]); assert.equal(t.done()[0], 2);
});
for (const how of ["takeover", "instruction", "mode"]) test(`a step that waits at a limit is dropped after a ${how}`, { timeout: 8000 }, async (c) => {
  const t = stoppedCheck(); c.after(() => t.job.stop()); await t.until("paused");
  if (how === "takeover") { t.job.take(); t.job.give(); await new Promise((r) => setTimeout(r, 30)); }
  if (how === "instruction") t.job.instruct("Leave it.");
  if (how === "mode") t.job.setMode("ask");
  if (t.job.state.status !== "paused") await t.until("paused");
  await t.on(); assert.deepEqual(t.done().slice(0, 3), [2, 0, 0]);      // planned again, and nothing of the old step went out
});
test("Stop ends a job whose step waits at a limit", { timeout: 8000 }, async () => {
  const t = stoppedCheck(); await t.until("paused"); t.job.stop(); await t.job.finished; assert.deepEqual(t.done(), [1, 0, 0, "stopped"]);
});
test("Continue counts only for the pause it was pressed for", { timeout: 8000 }, async (c) => {
  const t = stoppedCheck(); c.after(() => t.job.stop()); await t.until("paused");
  const first = t.job.state.pause!; t.job.goOn(first); await t.until("running"); await t.until("paused");
  const second = t.job.state.pause!; assert.ok(second > first);
  t.job.goOn(first); assert.equal(t.job.state.status, "paused");
  t.job.goOn(second); await t.job.finished; assert.equal(t.job.state.status, "done");
});
function unpriced() {
  const m = (name: string, price: { input: number; output: number } | null) => ({ name, price: () => price });
  let chosen = m("m1", null), t!: ReturnType<typeof setup>, sent = 0;
  const planner: Planner = async () => { const took = t.job.spend("acts", { ...chosen, now: () => chosen }); sent++; took({ input: 1_000_000, output: 0 }); return sent < 3 ? { id: 1 } : { done: "Read." }; };
  t = setup({ view: { elements: [{ id: 1, label: "Pay", role: "button", type: "", href: "" }] } }, planner, undefined, undefined, 0, { mode: "all", money: 1 });
  return { ...t, sent: () => sent, choose: (name: string, price: { input: number; output: number } | null) => { chosen = m(name, price); } };
}
test("another model with a price, chosen while the job waits: Continue keeps the limit in money", { timeout: 8000 }, async (c) => {
  const t = unpriced(); c.after(() => t.job.stop()); await t.until("paused");
  t.choose("m2", { input: 1, output: 1 }); t.job.goOn(); await t.until("running"); await t.until("paused");
  assert.equal(t.job.state.notice, "This job reached its limit of $1.00: about $1.00 by estimate. Continue allows $1.00 more."); assert.equal(t.sent(), 1);
});
test("another model without a price, chosen while the job waits: the job says so before it asks it", { timeout: 8000 }, async (c) => {
  const t = unpriced(); c.after(() => t.job.stop()); await t.until("paused");
  t.choose("m2", null); t.job.goOn(); if (t.job.state.status !== "paused") await t.until("paused");
  assert.match(t.job.state.notice, /^No price is known for m2,/); assert.equal(t.sent(), 0);
  t.job.goOn(); await t.job.finished; assert.deepEqual([t.job.state.status, t.sent()], ["done", 3]);
});
test("a request and what counts for it are of the model chosen at one moment", () => {
  let chosen = { model: "one", key: "", provider: { id: "p", name: "P", style: "chat" as const, url: "https://a.example", models: [] } };
  const spent: Priced[] = [], price = (m: { model: string }) => ({ name: m.model, price: () => null });
  const m = counted(() => chosen, price, (of) => { spent.push(of); });
  chosen = { ...chosen, model: "two" }; m.spend!();
  assert.deepEqual([m.model, spent[0].name, spent[0].now!().name], ["one", "one", "two"]);
});
test("cache tokens are priced as what they are if the price is known, else the amount is an upper limit", async () => {
  const t = async (price: { input: number; output: number; read?: number; write?: number }) => {
    let job!: ReturnType<typeof setup>;
    job = setup({}, async () => { job.job.spend("acts", { name: "m", price: () => price })({ input: 3_000_000, output: 0, read: 1_000_000, write: 1_000_000 }); return { done: "Read." }; }); await job.job.finished;
    return [job.job.state.used!.acts.cost, job.job.state.used!.acts.most ?? 0];
  };
  assert.deepEqual(await t({ input: 1, output: 5, read: 0.1, write: 1.25 }), [2.35, 0]);
  assert.deepEqual(await t({ input: 1, output: 5 }), [4, 1]);          // a read at most as input, a write at most twice that
  assert.deepEqual(await t({ input: 0, output: 0 }), [0, 0]);
});
const sleeps = (ms: number) => new Promise((r) => setTimeout(r, ms));
test("a step with an effect is written down before it goes out, and taken back if it did not happen", async () => {
  for (const [commit, after] of [[{}, []], [{ ok: false, why: "the page changed" }, [["", 1]]]] as const) {
    const kept: [string, number][] = []; let commits = () => 0;
    const t = setup({ commit }, async (_, last) => (last ? null : { id: 1 }), undefined, undefined, 0, { keepStep: async (step) => { await sleeps(30); kept.push([step, commits()]); } });
    commits = () => t.seen.filter((x) => x === "commit").length;
    await t.until("waiting"); t.job.reply(t.job.state.ask!.id, true, true); await t.job.finished;
    assert.deepEqual(kept, [["Clicked “Pay”", 0], ...after]); assert.equal(commits(), 1);
  }
});
test("a step without an outcome goes with every write: after a further instruction, and when its page did not open", async () => {
  const t = setup({ commit: { ms: 300 } }, async (_, last) => (last ? null : { id: 1 })); await t.until("waiting"); t.job.reply(t.job.state.ask!.id, true, true);
  while (!t.seen.includes("commit")) await sleeps(5);
  assert.ok(t.job.instruct("and then look at the receipt")); assert.equal(t.job.openStep, "Clicked “Pay”"); await t.job.finished; assert.equal(t.job.openStep, "");
  const open = { ok: false, why: "the page did not open: net::ERR_ABORTED" }, lost = setup({ open }, async (_, last) => (last ? { done: "ok" } : { id: 0, act: { do: "open", text: "https://shop.example/delete/entry" } }), undefined, undefined, 0, { mode: "all" }); await lost.job.finished;
  assert.equal(lost.job.state.status, "done"); assert.equal(lost.job.openStep, "Opened shop.example/delete/entry, but the page did not open");
});
test("a Keychain that hangs holds up neither the step for long nor Stop", async () => {
  const hangs = { keepStep: () => new Promise<void>(() => {}) }, run = async () => { const t = setup({}, undefined, undefined, undefined, 0, hangs); await t.until("waiting"); t.job.reply(t.job.state.ask!.id, true, true); return t; };
  let t = await run(), from = Date.now(); await t.job.finished; assert.ok(Date.now() - from < 5000); assert.equal(t.seen.filter((x) => x === "commit").length, 1);
  t = await run(); await sleeps(50); from = Date.now(); t.job.stop(); await t.job.finished; assert.ok(Date.now() - from < 1000); assert.equal(t.seen.filter((x) => x === "commit").length, 0);
});
test("when a job began, when its answer was there and when it ended are three different times", async () => {
  const t = setup({}, async () => ({ done: "Nine" }), undefined, undefined, 60000); await t.until("open");
  const open = { ...t.job.state.times! }; assert.ok(open.started <= open.answered! && !open.ended);
  t.job.stop(); await t.job.finished; assert.deepEqual({ ...t.job.state.times, ended: 0 }, { ...open, ended: 0 }); assert.ok(t.job.state.times!.ended! >= open.answered!);
});

/** A job with a field that is typed into and a button that sends it, and a list of websites that may get text. */
const field = { ...facts, label: "Note", role: "input", type: "text", page: "https://shop.example/x", goes: "" }, go = { ...facts, label: "Look", type: "submit", page: field.page, submits_to: "https://shop.example/found", form: [["q", "hi"]], texts: [["q", "hi"]] };
function strict(steps: object[], prepare: (n: number) => object = () => field, x: Extra & { known?: string[]; given?: string; title?: string; links?: object[] } = {}) {
  const { known = [], given = "", links = [], ...extra } = x, answers: Record<string, any> = { view: { page: field.page, elements: [{ id: 1, label: "Note" }, ...links] }, open: {} }, log: any[] = []; let n = 0;
  const harmless: Judge = async () => ({ level: "harmless", covered: true, why: "" });
  const t = setup(answers, async (_, last) => { if (last) log.push(last); if (n >= steps.length) return null; answers.prepare = { nonce: "n", facts: prepare(n) }; return { id: 1, act: steps[n++] } as any; }, undefined, harmless, 0, { ...extra, receivers: { known: () => known, given } });
  /** Every question until the job ends. `reply` says yes or no, and whether for the job. */
  const all = async (reply: (a: any, i: number) => [boolean, boolean?] | void = () => [true]) => {
    const asked: string[] = []; let was = "";
    const look = () => { const a = t.job.state.ask as any; if (!a || a.id === was) return; was = a.id; asked.push(a.to ? `to ${a.to.join("+")}` : a.act.do); const r = reply(a, asked.length - 1); if (r) setImmediate(() => t.job.reply(a.id, r[0], !!a.heavy, !!r[1] && a.repeat)); };
    t.job.on("state", look); look(); await t.job.finished; return asked;
  };
  return { ...t, all, log, known, commits: () => t.seen.filter((x) => x === "commit").length };
}
const hi = { do: "type", text: "hi" }, SHOP = "to https://shop.example";
test("text to a new website asks first, with the whole text, also if the second model finds it harmless", async () => {
  const long = "word ".repeat(900), t = strict([{ do: "type", text: long }]); await t.until("waiting"); const a = t.job.state.ask!;
  assert.deepEqual([a.to, a.repeat, a.heavy, a.reasons, (a.act as any).text], [["https://shop.example"], true, false, [], long]); assert.equal(t.job.state.newSites, true); assert.equal(t.commits(), 0);
  assert.deepEqual(await t.all(), [SHOP]); assert.equal(t.job.state.status, "done"); assert.equal(t.commits(), 1);
  const off = setup({ view: { elements: [{ id: 1, label: "Note" }] }, prepare: { nonce: "n", facts: field } }, async (_, last) => (last ? null : { id: 1, act: hi as any }), undefined, async () => ({ level: "harmless", covered: true, why: "" })); await off.job.finished;
  assert.equal(off.job.state.status, "done"); assert.equal(off.job.state.newSites, undefined, "switched off: nothing asks");
});
test("allowed once asks again, allowed for the job does not, and refused does nothing", async () => {
  assert.deepEqual(await strict([hi, hi]).all(), [SHOP, SHOP]);
  const t = strict([hi, { do: "type", text: "something else" }]); let listed: string[] = []; t.job.on("state", (s) => { if (s.allowed.length) listed = s.allowed; });
  assert.deepEqual(await t.all(() => [true, true]), [SHOP]); assert.equal(t.commits(), 2); assert.deepEqual(listed, ["Text to https://shop.example"]);
  const no = strict([hi]); assert.deepEqual(await no.all(() => [false]), [SHOP]); assert.equal(no.commits(), 0); assert.notEqual(no.job.state.status, "done");
});
test("the answer is only about the website: a step that asks anyway asks as well, and no other approval answers this one", async () => {
  const pay = { ...go, label: "Pay now" }; assert.deepEqual(await strict([{ do: "click" }], () => pay).all(), [SHOP, "click"]);
  assert.deepEqual(await strict([hi], () => field, { mode: "ask" }).all(), [SHOP, "type"]); assert.deepEqual(await strict([hi, hi], () => field, { mode: "ask" }).all(() => [true, true]), [SHOP, "type"]);
  // The click is approved for the job, the website is not.
  assert.deepEqual(await strict([{ do: "click" }, { do: "click" }], () => ({ ...go, label: "Send", near: "" }), { words: ["send"] }).all((a) => [true, !a.to]), [SHOP, "click", SHOP]);
});
test("what the form sends is checked again: another website than at typing asks, the same one does not", async () => {
  const t = strict([hi, { do: "click" }, { do: "click" }], (n) => (n === 0 ? field : n === 1 ? go : { ...go, submits_to: "https://other.example/in" }));
  assert.deepEqual(await t.all(() => [true, true]), [SHOP, "to https://other.example"]);
  assert.deepEqual(await strict([hi], () => ({ ...field, goes: "https://other.example/in" })).all(), ["to https://shop.example+https://other.example"]);
  assert.deepEqual(await strict([{ do: "click" }], () => ({ ...go, texts: [] })).all(), [], "nothing was entered");
  const { goes: _, ...silent } = field; assert.deepEqual(await strict([hi], () => silent).all((a) => (assert.equal(a.repeat, false), [true])), ["to https://shop.example+an unknown address"]);
});
test("the list of the workspace: exact websites need no question, others do, and one that is taken off counts at once", async () => {
  assert.deepEqual(await strict([hi], () => field, { known: ["https://shop.example"] }).all(), []);
  for (const known of ["https://www.shop.example", "https://shop.example:8443", "http://shop.example", "https://example"]) assert.deepEqual(await strict([hi], () => field, { known: [known] }).all(), [SHOP], known);
  const known = ["https://shop.example"], t = strict([hi, hi], (n) => { if (n) known.length = 0; return field; }, { known }); assert.deepEqual(await t.all(), [SHOP]);
  // Taken off after the check and before the step: it does not happen.
  let looks = 0; const late = ["https://shop.example"], u = strict([hi], () => field, { known: late }); const has = late.includes.bind(late); late.includes = (x) => (looks++ ? false : has(x)); await u.all(); assert.equal(u.commits(), 0); assert.match(u.log[0].why, /taken back/);
});
test("Ask Again while the step itself is still in question: what was allowed for the job a moment ago does not count any more", async () => {
  const pay = { ...go, label: "Pay now" }, t = strict([{ do: "click" }], () => pay), asked = await t.all((a) => { if (!a.to) t.job.forget(); return [true, !!a.to]; });
  assert.deepEqual(asked, [SHOP, "click"]); assert.equal(t.commits(), 0); assert.match(t.log[0].why, /taken back/); assert.equal(t.job.state.steps.length, 0);
});
test("the question about a website is no answer to the one after 50 steps", async () => {
  let n = 0; const answers: Record<string, any> = { view: { page: field.page, elements: [{ id: 1, label: "Note" }] } }, t = setup(answers, async () => { if (n++ > 50) return null; answers.prepare = { nonce: "n", facts: n > 50 ? field : { ...facts, label: `Show ${n}`, type: "button", page: field.page } }; return { id: 1, act: n > 50 ? hi : { do: "click" } } as any; }, undefined, async () => ({ level: "harmless", covered: true, why: "" }), 0, { receivers: { known: () => [], given: "" } });
  const asked: string[] = []; t.job.on("state", (s) => { const a = s.ask as any; if (a && asked.at(-1) !== a.id) { asked.push(a.to ? "to" : a.reasons.join(), a.id); setImmediate(() => t.job.reply(a.id, true)); } }); await t.job.finished;
  assert.equal(asked[0], "to"); assert.match(asked[2], /50 steps in a row/);
});
test("words that only look like a hidden login are text like any other", async () => {
  assert.deepEqual(await strict([{ do: "click" }], () => ({ ...go, texts: [["q", "<user name>"]] })).all(), [SHOP]);
});
test("more text than a question can show is not sent, unless the website is allowed already", async () => {
  const big = { ...go, goes: go.submits_to, more: true }, t = strict([{ do: "click" }], () => big); assert.deepEqual(await t.all(), []); assert.equal(t.commits(), 0); assert.match(t.log[0].why, /more text than a question/);
  const u = strict([{ do: "click" }], () => big, { known: ["https://shop.example"] }); await u.all(); assert.equal(u.commits(), 1);
});
test("the guest is told to look for receivers only if the question is on", async () => {
  const t = strict([hi]); await t.all(); assert.equal(t.acts[0].sites, true); const off = setup(); await off.until("waiting"); assert.equal("sites" in off.acts[0], false); const free = strict([hi], () => field, { mode: "all" }); await free.all(); assert.equal("sites" in free.acts[0], false); off.job.stop(); await off.job.finished;
});
test("without https nobody knows who it is the next time: allowed only once", async () => {
  const t = strict([hi], () => ({ ...field, page: "http://shop.example/x" })); await t.until("waiting"); const a = t.job.state.ask!; assert.deepEqual([a.to, a.repeat], [["http://shop.example"], false]);
  assert.equal(t.job.reply(a.id, true, false, true), false); t.job.stop(); await t.job.finished;
});
test("an address: free as the person wrote it or as a link of the page, asked if the agent made it, and neither makes the website known", async () => {
  const open = (text: string) => ({ do: "open", text }), to = "to https://a.example", run = async (steps: object[], x: object = {}) => (await strict(steps, () => ({ ...field, page: "https://a.example/x" }), x).all()).filter((s) => s.startsWith("to "));
  assert.deepEqual(await run([open("https://a.example/")]), [to]); assert.deepEqual(await run([open("https://a.example/?q=secret")], { given: "Begin at https://a.example/" }), [to]);
  assert.deepEqual(await run([open("https://a.example/"), hi], { given: "Begin at a.example." }), [to], "typing there still asks");
  const links = [{ id: 2, label: "More", href: "https://a.example/more" }]; assert.deepEqual(await run([open("https://a.example/more")], { links }), []); assert.deepEqual(await run([open("https://a.example/more?x=1")], { links }), [to]);
  assert.deepEqual(await run([open("https://a.example/?q=secret")], { known: ["https://a.example"] }), []);
});
test("the words of the person: an instruction counts in their own job, in one of another program only what the workspace says", async () => {
  for (const [client, asks] of [["", 0], ["Tester", 1]] as const) {
    const said = "https://a.example/list", t = strict([{ do: "open", text: said }], () => field, client ? { client } : {}); Object.assign(t.job.state, { added: [said] });
    assert.equal((await t.all()).filter((s) => s.startsWith("to ")).length, asks, client);
  }
  assert.deepEqual((await strict([{ do: "open", text: "https://a.example/list" }], () => field, { client: "Tester", given: "Use https://a.example/list" }).all()).filter((s) => s.startsWith("to ")), []);
});
test("everything allowed suspends it; a new instruction, another mode or Ask Again ends what was allowed for the job", async () => {
  assert.deepEqual(await strict([hi], () => field, { mode: "all" }).all(), []); assert.deepEqual(await strict([hi, hi, hi]).all(() => [true, true]), [SHOP]);
  for (const how of ["forget", "instruct", "mode"]) {
    let done = false; const u = strict([hi, hi, hi]); u.job.on("state", (s) => { if (!done && s.allowed.length && s.steps.length) { done = true; queueMicrotask(() => how === "forget" ? u.job.forget() : how === "instruct" ? u.job.instruct("Go on") : u.job.setMode("ask")); } });
    const again = await u.all((a, i) => [true, !i]); assert.ok(again.filter((s) => s === SHOP).length > 1, how); assert.deepEqual(u.job.state.allowed, []);
  }
});
test("a new instruction while the question about a website is open: the step does not happen, and nothing was allowed", async () => {
  const t = strict([hi]); await t.until("waiting"); const a = t.job.state.ask!; t.job.instruct("Do something else"); assert.equal(t.job.reply(a.id, true, false, true), false);
  await t.job.finished; assert.equal(t.commits(), 0); assert.deepEqual(t.job.state.allowed, []);
});
/** A step that sends a form, in a job whose check runs into the limit: the question about the website comes before the check. Every question is answered with yes. */
function sending(known: string[]) {
  let t!: ReturnType<typeof setup>, plans = 0, was = "";
  const asked: string[] = [], send = { ...go, submits_to: "https://other.example/in" };
  const planner: Planner = async () => { t.job.spend("acts"); return ++plans <= 2 ? { id: 1, act: { do: "click" } } as any : { done: "Done." }; };
  const second: Judge = async () => { t.job.spend("checks"); return { level: "harmless", covered: true, why: "" }; };
  t = setup({ view: { page: field.page, elements: [{ id: 1, label: "Look" }] }, prepare: { nonce: "n", facts: send } }, planner, undefined, second, 0, { calls: 1, receivers: { known: () => known, given: "" } });
  t.job.on("state", () => { const a = t.job.state.ask; if (a && a.id !== was) { was = a.id; asked.push(a.to ? `to ${a.to.join("+")}` : a.act.do); queueMicrotask(() => t.job.reply(a.id, true, !!a.heavy)); } });
  /** Continue, until the job stands again or has ended. */
  const on = async () => { t.job.goOn(); while (["running", "waiting"].includes(t.job.state.status)) await once(t.job, "state"); };
  return { ...t, on, asked, commits: () => t.seen.filter((x) => x === "commit").length };
}
const BOTH = "to https://shop.example+https://other.example";
test("a step that was allowed for its website and then waits at a limit goes out after Continue without that question again", { timeout: 8000 }, async (c) => {
  const t = sending([]); c.after(() => t.job.stop()); await t.until("paused"); assert.deepEqual([t.asked, t.commits()], [[BOTH], 0]);
  await t.on(); assert.deepEqual([t.asked, t.commits(), t.job.state.status], [[BOTH], 1, "paused"]);
});
test("a website taken off the list while a step waits at a limit: the step does not go out before the person is asked about it", { timeout: 8000 }, async (c) => {
  const known = ["https://shop.example", "https://other.example"], t = sending(known); c.after(() => t.job.stop()); await t.until("paused"); assert.deepEqual([t.asked, t.commits()], [[], 0]);
  known.length = 0; await t.on(); assert.deepEqual([t.asked, t.commits(), t.job.state.status], [[], 0, "paused"]);
  await t.on(); assert.deepEqual(t.asked, [BOTH]);                         // planned again: now the website is asked about
});
test("the same model name at another provider or address is another model: the limit in money stays over the change", { timeout: 8000 }, async (c) => {
  const role = (id: string, url: string) => ({ model: "a/m", key: "", provider: { id, name: id, style: "chat" as const, url, models: ["a/m"] } });
  const local = role("p", "http://127.0.0.1:4000/v1");
  for (const other of [role("q", "http://127.0.0.1:4000/v1"), role("p", "https://openrouter.ai/api/v1")]) {
    let chosen = local, t!: ReturnType<typeof setup>, sent = 0;
    const planner: Planner = async () => {
      const took = counted(() => chosen, (m) => ({ name: m.model, sends: m.provider.url.includes("openrouter.ai"), price: () => (m.provider.id === "q" ? { input: 2, output: 0 } : null) }), (of) => t.job.spend("acts", of)).spend!()!;
      sent++; took({ input: 1_000_000, output: 0, cost: 2 }); return sent < 3 ? { id: 1 } : { done: "Read." };
    };
    t = setup({ view: { elements: [{ id: 1, label: "Pay", role: "button", type: "", href: "" }] } }, planner, undefined, undefined, 0, { mode: "all", money: 1 }); c.after(() => t.job.stop());
    await t.until("paused"); assert.match(t.job.state.notice, /^No price is known for a\/m,/);
    chosen = other; t.job.goOn(); await t.until("running"); while (t.job.state.status === "running") await once(t.job, "state");
    assert.deepEqual([t.job.state.status, sent, t.job.state.notice], ["paused", 1, "This job reached its limit of $1.00: about $2.00 by estimate. Continue allows $1.00 more."], other.provider.url);
    t.job.stop(); await t.job.finished;
  }
});
test("a job that a rule of the app ends says why", async () => {
  const t = setup(); await t.until("waiting");
  t.job.stop("No answer for 24 hours. Earlier steps may have run."); await t.job.finished;
  assert.deepEqual([t.job.state.status, t.job.state.why], ["stopped", "No answer for 24 hours. Earlier steps may have run."]);
  assert.equal(t.seen.filter((x) => x === "commit").length, 0);
});

test("a job that must not allow everything never does, whoever asks for it", async () => {
  const t = setup({}, undefined, undefined, undefined, 0, { noAll: true }); await t.until("waiting");
  t.job.setMode("all"); assert.equal(t.job.state.mode, "usual"); assert.ok(t.job.state.ask, "the question stays"); assert.equal(t.job.state.noAll, true);
  t.job.stop(); await t.job.finished;
});

test("before each model call the app has its say: a job whose time is over asks no model again", async () => {
  let over = false;
  const t = setup({}, undefined, undefined, undefined, 0, { still: () => { if (over) t.job.stop("Too late."); } }); await t.until("waiting");
  t.job.spend("acts"); over = true;
  assert.throws(() => t.job.spend("acts")); assert.equal(t.job.state.used!.acts.calls, 1, "it was not counted, so it did not go out");
  await t.job.finished; assert.deepEqual([t.job.state.status, t.job.state.why], ["stopped", "Too late."]);
});
