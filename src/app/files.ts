// Files of jobs, held on the Mac until the person saves them: one file each, encrypted, its key sealed with the Keychain. See docs/development/storage.md.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statfsSync, statSync, writeFileSync } from "node:fs";
import { chmod, link, open, rename, rm, type FileHandle } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { full, safeName, type Keep } from "../core/files.ts";
import type { Crypt } from "./history.ts";

const DAYS = 30;
/** So much of the disk stays free: for files that nobody asked for, and for those that go on into a folder the person set up for them. */
const FREE = 5e9, LEAST = 1e9;
const GONE = "This file is no longer kept.", DAMAGED = "The kept copy of this file is damaged.", UNMARKED = "The file could not be marked as downloaded, so it was not saved. Choose another folder.";
const held = (id: string) => /^[\w-]+$/.test(id);
/** The ids the app gives its files. Only what has such a name in its folder is the app's to remove by itself. */
const OWN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** A copy on its way into a folder of the person, until it has its name. */
const HALF = ".hangardive-", TEMP = /^\.hangardive-[0-9a-f]{12}$/;
/** What a later start still has to remove: copies that were not finished, and held files that could not be deleted. `ino`, `born`: which file it was that the app made. */
type Notes = { half: { path: string; ino?: number; born?: number }[]; remove: string[] };
/** What the store does with a disk, so that a test can play one. */
type Disk = { link: typeof link; rename: typeof rename; write: (out: FileHandle, bytes: Buffer) => Promise<void>; name: () => string };

