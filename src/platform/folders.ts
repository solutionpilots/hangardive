// The folders the person opened for jobs, on the disk. A folder counts only as the very one that was chosen in the dialog of the Mac.
// A machine can leave anything in a folder it may change, so everything in here expects links, pipes and files that change while they are read.
import { constants, existsSync, realpathSync, statSync, type Stats } from "node:fs";
import { lstat, open, opendir, realpath, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join } from "node:path";
import { PART, safeName, sized } from "../core/files.ts";
import { apart, labels, reads, type Folder, type Listing, type Shelf, type Shelves } from "../core/folders.ts";
import { part, tr } from "../text/index.ts";

const sameFile = (a: string, b: string) => { const x = statSync(a), y = statSync(b); return x.dev === y.dev && x.ino === y.ino; };
/** Whether `path` is `folder` or lies in it. Compared as files, not as text: a folder has more than one spelling. */
export const within = (path: string, folder: string): boolean => { for (let p = path; ; p = dirname(p)) { if (sameFile(p, folder)) return true; if (p === dirname(p)) return false; } };
/** A folder from the dialog. `own`: folders of the app, which no job may ever reach. */
export function pick(chosen: string, own: string[]): Pick<Folder, "path" | "is"> {
  let path: string;
  try { path = realpathSync.native(String(chosen)); if (!isAbsolute(String(chosen)) || !statSync(path).isDirectory()) throw new Error(); }
  catch { throw new Error(tr("folder.choose")); }
  // A job must not reach the settings, logins, machines or the app itself. /System also holds everybody's files, in /System/Volumes/Data.
  if (own.filter((o) => existsSync(o)).some((o) => within(path, o) || within(realpathSync.native(o), path))) throw new Error(tr("folder.ownFiles"));
  if (/^\/System(\/|$)/i.test(path)) throw new Error(tr("folder.macFolders"));
  return { path, is: statSync(path).ino };
}
const away = (f: Pick<Folder, "path">) => tr("folder.away", { name: basename(f.path) }), other = (f: Pick<Folder, "path">) => tr("folder.other", { name: basename(f.path) });
/** The folder, if it is still the very one that was chosen and may still be shared. */
export function chosen(f: Folder, own: string[]): Folder {
  if (!existsSync(f.path)) throw new Error(away(f));
  const now = pick(f.path, own); if (now.path !== f.path || now.is !== f.is) throw new Error(other(f));
  return f;
}
/** The same while a job runs. A disk in the network may not answer, and the app must not stand still for it. */
export async function still(f: Pick<Folder, "path" | "is">, own: string[] = []): Promise<void> {
  const now = await stat(f.path).catch(() => null); if (!now?.isDirectory()) throw new Error(away(f));
  if (now.ino !== f.is || await realpath(f.path).catch(() => "") !== f.path) throw new Error(other(f));
  // Both as the disk spells them.
  const holds = (a: string, b: string) => a === b || b.startsWith(a.endsWith("/") ? a : `${a}/`);
  for (const o of ["/System", ...own]) { const at = await realpath(o).catch(() => ""); if (at && (holds(at, f.path) || holds(f.path, at))) throw new Error(tr("folder.blocked", { name: basename(f.path) })); }
}

/** How a file that the Finder calls an alias begins. It only points at another file. */
const ALIAS = Buffer.from("book\0\0\0\0mark\0\0\0\0", "latin1");
/** The same file with the same content, as far as the disk says. A time that was set back on purpose is not seen. */
export const same = (a: Stats, b: Stats) => a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs;
export const DISK = { lstat: (path: string) => lstat(path), open: (path: string, flags: number) => open(path, flags) };
/** Reads one ordinary file, whole and unchanged, or throws what `no` makes of the reason. `start` learns what it is and says what to do with each part. `was`: it has to be this one. An empty file has one empty part. */
export async function readWhole(path: string, no: (why: string, how?: string) => Error, start: (s: Stats) => Promise<(part: Buffer) => Promise<unknown>> | ((part: Buffer) => Promise<unknown>), was?: Stats, disk = DISK): Promise<number> {
  // Looked at before it is opened: opening a pipe waits for whoever writes into it.
  const seen = await disk.lstat(path).catch(() => { throw no(tr("file.notFound")); });
  if (seen.isSymbolicLink()) throw no(tr("file.link"), tr("file.chooseTarget"));
  if (seen.isDirectory()) throw no(tr("file.folder"));
  if (!seen.isFile()) throw no(tr("file.notOrdinary"));
  if (was && !same(was, seen)) throw no(tr("file.changed"));
  const from = await disk.open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() => { throw no(tr("file.unreadable")); });
  try {
    const is = await from.stat();
    if (!is.isFile()) throw no(tr("file.notOrdinary"));
    if (!same(seen, is)) throw no(tr("file.changedChosen"), tr("file.attachAgain"));      // saved anew in between, so another file has its name
    const each = await start(is); let size = 0;
    for (const buffer = Buffer.alloc(PART); ; ) {
      const { bytesRead } = await from.read(buffer, 0, PART, size).catch(() => { throw no(tr("file.unreadable")); });
      if (!size && buffer.subarray(0, Math.min(bytesRead, ALIAS.length)).equals(ALIAS)) throw no(tr("file.alias"), tr("file.chooseTarget"));
      if (!bytesRead && size) break;
      if ((size += bytesRead) > is.size) break;
      await each(buffer.subarray(0, bytesRead));
      if (!bytesRead) break;
    }
    const now = await from.stat(), named = await disk.lstat(path).catch(() => null);
    if (size !== is.size || !same(is, now) || !named || !same(is, named)) throw no(tr("file.changedRead"), tr("file.attachAgain"));
    return size;
  } finally { await from.close(); }
}

