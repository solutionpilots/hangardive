// The log of a job, what is kept of other programs and deleted jobs, and the window that shows both.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { duplexPair, type Duplex } from "node:stream";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { chromium } from "playwright-core";
import { activityFile, asText, look, readQuery, rowsOf, type Line } from "../src/app/activity.ts";
import { Bridge, Denied } from "../src/app/bridge.ts";
import { jobList, type Listed } from "../src/app/history.ts";
import { Job, type Extra, type Judge, type Planner, type Status } from "../src/core/job.ts";
import { JobLog, LINES, readLog, type Entry } from "../src/core/log.ts";

const DAY = 24 * 3600000, PASS = "s3cret p@ss", SITE = "https://shop.example";
/** A guest with one page that has one element. */
function setup(planner: Planner, second: Judge | null = null, extra: Extra = {}, more: Record<string, object> = {}) {
  const [host, guest] = duplexPair() as [Duplex, Duplex]; let key: Buffer, run = "", gone = () => {};
  const facts = { label: "Pay", role: "button", type: "", secret: false, disabled: false, page: `${SITE}/cart`, query: "", href: "", submits_to: "", form: [], dialog: "", near: "", same: "", choice: "", ...more.facts };
  guest.on("error", () => {}); host.on("error", () => {});
  createInterface({ input: guest }).on("line", (l) => {
    const m = JSON.parse(l); if (!run) { key = Buffer.from(m.key, "hex"); run = m.run; return; }
    const b = JSON.parse(m.body), plain: Record<string, object> = { view: { title: "", page: `${SITE}/cart`, query: "", doc: "d", text: "x", elements: [{ id: 1, label: facts.label }] }, screen: { jpeg: "AAAA", point: [0.5, 0.5] }, prepare: { nonce: "n", facts }, commit: {} };
    const body = JSON.stringify({ ok: true, ...plain[b.do], ...more[b.do] });
    guest.write(JSON.stringify({ run, seq: m.seq, body, mac: createHmac("sha256", key).update(`guest|${run}|${m.seq}|${body}`).digest("hex") }) + "\n");
  });
  const job = new Job("Pay the bill", () => ({ line: host, gone: new Promise<void>((r) => (gone = r)), end: () => { host.destroy(); gone(); } }), planner, 5, undefined, second, false, extra);
  const until = async (s: Status) => { while (job.state.status !== s) await once(job, "state"); }, texts = (what?: string) => job.listed().log!.filter((e) => !what || e.what === what).map((e) => e.text);
  return { job, until, texts };
}
const click: Planner = async (_, last) => (last ? { done: "Paid." } : { id: 1 });
const listed = (id: string, more: Partial<Listed> = {}): Listed => ({ id, title: `Job ${id}`, status: "done", page: "", ask: null, help: "", notice: "", why: "", allowed: [], hosts: [], answer: "", client: "", added: [], mode: "usual", steps: [], ...more });
function place() {
  const dir = mkdtempSync(join(tmpdir(), "a-")), key = { there: true }, clock = { now: Date.now() };
  const crypt = { ready: async () => key.there, seal: async (t: string) => Buffer.from(`sealed${t}`), open: async (b: Buffer) => { const t = b.toString(); if (!key.there || !t.startsWith("sealed")) throw new Error("no"); return t.slice(6); } };
  return { dir, key, clock, crypt, start: (tell?: () => void) => activityFile(dir, crypt, tell, { now: () => clock.now, wait: 5 }), files: () => readdirSync(dir).sort(), end: () => rmSync(dir, { recursive: true, force: true }) };
}

