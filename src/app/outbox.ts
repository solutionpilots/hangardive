// What a machine left in the empty folders it got in place of those it may only add to: on into the folders of the person, once the machine is gone.
// A machine can leave anything there. Only names and the content of ordinary files go on, each under a new name that nothing had, and marked as downloaded.
import { randomUUID } from "node:crypto";
import type { Stats } from "node:fs";
import { chmod, lstat, mkdir, opendir, rm, rmdir, stat, statfs } from "node:fs/promises";
import { join } from "node:path";
import { apart } from "../core/folders.ts";
import { risky, safeName, type JobFile, type Keep } from "../core/files.ts";
import { readWhole } from "../platform/folders.ts";
import type { Box, Going, Place } from "../platform/machines.ts";
import type { fileStore } from "./files.ts";

/** What desktops and programs of Linux leave behind by themselves, and nobody saved: folders with what was deleted, and small notes and locks. Only if it is of the kind they make. */
const BINS = /^(\.Trash(-\d+)?|lost\+found)$/, LOCKS = /^(\.~lock\..*#|\.fuse_hidden\w+|\.DS_Store|\.directory)$/, SMALL = 16384;
const own = (name: string, s: Stats) => (s.isDirectory() ? BINS.test(name) : s.isFile() && s.size <= SMALL && LOCKS.test(name));
/** So many files go on at a time, and so many of those that went on, and of those that did not, are listed with the job. A disk keeps some room: the one the app itself is on needs more. */
const AT_ONCE = 8, SENT = 100, HELD = 200, ROOM = 50e6, HOME = 1e9;
/** So many things of one box are looked at, and so many folders in each other. The rest stays in it. */
const MOST = 20000, DEEP = 40;

/** `hold`: where files that cannot go on are kept with the answer of a job. Without it, or where that fails too, they stay in the box and `left` counts them. A held one stays there, too, until the job has written down that it has it: `kept`.
 *  `may` throws a sentence once the folder is gone, another one, or not open any more. */
export const delivery = (store: Pick<ReturnType<typeof fileStore>, "add">, mark: (path: string) => Promise<void>, data: string) => async (box: Box, may: (p: Place) => Promise<void>, hold: Keep | null, { signal, moved, got }: Going): Promise<void> => {
  let shown = 0, held = 0, seen = 0, coming = 0;
  /** Once nobody waits any more, nothing goes on, also what hung in between. */
  const go = () => { signal.throwIfAborted(); moved(); };
  /** The folder may be on a disk in the network that does not answer, so nothing here stands still for it. */
  const spare = async (folder: string, size: number) => { const s = await statfs(folder), need = (await stat(folder)).dev === (await stat(data)).dev ? HOME : ROOM; if (s.bavail * s.bsize - coming - size < need) throw new Error("There is not enough space on the disk."); };
  const odd = (why: string) => new Error(`It ${why.replace(/ (Choose the file it points to|Attach it again)\.$/, "")}`);
  const said = (e: unknown) => ((e as NodeJS.ErrnoException).syscall ? "What the machine left cannot be read." : (e as Error).message);
  for (const p of box.places) {
    let sent = 0, links = 0, theirs = 0, missed = 0, first = "", why = ""; const kept: string[] = [], stuck: string[] = [];
    /** One that cannot go into the folder: with the answer of the job, else it stays in the box, marked, as the person may open it there. */
    const stays = async (at: string, name: string, e: unknown) => {
      why ||= (e as NodeJS.ErrnoException).syscall ? "It cannot be written to." : (e as Error).message;
      try {
        go(); const s = await lstat(at), size = s.size, no = hold ? await hold.room(size) : "no job"; if (no || held >= HELD) throw new Error(no); held++;
        const id = randomUUID(), out = await hold!.open(id); let until: number;
        try { await readWhole(at, odd, () => async (part) => { go(); if (part.length) await out.write(part); }, s); go(); until = await out.close(); } catch (e) { await out.drop(); throw e; }
        got.files.push({ id, name, size, site: "", until, stays: why, ...(risky(safeName(name)) ? { risky: true } : {}) }); got.kept.push(at); kept.push(name);
      } catch { stuck.push(name); missed++; if (!signal.aborted && (await lstat(at).catch(() => null))?.nlink === 1) await mark(at).catch(() => {}); }
    };
    const one = async (at: string, raw: string, to: string, guard: () => Promise<void>) => {
      const name = safeName(raw); let size = 0, mine = 0;
      try {
        go(); const as = await store.add(to, name, async (out) => { size = await readWhole(at, odd, async (s) => { await spare(to, s.size); coming += mine = s.size; return (part) => { go(); return out.writeFile(part); }; }); }, async () => { go(); await guard(); go(); });
        sent++; first ||= name; if (shown++ < SENT) got.files.push({ id: randomUUID(), name, size, site: "", saved: true, folder: p.name, ...(as === name ? {} : { as }), ...(risky(name) ? { risky: true } : {}) });
      } catch (e) { return await stays(at, name, e); } finally { coming -= mine; }
      try { await rm(at); } catch { missed++; stuck.push(name); }                                                      // it would come once more at the next start: the person sees that something is there
    };
    /** `to` null: there is no folder to go to, so its files are kept one by one. */
    const all = async (from: string, to: string | null, guard: () => Promise<void>, no?: unknown, deep = 0): Promise<void> => {
      go(); if (deep > DEEP) throw new Error(`There are more than ${DEEP} folders in each other.`);
      await chmod(from, 0o700); const todo: (() => Promise<void>)[] = [], inside: string[] = [];
      const names: string[] = []; let more = false; for await (const e of await opendir(from)) { if (++seen > MOST) { more = true; break; } names.push(e.name); }
      for (const raw of names.sort()) {
        go(); const at = join(from, raw), s = await lstat(at);
        if (own(raw, s)) { theirs++; await rm(at, { recursive: true, force: true }).catch(() => {}); }
        else if (s.isDirectory()) inside.push(raw);
        // One with a second name could be a file that is not only in here: it is read, and stays as it is.
        else if (s.isFile()) { if (s.nlink === 1) await chmod(at, 0o600); todo.push(() => (to === null ? stays(at, safeName(raw), no) : one(at, raw, to, guard))); }
        else { links++; await rm(at); }                                                                            // links, pipes and the like: they only mean something on the machine
      }
      await Promise.all(Array.from({ length: AT_ONCE }, async () => { for (let f; (f = todo.shift()); ) await f(); }));
      for (const raw of inside) {
        let made: string | null = null, ino = 0, failed: unknown;
        if (to !== null) try { ({ made, ino } = await folder(to, safeName(raw), guard)); } catch (e) { failed = e; }
        try { await all(join(from, raw), made, async () => { await guard(); const s = await lstat(made!).catch(() => null); if (!s?.isDirectory() || s.ino !== ino) throw new Error("A new folder in it was moved meanwhile."); go(); }, failed ?? no, deep + 1); } catch (e) { missed++; why ||= said(e); }
        if (made) try { await chmod(made, 0o755); } catch { /* it stays private */ }
      }
      await rmdir(from).catch(() => { /* something is left in it */ });
      if (more) throw new Error(`There are more than ${MOST} things in it.`);
    };
    /** A new folder under a name that nothing has. Marked like a file: some kinds of folders are programs. */
    const folder = async (to: string, name: string, guard: () => Promise<void>) => {
      const taken: string[] = [];
      for (let n = 0; n < 1000; n++) {
        const as = apart(name, taken), made = join(to, as); await guard(); go();
        try { await mkdir(made, { mode: 0o700 }); } catch (e) { if ((e as NodeJS.ErrnoException).code === "EEXIST") { taken.push(as); continue; } throw e; }
        try { await mark(made); signal.throwIfAborted(); } catch { await rmdir(made); throw new Error("A new folder in it could not be marked as downloaded."); }
        return { made, ino: (await lstat(made)).ino };
      }
      throw new Error("There are too many folders of this name in it.");
    };
    try { await all(p.at, p.path, () => may(p)); } catch (e) { missed++; why ||= said(e); }
    got.left += missed;
    const some = (n: number, what = "file") => `${n} ${what}${n === 1 ? "" : "s"}`, named = (names: string[]) => (names.length === 1 ? `“${names[0]}”` : some(names.length));
    if (sent) got.notes.push(`Saved ${sent === 1 ? `“${first}”` : some(sent)} to your folder “${p.name}”`);
    if (kept.length) got.notes.push(`${named(kept)} ${kept.length === 1 ? "was" : "were"} not saved to your folder “${p.name}”: ${why} Kept with the answer`);
    if (missed) got.notes.push(`${stuck.length ? named(stuck) : "Something"} did not get to your folder “${p.name}”: ${why || "The copy of the app could not be removed."} See Settings, Machines`);
    if (links) got.notes.push(`${some(links, "link")} left out for your folder “${p.name}”: they only lead somewhere on the machine`);
    if (theirs) got.notes.push(`${some(theirs, "note")} that the system of the machine makes for itself left out for your folder “${p.name}”`);
  }
};
