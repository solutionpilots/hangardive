// The list of earlier jobs, kept until the person deletes one or it gets too long. One encrypted file, its key is in the Keychain.
import { app, safeStorage } from "electron";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { State } from "../core/job.ts";

export type Listed = State & { machine?: { name: string; keep: boolean; trouble: string }; space?: string };
const file = () => join(app.getPath("userData"), "jobs");
/** Only what the list shows, each part with the type it must have. Anything else in the file does not count. */
function read(j: any): Listed[] {
  const text = (v: unknown) => (typeof v === "string" ? v : ""), kinds = ["step", "person", "answer"];
  if (!text(j?.id) || !["done", "stopped", "failed"].includes(j.status)) return [];
  const steps = (Array.isArray(j.steps) ? j.steps : []).filter((s: any) => typeof s?.text === "string" && kinds.includes(s.kind)).slice(-300).map((s: any) => ({ text: s.text, kind: s.kind }));
  return [{ id: j.id, title: text(j.title), status: j.status, page: "", ask: null, help: "", notice: "", why: text(j.why), allowed: [], hosts: [], answer: text(j.answer), client: text(j.client), added: [], mode: ["ask", "usual", "all"].includes(j.mode) ? j.mode : "usual", steps, space: text(j.space), ...(j.machine ? { machine: { name: text(j.machine.name), keep: j.machine.keep === true, trouble: text(j.machine.trouble) } } : {}) }];
}
/** What cannot be read is put aside, so that the list goes on. */
export async function loadJobs(): Promise<Listed[]> {
  if (!existsSync(file())) return [];
  try { const all = JSON.parse((await safeStorage.decryptStringAsync(readFileSync(file()))).result); return Array.isArray(all) ? all.flatMap(read).slice(0, 30) : []; }
  catch { try { renameSync(file(), `${file()}.unreadable`); } catch { /* the next save takes its place */ } return []; }
}
/** Only the newest list is written: a Keychain that answers late must not bring back what was deleted. */
let newest = 0;
/** Before something is deleted from the list: the file goes at once and is written again without it. If that fails, the list is lost, but nothing deleted is left. */
export function dropJobs() { newest++; for (const f of ["", ".new", ".unreadable"]) rmSync(file() + f, { force: true }); }
export async function saveJobs(all: State[]) {
  const mine = ++newest; if (!all.length || !(await safeStorage.isAsyncEncryptionAvailable())) return;
  const data = await safeStorage.encryptStringAsync(JSON.stringify(all)); if (mine !== newest) return;
  writeFileSync(`${file()}.new`, data, { mode: 0o600 }); renameSync(`${file()}.new`, file());
}
