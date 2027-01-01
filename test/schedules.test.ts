// The rules of the schedules, with a clock of the test: when a run is due, what stops it, what survives a restart. That the app keeps to them with a real job is tried in app.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ANSWER, ASLEEP, atMost, costSaid, due, LATE, mayDo, nextRun, notNow, Unanswered } from "../src/core/schedule.ts";
import { jobFor, sameResult } from "../src/core/templates.ts";
import { jobList } from "../src/app/history.ts";
import { wordsOf } from "../src/app/queue.ts";
import { priceOf, sendsCost, type Provider } from "../src/core/models.ts";
import { scheduler, type Doors } from "../src/app/schedules.ts";
import { render, setLanguage, txShow } from "../src/text/index.ts";
import type { Workspace } from "../src/core/workspaces.ts";

process.env.TZ = "Europe/Vienna";
const at = (m: number, d: number, h = 9, min = 0, y = 2027) => new Date(y, m - 1, d, h, min).getTime();
const HOUR = 3600000, MONDAY = 1;                          // 4 January 2027 is a Monday
const weekly = { day: MONDAY, time: "09:00", since: at(1, 1), done: "" };

test("a time is due once, late after a few minutes, and never before the schedule was saved", () => {
  const long = at(1, 1);
  assert.equal(due(weekly, at(1, 4, 8, 59), long), null);
  assert.deepEqual(due(weekly, at(1, 4, 9, 0), long), { at: at(1, 4), date: "2027-01-04", late: false });
  assert.equal(due(weekly, at(1, 4) + LATE, long)!.late, false);
  assert.equal(due(weekly, at(1, 4) + LATE + 1, long)!.late, true);
  assert.equal(due({ ...weekly, done: "2027-01-04" }, at(1, 4, 9, 1), long), null);
  assert.equal(due({ ...weekly, since: at(1, 4, 9, 1) }, at(1, 4, 9, 2), long), null, "saved after that time");
  // The app was not there at that time, or the Mac asleep: missed, also one minute later.
  assert.equal(due(weekly, at(1, 4, 9, 1), at(1, 4, 9, 1))!.late, true);
  assert.equal(nextRun(weekly, at(1, 1)), at(1, 4));
  assert.equal(nextRun({ ...weekly, done: "2027-01-04" }, at(1, 4, 9, 0)), at(1, 11));
});

test("summer time, a clock set back and another time zone never lead to a second start", () => {
  // Sunday 28 March 2027 has no 02:30 in Vienna, Sunday 31 October has two of them.
  const night = { day: 0, time: "02:30", since: at(1, 1), done: "" };
  const spring = due(night, at(3, 28, 3, 31), at(3, 1))!;
  assert.equal(spring.date, "2027-03-28"); assert.equal(due({ ...night, done: spring.date }, at(3, 28, 3, 32), at(3, 1)), null);
  const first = new Date("2027-10-31T00:30:00Z").getTime(), second = first + HOUR;        // 02:30 twice
  const fall = due(night, first, at(10, 1))!;
  assert.equal(fall.late, false); assert.equal(due({ ...night, done: fall.date }, second, at(10, 1)), null);
  // A clock set back a week or a day repeats nothing.
  assert.equal(due({ ...weekly, done: "2027-01-11" }, at(1, 4), at(1, 1)), null);
  // Travelling west, the same Monday morning comes again.
  const done = due(weekly, at(1, 4), at(1, 1))!.date;
  process.env.TZ = "Pacific/Honolulu";
  try { assert.equal(due({ ...weekly, done }, new Date(2027, 0, 4, 9, 0).getTime(), 0), null); }
  finally { process.env.TZ = "Europe/Vienna"; }
});

