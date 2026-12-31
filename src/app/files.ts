// Files of jobs, held on the Mac until the person saves them: one file each, encrypted, its key sealed with the Keychain. See docs/development/storage.md.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, rmSync, statfsSync, statSync } from "node:fs";
import { link, open, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { safeName, type Keep } from "../core/files.ts";
import type { Crypt } from "./history.ts";

const DAYS = 30;
/** So much of the disk stays free. */
const FREE = 5e9;
const GONE = "This file is no longer kept.", DAMAGED = "The kept copy of this file is damaged.";
const held = (id: string) => /^[\w-]+$/.test(id);

/** The disk holds: the length of the sealed key, the sealed key, then parts of length, nonce, content and tag. Each part knows its place, and the last one says that it is the last. */
export function fileStore(dir: string, crypt: Crypt, mark: (path: string) => Promise<void>, free = () => { const s = statfsSync(dir); return s.bavail * s.bsize; }) {
  const fresh = new Set<string>();                        // written since the start and in no list of jobs yet
  const path = (id: string) => { if (!held(id)) throw new Error("this is not a file of a job"); return join(dir, id); };
  const make = () => mkdirSync(dir, { recursive: true, mode: 0o700 });
  const age = (p: string) => Date.now() - statSync(p).mtimeMs;
  const place = (n: number, last: boolean) => Buffer.from(`${n}:${last ? 1 : 0}`);
  const length = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };

  const room: Keep["room"] = async (size) => {
    if (!(await crypt.ready())) return "the Keychain is not available";
    make();
    return free() - size < FREE ? "your Mac would have less than 5 GB free" : "";
  };
  const into: Keep["open"] = async (id) => {
    const at = path(id), key = randomBytes(32), sealed = await crypt.seal(key.toString("hex"));
    make(); fresh.add(id);
    const out = await open(at, "wx", 0o600); let n = 0;
    const put = async (part: Buffer, last: boolean) => {
      const nonce = randomBytes(12), c = createCipheriv("aes-256-gcm", key, nonce).setAAD(place(n++, last));
      const body = Buffer.concat([c.update(part), c.final()]);
      await out.writeFile(Buffer.concat([length(body.length), nonce, body, c.getAuthTag()]));
    };
    await out.writeFile(Buffer.concat([length(sealed.length), sealed]));
    return {
      write: (part) => put(part, false),
      close: async () => { await put(Buffer.alloc(0), true); await out.close(); return statSync(at).mtimeMs + DAYS * 24 * 3600000; },
      drop: async () => { await out.close().catch(() => {}); await rm(at, { force: true }); },
    };
  };
  /** Writes what is held to `to`, part by part. */
  async function unpack(id: string, to: string): Promise<number> {
    const from = await open(path(id), "r");
    try {
      const all = (await from.stat()).size; let at = 0, total = 0;
      const take = async (n: number) => { if (at + n > all) throw new Error(DAMAGED); const b = Buffer.alloc(n); await from.read(b, 0, n, at); at += n; return b; };
      const size = async () => (await take(4)).readUInt32BE();
      const key = Buffer.from(await crypt.open(await take(await size())), "hex");
      const out = await open(to, "wx", 0o644);
      try {
        for (let n = 0, last = false; !last; n++) {
          const long = await size(), nonce = await take(12), body = await take(long), tag = await take(16);
          last = long === 0;
          let plain: Buffer;
          try { const d = createDecipheriv("aes-256-gcm", key, nonce).setAAD(place(n, last)).setAuthTag(tag); plain = Buffer.concat([d.update(body), d.final()]); } catch { throw new Error(DAMAGED); }
          await out.writeFile(plain); total += plain.length;
        }
        if (at !== all) throw new Error(DAMAGED);
      } finally { await out.close(); }
      return total;
    } finally { await from.close(); }
  }
  /** Under its name, or "name 2" and so on: nothing is ever replaced. A hard link fails if the name is taken; some disks have none. */
  async function give(from: string, folder: string, name: string): Promise<string> {
    const end = /\.[^. ]{1,16}$/.exec(name)?.[0] ?? "", front = name.slice(0, name.length - end.length);
    for (let n = 1; n < 1000; n++) {
      const as = n === 1 ? name : `${front} ${n}${end}`, to = join(folder, as);
      try { await link(from, to); await rm(from, { force: true }); return as; }
      catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        if (code === "EEXIST") continue;
        if (!["ENOTSUP", "EPERM", "EOPNOTSUPP", "ENOSYS", "EXDEV"].includes(code ?? "")) throw e;
        if (existsSync(to)) continue;
        await rename(from, to); return as;
      }
    }
    throw new Error("There are too many files of this name in the folder.");
  }
  /** Saves a held file into a folder the person chose, and forgets the copy. Returns the name it got. */
  async function save(id: string, folder: string, name: string, size: number): Promise<string> {
    const at = path(id);
    if (!existsSync(at) || age(at) > DAYS * 24 * 3600000) throw new Error(GONE);
    const temp = join(folder, `.hangardive-${randomBytes(6).toString("hex")}`);
    try {
      if ((await unpack(id, temp)) !== size) throw new Error(DAMAGED);
      // Marked before it has its name: there is no moment in which the person could open it without the mark.
      try { await mark(temp); } catch { throw new Error("The file could not be marked as downloaded, so it was not saved. Choose another folder."); }
      const as = await give(temp, folder, safeName(name));
      await drop(id);
      return as;
    } finally { await rm(temp, { force: true }); }
  }
  async function drop(id: string) { if (held(id)) { fresh.delete(id); rmSync(join(dir, id), { force: true }); } }
  /** `jobs`: the files that belong to a job, or null if the list of jobs could not be read: then only the age counts. */
  function sweep(jobs: Set<string> | null) {
    let names: string[] = []; try { names = readdirSync(dir); } catch { return; }
    for (const id of jobs ?? []) fresh.delete(id);
    for (const n of names) if (held(n)) try { if (age(join(dir, n)) > DAYS * 24 * 3600000 || jobs && !jobs.has(n) && !fresh.has(n)) { fresh.delete(n); rmSync(join(dir, n), { force: true }); } } catch { /* at the next start */ }
  }
  return { room, open: into, save, drop, sweep, has: (id: string) => held(id) && existsSync(join(dir, id)) };
}
