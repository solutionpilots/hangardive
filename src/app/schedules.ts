// The schedules of the person in one encrypted file, its key is in the Keychain, and what happens to their runs. Nothing in here is reachable for other programs.
// Nothing in here knows Electron or the job itself, and the time is handed in, so that every case can be tried. A run is written down before it lines up: what the app does not know about later is never started again.
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dayOf, due, LATE, MOST_SCHEDULES, nextRun, readSchedule, textOf, type How, type Schedule } from "../core/schedule.ts";
import { CUT, missing, sameResult } from "../core/templates.ts";
import type { Crypt } from "./history.ts";

const CUT_OFF = "A scheduled job needs a check", DID_NOT = "A scheduled job did not finish";
/** What the app does for a schedule. `lineUp` puts a run among the waiting jobs and throws why it cannot; `check` says the same without doing it. `notNow`: why nothing starts at this moment. `alert`: the person should look. */
export type Doors = { lineUp: (s: Schedule, day: number) => Promise<void>; check: (s: Schedule) => Promise<string>; unqueue: (id: string) => void; notNow: () => string; alert: (title: string) => void; changed: () => void };
/** What a new or changed schedule is made of. */
export type Entered = Pick<Schedule, "template" | "title" | "values" | "day" | "time"> & { id?: string };
/** What the list of jobs knows of a run that has ended. */
export type Ended = { id: string; title: string; status: string; why: string; answer: string; unclear?: string };

const GONE = "HangarDive was closed or the Mac was asleep at that time.", SLEPT = "The Mac fell asleep before it could start.", TOO_LATE = "It could not start in time.", NO_KEY = "The Keychain was not available.";