test("24 hours without an answer are too long, also asleep, but not while the person is in control", () => {
  const u = new Unanswered(), step = {}, s = (status: string, more: object = {}) => ({ status, notice: "", steps: [step], ...more });
  let now = at(1, 4);
  assert.equal(u.look(s("running"), 0, now), false);
  assert.equal(u.look(s("waiting"), 0, now), false);
  assert.equal(u.look(s("waiting"), 0, now + ANSWER - 1), false);
  // Asleep, and waking again, the agent asks once more: the same question, the same clock.
  u.look(s("paused", { notice: ASLEEP }), 0, now + HOUR); u.look(s("running"), 0, now + 2 * HOUR);
  assert.equal(u.look(s("waiting"), 0, now + ANSWER), true);
  // An answer starts it again, and so does a step that got done, or the person taking over.
  assert.equal(u.look(s("waiting"), 1, now + ANSWER), false);
  now += ANSWER; assert.equal(u.look(s("running", { steps: [step, {}] }), 1, now + HOUR), false); assert.equal(u.look(s("waiting", { steps: [step, {}] }), 1, now + ANSWER), false);
  u.look(s("takeover"), 1, now + ANSWER); assert.equal(u.look(s("takeover"), 1, now + 9 * ANSWER), false); assert.equal(u.look(s("paused", { notice: "At the limit." }), 1, now + 9 * ANSWER), false);
  // Asleep alone is no question: nothing waits for the person.
  const v = new Unanswered(); v.look(s("paused", { notice: ASLEEP }), 0, now); v.look(s("running"), 0, now + 2 * ANSWER); assert.equal(v.look(s("waiting"), 0, now + 2 * ANSWER), false);
});

test("nothing starts by itself while the app closes or updates, or while an outcome is unclear", () => {
  const free = { closing: false, updating: false, building: false, unclear: 0, waiting: 0 };
  assert.equal(notNow(free), "");
  for (const [busy, why] of [[{ closing: true }, /closing/], [{ updating: true }, /updated/], [{ building: true }, /set up/], [{ unclear: 1 }, /unclear/], [{ waiting: 30 }, /too many/i]] as const) assert.match(notNow({ ...free, ...busy }), why);
});

test("Auto at most, and what a schedule may do changes with anything the person confirmed", () => {
  assert.deepEqual([atMost("all"), atMost("usual"), atMost("ask")], ["usual", "usual", "ask"]);
  const t = { id: "t1", name: "Bills", text: "Get {what}", place: "", placeName: "Browser", acts: { provider: "p", model: "a" }, checks: { provider: "p", model: "b" }, want: "", columns: [] };
  const w: Workspace = { id: "", name: "Default", browser: { mode: "internet", only: [] }, mode: "usual", words: [], instructions: "", logins: {}, stay: false, remember: false, hide: true, newSites: false, receivers: ["b.example", "a.example"], folders: [], models: null, others: [] };
  const login = { id: "l1", name: "Shop", sites: ["https://a.example"], version: "a" }, base = () => mayDo(t, { what: "x" }, "models", w, [login], ["pay", "buy"]);
  assert.equal(base(), mayDo({ ...t, placeName: "Renamed" }, { what: "x" }, "models", { ...w, mode: "all", receivers: ["a.example", "b.example"], name: "Other" }, [login], ["buy", "pay"]), "nothing that counts is different");
  for (const other of [
    mayDo({ ...t, text: "Send {what}" }, { what: "x" }, "models", w, [login], ["pay", "buy"]), mayDo(t, { what: "y" }, "models", w, [login], ["pay", "buy"]), mayDo(t, { what: "x" }, "others", w, [login], ["pay", "buy"]),
    mayDo(t, { what: "x" }, "models", { ...w, mode: "ask" }, [login], ["pay", "buy"]), mayDo(t, { what: "x" }, "models", { ...w, stay: true }, [login], ["pay", "buy"]), mayDo(t, { what: "x" }, "models", { ...w, browser: { mode: "all", only: [] } }, [login], ["pay", "buy"]),
    mayDo(t, { what: "x" }, "models", { ...w, receivers: [] }, [login], ["pay", "buy"]), mayDo(t, { what: "x" }, "models", { ...w, instructions: "Order it." }, [login], ["pay", "buy"]),
    mayDo(t, { what: "x" }, "models", w, [], ["pay", "buy"]), mayDo(t, { what: "x" }, "models", w, [login, { ...login, id: "l2" }], ["pay", "buy"]), mayDo(t, { what: "x" }, "models", w, [login], ["pay"]),
    mayDo(t, { what: "x" }, "models", w, [{ ...login, version: "b" }], ["pay", "buy"]),
  ]) assert.notEqual(other, base());
});

