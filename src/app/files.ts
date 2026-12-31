// Files of jobs, held on the Mac until the person saves them: one file each, encrypted, its key sealed with the Keychain. See docs/development/storage.md.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statfsSync, statSync, writeFileSync } from "node:fs";
import { chmod, link, open, rm, type FileHandle } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { FULL, safeName, type Keep } from "../core/files.ts";
import type { Crypt } from "./history.ts";

const DAYS = 30;
/** So much of the disk stays free. */
const FREE = 5e9;
const GONE = "This file is no longer kept.", DAMAGED = "The kept copy of this file is damaged.", UNMARKED = "The file could not be marked as downloaded, so it was not saved. Choose another folder.";
const held = (id: string) => /^[\w-]+$/.test(id);
/** The ids the app gives its files. Only what has such a name in its folder is the app's to remove by itself. */
const OWN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** A copy on its way into a folder of the person, until it has its name. */
const HALF = ".hangardive-";
/** What a later start still has to remove: copies that were not finished, and held files that could not be deleted. `ino`: only if it is still this file. */
type Notes = { half: { path: string; ino?: number }[]; remove: string[] };

/** The disk holds: the length of the sealed key, the sealed key, then parts of length, nonce, content and tag. Each part knows its place, and the last one says that it is the last. */
export function fileStore(dir: string, crypt: Crypt, mark: (path: string) => Promise<void>, free = () => { const s = statfsSync(dir); return s.bavail * s.bsize; }, disk = { link }) {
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

  const room: Keep["room"] = async (size) => {
    if (!(await crypt.ready())) return "the Keychain is not available";
    make();
    return free() - size < FREE ? FULL : "";
  };
  const into: Keep["open"] = async (id) => {
    const at = path(id), key = randomBytes(32), sealed = await crypt.seal(key.toString("hex"));
    make(); fresh.add(id);
    const out = await open(at, "wx", 0o600); let n = 0;
    const put = async (part: Buffer, last: boolean) => {
      const nonce = randomBytes(12), c = createCipheriv("aes-256-gcm", key, nonce).setAAD(place(n++, last));
      const body = Buffer.concat([c.update(part), c.final()]), all = Buffer.concat([length(body.length), nonce, body, c.getAuthTag()]);
      // Looked at before every write: what a website says about the size is not what counts.
      if (free() - writing - all.length < FREE) throw new Error(FULL);
      writing += all.length;
      try { await out.writeFile(all); } finally { writing -= all.length; }
    };
    await out.writeFile(Buffer.concat([length(sealed.length), sealed]));
    return {
      write: (part) => put(part, false),
      close: async () => { await put(Buffer.alloc(0), true); await out.close(); return statSync(at).mtimeMs + DAYS * 24 * 3600000; },
      drop: async () => { await out.close().catch(() => {}); await rm(at, { force: true }); },
    };
  };
  /** Deleting a job takes its files away, also while one of them is being saved. */
  const still = (id: string) => { if (!existsSync(path(id))) throw new Error(GONE); };
  /** Writes what is held into `out`, part by part. */
  async function unpack(id: string, out: FileHandle): Promise<number> {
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
        await out.writeFile(plain); total += plain.length;
      }
      if (at !== all) throw new Error(DAMAGED);
      return total;
    } finally { await from.close(); }
  }
  /** Marked before it has a name anybody would open: there is no moment in which the person could open it without the mark. */
  const marked = async (at: string) => { try { await mark(at); } catch { throw new Error(UNMARKED); } };
  /** On a disk without hard links the name is taken first, for the app alone, marked while the file is empty, and then filled. */
  async function copy(id: string, from: string, to: string): Promise<boolean> {
    let out: FileHandle;
    try { out = await open(to, "wx", 0o600); } catch (e) { if ((e as NodeJS.ErrnoException).code === "EEXIST") return false; throw e; }
    let done = false;
    try {
      const ino = (await out.stat()).ino; note((n) => { n.half.push({ path: to, ino }); });
      await marked(to);
      const source = await open(from, "r"), some = Buffer.alloc(1 << 20);
      try { for (let read = 1; read; ) { still(id); ({ bytesRead: read } = await source.read(some, 0, some.length, null)); await out.writeFile(some.subarray(0, read)); } } finally { await source.close(); }
      still(id); await out.chmod(0o644).catch(() => {});
      done = true; return true;
    } finally { await out.close(); if (!done) await rm(to, { force: true }); forget(to); }
  }
  /** Under its name, or "name 2" and so on: nothing is ever replaced. A hard link fails if the name is taken; some disks have none. */
  async function give(id: string, from: string, folder: string, name: string): Promise<string> {
    const end = /\.[^. ]{1,16}$/.exec(name)?.[0] ?? "", front = name.slice(0, name.length - end.length);
    for (let n = 1; n < 1000; n++) {
      const as = n === 1 ? name : `${front} ${n}${end}`, to = join(folder, as);
      try { await disk.link(from, to); await chmod(to, 0o644).catch(() => {}); return as; }
      catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        if (code === "EEXIST") continue;
        if (!["ENOTSUP", "EPERM", "EOPNOTSUPP", "ENOSYS", "EXDEV"].includes(code ?? "")) throw e;
        if (await copy(id, from, to)) return as;
      }
    }
    throw new Error("There are too many files of this name in the folder.");
  }
  /** Saves a held file into a folder the person chose. Returns the name it got. The copy of the app stays until the job says that the file is saved. */
  async function save(id: string, folder: string, name: string, size: number): Promise<string> {
    const at = path(id);
    if (!existsSync(at) || age(at) > DAYS * 24 * 3600000) throw new Error(GONE);
    const temp = join(folder, `${HALF}${randomBytes(6).toString("hex")}`);
    note((n) => { n.half.push({ path: temp }); });
    try {
      // Private until it is complete and marked.
      const out = await open(temp, "wx", 0o600);
      try {
        if ((await unpack(id, out)) !== size) throw new Error(DAMAGED);
        await marked(temp);
        still(id);
      } finally { await out.close(); }
      return await give(id, temp, folder, safeName(name));
    } finally { await rm(temp, { force: true }); forget(temp); }
  }
  /** False if the file is still there: that is written down, and the next start tries again. */
  function drop(id: string): boolean {
    if (!held(id)) return true;
    fresh.delete(id);
    try { rmSync(join(dir, id), { force: true }); }
    catch { try { note((n) => { if (!n.remove.includes(id)) n.remove.push(id); }); } catch { /* the age still counts */ } return false; }
    if (notes().remove.includes(id)) note((n) => { n.remove = n.remove.filter((x) => x !== id); });
    return true;
  }
  /** `jobs`: the files that belong to a job, or null if the list of jobs could not be read: then only the age counts. */
  function sweep(jobs: Set<string> | null) {
    let names: string[] = []; try { names = readdirSync(dir); } catch { return; }
    for (const id of jobs ?? []) fresh.delete(id);
    for (const n of names) if (OWN.test(n)) try { if (age(join(dir, n)) > DAYS * 24 * 3600000 || jobs && !jobs.has(n) && !fresh.has(n)) drop(n); } catch { /* at the next start */ }
  }
  /** At the start: what an export left behind goes, and only that, as do files that could not be deleted and those that are too old. */
  function recover() {
    for (const h of notes().half) try {
      // A disk that is not there now is looked at again at the next start.
      if (!existsSync(dirname(h.path))) continue;
      if (h.ino === undefined ? basename(h.path).startsWith(HALF) : lstatSync(h.path).ino === h.ino) rmSync(h.path, { force: true });
      forget(h.path);
    } catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") forget(h.path); }
    for (const id of notes().remove) drop(id);
    sweep(null);
  }
  return { room, open: into, save, drop, sweep, recover, has: (id: string) => held(id) && existsSync(join(dir, id)) };
}