export function scheduler(dir: string, crypt: Crypt, doors: Doors, now: () => number = () => Date.now()) {
  const file = join(dir, "schedules");
  /** `watching`: since when the app is there and the Mac awake. */
  let watching = now(), asleep = false, slept = 0, known: { good: Schedule[]; other: unknown[] } | null = null, turn: Promise<unknown> = Promise.resolve();
  /** How often the Mac has fallen asleep, and how often for more than a few minutes. */
  let naps = 0, nights = 0;
  /** `began`: the two counts when the run of a schedule began to line up. `behind`: another job was in its way, so it may start late. `changing`: the person is changing it right now. */
  const began = new Map<string, [number, number]>(), behind = new Set<string>(), changing = new Map<string, number>(), blocked = new Map<string, string>();
  /** Changes on their way to the disk, from the moment they are asked for. */
  const coming = new Set<Promise<unknown>>();
  function track<T>(p: Promise<T>): Promise<T> { const end = p.catch(() => {}).then(() => { coming.delete(end); }); coming.add(end); return p; }
  function inLine<T>(f: () => Promise<T>): Promise<T> { const done = track(turn.then(f)); turn = done.catch(() => {}); return done; }
  const mark = (ids: string[], n: number) => ids.forEach((id) => changing.set(id, (changing.get(id) ?? 0) + n));
  /** A change by the person. While it is being written, no job of this schedule is made. */
  const change = <T>(id: string, f: () => Promise<T>) => { mark([id], 1); return inLine(f).finally(() => mark([id], -1)); };
  /** Why the run of this may not start any more because of the time, or "". Behind another job it may be late, but not after a long sleep. Else it is neither late nor after any sleep. */
  function missed(s: Schedule): string {
    const [nap, night] = began.get(s.id) ?? [naps, nights], late = now() - s.run!.at > LATE;
    if (behind.has(s.id)) return late && night !== nights ? SLEPT : "";
    return asleep || nap !== naps ? SLEPT : late ? TOO_LATE : "";
  }
  /** A run is over, however it went. A planned time that fell into it is shown as skipped: no run follows right on its heels. */
  function over(s: Schedule, more: Partial<Schedule> = {}): Schedule {
    const d = s.run && due(s, now(), watching), fell = !!d && d.at >= s.run!.at;
    return { ...s, run: undefined, ...(fell ? { done: d.date, skipped: { at: d.at, why: "The run before was still waiting or running." } } : {}), ...more };
  }
  /** The run `at` of this schedule ends before it became a job. */
  const skipped = (id: string, at: number, why: string) => put(id, (s) => (s.run?.at === at ? over(s, { skipped: { at, why } }) : s));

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
  /** It has a place among the waiting jobs, or is about to get its job from there. */
  const queued = (s: Schedule | undefined) => !!s?.run && !s.run.job;
  /** It starts no more until the person saves it again. Nothing else is taken in the place of what is missing. */
  async function halt(id: string, why: string) {
    const s = (await read()).good.find((s) => s.id === id); if (!s) return;
    if (queued(s)) doors.unqueue(id);
    const first = s.stopped !== why;
    await put(id, (s) => ({ ...(queued(s) ? over(s) : s), stopped: why }));
    if (first) doors.alert("A schedule stopped");
  }
  /** Written down, then in line. `day`: the date and time it is for. */
  async function start(s: Schedule, at: number, day: string, done: string) {
    began.set(s.id, [naps, nights]); behind.delete(s.id);
    let is: Schedule;
    try { is = (await put(s.id, (s) => ({ ...s, done, run: { at, for: day, state: "waiting" } }), true))!; } catch { return false; }
    const no = missed(is);                                             // writing took long, or the Mac slept meanwhile
    if (no) await skipped(s.id, at, no);
    else try { await doors.lineUp(is, dayOf(day)); } catch (e) { await put(s.id, (s) => over(s)); await halt(s.id, (e as Error).message); }
    return true;
  }

  const api = {
    /** `next`: when it starts again, 0 while it does not by itself. */
    all: () => inLine(async () => (await read()).good.map((s) => ({ ...s, next: s.paused || s.stopped || s.hold ? 0 : nextRun(s, now()) }))),
    /** A new one or a changed one, confirmed just now: `agreed` is what the person saw. It counts from now on, and a run that waits leaves the line. A date that was dealt with stays so. */
    save: (x: Entered, agreed: string) => change(x.id ?? "", async () => {
      const { good, other } = await read(), was = good.find((s) => s.id === x.id);
      if (x.id && !was) throw new Error("This schedule was deleted.");
      if (!was && good.length >= MOST_SCHEDULES) throw new Error(`There are ${MOST_SCHEDULES} schedules already.`);
      const { template, title, values, day, time } = x, same = was?.template === template;
      const s = readSchedule({ ...(was ?? { paused: false, ok: "", done: "" }), id: was?.id ?? randomUUID(), template, title, values, day, time, agreed, since: now(), ok: same ? was!.ok : "", stopped: undefined, run: queued(was) ? undefined : was?.run });
      const next = was ? good.map((o) => (o === was ? s : o)) : [...good, s];
      await write(next, other); known = { good: next, other };
      if (queued(was)) doors.unqueue(s.id);
      doors.changed();
      return s.id;
    }),
    remove: (id: string) => change(id, async () => { const s = (await read()).good.find((s) => s.id === id); if (!s) return; await put(id, () => null, true); if (queued(s)) doors.unqueue(id); }),
    /** Saved first, then the run leaves the line: if it cannot be saved, all stays as it was. */
    pause: (id: string, on: boolean) => change(id, async () => {
      const s = (await read()).good.find((s) => s.id === id); if (!s || s.paused === on) return;
      // Resumed, what passed meanwhile does not count.
      await put(id, (s) => ({ ...(on && queued(s) ? over(s) : s), paused: on, since: on ? s.since : now() }), true);
      if (on && queued(s)) doors.unqueue(id);
    }),
    /** The person asks for one now. */
    runNow: (id: string) => inLine(async () => {
      const s = (await read()).good.find((s) => s.id === id); if (!s) throw new Error("This schedule was deleted.");
      if (s.hold) throw new Error("Check the last run first, then press Checked.");
      if (s.stopped) throw new Error(s.stopped);
      if (s.paused) throw new Error("This schedule is paused. Resume it first.");
      if (s.run) throw new Error("The run before is still waiting or running.");
      const no = doors.notNow(); if (no) throw new Error(no);
      const t = now();
      if (!(await start(s, t, textOf(t), s.done))) throw new Error("The Keychain is not available, so nothing was started.");
    }),
    /** The person has looked. By the schedule or by the job. */
    checked: (ref: string) => inLine(async () => { for (const s of (await read()).good) if (s.hold && (s.id === ref || s.hold.job === ref)) await put(s.id, (s) => ({ ...s, hold: undefined })); }),
    /** Called now and then. Starts what is due, and notes what was missed. */
    tick: () => inLine(async () => {
      if (asleep) return;
      watching = Math.min(watching, now());                                    // the clock was set back
      let all: Schedule[]; try { all = (await read()).good; } catch { return; }
      for (const s of all) {
        if (s.paused) continue;
        const d = due(s, now(), watching); if (!d) continue;                   // the time of this moment: writing for the one before may have taken long
        const skip = (why: string) => put(s.id, (s) => ({ ...s, done: d.date, skipped: { at: d.at, why } }));
        if (d.late) await skip(blocked.get(s.id) ?? GONE);
        else if (s.stopped) await skip("The schedule is stopped.");
        else if (s.hold) await skip("The run before has to be checked first.");
        else if (s.run) await skip("The run before was still waiting or running.");
        else {
          const no = doors.notNow(); if (no) { blocked.set(s.id, no); continue; }   // tried again while it is not too late
          if (!(await start(s, d.at, `${d.date} ${s.time}`, d.date))) { blocked.set(s.id, NO_KEY); continue; }
        }
        blocked.delete(s.id);
      }
    }),
    sleep: () => { asleep = true; slept = now(); naps++; },
    /** A run that was waiting for its turn leaves the line at once if it is missed now, before anything goes on. */
    wake: () => {
      if (asleep && now() - slept > LATE) nights++;
      asleep = false; watching = now();
      for (const s of known?.good ?? []) if (s.run?.state === "waiting") {
        const why = missed(s), at = s.run.at; if (!why) continue;
        doors.unqueue(s.id); void inLine(() => skipped(s.id, at, why));
      }
    },
    /** Another job is in the way of the run of this: it may start late. */
    behind: (id: string) => { behind.add(id); },
    /** The waiting run `at` is about to start. False: it is not to start, and there is no run any more. */
    begins: (id: string, at: number) => inLine(async () => {
      const s = (await read()).good.find((s) => s.id === id); if (!s || s.run?.at !== at || s.run.state !== "waiting") return false;
      if (s.paused || s.stopped || s.hold) { await put(id, (s) => over(s)); return false; }
      try { await put(id, (s) => ({ ...s, run: { ...s.run!, state: "running" } }), true); return true; }
      catch { await skipped(id, at, NO_KEY); return false; }
    }),
    /** The one look right before the job of a run is made, with nothing awaited between the two. "": it may start. "wait": the person is changing the schedule just now.
     *  "changed": it is not what they confirmed. "gone": this run is not to start any more. */
    lastLook(id: string, at: number, agreed: string): "" | "wait" | "changed" | "gone" {
      const s = known?.good.find((s) => s.id === id);
      if (!s || s.run?.at !== at || s.paused || s.stopped || s.hold) return "gone";
      if (changing.get(id)) return "wait";
      const why = missed(s);
      if (why) { void inLine(() => skipped(id, at, why)); return "gone"; }
      return s.agreed === agreed ? "" : "changed";
    },
    /** It did not start after all, it is just not its turn. */
    back: (id: string) => inLine(async () => { await put(id, (s) => (s.run ? { ...s, run: { ...s.run, state: "waiting" } } : s)); }),
    started: (id: string, job: string) => inLine(async () => { await put(id, (s) => (s.run ? { ...s, run: { ...s.run, job } } : s)); }),
    /** It could not start. */
    failed: (id: string, why: string) => inLine(async () => { await put(id, (s) => over(s)); await halt(id, why); }),
    /** The person took it off the list of waiting jobs. */
    dropped: (id: string) => inLine(async () => { await put(id, (s) => (s.run ? over(s, { skipped: { at: s.run.at, why: "You took it off the list." } }) : s)); }),
    /** The job of a run is over. `find`: an earlier job by its id. `closing`: the app ended it. */
    ended: (job: Ended, find: (id: string) => { answer: string } | undefined, closing = false) => inLine(async () => {
      const s = (await read()).good.find((s) => s.run?.job === job.id); if (!s) return;
      const whole = job.status === "done" && !!job.answer && !job.answer.endsWith(CUT) && !missing(job.title, job.answer), before = whole && s.ok ? find(s.ok) : undefined;
      const how: How = job.status === "unclear" ? "unclear" : closing && job.status === "stopped" ? "interrupted" : before && sameResult(job.title, before.answer, job.answer) ? "same" : job.status === "done" ? "done" : job.status === "failed" ? "failed" : "stopped";
      await put(s.id, (s) => over(s, { ok: whole ? job.id : s.ok, last: { at: s.run!.at, how, job: job.id, why: job.why }, ...(how === "unclear" ? { hold: { job: job.id, why: "unclear" as const, step: job.unclear ?? "" } } : {}) }));
      if (how !== "same" && how !== "interrupted") doors.alert(how === "unclear" ? CUT_OFF : how === "done" ? "A scheduled job has an answer" : DID_NOT);
    }),
    /** After a start of the app, once the list of jobs is read: how the runs ended that were cut off. `cut`: the list has only what was written while the job ran. */
    settle: (find: (id: string) => { status: string; unclear?: string; cut?: string; checked?: boolean } | undefined) => inLine(async () => {
      let all: Schedule[]; try { all = (await read()).good; } catch { return; }
      for (const s of all) {
        // The list of jobs and this file are not written together: the one that says checked wins.
        if (s.hold?.job && find(s.hold.job)?.checked) { await put(s.id, (s) => ({ ...s, hold: undefined })); continue; }
        if (s.hold?.why !== "closed") continue;
        const job = s.hold.job ? find(s.hold.job) : undefined;
        if (job?.status === "unclear") { await put(s.id, (s) => ({ ...s, hold: { job: s.hold!.job, why: "unclear", step: job.unclear ?? "" } })); doors.alert(CUT_OFF); }
        // Nobody knows whether its last step is all that happened, so the person has to look.
        else if (!job || job.cut) doors.alert(CUT_OFF);
        else await put(s.id, (s) => ({ ...s, hold: undefined, last: { at: s.since, how: job.status === "done" ? "done" : "interrupted", job: s.hold!.job, why: "" } }));
      }
    }),
    /** `act` saves or deletes a template: what then is no longer what the person confirmed stops right away, and until that is known no job of it is made. */
    recheck: (template: string, act: () => Promise<unknown> = async () => {}) => {
      const its = (known?.good ?? []).filter((s) => s.template === template).map((s) => s.id); mark(its, 1);
      return track(act().then(() => inLine(async () => {
        let all: Schedule[]; try { all = (await read()).good; } catch { return; }
        for (const s of all) if (s.template === template && !s.stopped) { const why = await doors.check(s); if (why) await halt(s.id, why); }
      })).finally(() => mark(its, -1)));
    },
    /** As it is at this moment, for the person's press. */
    now: (id: string) => known?.good.find((s) => s.id === id),
    /** Once nothing is being written any more. */
    idle: async () => { while (coming.size) await Promise.all(coming); },
    writing: () => coming.size > 0,
    /** The app does not quit before this is through, or before it has waited long enough. */
    track,
  };
  return api;
}
