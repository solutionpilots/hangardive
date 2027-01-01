// Schedules: a template with fixed entries that starts once a week. When its time is, what the person confirmed, and how long a run waits for them.
// Nothing in here knows Electron or the operating system, and the time is always handed in.
import { createHash } from "node:crypto";
import type { Template } from "./templates.ts";
import type { Mode } from "./rules.ts";
import type { Workspace } from "./workspaces.ts";

/** `day`: 0 is Sunday. `time`: "09:00", by the clock of the Mac. */
export type When = { day: number; time: string };
export type How = "done" | "same" | "stopped" | "failed" | "unclear" | "interrupted";
/** `agreed`: what the person confirmed, see `mayDo`. Only times after `since` count, and `done` is the date of the newest one that was dealt with.
 *  `stopped`: why it starts no more until it is saved again. `hold`: a run the person has to look at, as nobody knows whether its last step happened ("unclear"), or how it ended ("closed").
 *  `run`: the one that waits in line or runs. `for`: the date and time by the clock of the Mac that it is for, as text, so that no time zone makes another day of it. `ok`: the job of the last successful run, to compare the next result with. */
export type Schedule = When & {
  id: string; template: string; title: string; values: Record<string, string>; agreed: string; paused: boolean; since: number; done: string; ok: string;
  stopped?: string; hold?: { job: string; why: "unclear" | "closed"; step: string }; run?: { at: number; for: string; state: "waiting" | "running"; job?: string };
  last?: { at: number; how: How; job: string; why: string }; skipped?: { at: number; why: string };
};

/** So much later than its time a run still starts. */
export const LATE = 5 * 60000;
/** So long a run waits for the person. */
export const ANSWER = 24 * 3600000;
export const NO_ANSWER = "No answer for 24 hours. Earlier steps may have run.";
/** Why a job is paused while the Mac sleeps. Nobody is asked anything then. */
export const ASLEEP = "The Mac is asleep.";
export const MOST_SCHEDULES = 30;

const two = (n: number) => String(n).padStart(2, "0");
/** The date by the clock of the Mac. A time is known by it, so that no clock and no time zone brings the same one twice. */
export const dateOf = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
export const textOf = (ms: number) => { const d = new Date(ms); return `${dateOf(ms)} ${two(d.getHours())}:${two(d.getMinutes())}`; };
/** The other way round, in the time zone the Mac has now: the day is the same one everywhere. */
export const dayOf = (text: string) => { const [y, m, d, h, min] = text.split(/\D/).map(Number); return new Date(y!, m! - 1, d, h, min).getTime(); };
/** The time of the schedule in the week `days` away from `from`, if that day is the right one. A time that summer time skips comes an hour later. */
function on(w: When, from: number, days: number): number | null {
  const d = new Date(from), [h, m] = w.time.split(":").map(Number), t = new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, h, m);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, 12).getDay() === w.day ? t.getTime() : null;
}
/** The newest time up to now, and the first one after it. */
function latest(w: When, now: number): number { for (let i = 0; ; i--) { const t = on(w, now, i); if (t !== null && t <= now) return t; } }
function following(w: When, after: number): number { for (let i = 0; ; i++) { const t = on(w, after, i); if (t !== null && t > after) return t; } }

/** The time that has to be dealt with now, or null. `watching`: since when the app is there and the Mac awake. A time before that, or long past, is `late` and only shown. */
export function due(s: When & { since: number; done: string }, now: number, watching: number): { at: number; date: string; late: boolean } | null {
  const at = latest(s, now), date = dateOf(at);
  return at <= s.since || date <= s.done ? null : { at, date, late: at < watching || now - at > LATE };
}
export function nextRun(s: When & { since: number; done: string }, now: number): number {
  let t = following(s, Math.max(now, s.since));
  for (let n = 0; n < 1000 && dateOf(t) <= s.done; n++) t = following(s, t);
  return t;
}

/** How long a run has waited for the person, at a stretch: from when it first needs them until they answer or it gets on.
 *  Sleep and a locked Mac count, the time they are in control does not. */
export class Unanswered {
  private since = 0; private last: unknown; private answers = 0;
  /** `answers`: how often the person has answered so far. True: it has waited too long. */
  look(s: { status: string; notice: string; steps: unknown[] }, answers: number, now: number): boolean {
    const needs = s.status === "waiting" || s.status === "paused" && s.notice !== ASLEEP, step = s.steps.at(-1);
    if (answers !== this.answers || s.status === "takeover" || s.status === "running" && step !== this.last) this.since = 0;
    this.answers = answers; this.last = step;
    if (needs && !this.since) this.since = now;
    // Also when it is asleep or has just been taken up again: it does not go on once the time is over.
    return !!this.since && now - this.since >= ANSWER;
  }
}

/** Nobody is there, so never "Everything allowed". */
export const atMost = (mode: Mode): Mode => (mode === "all" ? "usual" : mode);

