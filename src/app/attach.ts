// The files a person attaches to a job: copied when they are chosen, held encrypted, and gone when their job ends.
// The originals are only read. No path of one is kept or handed on. See docs/development/storage.md.
import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { basename } from "node:path";
import { ATTACHED_BYTES, MOST_ATTACHED, safeName, type Attached, type Attachments } from "../core/files.ts";
import { apart } from "../core/folders.ts";
import { DISK, readWhole } from "../platform/folders.ts";
import { fileStore } from "./files.ts";
import type { Crypt } from "./history.ts";
import { joined, part, tr } from "../text/index.ts";

const TOO_MANY = tr("file.tooMany", { n: MOST_ATTACHED }), TOO_BIG = tr("file.tooMuch", { n: ATTACHED_BYTES / 1e6 });
const GONE = tr("file.gone");

/** How a copy ended: with the file, with why there is none, or with neither if it was taken out. */
export type Copied = { file?: Attached; no?: string };

export function attachments(dir: string, crypt: Crypt, free?: () => number, disk = DISK) {
  const store = fileStore(dir, crypt, async () => {}, free);
  /** Chosen and in a field, not yet part of a job. */
  const loose = new Map<string, Attached>();
  /** Still being copied, or waiting for its turn: the field lists it by this name, and `stop` ends the waiting for it. */
  const coming = new Map<string, { name: string; draft: string; stop(): void }>();
  /** What became of each, until its field asks. */
  const outcomes = new Map<string, Promise<Copied>>();
  /** Each field has its own line of copies, so that a disk that does not answer holds up no other field. */
  const lines = new Map<string, Promise<unknown>>();

  /** `held`: the files that its field has by now. */
  async function copy(path: string, id: string, name: string, held: Attached[]): Promise<Attached> {
    const no = (why: string, how?: string) => new Error(tr("file.named", { name, why: part(how ? joined([why, how]) : why) })), left = ATTACHED_BYTES - held.reduce((n, f) => n + f.size, 0);
    let into: Awaited<ReturnType<typeof store.open>> | undefined;
    try {
      const size = await readWhole(path, no, async (was) => {
        if (was.size > left) throw no(tr("file.tooBig", { why: part(TOO_BIG) }));
        const room = await store.room(was.size); if (room) throw no(tr("file.notAttached", { why: part(room) }));
        into = await store.open(id);
        return async (part) => {
          if (!coming.has(id)) throw no(tr("file.takenOut"));                  // nobody waits for it any more
          if (part.length) await into!.write(part);
        };
      }, undefined, disk);
      await into!.close(); return { id, name, size };
    } catch (e) { await into?.drop(); throw e; }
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
        const id = randomUUID(), name = apart(safeName(basename(path)), [...loose.values(), ...coming.values()].map((f) => f.name)), before = [...mine];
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
      return all.reduce<Attached[]>((named, f) => [...named, { ...f, name: apart(f.name, named.map((o) => o.name)) }], []);
    },
    /** Back into the field: the job did not start, or waits no longer and is changed. */
    back(all: Attached[] = []) { for (const f of all) loose.set(f.id, f); },
    /** What a job holds of them. */
    of: (list: Attached[]): Attachments => ({ list,
      // What the system says about a file names its place on this Mac, and these words go into the job, its log and to a model.
      read: async (id, each) => { try { return await store.read(id, each); } catch (e) { throw (e as NodeJS.ErrnoException).syscall ? new Error(tr("file.copyUnreadable")) : e; } },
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