test("a result is the same only if the words are, or the rows of the table in any order", () => {
  const table = jobFor({ text: "Bills", want: "", columns: ["Date", "Amount"] }, {}, new Date(2027, 0, 4)), head = "| Date | Amount |\n|---|---|\n";
  assert.equal(sameResult(table, `${head}| 1 May | 3 |\n| 2 May | 4 |`, `Found these:\n\n| amount | date |\n|---|---|\n| 4 | 2 May |\n| 3 | 1 May |`), true);
  assert.equal(sameResult(table, `${head}| 1 May | 3 |`, `${head}| 1 May | 3 |\n| 1 May | 3 |`), false);
  assert.equal(sameResult(table, `${head}| 1 May | 3 |`, `${head}| 1 May | 5 |`), false);
  const words = "Is it open?";
  assert.equal(sameResult(words, "It is open.", "It is open.\n"), true);
  assert.equal(sameResult(words, "It is open.", "Yes, it is open."), false);
});

/** A Keychain that can be switched off, a list of waiting runs as the app has one, and a clock. */
function place(start = at(1, 1)) {
  const dir = mkdtempSync(join(tmpdir(), "h-")), key = { there: true }, clock = { now: start }, stall = { seal: null as Promise<void> | null };
  const need = () => { if (!key.there) throw new Error("no key"); };
  const flip = (b: Buffer) => Buffer.from(b.map((x) => x ^ 90));
  const crypt = { ready: async () => key.there, seal: async (t: string) => { await stall.seal; need(); return flip(Buffer.from(t)); }, open: async (b: Buffer) => { need(); return flip(b).toString(); } };
  const line: { id: string; day: number; onDisk: any }[] = [], alerts: string[] = [], doors = { no: "", fail: "", wrong: "" };
  const file = () => JSON.parse(flip(readFileSync(join(dir, "schedules"))).toString()) as any[];
  const hooks: Doors = {
    lineUp: async (s, day) => { if (doors.fail) throw new Error(doors.fail); line.push({ id: s.id, day, onDisk: file().find((o) => o.id === s.id) }); },
    check: async () => doors.wrong,
    unqueue: (id) => { const i = line.findIndex((l) => l.id === id); if (i >= 0) line.splice(i, 1); },
    notNow: () => doors.no, alert: (why) => alerts.push(why), changed: () => {},
  };
  const open = () => scheduler(dir, crypt, hooks, () => clock.now);
  return { dir, key, clock, stall, crypt, line, alerts, doors, file, open, end: () => rmSync(dir, { recursive: true, force: true }) };
}
const invoice = { template: "t1", title: "Invoice", values: { provider: "Acme" }, day: MONDAY, time: "09:00" };
type P = ReturnType<typeof place>;
async function tried(f: (p: P, s: ReturnType<P["open"]>, id: string) => Promise<void>) {
  const p = place(); try { const s = p.open(); const id = await s.save(invoice, "yes-1"); await f(p, s, id); } finally { p.end(); }
}
const one = async (s: ReturnType<P["open"]>) => (await s.all())[0]!;
const runAt = async (s: ReturnType<P["open"]>, id: string) => (await s.all()).find((x) => x.id === id)!.run?.at ?? 0;
const begin = async (s: ReturnType<P["open"]>, id: string) => { const run = await runAt(s, id); assert.equal(await s.begins(id, run), true); return run; };
/** The run goes the way the app takes it: it begins, it has a job, the job ends. */
async function run(s: ReturnType<P["open"]>, id: string, job: string, end: object = {}, find: (id: string) => any = () => undefined) {
  await begin(s, id); await s.started(id, job);
  await s.ended({ id: job, title: "Invoice", status: "done", why: "", answer: "An answer", ...end }, find);
}

test("a due run is on disk before it lines up, once, with the scheduled day", () => tried(async (p, s, id) => {
  assert.doesNotMatch(readFileSync(join(p.dir, "schedules"), "utf8"), /Acme|Invoice/);
  assert.equal((await one(s)).next, at(1, 4));
  p.clock.now = at(1, 4, 8, 59); await s.tick(); assert.equal(p.line.length, 0);
  p.clock.now = at(1, 4); await s.tick(); await s.tick();
  assert.equal(p.line.length, 1); assert.equal(p.line[0]!.day, at(1, 4));
  assert.deepEqual(p.line[0]!.onDisk.run, { at: at(1, 4), for: "2027-01-04 09:00", state: "waiting" }, "written before it lined up");
  assert.equal((await one(s)).next, at(1, 11)); assert.equal((await one(s)).id, id);
}));