/** The disk holds: the length of the sealed key, the sealed key, then parts of length, nonce, content and tag. Each part knows its place, and the last one says that it is the last. */
export function fileStore(dir: string, crypt: Crypt, mark: (path: string) => Promise<void>, free = () => { const s = statfsSync(dir); return s.bavail * s.bsize; }, played: Partial<Disk> = {}) {
  const disk: Disk = { link, rename, write: (out, bytes) => out.writeFile(bytes), name: () => randomBytes(6).toString("hex"), ...played };
  const ended = new Set<string>(), saving = new Map<string, Promise<unknown>>();        // deleted files, and files that are being saved
  const fresh = new Set<string>();                        // written since the start and in no list of jobs yet
  let writing = 0;                                        // bytes on their way to the disk, of all writers together
  const path = (id: string) => { if (!held(id)) throw new Error("this is not a file of a job"); return join(dir, id); };
  const make = () => mkdirSync(dir, { recursive: true, mode: 0o700 });
  const age = (p: string) => Date.now() - statSync(p).mtimeMs;
  const place = (n: number, last: boolean) => Buffer.from(`${n}:${last ? 1 : 0}`);
  const length = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };

  const NOTES = `${dir}.notes`;
  const notes = (): Notes => {
    try { const x = JSON.parse(readFileSync(NOTES, "utf8")); return { half: x.half.filter((h: any) => typeof h?.path === "string"), remove: x.remove.filter((id: any) => typeof id === "string" && held(id)) }; }
    catch { return { half: [], remove: [] }; }
  };
  const note = (change: (n: Notes) => void) => { make(); const n = notes(); change(n); writeFileSync(`${NOTES}.new`, JSON.stringify(n), { mode: 0o600 }); renameSync(`${NOTES}.new`, NOTES); };
  const forget = (at: string) => note((n) => { n.half = n.half.filter((h) => h.path !== at); });

  const room = async (size: number, least = FREE) => {
    if (!(await crypt.ready())) return "the Keychain is not available";
    make();
    return free() - size < least ? full(least) : "";
  };
  const into = async (id: string, least = FREE): ReturnType<Keep["open"]> => {
    const at = path(id), key = randomBytes(32), sealed = await crypt.seal(key.toString("hex"));
    // Looked at before every write: what a website says about the size is not what counts.
    const spare = (bytes: number) => { if (free() - writing - bytes < least) throw new Error(full(least)); };
    const write = async (out: FileHandle, bytes: Buffer) => { spare(bytes.length); writing += bytes.length; try { await disk.write(out, bytes); } finally { writing -= bytes.length; } };
    const head = Buffer.concat([length(sealed.length), sealed]);
    make(); spare(head.length); fresh.add(id);
    const out = await open(at, "wx", 0o600); let n = 0;
    const away = async () => { await out.close().catch(() => {}); await rm(at, { force: true }); };
    const put = async (part: Buffer, last: boolean) => {
      const nonce = randomBytes(12), c = createCipheriv("aes-256-gcm", key, nonce).setAAD(place(n++, last));
      const body = Buffer.concat([c.update(part), c.final()]), all = Buffer.concat([length(body.length), nonce, body, c.getAuthTag()]);
      await write(out, all);
    };
    try { await write(out, head); } catch (e) { await away(); throw e; }
    return {
      write: (part) => put(part, false),
      close: async () => { await put(Buffer.alloc(0), true); await out.close(); return statSync(at).mtimeMs + DAYS * 24 * 3600000; },
      drop: away,
    };
  };
  /** Deleting a job takes its files away, also while one of them is being saved. */
  const still = (id: string) => { if (ended.has(id) || !existsSync(path(id))) throw new Error(GONE); };
  /** Gives what is held to `each`, part by part. */
  async function unpack(id: string, each: (plain: Buffer) => Promise<unknown>): Promise<number> {
    const from = await open(path(id), "r");
    try {
      const all = (await from.stat()).size; let at = 0, total = 0;
      const take = async (n: number) => { if (at + n > all) throw new Error(DAMAGED); const b = Buffer.alloc(n); await from.read(b, 0, n, at); at += n; return b; };
      const size = async () => (await take(4)).readUInt32BE();
      const key = Buffer.from(await crypt.open(await take(await size())), "hex");
      for (let n = 0, last = false; !last; n++) {
        still(id);
        const long = await size(), nonce = await take(12), body = await take(long), tag = await take(16);
        last = long === 0;
        let plain: Buffer;
        try { const d = createDecipheriv("aes-256-gcm", key, nonce).setAAD(place(n, last)).setAuthTag(tag); plain = Buffer.concat([d.update(body), d.final()]); } catch { throw new Error(DAMAGED); }
        await each(plain); total += plain.length;
      }
      if (at !== all) throw new Error(DAMAGED);
      return total;
    } finally { await from.close(); }
  }
  /** Marked before it has a name anybody would open: there is no moment in which the person could open it without the mark. */
  const marked = async (at: string) => { try { await mark(at); } catch { throw new Error(UNMARKED); } };
  /** Under its name, or "name 2" and so on: nothing is ever replaced. A hard link fails if the name is taken. */
  async function give(still: () => unknown, from: string, folder: string, name: string): Promise<string> {
    const end = /\.[^. ]{1,16}$/.exec(name)?.[0] ?? "", front = name.slice(0, name.length - end.length);
    for (let n = 1; n < 1000; n++) {
      const as = n === 1 ? name : `${front} ${n}${end}`, to = join(folder, as);
      await still();                                        // looked at right before the name is given
      try { await disk.link(from, to); }
      catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        if (code === "EEXIST") continue;
        if (!["ENOTSUP", "EPERM", "EOPNOTSUPP", "ENOSYS", "EXDEV"].includes(code ?? "")) throw e;
        // Some disks have none. Then the name is taken with an empty file, and the finished and marked copy moves onto it.
        await still();
        try { await (await open(to, "wx", 0o600)).close(); } catch (e) { if ((e as NodeJS.ErrnoException).code === "EEXIST") continue; throw e; }
        try { await still(); await disk.rename(from, to); } catch (e) { if (lstatSync(to, { throwIfNoEntry: false })?.size === 0) rmSync(to, { force: true }); throw e; }
      }
      await chmod(to, 0o644).catch(() => {});
      return as;
    }
    throw new Error("There are too many files of this name in the folder.");
  }
  /** A new file in a folder of the person: it has its name only once it is whole and marked. `fill` writes what is in it, `still` throws if it must not get there any more. */
  async function adding(folder: string, name: string, fill: (out: FileHandle) => Promise<unknown>, still: () => unknown): Promise<string> {
    const temp = join(folder, `${HALF}${disk.name()}`);
    await still();
    note((n) => { n.half.push({ path: temp }); });         // written down before it is there
    let made = false;
    try {
      // Private until it is complete and marked.
      const out = await open(temp, "wx", 0o600); made = true;
      try {
        const { ino, birthtimeMs: born } = await out.stat();
        note((n) => { n.half = n.half.map((h) => (h.path === temp ? { path: temp, ino, born } : h)); });
        await fill(out);
        await marked(temp);
      } finally { await out.close(); }
      return await give(still, temp, folder, safeName(name));
    } finally {
      // What fails here undoes nothing and keeps nothing from being undone: what is left stays written down and goes at the next start.
      try { if (made) await rm(temp, { force: true }); forget(temp); } catch { /* at the next start */ }
    }
  }
  async function exporting(id: string, folder: string, name: string, size: number, also: () => unknown): Promise<string> {
    const at = path(id);
    if (ended.has(id) || !existsSync(at) || age(at) > DAYS * 24 * 3600000) throw new Error(GONE);
    const as = await adding(folder, name, async (out) => { if ((await unpack(id, (part) => out.writeFile(part))) !== size) throw new Error(DAMAGED); }, async () => { await also(); still(id); });
    // Nothing is waited for from here on: a deletion that came meanwhile takes the name back.
    if (ended.has(id)) { rmSync(join(folder, as), { force: true }); throw new Error(GONE); }
    return as;
  }
  /** Saves a held file into a folder the person chose. Returns the name it got. `still`: throws once the folder may not be written to any more. The copy of the app stays until the job says that the file is saved. */
  async function save(id: string, folder: string, name: string, size: number, still: () => unknown = () => {}): Promise<string> {
    const run = exporting(id, folder, name, size, still);
    saving.set(id, run);
    try { return await run; } finally { if (saving.get(id) === run) saving.delete(id); }
  }
  /** Once this has resolved, nothing gets a name from this file any more. False if the file is still there: that is written down, and the next start tries again. */
  async function drop(id: string): Promise<boolean> {
    if (!held(id)) return true;
    ended.add(id); fresh.delete(id);
    let gone = true;
    try { rmSync(join(dir, id), { force: true }); if (notes().remove.includes(id)) note((n) => { n.remove = n.remove.filter((x) => x !== id); }); }
    catch { gone = !existsSync(join(dir, id)); if (!gone) try { note((n) => { if (!n.remove.includes(id)) n.remove.push(id); }); } catch { /* the age still counts */ } }
    await saving.get(id)?.catch(() => {});                 // one that is on its way takes its name back first
    return gone;
  }
  /** `jobs`: the files that belong to a job, or null if the list of jobs could not be read: then only the age counts. */
  function sweep(jobs: Set<string> | null) {
    let names: string[] = []; try { names = readdirSync(dir); } catch { return; }
    for (const id of jobs ?? []) fresh.delete(id);
    for (const n of names) if (OWN.test(n)) try { if (age(join(dir, n)) > DAYS * 24 * 3600000 || jobs && !jobs.has(n) && !fresh.has(n)) void drop(n); } catch { /* at the next start */ }
  }
  /** At the start: what an export left behind goes, and only that, as do files that could not be deleted and those that are too old. */
  function recover() {
    for (const h of notes().half) try {
      // A disk that is not there now is looked at again at the next start.
      if (!existsSync(dirname(h.path))) continue;
      // Only what is surely the app's own: a name as it makes them up, and the very file it made. One it had no time to write down is still empty. In doubt it stays.
      const s = lstatSync(h.path, { throwIfNoEntry: false });
      if (s?.isFile() && TEMP.test(basename(h.path)) && (h.ino === undefined ? s.size === 0 : s.ino === h.ino && s.birthtimeMs === h.born)) rmSync(h.path, { force: true });
      forget(h.path);
    } catch { /* at the next start */ }
    for (const id of notes().remove) void drop(id);
    sweep(null);
  }
  return { room, open: into, read: unpack, save, add: adding,
    /** For a job whose downloads go on into a folder: the limit for files nobody asked for does not count. */
    passing: { room: (size: number) => room(size, LEAST), open: (id: string) => into(id, LEAST) } satisfies Keep,
    drop, sweep, recover, has: (id: string) => held(id) && existsSync(join(dir, id)) };
}
