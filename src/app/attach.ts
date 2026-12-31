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

/** How a copy ended: with the file, with why there is none, or with neither if it was taken out. */
export type Copied = { file?: Attached; no?: string };

export function attachments(dir: string, crypt: Crypt, free?: () => number, disk = { lstat: (path: string) => lstat(path), open: (path: string, flags: number) => open(path, flags) }) {
  const store = fileStore(dir, crypt, async () => {}, free);
  /** Chosen and in a field, not yet part of a job. */
  const loose = new Map<string, Attached>();
  /** Still being copied, or waiting for its turn: the field lists it by this name, and `stop` ends the waiting for it. */
  const coming = new Map<string, { name: string; draft: string; stop(): void }>();
  /** What became of each, until its field asks. */
  const outcomes = new Map<string, Promise<Copied>>();
  /** Each field has its own line of copies, so that a disk that does not answer holds up no other field. */
  const lines = new Map<string, Promise<unknown>>();

  /** A name that no other file of the same job has. */
  function apart(name: string, taken: { name: string }[]) {
    const end = /\.[^. ]{1,16}$/.exec(name)?.[0] ?? "", front = name.slice(0, name.length - end.length);
    let as = name;
    for (let n = 2; taken.some((f) => f.name === as); n++) as = `${front} ${n}${end}`;
    return as;
  }
  /** `held`: the files that its field has by now. */
  async function copy(path: string, id: string, name: string, held: Attached[]): Promise<Attached> {
    const no = (why: string) => new Error(`“${name}” ${why}`), left = ATTACHED_BYTES - held.reduce((n, f) => n + f.size, 0);
    // Looked at before it is opened: opening a pipe waits for whoever writes into it.
    const seen = await disk.lstat(path).catch(() => { throw no("cannot be found."); });
    if (seen.isSymbolicLink()) throw no("is a link. Choose the file it points to.");
    if (seen.isDirectory()) throw no("is a folder or a package. Only single files can be attached: compress it first.");
    if (!seen.isFile()) throw no("is not an ordinary file.");
    const from = await disk.open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() => { throw no("cannot be read."); });
    try {
      const was = await from.stat();
      if (!was.isFile()) throw no("is not an ordinary file.");
      if (!same(seen, was)) throw no("changed while it was chosen. Attach it again.");      // saved anew in between, so another file has its name
      if (was.size > left) throw no(`is too big. ${TOO_BIG}`);
      const room = await store.room(was.size); if (room) throw no(`was not attached: ${room}.`);
      const into = await store.open(id); let size = 0;
      try {
        for (const buffer = Buffer.alloc(PART); ; ) {
          if (!coming.has(id)) throw no("was taken out.");                  // nobody waits for it any more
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
  const cancel = (id: string) => { coming.get(id)?.stop(); coming.delete(id); };
  return {
    /** Lists the chosen files for the field `draft`, next to `held`, those it has already, and begins to copy them. Ask `copied` for each. */
    choose(paths: string[], held: string[], draft = ""): { files: { id: string; name: string }[]; no: string[] } {
      const mine = new Set([...held, ...[...coming].filter(([, c]) => c.draft === draft).map(([id]) => id)]);
      const files: { id: string; name: string }[] = [], no: string[] = [];
      for (const path of paths) {
        if (mine.size >= MOST_ATTACHED) { no.push(TOO_MANY); break; }
        // Apart from every file that is in a field or on its way into one.
        const id = randomUUID(), name = apart(safeName(basename(path)), [...loose.values(), ...coming.values()]), before = [...mine];
        let stop!: () => void; const stopped = new Promise<Copied>((r) => (stop = () => r({})));
        coming.set(id, { name, draft, stop }); mine.add(id);
        // One after the other within a field, so that the limits count for all of them.
        const run = (lines.get(draft) ?? Promise.resolve()).then((): Copied | Promise<Copied> => {
          if (!coming.has(id)) return {};                   // taken out before its turn
          const work = copy(path, id, name, before.flatMap((i) => loose.get(i) ?? [])).then(
            (file): Copied => { if (coming.delete(id)) { loose.set(id, file); return { file }; } void store.drop(id); return {}; },
            (e: Error): Copied => (coming.delete(id) ? { no: e.message } : {}));
          return Promise.race([work, stopped]);
        });
        lines.set(draft, run); outcomes.set(id, run); files.push({ id, name });
      }
      return { files, no };
    },
    /** The copy, or why there is none. Neither if it was taken out meanwhile. */
    copied(id: string): Promise<Copied> { const run = outcomes.get(id) ?? Promise.resolve({}); outcomes.delete(id); return run; },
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
    of: (list: Attached[]): Attachments => ({ list,
      // What the system says about a file names its place on this Mac, and these words go into the job, its log and to a model.
      read: async (id, each) => { try { return await store.read(id, each); } catch (e) { throw (e as NodeJS.ErrnoException).syscall ? new Error("the kept copy of the file cannot be read") : e; } },
      drop: () => drop(list.map((f) => f.id)) }),
    drop,
    /** Taken out of the field by the person, also while it is still being copied. What a job holds by now stays with it. */
    remove(id: unknown) { cancel(String(id)); if (loose.has(String(id))) drop([String(id)]); },
    /** The field is gone, with its window. */
    letGo() { for (const id of [...coming.keys()]) cancel(id); outcomes.clear(); drop([...loose.keys()]); },
    /** At the start and at the end of the app: no job lives longer than the app, so no copy does. */
    clear() { for (const id of [...coming.keys()]) cancel(id); loose.clear(); rmSync(dir, { recursive: true, force: true }); rmSync(`${dir}.notes`, { force: true }); },
  };
}
export type Attach = ReturnType<typeof attachments>;
