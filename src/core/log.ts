// The log of one job: what happened, when, and who decided it. It is kept with the job and goes with it.
// Nothing in here knows Electron or the operating system.

import { tr } from "../text/index.ts";

/** What a line is about. The window filters by these. */
export const KINDS = ["instruction", "step", "approval", "login", "site", "model", "control", "answer"] as const;
export type Kind = (typeof KINDS)[number];
/** `at`: in ms since 1970. `by`: why a step could run, and who decided that. */
export type Entry = { at: number; what: Kind; text: string; by?: string };
/** `lost`: how many of the oldest lines are missing. */
export type Logged = { log?: Entry[]; lost?: number };

/** So many lines a job keeps, besides its sites. Those have a limit of their own, so a page that calls a thousand of them pushes nothing out. */
export const LINES = 2000;

/** The person has saved a file of the job, perhaps long after its end. Where to is not said. `to`: the app did it, into a folder they had set up. */
export const savedLine = (name = "", to?: Placed): Entry & { what: "control" } => ({ at: Date.now(), what: "control", text: to ? tr(to.as ? "log.savedAs" : "log.saved", { name, folder: to.folder, as: to.as }) : tr("log.youSaved", { name }) });
/** Where the app put a file. `as`: its name there, if it is another one. */
export type Placed = { folder: string; as?: string };

export class JobLog {
  private lines: Entry[] = [];
  private sites: Entry[] = [];
  private lost = 0;
  /** How many lines came in that are worth being written down at once: all but steps, which are written anyway, and sites. */
  marks = 0;
  add(e: Entry) {
    if (e.what === "site") { this.sites.push(e); return; }
    if (e.what !== "step" && e.what !== "login") this.marks++;
    this.lines.push(e); if (this.lines.length > LINES) { this.lines.shift(); this.lost++; }
  }
  /** Hides in every line what must not stay in any, such as a password that came in only now. Lines that are already on the disk with it are worth being written again. */
  hide(f: (text: string) => string) {
    let found = false; const all = (l: Entry[]) => l.map((e) => { const text = f(e.text), by = e.by && f(e.by); if (text === e.text && by === e.by) return e; found = true; return { ...e, text, ...(by ? { by } : {}) }; });
    this.lines = all(this.lines); this.sites = all(this.sites); if (found) this.marks++;
  }
  /** All lines, the oldest first. */
  read(): Logged { return { log: [...this.lines, ...this.sites].sort((a, b) => a.at - b.at), ...(this.lost ? { lost: this.lost } : {}) }; }
}
/** Lines from a file, each part with the type it must have. */
export function readLog(x: { log?: unknown; lost?: unknown } | null | undefined): Logged {
  if (!Array.isArray(x?.log)) return {};
  const log = x.log.flatMap((e: any): Entry[] => (Number.isFinite(e?.at) && KINDS.includes(e.what) && typeof e.text === "string" ? [{ at: e.at, what: e.what, text: e.text, ...(typeof e.by === "string" && e.by ? { by: e.by } : {}) }] : []));
  return { log, ...(Number.isInteger(x.lost) && (x.lost as number) > 0 ? { lost: x.lost as number } : {}) };
}