test("the log says who started a job, what was asked, who decided, what was contacted and how it ended", async () => {
  const t = setup(click, null, { client: "Claude Code", connected: true }); await t.until("waiting");
  t.job.contacted("shop.example", true); t.job.contacted("shop.example", true); t.job.contacted("ads.example:443", false);
  t.job.reply(t.job.state.ask!.id, true, true); await t.job.finished;
  const log = t.job.listed().log!; assert.ok(log.every((e, i) => e.at > 0 && (!i || e.at >= log[i - 1]!.at)));
  assert.deepEqual(t.texts("control"), ["Handed over by “Claude Code”, a connected program", "Questions: Auto", "Ended: done"]); assert.deepEqual(t.texts("instruction"), ["Pay the bill"]); assert.deepEqual(t.texts("answer"), ["Paid."]);
  assert.deepEqual(t.texts("site"), ["Contacted shop.example", "Refused ads.example:443"]);      // each once
  const [asked, said] = t.texts("approval"); assert.match(asked!, /^Asked: Click “Pay” on shop\.example\. Reasons: /); assert.match(said!, /^You allowed it/);
  assert.deepEqual(log.filter((e) => e.what === "step").map((e) => [e.text, e.by]), [["Clicked “Pay” on shop.example", "You allowed it"]]);
  assert.deepEqual(t.job.state.steps.map((s) => s.text), ["Clicked “Pay”"]); assert.ok(!("log" in t.job.state));      // the window gets no log with every change
  for (const [extra, says] of [[{ client: "X" }, /^Handed over by “X”, which only gives itself this name$/], [{}, /^Started by you$/]] as const) { const o = setup(click, null, extra); assert.match(o.texts("control")[0]!, says); o.job.stop(); await o.job.finished; }
});
test("a step says whether the second model, an earlier yes or no question at all let it run, and a refusal is there, too", async () => {
  const by = async (mode: "usual" | "all", second: Judge | null, label = "Show more", yes = true, forJob = false, times = 1) => {
    let n = 0; const t = setup(async () => (n++ < times ? { id: 1 } : null), second, { mode }, { facts: { label } }), seen = new Set<string>();
    t.job.on("state", (s) => { if (s.ask && !seen.has(s.ask.id)) { seen.add(s.ask.id); setImmediate(() => t.job.reply(s.ask.id, yes, true, forJob)); } }); await t.job.finished;
    return [...t.job.listed().log!.filter((e) => e.what === "step").map((e) => e.by), ...t.texts("approval").filter((x) => !x.startsWith("Asked"))];
  };
  assert.deepEqual(await by("usual", async () => ({ level: "harmless", covered: true, why: "" })), ["The second model found it harmless"]); assert.deepEqual(await by("all", null, "Pay"), ["Everything was allowed"]);
  assert.deepEqual(await by("usual", async () => ({ level: "important", covered: true, why: "it uploads" }), "Upload", true, true, 2), ["You allowed it", "You had allowed this for the rest of the job", "You allowed it for the rest of the job"]);
  assert.deepEqual(await by("usual", null, "Pay", false), ["You refused"]);
});
test("the question and the step name what else a click presses, uncut, also in the export and when it did not happen", async () => {
  const outer = `Invoice for ${"the parcels of this month ".repeat(8)}Pay now`, facts = { label: "View invoice", also: [["button", outer], ["link", "Shop"]] }, says = `“View invoice”, which also presses “${outer}” and “Shop” on shop.example`;
  const t = setup(click, null, {}, { facts }); await t.until("waiting"); t.job.reply(t.job.state.ask!.id, true, true); await t.job.finished;
  const log = t.job.listed().log!; assert.ok(log.some((e) => e.what === "approval" && e.text.startsWith(`Asked: Click ${says}. Reasons: `) && e.text.includes("Paying")), t.texts("approval").join("\n"));
  assert.equal(log.find((e) => e.what === "step")!.text, `Clicked ${says}`); assert.equal(log.find((e) => e.what === "step")!.by, "You allowed it");
  assert.ok(asText(t.job.listed()).includes(`Clicked ${says}`)); assert.ok(readLog(JSON.parse(JSON.stringify(t.job.listed()))).log!.some((e) => e.text === `Clicked ${says}`));
  let n = 0; const not = setup(async () => (n++ ? { done: "ok" } : { id: 1 }), null, {}, { facts, commit: { ok: false, why: "the page changed" } }); await not.until("waiting"); not.job.reply(not.job.state.ask!.id, true, true); await not.job.finished;
  assert.equal(not.texts("step")[0], `Not carried out: Clicked ${says}, but the page changed`);
});

