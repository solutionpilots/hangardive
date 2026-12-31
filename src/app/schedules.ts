// The schedules of the person in one encrypted file, its key is in the Keychain, and what happens to their runs. Nothing in here is reachable for other programs.
// Nothing in here knows Electron or the job itself, and the time is handed in, so that every case can be tried. A run is written down before it lines up: what the app does not know about later is never started again.
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dateOf, due, LATE, MOST_SCHEDULES, nextRun, readSchedule, type How, type Schedule } from "../core/schedule.ts";
import { CUT, missing, sameResult } from "../core/templates.ts";
import type { Crypt } from "./history.ts";

const CUT_OFF = "A scheduled job needs a check", DID_NOT = "A scheduled job did not finish";
/** What the app does for a schedule. `lineUp` puts a run among the waiting jobs and throws why it cannot; `check` says the same without doing it. `notNow`: why nothing starts at this moment. `alert`: the person should look. */
export type Doors = { lineUp: (s: Schedule, day: number) => Promise<void>; check: (s: Schedule) => Promise<string>; unqueue: (id: string) => void; notNow: () => string; alert: (title: string) => void; changed: () => void };
/** What a new or changed schedule is made of. */
export type Entered = Pick<Schedule, "template" | "title" | "values" | "day" | "time"> & { id?: string };
/** What the list of jobs knows of a run that has ended. */
export type Ended = { id: string; title: string; status: string; why: string; answer: string; unclear?: string };

const GONE = "HangarDive was closed or the Mac was asleep at that time.";