/** So many names one look gives, and so many entries of a folder it goes through. */
const NAMED = 100, LOOKED = 20000;
/** The folders a browser job may read. `now`: those that are open at this moment, so that one taken away is closed at once, also in the middle of a file. */
export function shelves(start: Folder[], now: () => Folder[], own: string[] = []): Shelves {
  const mine = start.filter(reads), names = labels(start), name = (f: Folder) => names[start.indexOf(f)]!;
  const may = (f: Folder) => now().some((n) => n.path === f.path && n.is === f.is && reads(n));
  const given = new Map<string, { folder: Folder; real: string; name: string; was?: Stats }>();
  const refs = new Map<string, string>();                    // folder and real name, so that a file keeps its ref
  const unknown = () => new Error("there is no attached file with this name, and none in a folder whose names you have seen"), gone = (what: string) => new Error(`“${what}” is not in the folder any more, or the folder is closed. Look at the names again`);
  const open = async (f: Folder) => { if (!may(f)) throw new Error(`the person has closed the folder “${name(f)}”`); await still(f, own); };
  return {
    names: () => mine.filter(may).map(name),
    open: (ref) => { const g = given.get(ref); return !!g && may(g.folder); },
    async list(part) {
      const want = part.normalize("NFKC").trim().toLowerCase(), out: Listing[] = [];
      for (const f of mine.filter(may)) try {
        await open(f);
        const found: { real: string; s: Stats }[] = []; let n = 0;
        for await (const e of await opendir(f.path)) {
          if (++n > LOOKED) break;
          // Hidden files, folders, packages, links and everything else that is no ordinary file have no name here.
          if (!e.isFile() || e.name.startsWith(".") || want && !safeName(e.name).normalize("NFKC").toLowerCase().includes(want)) continue;
          const s = await lstat(join(f.path, e.name)).catch(() => null); if (s?.isFile()) found.push({ real: e.name, s });
        }
        await open(f);                                       // it was this folder up to here
        found.sort((a, b) => b.s.mtimeMs - a.s.mtimeMs);
        const files = found.slice(0, NAMED).map(({ real, s }) => {
          const key = JSON.stringify([f.path, real]); let ref = refs.get(key);
          if (!ref) { const as = apart(safeName(real), [...given.values()].filter((g) => g.folder === f).map((g) => g.name)); ref = `${name(f)}/${as}`; refs.set(key, ref); given.set(ref, { folder: f, real, name: as }); }
          return { name: ref, size: sized(s.size) };
        });
        out.push({ folder: name(f), files, ...(found.length > files.length ? { more: found.length - files.length } : {}), ...(n > LOOKED ? { missing: `only ${LOOKED} entries of this folder were looked at` } : {}) });
      } catch (e) { out.push({ folder: name(f), files: [], missing: (e as NodeJS.ErrnoException).syscall ? "this folder cannot be read" : (e as Error).message }); }
      return out;
    },
    async look(ref): Promise<Shelf> {
      const g = given.get(ref); if (!g) throw unknown();
      await open(g.folder);
      const s = await lstat(join(g.folder.path, g.real)).catch(() => null); if (!s?.isFile()) throw gone(ref);
      g.was = s; return { ref, name: g.name, size: s.size, folder: name(g.folder) };
    },
    async read(ref, each) {
      const g = given.get(ref); if (!g) throw unknown(); if (!g.was) throw gone(ref);
      const { folder, real, was } = g; await open(folder);
      const size = await readWhole(join(folder.path, real), (why) => new Error(tr("file.named", { name: g.name, why: part(why) })), () => async (part) => { if (!may(folder)) throw gone(ref); await each(part); }, was);
      await open(folder); return size;                       // read from this folder, and not from another one in its place
    },
  };
}
