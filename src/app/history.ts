// The list of earlier jobs, kept until the person deletes one or it gets too long. One encrypted file, its key is in the Keychain.
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { State } from "../core/job.ts";

export type Listed = State & { machine?: { name: string; keep: boolean; trouble: string }; space?: string };
export type Crypt = { ready: () => Promise<boolean>; seal: (text: string) => Promise<Buffer>; open: (sealed: Buffer) => Promise<string> };
/** Only what the list shows, each part with the type it must have. Anything else in the file does not count. */
function read(j: any): Listed[] {
  const text = (v: unknown) => (typeof v === "string" ? v : ""), kinds = ["step", "person", "answer"];
  if (!text(j?.id) || !["done", "stopped", "failed"].includes(j.status)) return [];
  const steps = (Array.isArray(j.steps) ? j.steps : []).filter((s: any) => typeof s?.text === "string" && kinds.includes(s.kind)).slice(-300).map((s: any) => ({ text: s.text, kind: s.kind }));
  return [{ id: j.id, title: text(j.title), status: j.status, page: "", ask: null, help: "", notice: "", why: text(j.why), allowed: [], hosts: [], answer: text(j.answer), client: text(j.client), added: [], mode: ["ask", "usual", "all"].includes(j.mode) ? j.mode : "usual", steps, space: text(j.space), ...(j.machine ? { machine: { name: text(j.machine.name), keep: j.machine.keep === true, trouble: text(j.machine.trouble) } } : {}) }];
}
/** A list that cannot be read is never thrown away: the Keychain may only be out of reach for a moment. It is put aside, tried again at every start, and comes back into the list. */
export function jobList(dir: string, crypt: Crypt, pause = 2000) {
  const file = join(dir, "jobs"), ASIDE = /^jobs\.unreadable(-\d+)?$/;
  let back: string[] = [];              // lists from before that are in memory again, and go once that is saved
  let block = false;                    // the unreadable list is still where the next one would be written
  const putAside = () => { let n = Date.now(); while (existsSync(`${file}.unreadable-${n}`)) n++; renameSync(file, `${file}.unreadable-${n}`); block = false; return `jobs.unreadable-${n}`; };
  async function open(path: string): Promise<Listed[] | null> {
    try { const all = JSON.parse(await crypt.open(readFileSync(path))); return Array.isArray(all) ? all.flatMap(read) : null; } catch { return null; }
  }
  /** `deleted`: a job was taken out, so nothing half written with it may stay either. */
  async function save(all: State[], deleted = false) {
    if (block) putAside();
    if (deleted) rmSync(`${file}.new`, { force: true });
    if (!all.length) rmSync(file, { force: true });
    else if (await crypt.ready()) { writeFileSync(`${file}.new`, await crypt.seal(JSON.stringify(all)), { mode: 0o600 }); renameSync(`${file}.new`, file); }      // in one step: a failure leaves the old list whole
    else if (!deleted || existsSync(file) || back.length) throw new Error("the Keychain is not available.");
    while (back.length) { rmSync(back[0]!, { force: true }); back.shift(); }
  }
  /** `lost`: an older list could not be read this time. */
  async function load(): Promise<{ jobs: Listed[]; lost: boolean }> {
    const lists: Listed[][] = []; let lost = false, fresh = "";
    if (existsSync(file)) {
      let now = await open(file); if (!now) { await new Promise((ok) => setTimeout(ok, pause)); now = await open(file); }
      if (now) lists.push(now); else { lost = block = true; try { fresh = putAside(); } catch { /* before the next save */ } }
    }
    const old = existsSync(dir) ? readdirSync(dir).filter((n) => ASIDE.test(n) && n !== fresh).sort().reverse() : [];
    for (const n of old) { const l = await open(join(dir, n)); if (l) { lists.push(l); back.push(join(dir, n)); } else lost = true; }
    const ids = new Set<string>(), jobs = lists.flat().filter((j) => !ids.has(j.id) && ids.add(j.id)).slice(0, 30);
    if (back.length) try { await save(jobs); } catch { /* they stay until a save works */ }
    return { jobs, lost };
  }
  return { load, save };
}
