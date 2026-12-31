// "Activity": what happened in all jobs, by time, with what other programs did. A job is its own log (src/core/log.ts) and stays in history.ts.
// Here is only what belongs to no job: calls of other programs, and that a job went. One encrypted file, each line for 90 days.
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { Entry, Kind } from "../core/log.ts";
import { masked, type Crypt, type Listed } from "./history.ts";

/** "denied": the person has not allowed it. "failed": it did not work for another reason, such as another job that runs. */
export type How = "done" | "denied" | "failed";
/** A call of another program, never what it sent. `connected`: known by its key, else it only gives itself this name. `until`, `n`: the same call again and again, as a program does that waits for a job. */
type Call = { kind: "program"; at: number; until?: number; n?: number; program: string; connected: boolean; tool: string; how: How };
/** A job that is no longer kept, and who had started it: "" for the person, or for a schedule of theirs. The id is there so that no job is noted twice. */
type Gone = { kind: "gone"; at: number; id: string; why: "deleted" | "full"; by: string; scheduled?: true };
export type Line = Call | Gone;

const DAY = 24 * 3600000, DAYS = 90 * DAY, MOST = 5000, AGAIN = 10 * 60000;
/** These only look. Repeated, they become one line, for at most a day. */
const LOOKS = ["check_job", "job_status", "wait_for_job", "get_result", "list_jobs"];
const last = (l: Line) => (l.kind === "program" ? l.until ?? l.at : l.at);
const key = (l: Line) => (l.kind === "gone" ? l.id : JSON.stringify([l.at, l.program, l.connected, l.tool, l.how]));

function read(x: any): Line[] {
  if (!Number.isFinite(x?.at)) return [];
  if (x.kind === "gone") return typeof x.id === "string" && typeof x.by === "string" && ["deleted", "full"].includes(x.why) ? [{ kind: "gone", at: x.at, id: x.id, why: x.why, by: x.by, ...(x.scheduled === true ? { scheduled: true as const } : {}) }] : [];
  if (x.kind !== "program" || typeof x.program !== "string" || typeof x.tool !== "string" || !["done", "denied", "failed"].includes(x.how)) return [];
  return [{ kind: "program", at: x.at, ...(Number.isFinite(x.until) && Number.isInteger(x.n) ? { until: x.until, n: x.n } : {}), program: x.program, connected: x.connected === true, tool: x.tool, how: x.how }];
}