/** What a run may cost, as far as the app knows. `money`: the limit, as it is written. */
export function costSaid(models: { name: string; sends: boolean; price: () => unknown }[], calls: number, money: string | undefined): string {
  const of = (sends: boolean) => [...new Set(models.filter((m) => m.sends === sends && !m.price()).map((m) => m.name))];
  const unknown = of(false), later = of(true);
  const price = [unknown.length ? `No price is known for ${unknown.join(" and ")}, so what it costs cannot be counted here.` : "",
    later.length ? `What ${later.join(" and ")} costs is only known after each request, as the provider reports it.` : ""].filter(Boolean).join(" ") || "The price of both models is known. Amounts are estimates.";
  const limit = money === undefined ? `Each run pauses after ${calls} model calls, and there is no limit in money.` : `Each run pauses after ${calls} model calls or at about ${money}${unknown.length ? ", and without a price it pauses before the first call and waits for you" : ""}.`;
  return `${price} ${limit} A cap that surely holds is one you set at your provider.`;
}
/** Why nothing starts by itself at this moment, or "". */
export const notNow = (s: { closing: boolean; updating: boolean; building: boolean; unclear: number; waiting: number; unread?: boolean; lost?: boolean }): string =>
  s.updating ? "HangarDive was being updated." : s.closing ? "HangarDive was closing." : s.building ? "The VM was being set up." : s.unread ? "The earlier jobs were not read yet."
    : s.lost ? "Some earlier jobs could not be read, and one of them may be unclear. Open Schedules and press I Have Looked."
    : s.unclear ? "The outcome of a job was unclear and not checked yet. Open that job and press Checked, Continue." : s.waiting >= 30 ? "Too many jobs were waiting." : "";

/** Everything a run does, and what it may do without asking. The person confirms exactly this when they save: any change needs their yes again.
 *  `models`: both, with their addresses. `logins`: those set to sign in without asking, `version` stands for what is in them. `words`: the ones that always ask. */
export function mayDo(t: Template, values: Record<string, unknown>, models: string, w: Workspace, logins: { id: string; name: string; sites: string[]; version: string }[], words: string[]): string {
  const { placeName: _, ...template } = t, sorted = (list: string[]) => [...list].sort();
  return createHash("sha256").update(JSON.stringify([
    template, Object.entries(values).sort(([a], [b]) => (a < b ? -1 : 1)), models,
    [w.browser, atMost(w.mode), w.newSites, sorted(w.receivers), w.instructions, w.remember, w.stay, w.hide, ...(w.folders.length ? [w.folders] : [])],
    [...logins].sort((a, b) => (a.id < b.id ? -1 : 1)).map((l) => [l.id, l.name, l.sites, l.version]), sorted(words),
  ])).digest("hex");
}

const HOWS: How[] = ["done", "same", "stopped", "failed", "unclear", "interrupted"];
/** One saved schedule. One that cannot be read starts nothing. */
export function readSchedule(x: any): Schedule {
  const is = (ok: boolean) => { if (!ok) throw new Error("This schedule is not valid."); }, text = (v: unknown) => typeof v === "string", time = (v: unknown) => Number.isFinite(v);
  is(text(x?.id) && /^[\w-]{1,60}$/.test(x.id) && text(x.template) && /^[\w-]{1,60}$/.test(x.template) && text(x.title) && text(x.agreed) && text(x.done) && text(x.ok));
  is(Number.isInteger(x.day) && x.day >= 0 && x.day <= 6 && text(x.time) && /^([01]\d|2[0-3]):[0-5]\d$/.test(x.time) && time(x.since) && typeof x.paused === "boolean");
  is(!!x.values && typeof x.values === "object" && !Array.isArray(x.values) && Object.entries(x.values).length <= 40 && Object.values(x.values).every((v) => typeof v === "string" && v.length <= 4000));
  is(x.stopped === undefined || text(x.stopped));
  is(x.hold === undefined || text(x.hold?.job) && ["unclear", "closed"].includes(x.hold.why) && text(x.hold.step));
  is(x.run === undefined || time(x.run?.at) && /^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(x.run.for) && ["waiting", "running"].includes(x.run.state) && (x.run.job === undefined || text(x.run.job)));
  is(x.last === undefined || time(x.last?.at) && HOWS.includes(x.last.how) && text(x.last.job) && text(x.last.why));
  is(x.skipped === undefined || time(x.skipped?.at) && text(x.skipped.why));
  const { id, template, title, values, day, agreed, paused, since, done, ok, stopped, hold, run, last, skipped } = x;
  return { id, template, title, values, day, time: x.time, agreed, paused, since, done, ok, ...(stopped ? { stopped } : {}), ...(hold ? { hold } : {}), ...(run ? { run } : {}), ...(last ? { last } : {}), ...(skipped ? { skipped } : {}) };
}