test("Enter names the button that sends the form, in the question, the step and the outcome that is unclear", async () => {
  for (const [also, says] of [[[], "“Email”, which presses “Pay now” on shop.example"], [[["button", "Remove"]], "“Email”, which presses “Pay now” and also “Remove” on shop.example"]] as const) {
    const enter = () => { let n = 0; return async () => (n++ ? { done: "ok" } : { id: 1, act: { do: "enter" as const } }); }, facts = { label: "Email", role: "textbox", choice: "Pay now", also };
    const t = setup(enter(), null, {}, { facts }); await t.until("waiting"); t.job.reply(t.job.state.ask!.id, true, true); await t.job.finished;
    assert.ok(t.texts("approval")[0]!.startsWith(`Asked: Press Enter in ${says}. Reasons: `), t.texts("approval")[0]); assert.equal(t.texts("step")[0], `Pressed Enter in ${says}`);
    const lost = setup(enter(), null, {}, { facts, commit: { ok: false, unsure: true, why: "no answer" } }); await lost.until("waiting"); lost.job.reply(lost.job.state.ask!.id, true, true); await lost.job.finished;
    assert.equal(lost.job.state.status, "unclear"); assert.ok(lost.texts("control").at(-1)!.includes(`Pressed Enter in ${says}`), lost.texts("control").at(-1));
  }
});

test("a job that a program stops names the program in the log, and no rule as the reason", async () => {
  const folder = mkdtempSync(join(tmpdir(), "a-")), t = setup(click, null, { client: "Tester" });
  const bridge = new Bridge(folder, { allowed: async () => "yes", mayAll: () => false, start: async () => t.job });
  await new Promise((r) => setTimeout(r, 100)); const s = connect(bridge.path), lines = createInterface({ input: s })[Symbol.asyncIterator]();
  const ask = async (tool: string, args: object) => { s.write(JSON.stringify({ id: 1, tool, client: "Tester", args }) + "\n"); return JSON.parse((await lines.next()).value as string); };
  try {
    const { ok } = await ask("start_job", { task: "Pay the bill" }); await t.until("waiting"); assert.ok((await ask("stop_job", { job: ok.job })).ok); await t.job.finished;
    assert.equal(t.job.state.status, "stopped"); assert.equal(t.job.state.why, ""); assert.deepEqual(t.texts("control").slice(-2), ["Told to stop by “Tester”", "Ended: stopped"]);
  } finally { t.job.stop(); s.destroy(); bridge.close(); rmSync(folder, { recursive: true, force: true }); }
});