/** Nobody waits for this file: a call of a program is answered first and written down within a second. `tell`: something changed. */
export function activityFile(dir: string, crypt: Crypt, tell: () => void = () => {}, { now = Date.now, wait = 1000 } = {}) {
  const file = join(dir, "activity"), ASIDE = /^activity\.unreadable-(\d+)$/;
  let lines: Line[] = [], lost = 0, lostAt = 0;           // lost: lines that went because there were too many. lostAt: the time of the newest of them
  let block = false, unread = false, trouble = "", dirty = false, writing = false, timer: ReturnType<typeof setTimeout> | null = null, chain: Promise<unknown> = Promise.resolve();
  const back: string[] = [];                              // files whose lines are in memory again. They go once these are saved
  const fresh = () => { const from = now() - DAYS, was = lines.length; lines = lines.filter((l) => last(l) >= from); const old = !!lost && lostAt < from; if (old) lost = 0; return old || lines.length !== was; };
  const trim = () => { fresh(); const over = lines.length - MOST; if (over > 0) { lostAt = Math.max(lostAt, ...lines.splice(0, over).map(last)); lost += over; } };
  const open = async (path: string) => { try { const x = JSON.parse(await crypt.open(readFileSync(path))); return Array.isArray(x?.lines) ? { lines: x.lines.flatMap(read) as Line[], lost: Number.isInteger(x.lost) && Number.isFinite(x.lostAt) ? [x.lost, x.lostAt] : [0, 0], took: Array.isArray(x.took) ? x.took : [] } : null; } catch { return null; } };
  const putAside = () => { let n = now(); while (existsSync(`${file}.unreadable-${n}`)) n++; renameSync(file, `${file}.unreadable-${n}`); block = false; };
  async function write() {
    if (!dirty) return; dirty = false; writing = true;
    try {
      if (block) putAside(); trim();
      if (!(await crypt.ready())) throw new Error("the Keychain is not available.");
      const sealed = await crypt.seal(JSON.stringify(masked({ lines, lost, lostAt, took: back.map((p) => basename(p)) })));
      writeFileSync(`${file}.new`, sealed, { mode: 0o600 }); renameSync(`${file}.new`, file);      // in one step: a failure leaves the old file whole
      while (back.length) { rmSync(back[0]!, { force: true }); back.shift(); }
      trouble = "";
    } catch (e) { dirty = true; trouble = (e as Error).message || "it is not known why."; } finally { writing = false; }
  }
  const inLine = <T>(f: () => Promise<T>) => { const p = chain.then(f); chain = p.catch(() => {}); return p; };
  /** What waits is written now. */
  const flush = () => { if (timer) clearTimeout(timer); timer = null; return inLine(write); };
  const later = () => { dirty = true; if (!timer) { timer = setTimeout(() => void flush().then(tell), wait); timer.unref?.(); } };
  const changed = () => { later(); tell(); };
  /** What was noted before the file is read is kept. What cannot be read is never taken as empty: it is put aside and tried again at every start. */
  const load = () => inLine(async () => {
    let names: string[] = []; const took: unknown[] = [];       // took: files whose lines are in this one already. Only their removal was cut short
    const have = new Set(lines.map(key));               // two files can hold the same line. Two equal lines in one file are two calls
    const take = (x: NonNullable<Awaited<ReturnType<typeof open>>>) => { const more = x.lines.filter((l) => !have.has(key(l))); for (const l of more) { have.add(key(l)); lines.push(l); } if (x.lost[0]) { lost += x.lost[0]!; lostAt = Math.max(lostAt, x.lost[1]!); } };
    if (existsSync(file)) { const x = await open(file); if (x) { take(x); took.push(...x.took); } else { block = unread = true; try { putAside(); } catch { /* before the next save */ } } }
    try { names = readdirSync(dir); } catch { /* nothing there */ }
    const aside = await Promise.all(names.filter((n) => ASIDE.test(n)).map(async (n) => ({ n, old: Number(ASIDE.exec(n)![1]) < now() - DAYS, x: await open(join(dir, n)) }))); for (const { x } of aside) took.push(...(x?.took ?? []));
    for (const { n, old, x } of aside) { const path = join(dir, n); if (old || took.includes(n)) { try { rmSync(path, { force: true }); } catch { /* next time */ } } else if (x) { take(x); back.push(path); } else unread = true; }
    // A job can be deleted while the files are still being read: that counts, not that it had been one too many before.
    const deleted = new Set(lines.flatMap((l) => (l.kind === "gone" && l.why === "deleted" ? [l.id] : []))); lines = lines.filter((l) => l.kind !== "gone" || l.why === "deleted" || !deleted.has(l.id));
    lines.sort((a, b) => a.at - b.at);
    if (fresh() || back.length) { dirty = true; await write(); }
    tell();
  });
  return {
    load, flush,
    /** Something is not written down yet. */
    open: () => dirty || writing,
    called(program: string, connected: boolean, tool: string, how: How, at = now()) {
      const t = now(), same = LOOKS.includes(tool) || how !== "done" ? lines.slice(-50).findLast((l): l is Call => l.kind === "program" && l.program === program && l.connected === connected && l.tool === tool && l.how === how && t - last(l) < AGAIN && t - l.at < DAY) : undefined;
      if (same) { same.until = t; same.n = (same.n ?? 1) + 1; } else lines.push({ kind: "program", at, program, connected, tool, how });
      trim(); changed();
    },
    gone(job: { id: string; client: string; noAll?: boolean }, why: Gone["why"]) { const was = lines.findIndex((l) => l.kind === "gone" && l.id === job.id); if (was >= 0 && why === "full") return; if (was >= 0) lines.splice(was, 1); /* it had come back, and now the person deleted it */ lines.push({ kind: "gone", at: now(), id: job.id, why, by: job.client, ...(job.noAll ? { scheduled: true as const } : {}) }); trim(); changed(); },
    view: () => { if (fresh()) later(); return { lines, lost, lostAt, unread, trouble }; },
  };
}
export type ActivityFile = ReturnType<typeof activityFile>;