test("without the Keychain nothing lines up, and a damaged file starts nothing and is left as it is", () => tried(async (p, s) => {
  p.clock.now = at(1, 4); p.key.there = false; await s.tick(); assert.equal(p.line.length, 0, "not written, so not started");
  p.key.there = true; await s.tick(); assert.equal(p.line.length, 1);
  writeFileSync(join(p.dir, "schedules"), "damaged"); const again = p.open(); p.clock.now = at(1, 11);
  await again.tick(); await assert.rejects(again.all(), /cannot be read/); await assert.rejects(again.save(invoice, "x"), /cannot be read/);
  assert.equal(p.line.length, 1); assert.equal(readFileSync(join(p.dir, "schedules"), "utf8"), "damaged");
}));

test("a time that passed without the Keychain is not called a closed app", () => tried(async (p, s) => {
  p.clock.now = at(1, 4); p.key.there = false; await s.tick(); p.clock.now = at(1, 4, 9, 30); p.key.there = true; await s.tick();
  assert.equal(p.line.length, 0); assert.match((await one(s)).skipped!.why, /Keychain/);
}));

test("an entry that cannot be used starts nothing and stays in the file", () => tried(async (p, s) => {
  const good = p.file()[0], odd = { ...good, id: "odd", day: "Monday" };
  writeFileSync(join(p.dir, "schedules"), Buffer.from(Buffer.from(JSON.stringify([good, odd])).map((b) => b ^ 90)));
  const again = p.open(); p.clock.now = at(1, 1, 9, 1); assert.equal((await again.all()).length, 1);
  await again.pause(good.id, true); assert.deepEqual(p.file().at(-1), odd);
}));

test("a run that was missed is shown and skipped, never made up for", () => tried(async (p, s) => {
  p.clock.now = at(1, 25, 12); await s.tick(); await s.tick();
  const now = await one(s);
  assert.equal(p.line.length, 0); assert.equal(now.skipped!.at, at(1, 25)); assert.match(now.skipped!.why, /closed|asleep/); assert.equal(now.next, at(2, 1));
}));

test("after sleep nothing starts for a time that passed, and a waiting run from before is dropped", () => tried(async (p, s) => {
  p.clock.now = at(1, 4, 8, 30); s.sleep(); p.clock.now = at(1, 4, 9, 2); await s.tick(); assert.equal(p.line.length, 0, "nothing while asleep");
  s.wake(); await s.tick(); assert.equal(p.line.length, 0); assert.equal((await one(s)).skipped!.at, at(1, 4));
  p.clock.now = at(1, 11); await s.tick(); assert.equal(p.line.length, 1);
  // Waiting behind another job for a while, then a short sleep: it keeps its turn.
  s.behind((await one(s)).id); p.clock.now = at(1, 11, 10); s.sleep(); p.clock.now = at(1, 11, 10, 1); s.wake(); assert.equal(p.line.length, 1);
  s.sleep(); p.clock.now = at(1, 13); s.wake(); assert.equal(p.line.length, 0, "it is off the list at once");
  await s.tick(); const now = await one(s); assert.equal(now.run, undefined); assert.equal(now.skipped!.at, at(1, 11));
}));

test("a run that waits blocks the next one of the same schedule, also for Run Now", () => tried(async (p, s, id) => {
  p.clock.now = at(1, 4); await s.tick(); await begin(s, id); await s.started(id, "j1");
  p.clock.now = at(1, 11); await s.tick();
  assert.equal(p.line.length, 1); assert.match((await one(s)).skipped!.why, /still waiting or running/);
  await assert.rejects(s.runNow(id), /still waiting or running/);
  await s.ended({ id: "j1", title: "Invoice", status: "stopped", why: "No answer for 24 hours. Earlier steps may have run.", answer: "" }, () => undefined);
  assert.deepEqual([(await one(s)).last!.how, (await one(s)).last!.why], ["stopped", "No answer for 24 hours. Earlier steps may have run."]);
  await s.runNow(id); assert.equal(p.line.length, 2); assert.equal(p.line[1]!.day, at(1, 11));
}));

test("after an unclear outcome nothing starts until the person has looked, also after a restart", () => tried(async (p, s, id) => {
  p.clock.now = at(1, 4); await s.tick(); await run(s, id, "j1", { status: "unclear", unclear: "Clicked “Pay”" });
  assert.deepEqual((await one(s)).hold, { job: "j1", why: "unclear", step: "Clicked “Pay”" }); assert.equal(p.alerts.length, 1); assert.equal((await one(s)).next, 0);
  const again = p.open(); p.clock.now = at(1, 11); await again.tick(); assert.equal(p.line.length, 1); assert.match((await one(again)).skipped!.why, /checked/);
  await assert.rejects(again.runNow(id), /[Cc]heck/);
  await again.save({ ...invoice, id }, "yes-2"); assert.ok((await one(again)).hold, "saving it again is not looking");
  await again.checked("j1"); assert.equal((await one(again)).hold, undefined);
  p.clock.now = at(1, 18); await again.tick(); assert.equal(p.line.length, 2);
}));