test("a job from a schedule says so, also when its time is over and once it is deleted", async () => {
  const t = setup(click, null, { noAll: true }); await t.until("waiting"); t.job.stop("No answer for 24 hours."); await t.job.finished;
  assert.equal(t.texts()[0], "Started by a schedule that you confirmed"); assert.deepEqual(t.texts("control").slice(-2), ["Told to stop by HangarDive", "Ended: stopped, No answer for 24 hours."]);
  const p = place(); try {
    const f = p.start(); await f.load(); f.gone(t.job.listed(), "deleted"); await f.flush(); const again = p.start(); await again.load();
    assert.deepEqual(look([], again.view(), readQuery({ what: "gone" })).rows.map((r) => r.text), ["A job was deleted, with its log. A schedule had started it"]);
  } finally { p.end(); }
});
test("taking over, giving back, instructions, other questions and Stop are in the log, and nothing the person typed", async () => {
  const t = setup(async () => ({ id: 1 })); await t.until("waiting"); t.job.take(); await t.until("takeover"); assert.equal(t.texts("approval").at(-1), "The question went away without an answer");
  t.job.input([{ t: "key", down: true, key: "h", code: "KeyH", vk: 72, text: "hunter2", repeat: false, mods: 0 }]); t.job.give(); await t.until("waiting");
  const before = t.job.logged; t.job.instruct("Only the first one", "Claude Code"); assert.ok(t.job.logged > before); await t.until("waiting"); t.job.setMode("ask"); await t.until("waiting"); t.job.stop("", "you"); await t.job.finished;
  assert.equal(t.texts("approval").at(-1), "The question went away without an answer"); assert.equal(t.texts("approval").filter((x) => x.startsWith("Asked")).length, t.texts("approval").filter((x) => !x.startsWith("Asked")).length);      // each question with one end
  const all = JSON.stringify(t.job.listed().log); for (const x of ["You took over", "You gave back", "Questions: Ask about everything", "Told to stop by you", "Ended: stopped"]) assert.ok(all.includes(x), x); assert.ok(!all.includes("hunter2"));
  assert.deepEqual(t.job.listed().log!.filter((e) => e.what === "instruction").map((e) => [e.text, e.by]), [["Pay the bill", undefined], ["Only the first one", "From “Claude Code”"]]);
});
test("scrolling is one line for a series, and one that did not happen says so", async () => {
  const run = async (scroll: object) => { let n = 0; const t = setup(async () => (n++ < 2 ? { scroll: "down" } : null), null, {}, { scroll }); await t.job.finished; return t.texts("step"); };
  assert.deepEqual(await run({ ok: false, why: "another page is open" }), Array(2).fill("Tried to scroll the page: another page is open")); assert.deepEqual(await run({}), ["Scrolled through the page"]);
  let n = 0; assert.deepEqual(await run({ get ok() { return n++ > 0; }, why: "it moved" }), ["Tried to scroll the page: it moved", "Scrolled through the page"]);
});
test("a saved login is named with its website, and what it filled in is in no line, also not in one from before", async () => {
  const login = { id: "l", name: "Shop", sites: [SITE], source: "keychain" as const, ref: "r" }; let n = 0, clean = false, written = Infinity;
  const field = { label: "Password", role: "input", type: "password", secret: true, choice: "password", signin: "d:f", submits_to: `${SITE}/in`, alone: true, form: [["Password", "<secret>"]] };
  const t = setup(async () => (n++ ? { done: `The page says ${PASS}` } : { id: 1, act: { do: "login", text: "Shop" } }), null, { logins: () => [login], read: async () => PASS, keepStep: async () => { clean ||= t.job.logged > written && t.texts().includes("Read <password>") && !t.texts("login").length; await new Promise((ok) => setTimeout(ok, 20)); } }, { facts: field });
  t.job.jot("step", `Read ${PASS}`, `From “${PASS}”`); await t.until("waiting"); written = t.job.logged;
  // What was on the disk with it before is written anew before the login goes out.
    t.job.reply(t.job.state.ask!.id, true, true); await t.job.finished; assert.ok(clean); assert.ok(!JSON.stringify(t.job.listed()).includes(PASS));
  const log = t.job.listed().log!; assert.deepEqual(log.filter((e) => e.what === "login").map((e) => [e.text, e.by]), [["Filled in “Password” from the saved login “Shop” on shop.example", "You allowed it"]]);
  assert.match(t.texts("approval")[0]!, /from the saved login “Shop” on shop\.example/); assert.ok(!JSON.stringify(log).includes(PASS)); assert.ok(t.texts().includes("Read <password>") && t.texts().includes("The page says <password>"));
});
test("a long job keeps its newest lines and says how many are missing, and sites push nothing out", () => {
  const l = new JobLog(); for (let i = 0; i < LINES + 7; i++) l.add({ at: i, what: "step", text: `s${i}` }); for (let i = 0; i < 1000; i++) l.add({ at: 5, what: "site", text: `h${i}` });
  const { log, lost } = l.read(); assert.equal(log!.length, LINES + 1000); assert.equal(lost, 7); assert.equal(log!.find((e) => e.what === "step")!.text, "s7");
  const [gap] = rowsOf(listed("a", { log, lost })); assert.equal(gap!.what, "gap"); assert.match(gap!.text, /^7 earlier lines are missing/);
});
test("the log comes back from the disk with its job, only with parts of the right form, and also after a crash", async () => {
  const p = place(), log: Entry[] = [{ at: 1, what: "step", text: "Clicked", by: "You allowed it" }, { at: 2, what: "approval", text: `Typed sk-ant-${"a".repeat(30)}` }]; try {
    const s = jobList(p.dir, p.crypt, 1); await s.save([listed("a", { log, lost: 3, times: { started: 1, ended: 2 } }), listed("old")]); await s.running(listed("b", { log, times: { started: 1 } }), "Clicked “Pay”");
    assert.ok(!readdirSync(p.dir).some((f) => readFileSync(join(p.dir, f), "utf8").includes("sk-ant")));
    const { jobs } = await jobList(p.dir, p.crypt, 1).load(), get = (id: string) => jobs.find((j) => j.id === id)!; assert.deepEqual([get("a").log, get("a").lost], [[log[0], { ...log[1], text: "Typed <key>" }], 3]); assert.ok(!("log" in get("old")));
    assert.deepEqual(get("b").log!.slice(2).map((e) => e.text), ["On its way, and nobody knows whether it happened: Clicked “Pay”", "HangarDive was closed before it could keep the end of this job."]);
    assert.deepEqual(readLog({ log: [{ at: "x", what: "step", text: "a" }, { at: 1, what: "nonsense", text: "a" }, { at: 1, what: "step", text: 5 }, { at: 1, what: "step", text: "ok", by: 7, more: "x" }, null], lost: -1 }), { log: [{ at: 1, what: "step", text: "ok" }] }); assert.deepEqual(readLog({ log: "x" }), {});
  } finally { p.end(); }
});
test("a job from before there was a log says that its times and approvals are missing", () => {
  const rows = rowsOf(listed("a", { answer: "42", steps: [{ text: "Opened x", kind: "step" }, { text: "more", kind: "person" }] })); assert.deepEqual(rows.map((r) => r.what), ["gap", "instruction", "step", "instruction", "answer"]); assert.match(asText(listed("a", { steps: [{ text: "Opened x", kind: "step" }] })), /no time kept/);
});