/** One line as the window and a saved file show it. `job`: "" for what belongs to no job. `until`: it went on until then. */
export type Row = { at: number; until?: number; what: Kind | "program" | "gone" | "gap"; job: string; title: string; text: string; by?: string };
/** The lines of one job, the oldest first. Of a job from before there was a log only its words are left: its lines have the time of the job, and say so. */
export function rowsOf(j: Listed): Row[] {
  const own = (e: Pick<Entry, "at" | "text"> & { what: Row["what"]; by?: string }): Row => ({ ...e, job: j.id, title: j.title }), start = j.times?.started ?? 0;
  if (j.log) return [...(j.lost ? [own({ at: j.log[0]?.at ?? start, what: "gap", text: `${j.lost} earlier ${j.lost === 1 ? "line is" : "lines are"} missing: this job had more than the app keeps` })] : []), ...j.log.map(own)];
  return [own({ at: start, what: "gap", text: "This job is from a version without a log. There are no times for its steps, and approvals, sites and logins are missing" }), own({ at: start, what: "instruction", text: j.title }),
    ...j.steps.map((s) => own({ at: start, what: s.kind === "person" ? "instruction" : s.kind, text: s.text })), ...(j.answer ? [own({ at: j.times?.answered ?? start, what: "answer", text: j.answer })] : [])];
}
const HOW: Record<How, string> = { done: "carried out", denied: "not allowed", failed: "not carried out, for another reason" };
function others({ lines, lost, lostAt, unread, trouble }: ReturnType<ActivityFile["view"]>, now: number): Row[] {
  const own = (at: number, what: Row["what"], text: string, until?: number): Row => ({ at, what, job: "", title: "", text, ...(until ? { until } : {}) });
  return [...(lost ? [own(lostAt, "gap", `${lost} earlier ${lost === 1 ? "line" : "lines"} about other programs and deleted jobs are missing: there were more than the app keeps`)] : []),
    ...lines.map((l) => (l.kind === "gone" ? own(l.at, "gone", `${l.why === "deleted" ? "A job was deleted, with its log" : "A job and its log are gone, as only the last 30 jobs are kept"}. ${l.by ? `“${l.by}”` : l.scheduled ? "A schedule" : "You"} had started it`)
      : own(l.at, "program", `“${l.program}”, ${l.connected ? "a connected program" : "which only gives itself this name"}: ${l.tool} ${HOW[l.how]}${l.n ? `, ${l.n} times` : ""}`, l.until))),
    ...(unread ? [own(now, "gap", "Some earlier lines about other programs could not be read. HangarDive tries again at the next start")] : []), ...(trouble ? [own(now, "gap", `The newest lines about other programs are only in memory for now, as they could not be saved: ${trouble}`)] : [])];
}
/** `job`: only this one, "" for everything. `what`: "" for every kind. */
export type Query = { job: string; what: string; find: string; most: number };
export const readQuery = (x: any): Query => ({ job: typeof x?.job === "string" ? x.job : "", what: typeof x?.what === "string" ? x.what : "", find: typeof x?.find === "string" ? x.find.trim().slice(0, 200).toLowerCase() : "", most: Math.min(20000, Math.max(1, Number(x?.most) || 500)) });
/** The newest lines first, and how many more there are. A job that is there after all, as the app ended before the list was written without it, is not called gone. Keys and tokens are replaced as in what is kept. */
export function look(jobs: Listed[], file: ReturnType<ActivityFile["view"]>, q: Query, now = Date.now()): { rows: Row[]; more: number } {
  const all = [...jobs.filter((j) => !q.job || j.id === q.job).flatMap(rowsOf), ...(q.job ? [] : others({ ...file, lines: file.lines.filter((l) => l.kind !== "gone" || !jobs.some((j) => j.id === l.id)) }, now))].sort((a, b) => a.at - b.at).reverse();
  const some = all.filter((r) => (!q.what || r.what === q.what || q.what === "approval" && !!r.by && r.what !== "instruction") && (!q.find || [r.text, r.by ?? "", r.title].some((t) => t.toLowerCase().includes(q.find))));
  return { rows: masked(some.slice(0, q.most)), more: Math.max(0, some.length - q.most) };
}

const two = (n: number) => String(n).padStart(2, "0");
/** Local time, the same everywhere, so that a file can be sorted. */
export const time = (at: number) => { if (!at) return "no time kept       "; const d = new Date(at); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`; };
const NAMES: Record<Row["what"], string> = { instruction: "Instruction", step: "Step", approval: "Approval", login: "Login", site: "Site", model: "Models", control: "Job", answer: "Answer", program: "Program", gone: "Gone", gap: "Gap" };
/** The whole log of one job as text, the oldest line first. */
export function asText(j: Listed): string {
  const m = masked(j), about = [["Job", m.title], ["Id", m.id], ["Place", m.machine ? m.machine.name + (m.machine.real ? ", a real computer" : "") : m.space ? `Browser, workspace ${m.space}` : "Browser"], ["Handed over by", m.client], ["Models", m.models ? `${m.models.acts} acts, ${m.models.checks} checks` : ""], ["Outcome", m.status + (m.why ? `, ${m.why}` : "")]].filter(([, v]) => v);
  const lines = rowsOf(m).map((r) => `${time(r.at)}  ${NAMES[r.what].padEnd(11)}  ${r.text.replace(/\r?\n/g, `\n${" ".repeat(34)}`)}${r.by ? `  [${r.by}]` : ""}`);
  return `HangarDive, activity of one job\n\n${about.map(([k, v]) => `${k}: ${v!.replace(/\s*\n\s*/g, " ")}`).join("\n")}\n\n${lines.join("\n")}\n`;
}