test("what was waiting or running when the app ended is never started again", () => tried(async (p, s, id) => {
  const other = await s.save({ ...invoice, title: "Other" }, "yes"), third = await s.save({ ...invoice, title: "Third" }, "yes");
  p.clock.now = at(1, 4); await s.tick(); assert.equal(p.line.length, 3);
  for (const [x, job] of [[other, "j2"], [third, "j3"]]) { await begin(s, x!); await s.started(x!, job!); }
  p.line.length = 0; p.clock.now = at(1, 4, 9, 2);
  const again = p.open(); await again.tick(); assert.equal(p.line.length, 0);
  const [a, b, c] = await again.all();
  assert.equal(a!.run, undefined); assert.match(a!.skipped!.why, /closed before it could start/);
  for (const x of [b!, c!]) { assert.equal(x.run, undefined); assert.equal(x.hold!.why, "closed"); }
  // The list of jobs knows how one of them ended. Of the other one nothing is known, so the person has to look.
  await again.settle((job) => (job === "j2" ? { status: "failed" } : undefined));
  const [, d, e] = await again.all(); assert.equal(d!.hold, undefined); assert.equal(d!.last!.how, "interrupted"); assert.ok(e!.hold);
  assert.ok(id);
}));

test("a schedule that cannot run stops with the reason and takes nothing else", () => tried(async (p, s, id) => {
  p.doors.fail = "This template was deleted."; p.clock.now = at(1, 4); await s.tick();
  assert.equal((await one(s)).stopped, "This template was deleted."); assert.equal((await one(s)).run, undefined); assert.deepEqual(p.alerts, ["A schedule stopped"]); assert.equal((await one(s)).next, 0);
  p.doors.fail = ""; p.clock.now = at(1, 11); await s.tick(); assert.equal(p.line.length, 0); await assert.rejects(s.runNow(id), /deleted/);
  await s.save({ ...invoice, id }, "yes-2"); assert.equal((await one(s)).stopped, undefined); p.clock.now = at(1, 18); await s.tick(); assert.equal(p.line.length, 1);
  // Changed while it waits in line: it leaves the line.
  p.doors.wrong = "The template changed. Open the schedule and save it again."; await s.recheck("t1"); assert.equal(p.line.length, 0); assert.equal((await one(s)).stopped, p.doors.wrong); assert.equal(await s.begins(id, at(1, 18)), false);
}));

test("an update or quitting starts nothing, and after a few minutes the run counts as missed", () => tried(async (p, s) => {
  p.doors.no = "The VM was being set up."; p.clock.now = at(1, 4); await s.tick(); assert.equal(p.line.length, 0); assert.equal((await one(s)).skipped, undefined);
  p.clock.now = at(1, 4) + LATE + 1000; p.doors.no = ""; await s.tick(); assert.equal(p.line.length, 0); assert.equal((await one(s)).skipped!.why, "The VM was being set up.");
  p.doors.no = "HangarDive was closing."; p.clock.now = at(1, 11); await s.tick(); p.doors.no = ""; p.clock.now += 60000; await s.tick(); assert.equal(p.line.length, 1, "a short one passes");
}));

test("pause, change and delete take a waiting run out of the line, and resuming starts nothing old", () => tried(async (p, s, id) => {
  p.clock.now = at(1, 4); await s.tick(); await s.pause(id, true); assert.equal(p.line.length, 0); assert.equal((await one(s)).run, undefined); assert.equal((await one(s)).next, 0);
  p.clock.now = at(1, 11, 9, 1); await s.tick(); await s.pause(id, false); await s.tick(); assert.equal(p.line.length, 0); assert.equal((await one(s)).next, at(1, 18));
  p.clock.now = at(1, 18); await s.tick(); await s.save({ ...invoice, id, time: "10:00" }, "yes-2"); assert.equal(p.line.length, 0); assert.equal((await one(s)).next, at(1, 25, 10), "the 18th was dealt with already");
  p.clock.now = at(1, 25, 10); await s.tick(); await s.remove(id); assert.equal(p.line.length, 0); assert.deepEqual(await s.all(), []);
  assert.ok(existsSync(join(p.dir, "schedules")));
}));

