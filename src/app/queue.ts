// The jobs of the person that wait for the one before them, and the one place that says whether a job may start.
// Every start asks here right before it happens, whoever it comes from. Nothing in here knows Electron or the job itself, so that every case can be tried.
import type { Attached } from "../core/files.ts";
import { jobFor, type From } from "../core/templates.ts";
import type { Caller } from "./bridge.ts";
import { tr } from "../text/index.ts";

/** They start one after the other, in this order. `problem`: this one could not start and lets the others pass. `to`: the address of a connected computer, as it was when the person wrote the job. */
export type Waiting = { id: string; what: string; agreed: string; machine?: string; to?: string; space: string; on: string; problem: string; tpl?: From; files?: Attached[] };
/** A job of which nobody knows whether its last step happened. Until the person has checked it, nothing starts by itself. `by`: the program that started it. */
export type Unclear = { id: string; title: string; step: string; by: Caller | null };

const MOST = 30;
/** Programs without a key are told apart by their name only, as everywhere else. */
const same = (a: Caller, b: Caller) => a.id === b.id && (!!a.id || a.name === b.name);

/** The words of a waiting job as it starts. The date of a template is that of the start; a scheduled run keeps the day it was planned for. */
export const wordsOf = (w: Waiting): string => (w.tpl && !w.tpl.schedule ? jobFor(w.tpl.t, w.tpl.values, w.tpl.day) : w.what);

export class Queue {
  list: Waiting[] = [];
  /** The person's own choice. The running job goes on, and it also counts while nothing waits. */
  paused = false;
  /** The oldest one first. */
  unclear: Unclear[] = [];
  private met = new Set<string>(); private numbered = 0;

  add(w: Omit<Waiting, "id" | "problem">) {
    if (this.list.length >= MOST) throw new Error(tr("queue.full", { n: MOST }));
    this.list = [...this.list, { ...w, id: `next ${++this.numbered}`, problem: "" }];
  }
  /** Takes a job out, also one that is just about to start: it then does not. */
  take(id: unknown): Waiting | null { const w = this.list.find((q) => q.id === id) ?? null; if (w) this.list = this.list.filter((q) => q !== w); return w; }
  /** One place up or down. */
  move(id: unknown, up: boolean) {
    const from = this.list.findIndex((q) => q.id === id), to = from + (up ? -1 : 1); if (from < 0 || to < 0 || to >= this.list.length) return;
    const list = [...this.list]; [list[from], list[to]] = [list[to]!, list[from]!]; this.list = list;
  }
  /** Counts once for each job: what the person has checked does not come back. */
  ended(u: Unclear) { if (this.met.has(u.id)) return; this.met.add(u.id); this.unclear = [...this.unclear, u]; }
  /** The person has looked whether the step happened. The job itself is never started again from here. */
  checked(id: unknown) { this.unclear = this.unclear.filter((u) => u.id !== id); }

  /** Nothing starts by itself, and a new job of the person lines up. */
  get stopped() { return this.paused || this.unclear.length > 0; }
  /** Does a job wait that could start? */
  get waits() { return this.list.some((q) => !q.problem); }
  /** The one that starts next by itself, if any may. */
  get first(): Waiting | null { return this.stopped ? null : this.list.find((q) => !q.problem) ?? null; }
  /** Why this program may start no job now, or "". */
  refuses(who: Caller): string {
    if (this.unclear.some((u) => u.by && same(u.by, who))) return "Nobody knows whether the last step of your job before happened. The person has to check it in the app first. Then you can start another one.";
    if (this.paused) return "The person has paused their list of jobs. Try again later.";
    return this.waits ? "The person has more jobs waiting. Try again later." : "";
  }
}
