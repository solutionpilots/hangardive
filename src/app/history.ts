// The list of earlier jobs, kept until the person deletes one or it gets too long. One encrypted file, its key is in the Keychain.
// Beside it stands the job that runs, in a small file of its own, in case the app ends before the job does. See docs/development/storage.md.
import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { risky, safeName } from "../core/files.ts";
import type { State, Tally } from "../core/job.ts";
import { readLog, type Logged } from "../core/log.ts";
import { readProof } from "../core/proof.ts";
import type { Role } from "../core/models.ts";
import { ENDED } from "../core/work.ts";
import { part, restore, tr, withTexts } from "../text/index.ts";

/** Where a job of the person ran, by id, and with which models. `templated`: its words end with what a template added. */
export type Origin = { place: string; acts: NonNullable<Role>; checks: NonNullable<Role>; templated: boolean };
export type Listed = State & Logged & { machine?: { name: string; keep: boolean; trouble: string; real?: string }; space?: string; models?: { acts: string; checks: string }; archived?: boolean; cut?: string; origin?: Origin; checked?: boolean };
export type Crypt = { ready: () => Promise<boolean>; seal: (text: string) => Promise<Buffer>; open: (sealed: Buffer) => Promise<string> };
/** Common forms of keys and tokens. It does not find every secret. */
const KEYS = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)|\bBearer [\w.~+/-]{20,}=*|\b(sk-[\w-]{20,}|[sr]k_(live|test)_[A-Za-z0-9]{16,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{50,}|glpat-[\w-]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[\w-]{35}|eyJ[\w-]{8,}\.eyJ[\w-]{8,}\.[\w-]{8,})/g;
/** The last 30 and every archived job. The newest come first. `taken`: places that a job not in this list has. `waits`: a job that is being archived, it has no place any more. */
export const newest = <T extends { archived?: boolean }>(all: T[], taken = 0, waits: (j: T) => boolean = () => false): T[] => { let n = taken; return all.filter((j) => j.archived || waits(j) || ++n <= 30); };
const hide = (_: string, v: unknown) => (typeof v === "string" ? v.replace(KEYS, "<key>") : v);
/** The same, with keys and tokens replaced: for what is written to disk or given to another program. */
export const masked = <T>(x: T): T => JSON.parse(JSON.stringify(x, hide));
const CUT = tr("history.cut");
/** The running job as it is to be read if the app ends now. `step`: one with an effect that is on its way. */
const cut = (j: Listed, step: string): Listed => ({ ...j, ask: null, help: "", notice: "", login: undefined, allowed: [], status: step ? "unclear" : "failed", why: tr("history.onItsWay", { cut: part(CUT) }), unclear: step || undefined, steps: [...j.steps, { text: CUT, kind: "step" }], ...(j.log ? { log: [...j.log, ...(step ? [{ at: Date.now(), what: "step" as const, text: tr("history.lastStep", { step: part(step) }) }] : []), { at: Date.now(), what: "control" as const, text: CUT }] } : {}) });
/** The files of a job. Only an id as the app makes them becomes a part of a file name. */
function files(x: unknown) {
  const all = (Array.isArray(x) ? x : []).filter((f: any) => typeof f?.id === "string" && /^[\w-]+$/.test(f.id) && typeof f.name === "string" && Number.isSafeInteger(f.size) && f.size >= 0).slice(0, 300).map((f: any) => ({ id: f.id, name: f.name, size: f.size, site: typeof f.site === "string" ? f.site : "", ...(Number.isFinite(f.until) ? { until: f.until } : {}), ...(typeof f.why === "string" ? { why: f.why } : {}), ...(f.saved === true ? { saved: true } : {}), ...Object.fromEntries((["folder", "as", "stays"] as const).flatMap((k) => (typeof f[k] === "string" ? [[k, f[k].slice(0, 300)]] : []))), ...(risky(safeName(f.name)) ? { risky: true } : {}) }));
  return all.length ? { files: all } : {};
}
/** The files the person gave a job, by name and size. Their copies went with the job. */
function attached(x: unknown) {
  const all = (Array.isArray(x) ? x : []).filter((f: any) => typeof f?.id === "string" && /^[\w-]+$/.test(f.id) && typeof f.name === "string" && Number.isSafeInteger(f.size) && f.size >= 0).slice(0, 10).map((f: any) => ({ id: f.id, name: f.name, size: f.size }));
  return all.length ? { attached: all } : {};
}
/** How much a record says of its job: more if the job had ended, less if it was cut off, the least if it was written while the job was open. */
const weight = (j: Listed) => (j.cut ? 1 : !j.times?.started || j.times.ended ? 2 : 0);
/** One record for each job, from all that could be read, at this start or a later one: the one that says most, and of equal ones the first, which is the newest. A cut-off one that a list names does not count at all. A job that was deleted stays deleted, one that was archived stays archived. */
function merge(all: Listed[], named: Set<string>, deleted: Set<string>): Listed[] {
  const best = new Map<string, Listed>(), away = new Set(all.filter((j) => j.archived).map((j) => j.id));
  for (const j of all) { const has = best.get(j.id); if (!deleted.has(j.id) && !(j.cut && named.has(j.cut)) && (!has || weight(j) > weight(has))) best.set(j.id, j); }
  return [...best.values()].map((j) => (away.has(j.id) && !j.archived ? { ...j, archived: true } : j));
}
/** Only what the list shows, each part with the type it must have. Anything else in the file does not count. */
function read(j: any): Listed[] {
  const text = (v: unknown) => (typeof v === "string" ? v : ""), proof = (x: unknown) => { const p = readProof(x); return p ? { proof: p } : {}; }, kinds = ["step", "person", "answer"];
  if (!text(j?.id) || !ENDED.includes(j.status)) return [];
  restore(j.texts);
  const whole = (n: unknown) => Number.isInteger(n) && (n as number) >= 0, tally = (x: any): Tally | null => (whole(x?.calls) && whole(x.tokens) && whole(x.unpriced) && whole(x.guessed) && typeof x.cost === "number" && x.cost >= 0 ? { calls: x.calls, tokens: x.tokens, cost: x.cost, unpriced: x.unpriced, guessed: x.guessed, ...(whole(x.most) && x.most ? { most: x.most } : {}) } : null);
  const spent = [tally(j.used?.acts), tally(j.used?.checks)], used = spent[0] && spent[1] ? { used: { acts: spent[0], checks: spent[1] } } : {};
  const steps = (Array.isArray(j.steps) ? j.steps : []).filter((s: any) => typeof s?.text === "string" && kinds.includes(s.kind)).slice(-300).map((s: any) => ({ text: s.text, kind: s.kind, ...(s.kind === "answer" ? proof(s.proof) : {}) }));
  const role = (r: any) => (typeof r?.provider === "string" && typeof r.model === "string" ? { provider: r.provider, model: r.model } : null), from = role(j.origin?.acts), by = role(j.origin?.checks);
  const times = Object.fromEntries(["started", "answered", "ended"].flatMap((k) => (Number.isFinite(j.times?.[k]) ? [[k, j.times[k]]] : []))) as NonNullable<State["times"]>, { acts, checks } = j.models ?? {};
  return [{ ...(typeof j.origin?.place === "string" && from && by ? { origin: { place: j.origin.place, acts: from, checks: by, templated: j.origin.templated === true } } : {}), ...(j.archived === true ? { archived: true } : {}), ...(j.status === "unclear" && j.checked === true ? { checked: true } : {}), ...(typeof j.cut === "string" && j.cut ? { cut: j.cut } : {}), ...(times.started ? { times } : {}), ...(typeof acts === "string" && typeof checks === "string" ? { models: { acts, checks } } : {}), id: j.id, title: text(j.title), status: j.status, page: "", ask: null, help: "", notice: "", why: text(j.why), allowed: [], hosts: [], answer: text(j.answer), ...(j.status === "unclear" ? { unclear: text(j.unclear) } : {}), ...proof(j.proof), ...used, ...files(j.files), ...attached(j.attached), ...(j.filesUnsure === true ? { filesUnsure: true } : {}), client: text(j.client), ...(j.noAll === true ? { noAll: true } : {}), added: [], mode: ["ask", "usual", "all"].includes(j.mode) ? j.mode : "usual", steps, ...readLog(j), space: text(j.space), ...(j.machine ? { machine: { name: text(j.machine.name), keep: j.machine.keep === true, trouble: text(j.machine.trouble), ...(["local", "open"].includes(j.machine.real) ? { real: j.machine.real } : {}) } } : {}) }];
}
/** What cannot be read is never taken as empty and never removed: the Keychain may only be out of reach for a moment. A list is put aside, an entry stays, and both are tried again at every start. */
export function jobList(dir: string, crypt: Crypt, pause = 2000) {
  const file = join(dir, "jobs"), ASIDE = /^jobs\.unreadable(-\d+)?$/;
  let back: string[] = [];              // lists from before that are in memory again, and go once that is saved
  let block = false;                    // the unreadable list is still where the next one would be written
  const wrote = new Map<string, string>();      // the number of each entry on disk: a list that has the end of its job names it
  const named = new Set<string>();      // what lists have named, as long as an entry or an unread list is there that they may mean
  const unread = new Set<string>();     // entries that could not be read: only deleting their job removes them
  /** Jobs deleted while an older list cannot be read: they must not come back with it. An empty file each, its name says all, so there is nothing that could fail to be read. */
  const MARK = "jobs.deleted-", mark = (id: string) => (/^[\w-]+$/.test(id) ? join(dir, MARK + id) : "");
  const older = () => { try { return readdirSync(dir).some((n) => ASIDE.test(n)); } catch { return true; } };
  const putAside = () => { let n = Date.now(); while (existsSync(`${file}.unreadable-${n}`)) n++; renameSync(file, `${file}.unreadable-${n}`); block = false; return `jobs.unreadable-${n}`; };
  /** `holds`: names of older lists whose jobs are in this one already. */
  async function open(path: string): Promise<{ jobs: Listed[]; holds: string[]; settled: string[]; nr: string } | null> {
    const texts = (v: unknown): string[] => (Array.isArray(v) ? v.filter((n) => typeof n === "string") : []);
    try { const x = JSON.parse(await crypt.open(readFileSync(path))), all = Array.isArray(x) ? x : x?.jobs; return Array.isArray(all) ? { jobs: all.flatMap(read), holds: texts(x?.holds).filter((n) => ASIDE.test(n)), settled: texts(x?.settled), nr: typeof x?.nr === "string" ? x.nr : "" } : null; } catch { return null; }
  }
  /** What the written list holds goes, and then the marks of deleted jobs, except where an entry is still there. What cannot be removed is tried again.
   *  `list`: an empty list is removed first, as a mark goes only once no list holds its job. So no mark goes while there is a list that could not be read. */
  const clean = (list = () => {}) => {
    back = back.filter((p) => { try { rmSync(p, { force: true }); return false; } catch { return true; } });
    list();
    if (!block && !older()) for (const n of readdirSync(dir)) if (n.startsWith(MARK) && !existsSync(entry(n.slice(MARK.length)))) try { rmSync(join(dir, n), { force: true }); } catch { /* next time */ }
  };
  /** The entry of a job that runs. Only an id as the app makes them becomes a part of a file name. */
  const entry = (id: string) => (/^[\w-]+$/.test(id) ? `${file}.running-${id}` : "");
  const drop = (id: string) => { const path = entry(id); if (path) for (const p of [path, `${path}.new`]) rmSync(p, { force: true }); wrote.delete(id); };
  const write = async (path: string, what: unknown) => { writeFileSync(`${path}.new`, await crypt.seal(JSON.stringify(what, hide)), { mode: 0o600 }); renameSync(`${path}.new`, path); };      // in one step: a failure leaves the old file whole
  /** Before the job does anything, after each step, and before a step with an effect. */
  async function running(job: Listed, step = "") {
    const path = entry(job.id); if (!path) return;
    if (!(await crypt.ready())) throw new Error(tr("history.noKeychain"));
    const nr = randomUUID(); await write(path, { jobs: [withTexts({ ...cut(job, step), cut: nr })], nr }); wrote.set(job.id, nr);
  }
  /** `deleted`: a job was taken out, so nothing half written with it may stay either. Its id, if that is known. */
  async function save(all: Listed[], deleted: boolean | string = false) {
    all = all.map((j) => (j.allowed?.length ? { ...j, allowed: [] } : j));        // what was allowed ends with the job: it is not written down
    if (block) putAside();
    if (deleted) rmSync(`${file}.new`, { force: true });
    // Marked first, so that nothing comes back, whatever happens in between. Taken back if the list cannot be changed: then all is as it was.
    const path = typeof deleted === "string" && (older() || existsSync(entry(deleted))) ? mark(deleted) : "", made = !!path && !existsSync(path);
    if (made) writeFileSync(path, "", { mode: 0o600 });
    try {
      if (!all.length) clean(() => rmSync(file, { force: true }));
      else if (await crypt.ready()) {
        // A list is written before the entries it settles are removed. It names them, so that one left over does not count.
        try { if (!readdirSync(dir).some((n) => n.startsWith("jobs.running-") || ASIDE.test(n))) named.clear(); } catch { /* then all stay named */ }
        const ended = all.flatMap((j) => { const nr = wrote.get(j.id); return nr && nr !== j.cut ? [nr] : []; });
        // The entry of a deleted job goes after the list is written. The list names it, so that it does not count if it is left over.
        const gone = typeof deleted === "string" ? wrote.get(deleted) : undefined, settled = [...new Set([...named, ...ended, ...(gone ? [gone] : [])])];
        const jobs = all.map(withTexts);
        await write(file, back.length || settled.length ? { jobs, holds: back.map((f) => basename(f)), settled } : jobs);
        for (const nr of settled) named.add(nr);             // only now: a list that was not written has settled nothing
        for (const j of all) if (!unread.has(entry(j.id))) try { drop(j.id); } catch { /* the list names it, so it does not count */ }
      }
      else if (!deleted || existsSync(file) || back.length) throw new Error(tr("history.noKeychain"));
    } catch (e) { if (made) rmSync(path, { force: true }); throw e; }
    // Only now: if the list cannot be written, the entry may be all there is of the job. If it cannot be removed, the mark keeps the job away.
    if (typeof deleted === "string") try { drop(deleted); } catch { /* at a later start */ }
    clean();
  }
  /** `lost`: an older list could not be read this time. `out`: jobs that were found, but are more than the list keeps. */
  async function load(): Promise<{ jobs: Listed[]; lost: boolean; out?: Listed[] }> {
    const lists: Listed[][] = [], cuts: Listed[][] = [], entries: string[] = []; let lost = false, fresh = "", names: string[] = []; const held = new Set<string>();
    const take = (l: { jobs: Listed[]; settled: string[] }) => { lists.push(l.jobs); l.settled.forEach((n) => named.add(n)); };
    if (existsSync(file)) {
      let now = await open(file); if (!now) { await new Promise((ok) => setTimeout(ok, pause)); now = await open(file); }
      if (now) { take(now); now.holds.forEach((n) => held.add(n)); } else { lost = block = true; try { fresh = putAside(); } catch { /* before the next save */ } }
    }
    try { names = readdirSync(dir).sort().reverse(); } catch { lost = true; }
    const old = names.filter((n) => ASIDE.test(n) && n !== fresh);
    // Newest first. One whose jobs a newer list holds already is left from an app that ended before it could clean up: not read again, or a job deleted since would come back.
    for (const n of old) if (!held.has(n)) { const l = await open(join(dir, n)); if (l) { take(l); [n, ...l.holds].forEach((x) => held.add(x)); } else lost = true; }
    // A job that ran when the app ended. It counts more than a list from while it was open: that may be an answer from before it went on.
    for (const n of names.filter((n) => n.startsWith("jobs.running-"))) {
      const path = join(dir, n);
      if (n.endsWith(".new")) { try { rmSync(path, { force: true }); } catch { /* half written, and never read */ } continue; }
      const l = await open(path); if (!l) { lost = true; unread.add(path); continue; }
      if (named.has(l.nr)) { try { rmSync(path, { force: true }); } catch { /* skipped again next time */ } continue; }      // a list has how it ended
      cuts.push(l.jobs.map((j) => ({ ...j, cut: l.nr || n }))); entries.push(path); if (l.nr) l.jobs.forEach((j) => wrote.set(j.id, l.nr));
    }
    back = [...[...held].map((n) => join(dir, n)), ...entries];
    const marked = new Set(names.filter((n) => n.startsWith(MARK)).map((n) => n.slice(MARK.length))), found = merge([...cuts, ...lists].flat(), named, marked);
    // What an entry says takes its place by when the job started: it can be left from long ago, and then it drops out like any other.
    const late = new Set(cuts.flat().map((j) => j.id)), from = found.filter((j) => late.has(j.id) && j.times?.started), order = found.filter((j) => !from.includes(j));
    for (const j of from) { const at = order.findIndex((o) => (o.times?.started ?? 0) < j.times!.started!); order.splice(at < 0 ? order.length : at, 0, j); }
    const jobs = newest(order), out = order.filter((j) => !jobs.includes(j));
    // With nothing left to take over there may still be the mark of a job whose entry is gone by now. A list that still holds such a job is written anew first.
    try { if (back.length || lists.some((l) => l.some((j) => marked.has(j.id)))) await save(jobs); else clean(); } catch { /* they stay until a save works */ }
    return { jobs, lost, ...(out.length ? { out } : {}) };
  }
  return { load, save, running };
}