test("taken off the list by the person, or not yet its turn", () => tried(async (p, s, id) => {
  p.clock.now = at(1, 4); await s.tick(); await begin(s, id); await s.back(id); assert.equal((await one(s)).run!.state, "waiting");
  await s.dropped(id); assert.equal((await one(s)).run, undefined); assert.match((await one(s)).skipped!.why, /list/); assert.equal(await s.begins(id, at(1, 4)), false);
}));

test("the same result as the last successful run is said, and only then", () => tried(async (p, s, id) => {
  const past = new Map<string, { answer: string; status: string }>(), find = (j: string) => past.get(j);
  const goes = async (week: number, job: string, answer: string, status = "done") => { p.clock.now = at(1, 4 + 7 * week); await s.tick(); await run(s, id, job, { answer, status }, find); past.set(job, { answer, status }); return (await one(s)).last!.how; };
  assert.equal(await goes(0, "j1", "Three bills"), "done");
  assert.equal(await goes(1, "j2", "Three bills"), "same");
  assert.equal(await goes(2, "j3", "", "failed"), "failed");
  assert.equal(await goes(3, "j4", "Three bills"), "same", "a failed run is no comparison");
  past.delete("j4"); assert.equal(await goes(4, "j5", "Three bills"), "done", "the job is gone, so there is nothing to compare with");
  // A new answer and one that did not finish are told, the same one is not.
  assert.deepEqual(p.alerts, ["A scheduled job has an answer", "A scheduled job did not finish", "A scheduled job has an answer"]);
}));

test("the last look before the job: not paused, changed or deleted, as confirmed, and not while that is being written", () => tried(async (p, s, id) => {
  const goes = async (day: number) => { p.clock.now = at(1, day); await s.tick(); return begin(s, id); };
  let run = await goes(4);
  assert.equal(s.lastLook(id, run, "yes-1"), ""); assert.equal(s.lastLook(id, run, "other"), "changed");
  const paused = s.pause(id, true); assert.equal(s.lastLook(id, run, "yes-1"), "wait"); await paused;
  assert.equal(s.lastLook(id, run, "yes-1"), "gone"); assert.equal(p.line.length, 0); await s.pause(id, false);
  run = await goes(11); await s.save({ ...invoice, id, time: "10:00" }, "yes-1"); assert.equal(s.lastLook(id, run, "yes-1"), "gone", "only the time changed"); assert.equal(p.line.length, 0);
  p.clock.now = at(1, 25, 10); await s.tick(); run = await begin(s, id); await s.remove(id); assert.equal(s.lastLook(id, run, "yes-1"), "gone"); assert.equal(p.line.length, 0);
}));

test("sleep while a run is being saved or prepared: it is missed, never started after", () => tried(async (p, s, id) => {
  let go!: () => void; p.stall.seal = new Promise<void>((r) => (go = r));
  p.clock.now = at(1, 4); const ticked = s.tick(); for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  s.sleep(); p.clock.now = at(1, 4, 11); s.wake(); p.stall.seal = null; go(); await ticked;
  assert.equal(p.line.length, 0); assert.match((await one(s)).skipped!.why, /asleep/); assert.equal((await one(s)).run, undefined);
  // While it is prepared, also a short sleep.
  p.clock.now = at(1, 11); await s.tick(); const run = await begin(s, id); s.sleep(); p.clock.now = at(1, 11, 9, 1); s.wake();
  assert.equal(s.lastLook(id, run, "yes-1"), "gone"); await s.idle(); assert.match((await one(s)).skipped!.why, /asleep/);
}));

test("a run that could not start within a few minutes is missed, unless it waited behind another job", () => tried(async (p, s, id) => {
  p.clock.now = at(1, 4); await s.tick(); p.clock.now += LATE + 1000; let run = await begin(s, id);
  assert.equal(s.lastLook(id, run, "yes-1"), "gone"); await s.idle(); assert.match((await one(s)).skipped!.why, /in time/);
  p.clock.now = at(1, 11); await s.tick(); s.behind(id); p.clock.now = at(1, 11, 12); run = await begin(s, id); assert.equal(s.lastLook(id, run, "yes-1"), "");
}));

