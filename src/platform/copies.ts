// The copies of the browser's machine that scripts/run-vm.sh makes, one for each job: <work>/job-XXXXXX, with a note of who made it.
// The script deletes its copy when it ends. If it is killed, the folder stays. It is deleted only if nothing uses it any more.
import { accessSync, closeSync, constants, existsSync, fstatSync, lstatSync, openSync, readdirSync, readSync, rmdirSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { alive, inUse, opened } from "./owner.ts";

/** "used": a process holds it. "young": without a note, but it may be just starting. "free": its maker is gone and no process names it; whether one has it open is only looked at before it is deleted. "unclear": nobody can tell, so it stays.
 *  "more": nothing seems to use it, but something is in it that the script does not put there, so it stays, too. `it`: the folder and the files this was said about. */
export type Copy = { name: string; path: string; it: string; held: "used" | "young" | "free" | "unclear" | "more" };
/** Only the name the script gives its folders. */
const NAME = /^job-[A-Za-z0-9]{6}$/;
/** What the script puts into it. */
const FILES = ["disk.raw", "disk.raw.efi", "owner"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** A process and the time it began, as the script writes it. Anything else, also a note that was cut short, says nothing. */
function proper(note: string): boolean {
  const [, day, month, date, h, m, s, year] = /^\d+ (\w{3}) +(\w{3}) +(\d{1,2}) +(\d\d):(\d\d):(\d\d) +(\d{4})$/.exec(note) ?? [];
  if (!day) return false;
  const at = new Date(Date.UTC(Number(year), MONTHS.indexOf(month), Number(date)));
  return MONTHS.includes(month) && at.getUTCDate() === Number(date) && DAYS[at.getUTCDay()] === day && Number(h) < 24 && Number(m) < 60 && Number(s) < 60;
}
/** Only from a file that lies there itself: a link is not followed and a pipe not waited for. */
function noteOf(path: string): string {
  let fd = -1;
  try {
    fd = openSync(join(path, "owner"), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    if (!fstatSync(fd).isFile()) return "";
    const b = Buffer.alloc(200), n = readSync(fd, b, 0, b.length, 0);
    return n < b.length ? b.toString("utf8", 0, n).trim() : "";
  } catch { return ""; } finally { if (fd >= 0) closeSync(fd); }
}
/** Which folder it is and which files are in it, whatever has these names later. "" if it is no folder. */
function which(path: string): string {
  const id = (p: string) => { const s = lstatSync(p, { bigint: true }); return `${s.dev} ${s.ino} ${s.mtimeNs}`; };
  if (!lstatSync(path).isDirectory()) return "";
  let files: string[] = [];
  try { files = readdirSync(path).sort(); } catch { /* then it is unclear, too */ }
  return [id(path), ...files.map((f) => { try { return `${f} ${id(join(path, f))}`; } catch { return f; } })].join("\n");
}
function held(path: string, name: string): Copy["held"] {
  try {
    // First the maker, then the others: once it is gone, nothing new can start on the copy.
    const note = noteOf(path), known = proper(note);
    if (known && alive(note)) return "used";
    // The helper is started with the disk. The folder's name alone, as the path before it can be spelled in more than one way.
    if (inUse(name)) return "used";
    if (!known && Date.now() - lstatSync(path).mtimeMs < 60000) return "young";
    if (!readdirSync(path).every((f) => FILES.includes(f) && (f === "owner" || lstatSync(join(path, f)).isFile()))) return "more";
    return known ? "free" : "unclear";
  } catch { return "unclear"; }
}
/** null if it is no copy. */
function look(work: string, name: string): Copy | null {
  const path = join(work, name);
  try { const it = which(path); return it ? { name, path, it, held: held(path, name) } : null; } catch { return null; }
}
/** Fails if the folder is there but cannot be read. */
function names(work: string): string[] {
  try { return readdirSync(work).filter((n) => NAME.test(n)).sort(); } catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return []; throw e; }
}
/** Fails if the folder is there but cannot be read. */
export const copies = (work: string): Copy[] => names(work).flatMap((name) => look(work, name) ?? []);
/** Deletes a free one, if really nobody has it open. The note goes last: what cannot be deleted whole is still known to be nobody's. */
function remove({ path, it }: Copy, holds: typeof opened): "gone" | "used" | "unclear" | "stuck" {
  const files = FILES.map((f) => join(path, f)).filter((f) => existsSync(f));
  // The maker and all it started have the note open, also in the moment before they show the disk's name, and after the clock of the Mac was moved.
  const now = holds([path, ...files]);
  if (now !== false) return now ? "used" : "unclear";
  try {
    accessSync(dirname(path), constants.W_OK);               // otherwise only the folder would stay, without its note
    if (which(path) !== it) return "unclear";                // it or something in it is another one than was looked at
    for (const f of files) unlinkSync(f);
    rmdirSync(path);
    return "gone";
  } catch { return "stuck"; }
}
/** What a look at the copies found. `left`: some are in use, so worth another look soon. `stuck`: could not be deleted, tried again at the next start. `unclear` and `more`: stay. */
export type Swept = { left: boolean; stuck: string[]; unclear: string[]; more: string[] };
/** Deletes the copies that nothing uses, one after the other: each is looked at right before. */
export function sweepCopies(work: string, holds: typeof opened = opened): Swept {
  const found: Swept = { left: false, stuck: [], unclear: [], more: [] };
  let all: string[] = [];
  try { all = names(work); } catch { /* the settings say so */ }
  for (const name of all) {
    const c = look(work, name), now = c?.held === "free" ? remove(c, holds) : c?.held ?? "gone";
    if (now === "used" || now === "young") found.left = true;
    else if (now !== "gone") found[now].push(name);
  }
  return found;
}
