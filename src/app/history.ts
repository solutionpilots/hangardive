// The list of earlier jobs, kept until the person deletes one or it gets too long. One encrypted file, its key is in the Keychain.
import { app, safeStorage } from "electron";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { State } from "../core/job.ts";

const file = () => join(app.getPath("userData"), "jobs");
const isJob = (j: any): j is State => !!j && [j.id, j.title, j.status, j.answer, j.why].every((t) => typeof t === "string") && Array.isArray(j.steps) && ["done", "stopped", "failed"].includes(j.status);
/** What cannot be read is put aside, so that the list goes on. */
export async function loadJobs(): Promise<State[]> {
  if (!existsSync(file())) return [];
  try { const all = JSON.parse((await safeStorage.decryptStringAsync(readFileSync(file()))).result); return Array.isArray(all) ? all.filter(isJob) : []; }
  catch { try { renameSync(file(), `${file()}.unreadable`); } catch { /* the next save takes its place */ } return []; }
}
/** Only the newest list is written: a Keychain that answers late must not bring back what was deleted. */
let newest = 0;
export async function saveJobs(all: State[]) {
  const mine = ++newest; if (!all.length) { for (const f of ["", ".new", ".unreadable"]) rmSync(file() + f, { force: true }); return; }
  if (!(await safeStorage.isAsyncEncryptionAvailable())) return;
  const data = await safeStorage.encryptStringAsync(JSON.stringify(all)); if (mine !== newest) return;
  writeFileSync(`${file()}.new`, data, { mode: 0o600 }); renameSync(`${file()}.new`, file());
}