test("each schedule is looked at with the time of that moment, however long the one before took", () => tried(async (p, s) => {
  await s.save({ ...invoice, title: "Other" }, "yes"); let go!: () => void; p.stall.seal = new Promise<void>((r) => (go = r));
  p.clock.now = at(1, 4); const ticked = s.tick(); for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  p.clock.now = at(1, 4, 9, 6); p.stall.seal = null; go(); await ticked;
  assert.equal(p.line.length, 0); for (const x of await s.all()) assert.equal(x.skipped!.at, at(1, 4));
}));

test("a run never loses its place in the line: Run Now is off while paused, and a change counts only once it is saved", () => tried(async (p, s, id) => {
  await s.pause(id, true); await assert.rejects(s.runNow(id), /Resume/); assert.equal(p.line.length, 0); assert.equal((await one(s)).run, undefined); await s.pause(id, false);
  await s.runNow(id); p.key.there = false;
  await assert.rejects(s.pause(id, true), /Keychain/); assert.equal(p.line.length, 1); assert.equal((await one(s)).run!.state, "waiting"); assert.equal((await one(s)).paused, false);
  // It cannot be written down that it begins: then it does not, and it is not left waiting for a place it no longer has.
  assert.equal(await s.begins(id, await runAt(s, id)), false); assert.equal((await one(s)).run, undefined); assert.match((await one(s)).skipped!.why, /Keychain/);
}));

test("a planned time that falls into a run is skipped and shown, also if the run ended before the next look", () => tried(async (p, s, id) => {
  p.clock.now = at(1, 4, 8, 59); await s.runNow(id); await begin(s, id); await s.started(id, "j1");
  p.clock.now = at(1, 4) + 10000; await s.ended({ id: "j1", title: "Invoice", status: "done", why: "", answer: "An answer" }, () => undefined);
  p.clock.now += 10000; await s.tick(); assert.equal(p.line.length, 1);
  assert.equal((await one(s)).skipped!.at, at(1, 4)); assert.match((await one(s)).skipped!.why, /still waiting or running/);
}));

test("the same date never runs twice, in no time zone and after no edit", () => tried(async (p, s, id) => {
  p.clock.now = at(1, 4); await s.tick(); await run(s, id, "j1");
  p.clock.now = at(1, 4, 9, 1); await s.save({ ...invoice, id, values: { provider: "Other" } }, "yes-2");
  process.env.TZ = "Europe/London";
  try { p.clock.now = new Date(2027, 0, 4, 9, 0).getTime(); await s.tick(); assert.equal(p.line.length, 1); assert.equal(new Date((await one(s)).next).getDate(), 11); }
  finally { process.env.TZ = "Europe/Vienna"; }
}));

test("the date a run is told is the one it was planned for, also after the time zone changed while it waited", () => {
  const t = { id: "t1", name: "Bills", text: "Get last month's bills", place: "", placeName: "Browser", acts: { provider: "p", model: "a" }, checks: { provider: "p", model: "b" }, want: "", columns: [] };
  const planned = new Date(2027, 1, 1, 0, 15), words = jobFor(t, {}, planned);
  const waits = (schedule?: string) => ({ id: "next 1", problem: "", what: words, agreed: "", space: "", to: "", on: "", tpl: { t, values: {}, day: schedule ? planned : undefined, seen: "", added: "", asks: { mode: "usual" as const, newSites: false }, ...(schedule ? { schedule } : {}) } });
  process.env.TZ = "Europe/London";
  try { assert.match(wordsOf(waits("s1")), /Today is 2027-02-01\./); assert.ok(!wordsOf(waits()).includes("2027-02-01"), "a job of the person is told the day it starts"); }
  finally { process.env.TZ = "Europe/Vienna"; }
});

test("a run that was cut off holds its schedule, however the list calls the job", () => tried(async (p, s, id) => {
  p.clock.now = at(1, 4); await s.tick(); await begin(s, id); await s.started(id, "j1");
  const again = p.open(); await again.all(); await again.settle(() => ({ status: "failed", cut: "n1" }));
  assert.equal((await one(again)).hold!.why, "closed"); assert.equal(p.alerts.length, 1);
  p.clock.now = at(1, 11); await again.tick(); assert.equal(p.line.length, 1); assert.match((await one(again)).skipped!.why, /checked/);
}));