export function scheduler(dir: string, crypt: Crypt, doors: Doors, now: () => number = () => Date.now()) {
  const file = join(dir, "schedules");
  /** `watching`: since when the app is there and the Mac awake. */
  let watching = now(), asleep = false, slept = 0, known: { good: Schedule[]; other: unknown[] } | null = null, turn: Promise<unknown> = Promise.resolve();
  const blocked = new Map<string, string>();
  function inLine<T>(f: () => Promise<T>): Promise<T> { const done = turn.then(f); turn = done.catch(() => {}); return done; }

  async function write(next: Schedule[], other: unknown[]) {
    if (!(await crypt.ready())) throw new Error("The Keychain is not available, so nothing was saved.");
    writeFileSync(`${file}.new`, await crypt.seal(JSON.stringify([...next, ...other])), { mode: 0o600 });
    renameSync(`${file}.new`, file);
  }
  /** A file that cannot be read is left as it is, starts nothing and is tried again. `other`: entries that cannot be used, they stay in the file. */
  async function read() {
    if (known) return known;
    if (!existsSync(file)) return (known = { good: [], other: [] });
    try {
      const good: Schedule[] = [], other: unknown[] = [];
      for (const x of JSON.parse(await crypt.open(readFileSync(file))) as unknown[]) try { good.push(readSchedule(x)); } catch { other.push(x); }
      // What was waiting or running when the app ended is not started again. Of a run that had begun the person has to look, unless the list of jobs knows better.
      for (const s of good) {
        const run = s.run; if (!run) continue; delete s.run;
        if (run.state === "waiting") s.skipped = { at: run.at, why: "HangarDive was closed before it could start." };
        else s.hold = { job: run.job ?? "", why: "closed", step: "" };
      }
      known = { good, other };
      await write(good, other).catch(() => {});
      return known;
    } catch { throw new Error("The schedules cannot be read right now. Their file stays as it is, and nothing starts by itself."); }
  }
  /** Changes one and writes all. `must`: it counts only once it is on disk, as for a run that is about to line up. Else what is here is right at once, and written with the next change that can be. */
  async function put(id: string, make: (s: Schedule) => Schedule | null, must = false): Promise<Schedule | null> {
    const { good, other } = await read(), was = good.find((s) => s.id === id); if (!was) return null;
    const is = make(structuredClone(was)), next = is ? good.map((s) => (s === was ? is : s)) : good.filter((s) => s !== was);
    if (!must) known = { good: next, other };
    try { await write(next, other); } catch (e) { if (must) throw e; }
    known = { good: next, other }; doors.changed();
    return is;
  }
  const without = <K extends keyof Schedule>(s: Schedule, ...keys: K[]) => { for (const k of keys) delete s[k]; return s; };
  const waiting = (s: Schedule | undefined) => s?.run?.state === "waiting";
  /** It starts no more until the person saves it again. Nothing else is taken in the place of what is missing. */
  async function halt(id: string, why: string) {
    const s = (await read()).good.find((s) => s.id === id); if (!s) return;
    if (waiting(s)) doors.unqueue(id);
    const first = s.stopped !== why;
    await put(id, (s) => ({ ...(s.run?.state === "waiting" ? without(s, "run") : s), stopped: why }));
    if (first) doors.alert("A schedule stopped");
  }
  /** Written down, then in line. */
  async function start(s: Schedule, at: number, done: string) {
    try { await put(s.id, (s) => ({ ...s, done, run: { at, state: "waiting" } }), true); } catch { return false; }
    try { await doors.lineUp(s, at); } catch (e) { await put(s.id, (s) => without(s, "run")); await halt(s.id, (e as Error).message); }
    return true;
  }

  const api = {
    /** `next`: when it starts again, 0 while it does not by itself. */
    all: () => inLine(async () => (await read()).good.map((s) => ({ ...s, next: s.paused || s.stopped || s.hold ? 0 : nextRun(s, now()) }))),
    /** A new one or a changed one, confirmed just now: `agreed` is what the person saw. It counts from now on, and a run that waits leaves the line. */
    save: (x: Entered, agreed: string) => inLine(async () => {
      const { good, other } = await read(), was = good.find((s) => s.id === x.id);
      if (x.id && !was) throw new Error("This schedule was deleted.");
      if (!was && good.length >= MOST_SCHEDULES) throw new Error(`There are ${MOST_SCHEDULES} schedules already.`);
      const { template, title, values, day, time } = x, same = was?.template === template;
      const s = readSchedule({ ...(was ?? { paused: false, ok: "" }), id: was?.id ?? randomUUID(), template, title, values, day, time, agreed, since: now(), done: "", ok: same ? was!.ok : "", stopped: undefined, run: waiting(was) ? undefined : was?.run });
      const next = was ? good.map((o) => (o === was ? s : o)) : [...good, s];
      await write(next, other); known = { good: next, other };
      if (waiting(was)) doors.unqueue(s.id);
      doors.changed();
      return s.id;
    }),
    remove: (id: string) => inLine(async () => { const s = (await read()).good.find((s) => s.id === id); if (!s) return; await put(id, () => null, true); if (waiting(s)) doors.unqueue(id); }),
    pause: (id: string, on: boolean) => inLine(async () => {
      const s = (await read()).good.find((s) => s.id === id); if (!s || s.paused === on) return;
      if (on && waiting(s)) doors.unqueue(id);
      // Resumed, what passed meanwhile does not count.
      await put(id, (s) => ({ ...(on && s.run?.state === "waiting" ? without(s, "run") : s), paused: on, since: on ? s.since : now() }), true);
    }),
    /** The person asks for one now. */
    runNow: (id: string) => inLine(async () => {
      const s = (await read()).good.find((s) => s.id === id); if (!s) throw new Error("This schedule was deleted.");
      if (s.hold) throw new Error("Check the last run first, then press Checked.");
      if (s.stopped) throw new Error(s.stopped);
      if (s.run) throw new Error("The run before is still waiting or running.");
      const no = doors.notNow(); if (no) throw new Error(no);
      if (!(await start(s, now(), s.done))) throw new Error("The Keychain is not available, so nothing was started.");
    }),
    /** The person has looked. By the schedule or by the job. */
    checked: (ref: string) => inLine(async () => { for (const s of (await read()).good) if (s.hold && (s.id === ref || s.hold.job === ref)) await put(s.id, (s) => without(s, "hold")); }),
    /** Called now and then. Starts what is due, and notes what was missed. */
    tick: () => inLine(async () => {
      if (asleep) return;
      const t = now(); watching = Math.min(watching, t);                       // the clock was set back
      let all: Schedule[]; try { all = (await read()).good; } catch { return; }
      for (const s of all) {
        if (s.paused) continue;
        const d = due(s, t, watching); if (!d) continue;
        const skip = (why: string) => put(s.id, (s) => ({ ...s, done: d.date, skipped: { at: d.at, why } }));
        if (d.late) await skip(blocked.get(s.id) ?? GONE);
        else if (s.stopped) await skip("The schedule is stopped.");
        else if (s.hold) await skip("The run before has to be checked first.");
        else if (s.run) await skip("The run before was still waiting or running.");
        else {
          const no = doors.notNow(); if (no) { blocked.set(s.id, no); continue; }   // tried again while it is not too late
          if (!(await start(s, d.at, d.date))) { blocked.set(s.id, "The Keychain was not available."); continue; }
        }
        blocked.delete(s.id);
      }
    }),
    sleep: () => { asleep = true; slept = now(); },
    /** A run that was waiting through a longer sleep is not started long after its time. Off the list at once, before anything goes on. */
    wake: () => {
      asleep = false; watching = now();
      const long = now() - slept > LATE;
      for (const s of known?.good ?? []) if (long && waiting(s) && now() - s.run!.at > LATE) {
        const at = s.run!.at; doors.unqueue(s.id);
        void inLine(() => put(s.id, (s) => ({ ...without(s, "run"), skipped: { at, why: "The Mac fell asleep while it waited for its turn." } })));
      }
    },
    /** The waiting run is about to start. False: there is none any more. */
    begins: (id: string) => inLine(async () => {
      const s = (await read()).good.find((s) => s.id === id); if (!s || !waiting(s) || s.paused || s.stopped || s.hold) return false;
      await put(id, (s) => ({ ...s, run: { ...s.run!, state: "running" } }), true); return true;
    }),
    /** It did not start after all, it is just not its turn. */
    back: (id: string) => inLine(async () => { await put(id, (s) => (s.run ? { ...s, run: { at: s.run.at, state: "waiting" } } : s)); }),
    started: (id: string, job: string) => inLine(async () => { await put(id, (s) => (s.run ? { ...s, run: { ...s.run, job } } : s)); }),
    /** It could not start. */
    failed: (id: string, why: string) => inLine(async () => { await put(id, (s) => without(s, "run")); await halt(id, why); }),
    /** The person took it off the list of waiting jobs. */
    dropped: (id: string) => inLine(async () => { await put(id, (s) => (s.run ? { ...s, run: undefined, skipped: { at: s.run.at, why: "You took it off the list." } } : s)); }),
    /** The job of a run is over. `find`: an earlier job by its id. `closing`: the app ended it. */
    ended: (job: Ended, find: (id: string) => { answer: string } | undefined, closing = false) => inLine(async () => {
      const s = (await read()).good.find((s) => s.run?.job === job.id); if (!s) return;
      const whole = job.status === "done" && !!job.answer && !job.answer.endsWith(CUT) && !missing(job.title, job.answer), before = whole && s.ok ? find(s.ok) : undefined;
      const how: How = job.status === "unclear" ? "unclear" : closing && job.status === "stopped" ? "interrupted" : before && sameResult(job.title, before.answer, job.answer) ? "same" : job.status === "done" ? "done" : job.status === "failed" ? "failed" : "stopped";
      await put(s.id, (s) => ({ ...s, run: undefined, ok: whole ? job.id : s.ok, last: { at: s.run!.at, how, job: job.id, why: job.why }, ...(how === "unclear" ? { hold: { job: job.id, why: "unclear" as const, step: job.unclear ?? "" } } : {}) }));
      if (how !== "same" && how !== "interrupted") doors.alert(how === "unclear" ? CUT_OFF : how === "done" ? "A scheduled job has an answer" : DID_NOT);
    }),
    /** After a start of the app, once the list of jobs is read: how the runs ended that were cut off. */
    settle: (find: (id: string) => { status: string; unclear?: string } | undefined) => inLine(async () => {
      let all: Schedule[]; try { all = (await read()).good; } catch { return; }
      for (const s of all) {
        if (s.hold?.why !== "closed") continue;
        const job = s.hold.job ? find(s.hold.job) : undefined;
        if (!job) { doors.alert(CUT_OFF); continue; }
        if (job.status === "unclear") { await put(s.id, (s) => ({ ...s, hold: { job: s.hold!.job, why: "unclear", step: job.unclear ?? "" } })); doors.alert(CUT_OFF); }
        else await put(s.id, (s) => ({ ...s, hold: undefined, last: { at: s.since, how: job.status === "done" ? "done" : "interrupted", job: s.hold!.job, why: "" } }));
      }
    }),
    /** A template was changed or deleted: what no longer is what the person confirmed stops right away. */
    recheck: (template: string) => inLine(async () => {
      let all: Schedule[]; try { all = (await read()).good; } catch { return; }
      for (const s of all) if (s.template === template && !s.stopped) { const why = await doors.check(s); if (why) await halt(s.id, why); }
    }),
    /** As it is at this moment, for the look right before a run starts. */
    now: (id: string) => known?.good.find((s) => s.id === id),
    /** Once nothing is being written any more. */
    idle: () => turn,
  };
  return api;
}