test("other programs: who, which tool, when and whether it was allowed, and a program that keeps asking is one line", async () => {
  const p = place(); try {
    const s = p.start(); await s.load(); const at = p.clock.now;
    s.called("Claude Code", true, "start_job", "done"); for (let i = 0; i < 40; i++) { p.clock.now += 60000; s.called("Claude Code", true, "job_status", "done"); if (i % 2) s.called("Claude Code", false, "list_jobs", "denied"); }
    s.called("Claude Code", true, "start_job", "done"); s.called("Claude Code", true, "start_job", "done"); p.clock.now += 11 * 60000; s.called("Claude Code", true, "job_status", "done"); await s.flush();
    const kept = p.start(); await kept.load(); const { lines } = kept.view(); assert.deepEqual(lines, s.view().lines);
    assert.deepEqual(lines.map((l) => l.kind === "program" && [l.connected, l.tool, l.how, l.n]), [[true, "start_job", "done", undefined], [true, "job_status", "done", 40], [false, "list_jobs", "denied", 20], [true, "start_job", "done", undefined], [true, "start_job", "done", undefined], [true, "job_status", "done", undefined]]); assert.equal(lines[0]!.at, at);
    const texts = look([], kept.view(), readQuery({})).rows.map((r) => r.text); assert.ok(texts.includes("“Claude Code”, which only gives itself this name: list_jobs not allowed, 20 times")); assert.ok(texts.includes("“Claude Code”, a connected program: start_job carried out"));
  } finally { p.end(); }
});
test("lines go after 90 days, and too many of them leave a gap that is said", async () => {
  const p = place(); try {
    const s = p.start(); await s.load(); s.gone({ id: "a", client: "" }, "full"); s.gone({ id: "a", client: "" }, "deleted"); s.gone({ id: "a", client: "" }, "full");      // one that came back and was deleted then
    p.clock.now += 50 * DAY; s.gone({ id: "b", client: "Codex" }, "full"); await s.flush();
    const texts = () => look([], s.view(), readQuery({ what: "gone" })).rows.map((r) => r.text); assert.deepEqual(texts(), ["A job and its log are gone, as only the last 30 jobs are kept. “Codex” had started it", "A job was deleted, with its log. You had started it"]);
    const early = p.start(), opening = early.load(); early.gone({ id: "b", client: "Codex" }, "deleted"); await opening; assert.deepEqual(early.view().lines.flatMap((l) => (l.kind === "gone" && l.id === "b" ? [l.why] : [])), ["deleted"]);      // while the file is still being read
    p.clock.now += 41 * DAY; assert.equal(texts().length, 1); await s.flush(); assert.ok(!readFileSync(join(p.dir, "activity"), "utf8").includes('"id":"a"')); const next = p.start(); await next.load(); assert.equal(next.view().lines.length, 1); assert.ok(!readFileSync(join(p.dir, "activity"), "utf8").includes('"id":"a"'));      // from the disk, too
    for (let i = 0; i < 5010; i++) next.called(`p${i}`, false, "list_jobs", "done"); const v = next.view(); assert.equal(v.lines.length, 5000); assert.equal(v.lost, 11); assert.ok(look([], v, readQuery({ what: "gap" })).rows[0]!.text.startsWith("11 earlier lines"));
  } finally { p.end(); }
});
test("without the Keychain nothing is written as plain text, and what could not be read is put aside, said and tried again", async () => {
  const p = place(), names = (l: Line[]) => l.map((x) => x.kind === "program" && x.program); try {
    let s = p.start(); await s.load(); s.called("One", true, "start_job", "done"); await s.flush(); p.key.there = false;
    s = p.start(); s.called("Early", true, "start_job", "done"); await s.load(); s.called("Two", true, "start_job", "done"); await s.flush(); assert.equal(s.open(), true); assert.equal(p.files().length, 1); assert.match(p.files()[0]!, /^activity\.unreadable-\d+$/);
    assert.match(look([], s.view(), readQuery({ what: "gap" })).rows.map((r) => r.text).join(), /only in memory.*Keychain.*could not be read|could not be read.*only in memory.*Keychain/); assert.equal(look([], s.view(), readQuery({ what: "gap", find: "in memory" })).rows.length, 1);
    p.key.there = true; await s.flush(); assert.equal(s.open(), false); assert.equal(s.view().trouble, ""); assert.equal(p.files().length, 2);
    s = p.start(); await s.load(); assert.deepEqual(names(s.view().lines).sort(), ["Early", "One", "Two"]); assert.deepEqual(p.files(), ["activity"]); assert.equal(s.view().unread, false);
    // Cut short after the new file was there and before the old one went: its lines and its gap count once.
    p.clock.now += 1000; const old = `activity.unreadable-${p.clock.now}`, line = { kind: "program", at: p.clock.now, program: "Old", connected: true, tool: "start_job", how: "done" }; writeFileSync(join(p.dir, old), `sealed${JSON.stringify({ lines: [line], lost: 7, lostAt: p.clock.now })}`);
    s = p.start(); await s.load(); assert.equal(s.view().lost, 7); writeFileSync(join(p.dir, old), `sealed${JSON.stringify({ lines: [line], lost: 7, lostAt: p.clock.now })}`); writeFileSync(join(p.dir, "activity"), `sealed${JSON.stringify({ lines: s.view().lines, lost: 7, lostAt: p.clock.now, took: [old] })}`);
    // The same if that new file could not be read for a while and was put aside itself.
    const later = `activity.unreadable-${p.clock.now + 1}`; renameSync(join(p.dir, "activity"), join(p.dir, later));
    s = p.start(); await s.load(); assert.equal(s.view().lost, 7); assert.equal(names(s.view().lines).filter((n) => n === "Old").length, 1); assert.deepEqual(p.files(), ["activity"]);
    // The old one goes on being tried for 90 days and then goes itself.
    writeFileSync(join(p.dir, `activity.unreadable-${p.clock.now - 91 * DAY}`), "x"); await p.start().load(); assert.deepEqual(p.files(), ["activity"]);
  } finally { p.end(); }
});
test("nobody waits for the file: a program has its answer before its call is written down", async () => {
  const p = place(); let sealed = 0; try {
    const s = activityFile(p.dir, { ...p.crypt, seal: async (t) => { sealed++; await new Promise((ok) => setTimeout(ok, 200)); return Buffer.from(t); } }, undefined, { wait: 5 }); await s.load();
    const t0 = performance.now(); for (let i = 0; i < 100; i++) s.called("x", true, "start_job", "done"); assert.ok(performance.now() - t0 < 50); assert.equal(s.open(), true); await new Promise((ok) => setTimeout(ok, 50)); assert.equal(sealed, 1); assert.equal(s.open(), true); await s.flush(); assert.equal(s.open(), false); assert.equal(sealed, 1); assert.ok(existsSync(join(p.dir, "activity")));
  } finally { p.end(); }
});
test("the bridge tells of each call with its outcome and never what was in it", async () => {
  const folder = mkdtempSync(join(tmpdir(), "a-")), calls: unknown[][] = []; let ok = true;
  const bridge = new Bridge(folder, { known: (k) => (k === "right" ? { name: "Codex", id: "1" } : null), allowed: async () => (ok ? "yes" : null), mayAll: () => false, called: (who, tool, how, at) => { calls.push([who.name, !!who.id, tool, how]); assert.ok(at <= Date.now()); throw new Error("a log that fails changes nothing"); },
    start: async (task) => { throw task === "denied" ? new Denied("no") : new Error("busy"); } }), error = console.error; console.error = () => {};
  try {
    await new Promise((r) => setTimeout(r, 100)); const s = connect(bridge.path), lines = createInterface({ input: s })[Symbol.asyncIterator](), ask = async (x: object) => { s.write(JSON.stringify({ id: 1, client: "Tester", ...x }) + "\n"); return JSON.parse(String((await lines.next()).value)); };
    assert.deepEqual((await ask({ tool: "list_jobs", key: "right" })).ok, []); await ask({ tool: "start_job", args: { task: "denied" } }); await ask({ tool: "start_job", args: { task: "x" } }); await ask({ tool: "my secret sk-1" }); await ask({ tool: "list_jobs", client: { toString: 1 } }); ok = false; await ask({ tool: "list_jobs", key: "wrong" });
    assert.deepEqual(calls, [["Codex", true, "list_jobs", "done"], ["Tester", false, "start_job", "denied"], ["Tester", false, "start_job", "failed"], ["Tester", false, "an unknown tool", "failed"], ["Unknown program", false, "list_jobs", "failed"], ["Tester", false, "list_jobs", "denied"]]); s.destroy();
  } finally { console.error = error; bridge.close(); rmSync(folder, { recursive: true, force: true }); }
});