test("that the person has looked at an unclear job is kept with it", () => tried(async (p) => {
  const job = (id: string, checked?: boolean) => ({ id, title: id, status: "unclear", page: "", ask: null, help: "", notice: "", why: "", allowed: [], hosts: [], answer: "", client: "", added: [], mode: "usual", steps: [], space: "", ...(checked ? { checked } : {}) }) as any;
  await jobList(p.dir, p.crypt).save([job("a", true), job("b")]);
  assert.deepEqual((await jobList(p.dir, p.crypt).load()).jobs.map((j) => !!j.checked), [true, false]);
}));

test("24 hours are looked at before anything goes on, also right after sleep", () => {
  const u = new Unanswered(), step = {}, s = (status: string, notice = "") => ({ status, notice, steps: [step] }), now = at(1, 4);
  u.look(s("waiting"), 0, now); u.look(s("paused", ASLEEP), 0, now + HOUR);
  assert.equal(u.look(s("paused", ASLEEP), 0, now + ANSWER), true, "before it is taken up again");
  assert.equal(u.look(s("running"), 0, now + ANSWER + 1), true, "before the next model call");
});

test("nothing starts by itself before the earlier jobs are read", () => {
  assert.match(notNow({ closing: false, updating: false, building: false, unclear: 0, waiting: 0, unread: true }), /not read/);
});

test("a price is called known only where there is one for both models", () => {
  const router: Provider = { id: "r", name: "Router", style: "chat", url: "https://openrouter.ai/api/v1", models: ["x/auto", "x/fixed"], prices: { "x/fixed": [1, 2] } };
  const of = (model: string, p = router) => ({ name: model, sends: sendsCost(p), price: () => priceOf(p, model) });
  assert.match(costSaid([of("x/fixed"), of("x/fixed")], 500, undefined), /The price of both models is known/);
  const said = costSaid([of("x/fixed"), of("x/auto")], 500, "$2.00");
  assert.doesNotMatch(said, /is known\. Amounts|No price is known|before the first call/); assert.match(said, /What x\/auto costs is only known after each request, as the provider reports it\./); assert.match(said, /about \$2\.00/);
  const local: Provider = { id: "l", name: "Local", style: "chat", url: "http://127.0.0.1:9/v1", models: ["one"] };
  assert.match(costSaid([of("one", local), of("x/fixed")], 500, "$2.00"), /No price is known for one, .*before the first call/);
});

test("that the person has looked is kept with the job, and wins over a schedule that still holds", () => tried(async (p, s, id) => {
  p.clock.now = at(1, 4); await s.tick(); await run(s, id, "j1", { status: "unclear", unclear: "Clicked “Pay”" }); assert.ok((await one(s)).hold);
  const again = p.open(); await again.all(); await again.settle(() => ({ status: "unclear", checked: true }));
  assert.equal((await one(again)).hold, undefined);
  // The same when the app ended while the run was on its way.
  p.clock.now = at(1, 11); await again.tick(); await begin(again, id); await again.started(id, "j2");
  const third = p.open(); await third.all(); await third.settle(() => ({ status: "unclear", checked: true, cut: "n" })); assert.equal((await one(third)).hold, undefined);
}));

test("with earlier jobs that could not be read, nothing starts until the person has seen that", () => {
  assert.match(notNow({ closing: false, updating: false, building: false, unclear: 0, waiting: 0, lost: true }), /could not be read.*Schedules/);
});

test("why a run was skipped is still said in the chosen language after a new start", async () => {
  const p = place(); try {
    const m = { k: "work.pausedWhy", a: { why: "a reason from an earlier start" } }, said = render("en", m);
    const id = await p.open().save(invoice, "yes-1");
    const stored = JSON.parse(await p.crypt.open(readFileSync(join(p.dir, "schedules"))));
    writeFileSync(join(p.dir, "schedules"), await p.crypt.seal(JSON.stringify([{ ...stored[0], skipped: { at: at(1, 2), why: said }, texts: [[said, m]] }])));
    const again = p.open(); assert.equal((await one(again)).skipped!.why, said);
    setLanguage("de"); try { assert.equal(txShow(said), render("de", m)); assert.notEqual(txShow(said), said); } finally { setLanguage("en"); }
    await again.save({ ...invoice, id }, "yes-2");
    assert.deepEqual(JSON.parse(await p.crypt.open(readFileSync(join(p.dir, "schedules"))))[0].texts, [[said, m]]);
  } finally { p.end(); }
});
