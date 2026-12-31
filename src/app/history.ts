// The list of earlier jobs, kept until the person deletes one or it gets too long. One encrypted file, its key is in the Keychain.
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { State, Tally } from "../core/job.ts";
import { readProof } from "../core/proof.ts";
import type { Role } from "../core/models.ts";
import { ENDED } from "../core/work.ts";

/** Where a job of the person ran, by id, and with which models. `templated`: its words end with what a template added. */
export type Origin = { place: string; acts: NonNullable<Role>; checks: NonNullable<Role>; templated: boolean };
export type Listed = State & { machine?: { name: string; keep: boolean; trouble: string }; space?: string; origin?: Origin };
export type Crypt = { ready: () => Promise<boolean>; seal: (text: string) => Promise<Buffer>; open: (sealed: Buffer) => Promise<string> };
/** Only what the list shows, each part with the type it must have. Anything else in the file does not count. */
function read(j: any): Listed[] {
  const text = (v: unknown) => (typeof v === "string" ? v : ""), proof = (x: unknown) => { const p = readProof(x); return p ? { proof: p } : {}; }, kinds = ["step", "person", "answer"];
  if (!text(j?.id) || !ENDED.includes(j.status)) return [];
  const whole = (n: unknown) => Number.isInteger(n) && (n as number) >= 0, tally = (x: any): Tally | null => (whole(x?.calls) && whole(x.tokens) && whole(x.unpriced) && whole(x.guessed) && typeof x.cost === "number" && x.cost >= 0 ? { calls: x.calls, tokens: x.tokens, cost: x.cost, unpriced: x.unpriced, guessed: x.guessed, ...(whole(x.most) && x.most ? { most: x.most } : {}) } : null);
  const acts = tally(j.used?.acts), checks = tally(j.used?.checks), used = acts && checks ? { used: { acts, checks } } : {};
  const steps = (Array.isArray(j.steps) ? j.steps : []).filter((s: any) => typeof s?.text === "string" && kinds.includes(s.kind)).slice(-300).map((s: any) => ({ text: s.text, kind: s.kind, ...(s.kind === "answer" ? proof(s.proof) : {}) }));
  const role = (r: any) => (typeof r?.provider === "string" && typeof r.model === "string" ? { provider: r.provider, model: r.model } : null), from = role(j.origin?.acts), by = role(j.origin?.checks);
  return [{ ...(typeof j.origin?.place === "string" && from && by ? { origin: { place: j.origin.place, acts: from, checks: by, templated: j.origin.templated === true } } : {}), id: j.id, title: text(j.title), status: j.status, page: "", ask: null, help: "", notice: "", why: text(j.why), allowed: [], hosts: [], answer: text(j.answer), ...(j.status === "unclear" ? { unclear: text(j.unclear) } : {}), ...proof(j.proof), ...used, client: text(j.client), added: [], mode: ["ask", "usual", "all"].includes(j.mode) ? j.mode : "usual", steps, space: text(j.space), ...(j.machine ? { machine: { name: text(j.machine.name), keep: j.machine.keep === true, trouble: text(j.machine.trouble) } } : {}) }];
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
  /** `deleted`: a job was taken out, so nothing half written with it may stay either. */
  async function save(all: State[], deleted = false) {
    if (block) putAside();
    if (deleted) rmSync(`${file}.new`, { force: true });
    if (!all.length) { clean(); rmSync(file, { force: true }); }
    else if (await crypt.ready()) { writeFileSync(`${file}.new`, await crypt.seal(JSON.stringify(back.length ? { jobs: all, holds: back.map((f) => basename(f)) } : all)), { mode: 0o600 }); renameSync(`${file}.new`, file); }      // in one step: a failure leaves the old list whole
    else if (!deleted || existsSync(file) || back.length) throw new Error("the Keychain is not available.");
    clean();
  }
  /** `lost`: an older list could not be read this time. */
  async function load(): Promise<{ jobs: Listed[]; lost: boolean }> {
    const lists: Listed[][] = []; let lost = false, fresh = "", old: string[] = []; const held = new Set<string>();
    if (existsSync(file)) {
      let now = await open(file); if (!now) { await new Promise((ok) => setTimeout(ok, pause)); now = await open(file); }
      if (now) { lists.push(now.jobs); now.holds.forEach((n) => held.add(n)); } else { lost = block = true; try { fresh = putAside(); } catch { /* before the next save */ } }
    }
    try { old = readdirSync(dir).filter((n) => ASIDE.test(n) && n !== fresh).sort().reverse(); } catch { lost = true; }
    // Newest first. One whose jobs a newer list holds already is left from an app that ended before it could clean up: not read again, or a job deleted since would come back.
    for (const n of old) if (!held.has(n)) { const l = await open(join(dir, n)); if (l) { lists.push(l.jobs); [n, ...l.holds].forEach((x) => held.add(x)); } else lost = true; }
    back = [...held].map((n) => join(dir, n));
    const ids = new Set<string>(), jobs = lists.flat().filter((j) => !ids.has(j.id) && ids.add(j.id)).slice(0, 30);
    if (back.length) try { await save(jobs); } catch { /* they stay until a save works */ }
    return { jobs, lost };
  }
  return { load, save };
}