test("everything by time, the newest first, with filters, search and a limit, and keys are replaced", () => {
  const key = `ghp_${"b".repeat(36)}`, a = listed("a", { log: [{ at: 10, what: "instruction", text: `Use ${key}` }, { at: 30, what: "step", text: "Clicked", by: "You allowed it" }] }), b = listed("b", { log: [{ at: 20, what: "site", text: "Contacted shop.example" }, { at: 40, what: "step", text: "Scrolled" }] });
  const file = { lines: [{ kind: "program", at: 25, program: "Codex", connected: true, tool: "start_job", how: "done" } as Line], lost: 0, lostAt: 0, unread: false, trouble: "" }, get = (q: object) => look([a, b], file, readQuery(q)), texts = (q: object) => get(q).rows.map((r) => r.text);
  assert.deepEqual(get({}).rows.map((r) => r.at), [40, 30, 25, 20, 10]); assert.deepEqual(texts({ job: "a" }), ["Clicked", "Use <key>"]); assert.deepEqual(texts({ what: "site" }), ["Contacted shop.example"]); assert.deepEqual(texts({ what: "approval" }), ["Clicked"]); assert.deepEqual(texts({ find: " SHOP.example " }), ["Contacted shop.example"]);
  assert.deepEqual([get({ most: 2 }).rows.length, get({ most: 2 }).more], [2, 3]); assert.deepEqual(readQuery({ job: 5, what: null, find: {}, most: "x" }), { job: "", what: "", find: "", most: 500 });
  assert.equal(look([a], { ...file, lines: [{ kind: "gone", at: 50, id: "a", why: "full", by: "" }, { kind: "gone", at: 51, id: "z", why: "full", by: "" }] }, readQuery({ what: "gone" })).rows.length, 1);      // one that is there is not gone
  const text = asText({ ...a, client: "Codex", space: "Home" }); assert.match(text, /Handed over by: Codex\n/); assert.match(text, /workspace Home/); assert.match(text, /\d{4}-\d\d-\d\d \d\d:\d\d:\d\d  Step         Clicked  \[You allowed it\]\n$/); assert.ok(text.includes("Use <key>") && !text.includes(key));
});
test("the window shows lines as text, filters, saves one job, and leaves them in place while somebody reads", { skip: !process.env.CHROMIUM }, async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROMIUM! });
  try {
    const p = await b.newPage({ viewport: { width: 860, height: 612 } });
    await p.addInitScript(() => { const g = globalThis as any; g.asked = []; g.jobs = [{ id: "a", title: "<b>Pay</b>", archived: false }]; g.activity = { first: async () => "", onChanged: (f: any) => { g.changed = f; }, onJob: (f: any) => { g.only = f; }, save: async (id: string) => `Saved ${id}`,
      get: async (q: any) => { g.asked.push(q); return { jobs: g.jobs, more: q.most > 500 ? 0 : 7, rows: Array.from({ length: 60 }, (_, i) => ({ at: 1e12 - i, what: "step", job: "a", title: "Pay", text: `<img src=x onerror=asked.push('bad')> ${g.asked.length} ${i}`, by: "You allowed it" })) }; } }; });
    await p.goto(pathToFileURL(resolve("src/app/activity.html")).href); await p.waitForSelector("#rows li"); assert.equal(await p.locator("img, b").count(), 0); assert.match((await p.textContent("#rows li"))!, /<img src=x.*You allowed it · Job: Pay/); assert.equal(await p.isVisible("#save"), false);
    const last = () => p.evaluate(() => (globalThis as any).asked.at(-1)); await p.selectOption("#job", "a"); await p.waitForSelector("#save:not([hidden])"); assert.equal((await last()).job, "a"); await p.click("#save"); await p.waitForFunction(() => document.getElementById("result")!.textContent === "Saved a");
    await p.selectOption("#what", "approval"); await p.fill("#find", "pay"); await p.waitForFunction(() => (globalThis as any).asked.at(-1).find === "pay"); assert.deepEqual(await last(), { job: "a", what: "approval", find: "pay", most: 500 });
    await p.click("#more"); await p.waitForSelector("#more", { state: "hidden" }); assert.equal((await last()).most, 1000);
    if (process.env.PICTURES) await p.screenshot({ path: `${process.env.PICTURES}/activity-page.png` });
    const n = () => p.evaluate(() => (globalThis as any).asked.length); await p.evaluate(() => { document.querySelector("main")!.scrollTop = 300; }); const before = await n(); await p.evaluate(() => (globalThis as any).changed()); await p.waitForTimeout(100); assert.equal(await n(), before);
    await p.evaluate(() => { document.querySelector("main")!.scrollTop = 0; }); await p.waitForFunction((x) => (globalThis as any).asked.length > x, before);
    // A job that was deleted does not stay on the screen because somebody reads.
    await p.evaluate(() => { document.querySelector("main")!.scrollTop = 300; }); const then = await n(); await p.evaluate(() => (globalThis as any).changed(true)); await p.waitForFunction((x) => (globalThis as any).asked.length > x, then);
    // The job is deleted: everything is shown again, and nothing can be saved.
    await p.evaluate(() => { (globalThis as any).jobs = []; (globalThis as any).changed(true); }); await p.waitForSelector("#save", { state: "hidden" }); assert.equal((await last()).job, ""); assert.equal(await p.inputValue("#job"), "");
  } finally { await b.close(); }
});
