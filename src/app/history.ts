// The list of earlier jobs, kept until the person deletes one or it gets too long. One encrypted file, its key is in the Keychain.
// Beside it stands the job that runs, in a small file of its own, in case the app ends before the job does. See docs/development/storage.md.
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { risky, safeName } from "../core/files.ts";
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
/** The files of a job. Only an id as the app makes them becomes a part of a file name. */
function files(x: unknown) {
  const all = (Array.isArray(x) ? x : []).filter((f: any) => typeof f?.id === "string" && /^[\w-]+$/.test(f.id) && typeof f.name === "string" && Number.isSafeInteger(f.size) && f.size >= 0).slice(0, 300).map((f: any) => ({ id: f.id, name: f.name, size: f.size, site: typeof f.site === "string" ? f.site : "", ...(Number.isFinite(f.until) ? { until: f.until } : {}), ...(typeof f.why === "string" ? { why: f.why } : {}), ...(f.saved === true ? { saved: true } : {}), ...(risky(safeName(f.name)) ? { risky: true } : {}) }));
  return all.length ? { files: all } : {};
}
/** Only what the list shows, each part with the type it must have. Anything else in the file does not count. */
function read(j: any): Listed[] {
  const text = (v: unknown) => (typeof v === "string" ? v : ""), proof = (x: unknown) => { const p = readProof(x); return p ? { proof: p } : {}; }, kinds = ["step", "person", "answer"];
  if (!text(j?.id) || !ENDED.includes(j.status)) return [];
  const steps = (Array.isArray(j.steps) ? j.steps : []).filter((s: any) => typeof s?.text === "string" && kinds.includes(s.kind)).slice(-300).map((s: any) => ({ text: s.text, kind: s.kind, ...(s.kind === "answer" ? proof(s.proof) : {}) }));
  const times = Object.fromEntries(["started", "answered", "ended"].flatMap((k) => (Number.isFinite(j.times?.[k]) ? [[k, j.times[k]]] : []))) as NonNullable<State["times"]>, { acts, checks } = j.models ?? {};
  return [{ ...(j.archived === true ? { archived: true } : {}), ...(times.started ? { times } : {}), ...(typeof acts === "string" && typeof checks === "string" ? { models: { acts, checks } } : {}), id: j.id, title: text(j.title), status: j.status, page: "", ask: null, help: "", notice: "", why: text(j.why), allowed: [], hosts: [], answer: text(j.answer), ...(j.status === "unclear" ? { unclear: text(j.unclear) } : {}), ...proof(j.proof), ...files(j.files), ...(j.filesUnsure === true ? { filesUnsure: true } : {}), client: text(j.client), added: [], mode: ["ask", "usual", "all"].includes(j.mode) ? j.mode : "usual", steps, space: text(j.space), ...(j.machine ? { machine: { name: text(j.machine.name), keep: j.machine.keep === true, trouble: text(j.machine.trouble) } } : {}) }];
}
/** A list that cannot be read is never thrown away: the Keychain may only be out of reach for a moment. It is put aside, tried again at every start, and comes back into the list. */
export function jobList(dir: string, crypt: Crypt, pause = 2000) {
  const file = join(dir, "jobs"), ASIDE = /^jobs\.unreadable(-\d+)?$/;
  let back: string[] = [];              // lists from before that are in memory again, and go once that is saved
  let block = false;                    // the unreadable list is still where the next one would be written
  const putAside = () => { let n = Date.now(); while (existsSync(`${file}.unreadable-${n}`)) n++; renameSync(file, `${file}.unreadable-${n}`); block = false; return `jobs.unreadable-${n}`; };
  /** `holds`: names of older lists whose jobs are in this one already. */
  async function open(path: string): Promise<{ jobs: Listed[]; holds: string[] } | null> {
    try { const x = JSON.parse(await crypt.open(readFileSync(path))), all = Array.isArray(x) ? x : x?.jobs; return Array.isArray(all) ? { jobs: all.flatMap(read), holds: Array.isArray(x?.holds) ? x.holds.filter((n: unknown) => typeof n === "string" && ASIDE.test(n)) : [] } : null; } catch { return null; }
  }
  const clean = () => { while (back.length) { rmSync(back[0]!, { force: true }); back.shift(); } };
  /** The entry of a job that runs. Only an id as the app makes them becomes a part of a file name. */
  const entry = (id: string) => (/^[\w-]+$/.test(id) ? `${file}.running-${id}` : "");
  const drop = (id: string) => { const path = entry(id); if (path) for (const p of [path, `${path}.new`]) rmSync(p, { force: true }); };
  const write = async (path: string, what: unknown) => { writeFileSync(`${path}.new`, await crypt.seal(JSON.stringify(what, hide)), { mode: 0o600 }); renameSync(`${path}.new`, path); };      // in one step: a failure leaves the old file whole
  /** Before the job does anything, after each step, and before a step with an effect. */
  async function running(job: Listed, step = "") {
    const path = entry(job.id); if (!path) return;
    if (!(await crypt.ready())) throw new Error("the Keychain is not available.");
    await write(path, { jobs: [cut(job, step)] });
  }
  /** `deleted`: a job was taken out, so nothing half written with it may stay either. Its id, if that is known. */
  async function save(all: State[], deleted: boolean | string = false) {
    if (block) putAside();
    if (deleted) rmSync(`${file}.new`, { force: true });
    if (typeof deleted === "string") drop(deleted);
    if (!all.length) { clean(); rmSync(file, { force: true }); }
    else if (await crypt.ready()) { await write(file, back.length ? { jobs: all, holds: back.map((f) => basename(f)) } : all); all.forEach((j) => drop(j.id)); }      // the list has how each of them ended
    else if (!deleted || existsSync(file) || back.length) throw new Error("the Keychain is not available.");
    clean();
  }
  /** `lost`: an older list could not be read this time. */
  async function load(): Promise<{ jobs: Listed[]; lost: boolean }> {
    const lists: Listed[][] = [], cuts: Listed[][] = [], entries: string[] = []; let lost = false, fresh = "", names: string[] = []; const held = new Set<string>();
    if (existsSync(file)) {
      let now = await open(file); if (!now) { await new Promise((ok) => setTimeout(ok, pause)); now = await open(file); }
      if (now) { lists.push(now.jobs); now.holds.forEach((n) => held.add(n)); } else { lost = block = true; try { fresh = putAside(); } catch { /* before the next save */ } }
    }
    try { names = readdirSync(dir).sort().reverse(); } catch { lost = true; }
    const old = names.filter((n) => ASIDE.test(n) && n !== fresh);
    // Newest first. One whose jobs a newer list holds already is left from an app that ended before it could clean up: not read again, or a job deleted since would come back.
    for (const n of old) if (!held.has(n)) { const l = await open(join(dir, n)); if (l) { lists.push(l.jobs); [n, ...l.holds].forEach((x) => held.add(x)); } else lost = true; }
    // A job that ran when the app ended. It counts more than what the list has of it: that may be an answer from before it went on.
    for (const n of names.filter((n) => n.startsWith("jobs.running-"))) {
      const path = join(dir, n);
      if (n.endsWith(".new")) { try { rmSync(path, { force: true }); } catch { /* half written, and never read */ } continue; }
      const l = await open(path); if (l) { cuts.push(l.jobs); entries.push(path); } else lost = true;
    }
    back = [...[...held].map((n) => join(dir, n)), ...entries];
    const ids = new Set<string>(), jobs = newest([...cuts, ...lists].flat().filter((j) => !ids.has(j.id) && ids.add(j.id)));
    if (back.length) try { await save(jobs); } catch { /* they stay until a save works */ }
    return { jobs, lost };
  }
  return { load, save, running };
}
