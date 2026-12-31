// The list of earlier jobs, kept until the person deletes one or it gets too long. One encrypted file, its key is in the Keychain.
// Beside it stands the job that runs, in a small file of its own, in case the app ends before the job does. See docs/development/storage.md.
import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { State } from "../core/job.ts";
import { readProof } from "../core/proof.ts";
import { ENDED } from "../core/work.ts";

export type Listed = State & { machine?: { name: string; keep: boolean; trouble: string }; space?: string; models?: { acts: string; checks: string }; archived?: boolean };
export type Crypt = { ready: () => Promise<boolean>; seal: (text: string) => Promise<Buffer>; open: (sealed: Buffer) => Promise<string> };
/** Common forms of keys and tokens. It does not find every secret. */
const KEYS = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)|\bBearer [\w.~+/-]{20,}=*|\b(sk-[\w-]{20,}|[sr]k_(live|test)_[A-Za-z0-9]{16,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{50,}|glpat-[\w-]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[\w-]{35}|eyJ[\w-]{8,}\.eyJ[\w-]{8,}\.[\w-]{8,})/g;
/** The last 30 and every archived job. The newest come first. */
export const newest = <T extends { archived?: boolean }>(all: T[]): T[] => { let n = 0; return all.filter((j) => j.archived || ++n <= 30); };
const hide = (_: string, v: unknown) => (typeof v === "string" ? v.replace(KEYS, "<key>") : v);
/** The same, with keys and tokens replaced: for what is written to disk or given to another program. */
export const masked = <T>(x: T): T => JSON.parse(JSON.stringify(x, hide));
const CUT = "HangarDive was closed before it could keep the end of this job.";
/** The running job as it is to be read if the app ends now. `step`: one with an effect that is on its way. */
const cut = (j: Listed, step: string): Listed => ({ ...j, ask: null, help: "", notice: "", login: undefined, allowed: [], status: step ? "unclear" : "failed", why: `${CUT} Check what it did before you start it again`, unclear: step || undefined, steps: [...j.steps, { text: CUT, kind: "step" }] });
/** Only what the list shows, each part with the type it must have. Anything else in the file does not count. */
function read(j: any): Listed[] {
  const text = (v: unknown) => (typeof v === "string" ? v : ""), proof = (x: unknown) => { const p = readProof(x); return p ? { proof: p } : {}; }, kinds = ["step", "person", "answer"];
  if (!text(j?.id) || !ENDED.includes(j.status)) return [];
  const steps = (Array.isArray(j.steps) ? j.steps : []).filter((s: any) => typeof s?.text === "string" && kinds.includes(s.kind)).slice(-300).map((s: any) => ({ text: s.text, kind: s.kind, ...(s.kind === "answer" ? proof(s.proof) : {}) }));
  const times = Object.fromEntries(["started", "answered", "ended"].flatMap((k) => (Number.isFinite(j.times?.[k]) ? [[k, j.times[k]]] : []))) as NonNullable<State["times"]>, { acts, checks } = j.models ?? {};
  return [{ ...(j.archived === true ? { archived: true } : {}), ...(times.started ? { times } : {}), ...(typeof acts === "string" && typeof checks === "string" ? { models: { acts, checks } } : {}), id: j.id, title: text(j.title), status: j.status, page: "", ask: null, help: "", notice: "", why: text(j.why), allowed: [], hosts: [], answer: text(j.answer), ...(j.status === "unclear" ? { unclear: text(j.unclear) } : {}), ...proof(j.proof), client: text(j.client), added: [], mode: ["ask", "usual", "all"].includes(j.mode) ? j.mode : "usual", steps, space: text(j.space), ...(j.machine ? { machine: { name: text(j.machine.name), keep: j.machine.keep === true, trouble: text(j.machine.trouble) } } : {}) }];
}
/** A list that cannot be read is never thrown away: the Keychain may only be out of reach for a moment. It is put aside, tried again at every start, and comes back into the list. */
export function jobList(dir: string, crypt: Crypt, pause = 2000) {
  const file = join(dir, "jobs"), ASIDE = /^jobs\.unreadable(-\d+)?$/;
  let back: string[] = [];              // lists from before that are in memory again, and go once that is saved
  let block = false;                    // the unreadable list is still where the next one would be written
  const wrote = new Map<string, string>();      // the number of each entry on disk: a list that has the end of its job names it
  /** Jobs deleted while an older list cannot be read: they must not come back with it. Only ids, so no Keychain is needed. */
  const gone = join(dir, "jobs.deleted");
  const deletedIds = () => { try { return readFileSync(gone, "utf8").split("\n").filter(Boolean); } catch { return []; } };
  const noteDeleted = (ids: string[]) => { if (!ids.length) return rmSync(gone, { force: true }); writeFileSync(`${gone}.new`, ids.join("\n"), { mode: 0o600 }); renameSync(`${gone}.new`, gone); };
  const older = () => { try { return readdirSync(dir).some((n) => ASIDE.test(n)); } catch { return true; } };
  const putAside = () => { let n = Date.now(); while (existsSync(`${file}.unreadable-${n}`)) n++; renameSync(file, `${file}.unreadable-${n}`); block = false; return `jobs.unreadable-${n}`; };
  /** `holds`: names of older lists whose jobs are in this one already. */
  async function open(path: string): Promise<{ jobs: Listed[]; holds: string[]; settled: string[]; nr: string } | null> {
    const texts = (v: unknown): string[] => (Array.isArray(v) ? v.filter((n) => typeof n === "string") : []);
    try { const x = JSON.parse(await crypt.open(readFileSync(path))), all = Array.isArray(x) ? x : x?.jobs; return Array.isArray(all) ? { jobs: all.flatMap(read), holds: texts(x?.holds).filter((n) => ASIDE.test(n)), settled: texts(x?.settled), nr: typeof x?.nr === "string" ? x.nr : "" } : null; } catch { return null; }
  }
  const clean = () => { while (back.length) { rmSync(back[0]!, { force: true }); back.shift(); } if (!older()) rmSync(gone, { force: true }); };
  /** The entry of a job that runs. Only an id as the app makes them becomes a part of a file name. */
  const entry = (id: string) => (/^[\w-]+$/.test(id) ? `${file}.running-${id}` : "");
  const drop = (id: string) => { const path = entry(id); if (path) for (const p of [path, `${path}.new`]) rmSync(p, { force: true }); wrote.delete(id); };
  const write = async (path: string, what: unknown) => { writeFileSync(`${path}.new`, await crypt.seal(JSON.stringify(what, hide)), { mode: 0o600 }); renameSync(`${path}.new`, path); };      // in one step: a failure leaves the old file whole
  /** Before the job does anything, after each step, and before a step with an effect. */
  async function running(job: Listed, step = "") {
    const path = entry(job.id); if (!path) return;
    if (!(await crypt.ready())) throw new Error("the Keychain is not available.");
    const nr = randomUUID(); await write(path, { jobs: [cut(job, step)], nr }); wrote.set(job.id, nr);
  }
  /** `deleted`: a job was taken out, so nothing half written with it may stay either. Its id, if that is known. */
  async function save(all: State[], deleted: boolean | string = false) {
    if (block) putAside();
    if (deleted) rmSync(`${file}.new`, { force: true });
    if (typeof deleted === "string") drop(deleted);
    // Noted before the list is written, so that nothing comes back if the app ends in between. Taken back if the job stays in the list after all.
    const noted = typeof deleted === "string" && older() ? deletedIds() : null;
    if (noted) noteDeleted([...noted, deleted as string]);
    try {
      if (!all.length) { clean(); rmSync(file, { force: true }); }
      else if (await crypt.ready()) {
        // A list is written before the entries it settles are removed. It names them, so that one left over does not count more than the list.
        const settled = all.flatMap((j) => wrote.get(j.id) ?? []);
        await write(file, back.length || settled.length ? { jobs: all, holds: back.map((f) => basename(f)), settled } : all); all.forEach((j) => drop(j.id));
      }
      else if (!deleted || existsSync(file) || back.length) throw new Error("the Keychain is not available.");
    } catch (e) { if (noted) noteDeleted(noted); throw e; }
    clean();
  }
  /** `lost`: an older list could not be read this time. */
  async function load(): Promise<{ jobs: Listed[]; lost: boolean }> {
    const lists: Listed[][] = [], cuts: Listed[][] = [], entries: string[] = []; let lost = false, fresh = "", names: string[] = []; const held = new Set<string>(), settled = new Set<string>();
    const take = (l: { jobs: Listed[]; settled: string[] }) => { lists.push(l.jobs); l.settled.forEach((n) => settled.add(n)); };
    if (existsSync(file)) {
      let now = await open(file); if (!now) { await new Promise((ok) => setTimeout(ok, pause)); now = await open(file); }
      if (now) { take(now); now.holds.forEach((n) => held.add(n)); } else { lost = block = true; try { fresh = putAside(); } catch { /* before the next save */ } }
    }
    try { names = readdirSync(dir).sort().reverse(); } catch { lost = true; }
    const old = names.filter((n) => ASIDE.test(n) && n !== fresh);
    // Newest first. One whose jobs a newer list holds already is left from an app that ended before it could clean up: not read again, or a job deleted since would come back.
    for (const n of old) if (!held.has(n)) { const l = await open(join(dir, n)); if (l) { take(l); [n, ...l.holds].forEach((x) => held.add(x)); } else lost = true; }
    // A job that ran when the app ended. It counts more than what the list has of it: that may be an answer from before it went on.
    for (const n of names.filter((n) => n.startsWith("jobs.running-"))) {
      const path = join(dir, n);
      if (n.endsWith(".new")) { try { rmSync(path, { force: true }); } catch { /* half written, and never read */ } continue; }
      const l = await open(path); if (!l) { lost = true; continue; }
      if (settled.has(l.nr)) { try { rmSync(path, { force: true }); } catch { /* skipped again next time */ } continue; }      // a list has how it ended
      cuts.push(l.jobs); entries.push(path); if (l.nr) l.jobs.forEach((j) => wrote.set(j.id, l.nr));
    }
    back = [...[...held].map((n) => join(dir, n)), ...entries];
    const ids = new Set<string>(deletedIds()), jobs = newest([...cuts, ...lists].flat().filter((j) => !ids.has(j.id) && ids.add(j.id)));
    if (back.length) try { await save(jobs); } catch { /* they stay until a save works */ }
    return { jobs, lost };
  }
  return { load, save, running };
}
