// The files a person attaches to a job: copied when they are chosen, held encrypted, and gone when their job ends.
// The originals are only read. No path of one is kept or handed on. See docs/development/storage.md.
import { randomUUID } from "node:crypto";
import { constants, rmSync, type Stats } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { basename } from "node:path";
import { ATTACHED_BYTES, MOST_ATTACHED, PART, safeName, type Attached, type Attachments } from "../core/files.ts";
import { fileStore } from "./files.ts";
import type { Crypt } from "./history.ts";

/** How a file that the Finder calls an alias begins. It only points at another file. */
const ALIAS = Buffer.from("book\0\0\0\0mark\0\0\0\0", "latin1");
const TOO_MANY = `At most ${MOST_ATTACHED} files can be attached to a job.`, TOO_BIG = `The files of a job can have ${ATTACHED_BYTES / 1e6} MB together.`;
const GONE = "An attached file is no longer there. Attach it again.";

/** The same file with the same content, as far as the disk says. A time that was set back on purpose is not seen. */
const same = (a: Stats, b: Stats) => a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs;

export function attachments(dir: string, crypt: Crypt, free?: () => number, disk = { lstat: (path: string) => lstat(path), open: (path: string, flags: number) => open(path, flags) }) {
  const store = fileStore(dir, crypt, async () => {}, free);
  /** Chosen and in the field, not yet part of a job. */
  const loose = new Map<string, Attached>();
  let line: Promise<unknown> = Promise.resolve();

  /** A name that no other file of the same job has. */
  function apart(name: string, taken: Attached[]) {
    const end = /\.[^. ]{1,16}$/.exec(name)?.[0] ?? "", front = name.slice(0, name.length - end.length);
    let as = name;
    for (let n = 2; taken.some((f) => f.name === as); n++) as = `${front} ${n}${end}`;
    return as;
  }
  async function copy(path: string, held: Attached[]): Promise<Attached> {
    // Apart from every file that is in a field, also from one whose copy the field has not heard of yet.
    const name = apart(safeName(basename(path)), [...held, ...loose.values()]), no = (why: string) => new Error(`“${name}” ${why}`);
    const left = ATTACHED_BYTES - held.reduce((n, f) => n + f.size, 0);
    if (held.length >= MOST_ATTACHED) throw new Error(TOO_MANY);
    // Looked at before it is opened: opening a pipe waits for whoever writes into it.
    const seen = await disk.lstat(path).catch(() => { throw no("cannot be found."); });
    if (seen.isSymbolicLink()) throw no("is a link. Choose the file it points to.");
    if (seen.isDirectory()) throw no("is a folder or a package. Only single files can be attached: compress it first.");
    if (!seen.isFile()) throw no("is not an ordinary file.");
    const from = await disk.open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() => { throw no("cannot be read."); });
    const id = randomUUID();
    try {
      const was = await from.stat();
      if (!was.isFile()) throw no("is not an ordinary file.");
      if (!same(seen, was)) throw no("changed while it was chosen. Attach it again.");      // saved anew in between, so another file has its name
      if (was.size > left) throw no(`is too big. ${TOO_BIG}`);
      const room = await store.room(was.size); if (room) throw no(`was not attached: ${room}.`);
      const into = await store.open(id); let size = 0;
      try {
        for (const buffer = Buffer.alloc(PART); ; ) {
          const { bytesRead } = await from.read(buffer, 0, PART, size).catch(() => { throw no("cannot be read."); });
          if (!bytesRead) break;
          if (!size && buffer.subarray(0, Math.min(bytesRead, ALIAS.length)).equals(ALIAS)) throw no("is an alias, a kind of link. Choose the file it points to.");
          if ((size += bytesRead) > was.size) break;
          await into.write(buffer.subarray(0, bytesRead));
        }
        const now = await from.stat(), named = await disk.lstat(path).catch(() => null);
        if (size !== was.size || !same(was, now) || !named || !same(was, named)) throw no("changed while it was read. Attach it again.");
        await into.close();
      } catch (e) { await into.drop(); throw e; }
      return { id, name, size };
    } finally { await from.close(); }
  }

  const drop = (ids: string[]) => { for (const id of ids) { loose.delete(id); void store.drop(id); } };
  return {
    /** Copies the chosen files next to `held`, those already in the same field. One that is refused takes no other with it. */
    add(paths: string[], held: string[]): Promise<{ files: Attached[]; no: string[] }> {
      // One after the other, so that the limits count for all of them.
      const run = line.then(async () => {
        const with_ = held.flatMap((id) => loose.get(id) ?? []), files: Attached[] = [], no: string[] = [];
        for (const path of paths) try {
          const file = await copy(path, [...with_, ...files]); loose.set(file.id, file); files.push(file);
        } catch (e) { if (!no.includes((e as Error).message)) no.push((e as Error).message); }
        return { files, no };
      });
      line = run.catch(() => {});
      return run;
    },
    /** Takes files out of the field for a job. All of them, or none. */
    take(ids: unknown): Attached[] {
      const all = (Array.isArray(ids) ? ids : []).map((id) => { const f = loose.get(String(id)); if (!f) throw new Error(GONE); return f; });
      if (new Set(all).size !== all.length) throw new Error(GONE);
      if (all.length > MOST_ATTACHED) throw new Error(TOO_MANY);
      if (all.reduce((n, f) => n + f.size, 0) > ATTACHED_BYTES) throw new Error(TOO_BIG);
      for (const f of all) loose.delete(f.id);
      // Names are what tells the files of one job apart.
      return all.reduce<Attached[]>((named, f) => [...named, { ...f, name: apart(f.name, named) }], []);
    },
    /** Back into the field: the job did not start, or waits no longer and is changed. */
    back(all: Attached[] = []) { for (const f of all) loose.set(f.id, f); },
    /** What a job holds of them. */
    of: (list: Attached[]): Attachments => ({ list, read: (id, each) => store.read(id, each), drop: () => drop(list.map((f) => f.id)) }),
    drop,
    /** Taken out of the field by the person. What a job holds by now stays with it. */
    remove(id: unknown) { if (loose.has(String(id))) drop([String(id)]); },
    /** The field is gone, with its window. */
    letGo() { drop([...loose.keys()]); },
    /** At the start and at the end of the app: no job lives longer than the app, so no copy does. */
    clear() { loose.clear(); rmSync(dir, { recursive: true, force: true }); rmSync(`${dir}.notes`, { force: true }); },
  };
}
export type Attach = ReturnType<typeof attachments>;
