// The machines the person owns. See docs/development/machines.md.
//
//   <id>/machine.json      what the person chose, and which folder is the current state
//   <id>/state-…/          a state: disk.raw and what belongs to it, never changed file by file from outside a session
//   <id>/install.iso       the installation disk, while it is in
//   <id>/restore/<time>/   a restore point: a state put aside
//   <id>/lock              who changes the current state right now
//   .out/<uuid>/           what a machine wrote into the folders it may only add to, until it is in those of the person
//
// A state is switched with one rename of machine.json, a restore point appears with one rename of its folder.
//
// Tidying up after a crash removes only what the app named as temporary: a lock of nobody, .new-… and .old-…, …part, and copies
// in .jobs. What is in .out goes on into the folders of the person. It does so only for a machine whose current state and disk are there. Everything else stays, and the person is told.
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statfsSync, statSync, truncateSync, writeFileSync } from "node:fs";
import { opendir, rm } from "node:fs/promises";
import { cpus, totalmem } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";
import type { JobFile, Keep } from "../core/files.ts";
import { addFolder, changeFolder, labels, readFolders, writes, type Folder } from "../core/folders.ts";
import type { Machine, MachineOptions } from "../core/machine.ts";
import { readMode, type Mode } from "../core/rules.ts";
import { MOST, readTarget, readTargets, type Mode as Net, type Target } from "../core/reach.ts";
import { checkIso, diskKind } from "./disk-image.ts";
import { chosen, pick, still } from "./folders.ts";
import { alive, inUse, me } from "./owner.ts";

export type MachineSpec = {
  id: string; name: string; kind: "browser" | "own";
  os: "linux" | "macos" | "windows";      // only linux starts today
  after: "reset" | "keep";
  network: Net;
  targets: Target[];                      // what it reaches with "only". They stay when another choice is made
  cpus: number; memoryMb: number; width: number; height: number;
  folders: Folder[];                      // of the Mac, which it can use
  others: boolean;                        // other programs may hand over jobs for it
  mode: Mode;                             // how much its jobs ask
  controls: boolean;                      // its jobs also ask the machine for the controls on its screen. Only a ready desktop can say that, and one from an earlier version cannot
};
/** `ready`: made from the ready desktop. `state`: the folder with the current state. */
type Stored = MachineSpec & { ready: boolean; state: string };
/** `installing`: the installation disk is in. `blank`: no system is installed yet. */
export type Listed = MachineSpec & { ready: boolean; unclean: boolean; used: "" | "setup" | "job"; installing: boolean; blank: boolean; points: number[] };
/** `share`: a folder from the dialog of the Mac. `folder`: what is to happen with one of those that are there. */
export type Change = Partial<Omit<MachineSpec, "folders">> & { share?: string; folder?: Parameters<typeof changeFolder>[1] };
/** What happened to a state: a "Set up" or a job that keeps, and when. "unknown": what was before cannot be told. Entries from before had no id. */
type Entry = { id?: string; at: number; what: "setup" | "job" | "unknown" };
/** What going back would lose. `unsure`: perhaps more than this. `blank`: no system was installed yet at that time. */
export type Lost = { setups: number; jobs: number; last: number; unsure: boolean; blank: boolean };
export type Source = { iso: string } | { image: string } | { ready: string };
export type Start = (o: MachineOptions) => Machine;
type Boxed = Box & { dir: string; id: string };
/** Where new files for one folder of the person wait: `at`, until they are in `path`. `name`: what the folder is called. */
export type Place = Pick<Folder, "path" | "is"> & { name: string; at: string };
export type Box = { machine: string; places: Place[] };
/** What became of a box. `files`: for the list of the job. `left`: so many things are still in it. */
export type Delivered = { files: JobFile[]; notes: string[]; left: number };
/** While a box is emptied. `got`: what has become of it so far; `kept`: where the files lie that a job holds now. `moved`: it still goes on. */
export type Going = { signal: AbortSignal; moved: () => void; got: Delivered & { kept: string[] } };
/** Puts what is in a box where it belongs. `hold`: keeps for a job what cannot go there. */
export type Deliver = (box: Box, may: (p: Place) => Promise<void>, hold: Keep | null, going: Going) => Promise<void>;
/** What a job wants to know of its box, before its machine counts as gone. `done` says whether that is written down: only then what the job holds is no longer needed here. */
export type Emptied = { hold: Keep | null; begins?: () => void; done: (d: Delivered) => unknown };
/** A disk that does not answer for so long is not waited for, and all of a box gets so much. When the app quits, less. */
const WAITS = { still: 15000, all: 600000, quitStill: 3000, quitAll: 20000 };
/** A machine prepared for one job. `start` once; `drop` if it is never started. `trouble`, once it has ended: not shut down cleanly, or its copy is still there. */
export type Lease = { spec: MachineSpec; start: (s: Start, out?: Emptied) => Machine; drop: () => void; trouble: () => "" | "unclean" | "leftover" };

const GB = 1e9, ROOM = 2 * GB, INSTALL = 10 * GB, DISK = 64 * GB, KEPT = 3;
export const DEFAULTS = { kind: "own", os: "linux", after: "reset", network: "off", targets: [] as Target[], cpus: Math.min(2, cpus().length), memoryMb: 4096, width: 1280, height: 800, folders: [] as Folder[], others: false, mode: "usual", controls: false } as const;
export const LIMITS = { cpus: [1, cpus().length], memoryMb: [1024, Math.max(4096, Math.floor(totalmem() / 2 ** 20 * 0.75))], width: [800, 3840], height: [600, 2160] } as const;
const MODES: Net[] = ["off", "only", "internet", "all"];
const QEMU = ["/opt/homebrew/bin/qemu-img", "/usr/local/bin/qemu-img"];
/** The temporary names the app gives: in the machines folder and .jobs, in a machine's folder, and among its restore points. */
const UUID = "[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}", HALF = new RegExp(`^\\.new-${UUID}$`), COPY = new RegExp(`^${UUID}$`);
const TEMP = new RegExp(`^(\\.(new|old)-state-${UUID}|(machine\\.json|install\\.iso|lock\\.${UUID}|state-[\\w-]+\\.log)\\.part)$`), TEMP_POINT = /^\.(new|old)-\d+$/;

const run = (file: string, args: string[], signal?: AbortSignal) => new Promise<void>((ok, no) => execFile(file, args, { signal }, (e, _, err) => (e ? no(new Error(String(err).trim().split("\n").at(-1) || e.message)) : ok())));
/** What a state carries besides the disk, into a restore point and back. `open`: a session began and has not ended cleanly. `installing`: no system is installed yet. */
const CARRIED = ["log.json", "open", "installing"];
/** `saved` stays behind: a restore point holds this state from before jobs that keep. */
const NOTES = [...CARRIED, "saved"];
/** The one folder of earlier versions. The machine could change what is in it, or only read it. */
const before = ({ share, shareIs }: any): Folder[] => (typeof share?.path === "string" ? readFolders([{ path: share.path, is: shareIs, use: share.write === true ? "both" : "read" }], () => {}) : []);
/** machine.json is read like any input: what does not fit falls back to the safe default, and `state` can only name a folder of this machine.
 *  "web" is from an earlier version: the internet and the internal network, as the person was told then. Now without the Mac itself. */
function sane(x: any, id: string): Stored {
  if (!/^state-[\w-]+$/.test(x?.state)) throw new Error("This machine's file is damaged.");
  const number = (k: keyof typeof LIMITS) => (Number.isInteger(x[k]) ? (x[k] as number) : DEFAULTS[k]);
  return {
    id, name: String(x.name ?? ""), kind: "own", os: ["macos", "windows"].includes(x.os) ? x.os : "linux", after: x.after === "keep" ? "keep" : "reset", network: MODES.includes(x.network) ? x.network : x.network === "web" ? "all" : "off", targets: readTargets(x.targets),
    cpus: number("cpus"), memoryMb: number("memoryMb"), width: number("width"), height: number("height"), others: x.others === true, mode: readMode(x.mode), controls: x.controls === true,
    folders: x.folders === undefined ? before(x) : readFolders(x.folders, () => {}).map(({ downloads: _, ...f }) => f), ready: x.ready === true, state: x.state,
  };
}
/** Tidying up may fail, on a full disk or otherwise. It is tried again at the next start and never stops anything. */
const attempt = (f: () => unknown) => { try { f(); return true; } catch { return false; } };
const entries = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir) : []);
const remove = (path: string) => rmSync(path, { recursive: true, force: true });
const disks = (state: string) => readdirSync(state).filter((f) => !NOTES.includes(f)).sort();
const hasDisk = (state: string) => { try { const s = statSync(join(state, "disk.raw")); return s.isFile() && s.size > 0; } catch { return false; } };
/** No system is installed. The mark says so. An installation disk's empty disk with nothing at all written to it says the same, also where an earlier version left no mark. */
const blank = (state: string) => { if (existsSync(join(state, "installing"))) return true; try { const s = statSync(join(state, "disk.raw")); return s.size === DISK && s.blocks === 0; } catch { return false; } };
/** The name of a restore point: the time in milliseconds. Another number is somebody else's. */
const TIME = /^\d{13}$/;
/** A restore point as `save` makes it: the time as its name, and a disk in it. Nothing else among them is ever counted or removed. */
export const isPoint = (path: string) => { try { return TIME.test(basename(path)) && lstatSync(path).isDirectory() && lstatSync(join(path, "disk.raw")).isFile() && hasDisk(path); } catch { return false; } };
/** Removes a state folder. It gets a temporary name first, so that a crash half way leaves nothing that looks like a state. */
const discard = (state: string) => { const old = join(dirname(state), `.old-${basename(state)}`); renameSync(state, old); remove(old); };
/** Changes whenever one of these files was written to. Copies keep the times of their original, to the nanosecond: in milliseconds two different states could look the same. */
const print = (state: string, files = disks(state)) => files.map((f) => { const s = statSync(join(state, f), { bigint: true }); return `${f} ${s.size} ${s.mtimeNs}`; }).join();
/** null: the history is missing or cannot be read, which is not the same as nothing having happened. */
const logOf = (state: string): Entry[] | null => {
  try { const x = JSON.parse(readFileSync(join(state, "log.json"), "utf8")); return Array.isArray(x) && x.every((e) => typeof e?.at === "number") ? x : null; } catch { return null; }
};
const without = (all: Entry[], these: Entry[]) => { const known = new Set(these.map((e) => e.id ?? e.at)); return all.filter((e) => !known.has(e.id ?? e.at)); };
/** Locks and copies this process holds right now. */
const mine = new Set<string>();
/** Writes down who holds something. Whole or not at all, and only if nobody else has. */
function claim(file: string, what: string) {
  const part = `${file}.${randomUUID()}.part`;
  try { writeFileSync(part, JSON.stringify({ what, owner: me() }), { mode: 0o600 }); linkSync(part, file); }
  finally { attempt(() => remove(part)); }
  mine.add(file);
}
/** What somebody holds, or null if nobody does: our own claims we know, another process counts while it or a helper in `dir` lives. */
function holder(file: string, dir: string): string | null {
  let note = { what: "", owner: "" };
  try { note = JSON.parse(readFileSync(file, "utf8")); } catch { if (!existsSync(file)) return null; }
  return mine.has(file) || (note.owner !== me() && alive(note.owner)) || inUse(dir) ? note.what : null;
}

const SETUP = "This machine is being set up. Shut it down in its window first.", JOB = "A job is using this machine.";
export class Machines {
  readonly folder: string;
  private free: () => number;
  private trash: (path: string) => Promise<void>;
  private patience: number;
  private qemu: string | null;
  private jobs = new Map<string, number>();                 // jobs on clones, which do not lock the original
  private copying = new Map<string, number>();              // of those, the ones still reading the original
  private changed: () => void;
  private running = new Map<Promise<unknown>, AbortController>();      // everything that takes a while, so that Quit can stop it and wait
  private closed = false;
  private others: () => boolean;
  private deliver: Deliver | null;
  private waits: typeof WAITS;
  private stuck = new Set<string>();                        // boxes in which something hangs on a disk that does not answer
  private retry: number;
  private timer: NodeJS.Timeout | undefined;

  private own: string[];                                    // folders a machine must never see

  /** `folder`: inside the app's own data. `own`: further folders of the app, never to be shared. */
  /** `deliver`: takes new files out of a box. `sweep`: tidies what else a crash can leave, and says whether something is still there. `retry`: when to look again then. */
  constructor(folder: string, o: { trash: (path: string) => Promise<void>; own?: string[]; free?: () => number; qemu?: string | null; changed?: () => void; patience?: number; sweep?: () => boolean; retry?: number; deliver?: Deliver; waits?: Partial<typeof WAITS> }) {
    this.waits = { ...WAITS, ...o.waits };
    this.deliver = o.deliver ?? null; this.others = o.sweep ?? (() => false); this.retry = o.retry ?? 30000;
    this.folder = folder; this.own = [dirname(folder), ...(o.own ?? [])];
    attempt(() => mkdirSync(folder, { recursive: true, mode: 0o700 }));
    this.trash = o.trash; this.patience = o.patience ?? 30000;          // for a shutdown, before a machine is switched off
    this.free = o.free ?? (() => { const s = statfsSync(folder); return s.bavail * s.bsize; });
    this.qemu = o.qemu === undefined ? QEMU.find((p) => existsSync(p)) ?? null : o.qemu;
    this.changed = () => { attempt(() => o.changed?.()); };
  }

  /** After a crash: what nobody holds any more is tidied up. Only removes, so that it works on a full disk, and never throws.
   *  What a process still holds, or what cannot be removed yet, is looked at again a little later. */
  recover(): void {
    let left = false;
    attempt(() => {
      for (const f of readdirSync(this.folder)) {
        const at = join(this.folder, f);
        if (f === ".jobs") for (const copy of entries(at).filter((c) => COPY.test(c))) attempt(() => { if (!this.sweep(join(at, copy))) left = true; });
        else if (f === ".out") for (const box of entries(at).filter((c) => COPY.test(c))) attempt(() => { if (!this.unpack(join(at, box))) left = true; });
        else if (HALF.test(f)) attempt(() => { if (!this.sweep(at)) left = true; });
        else if (!f.startsWith(".")) attempt(() => { if (!this.tidy(f)) left = true; });
      }
    });
    attempt(() => { if (this.others()) left = true; });
    if (left) this.again();
  }
  private again() { clearTimeout(this.timer); if (!this.closed) this.timer = setTimeout(() => { this.recover(); this.changed(); }, this.retry).unref(); }     // what was busy may be free now
  /** A copy or a half-made machine whose maker is gone. False: another process still has it, or it could not be removed. */
  private sweep(dir: string) {
    const owner = join(dir, "owner");
    if (holder(owner, dir) !== null) return mine.has(owner);       // our own are not left over
    return attempt(() => remove(dir));
  }
  private tidy(id: string) {
    const dir = join(this.folder, id), lock = join(dir, "lock");
    this.read(id);                                          // if the current state and its disk are not there, nothing is removed
    if (existsSync(lock)) { if (holder(lock, dir) !== null) return mine.has(lock); remove(lock); }
    let done = true;
    for (const [at, temp] of [[dir, TEMP], [join(dir, "restore"), TEMP_POINT]] as const)
      for (const f of entries(at).filter((f) => temp.test(f))) done = attempt(() => remove(join(at, f))) && done;
    return done;
  }

  /** Everything that takes a while runs through here. `signal` ends it, and so does `cancel`. */
  track<T>(f: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (this.closed) return Promise.reject(new Error("HangarDive is quitting."));
    const stop = new AbortController(), done = f(signal ? AbortSignal.any([signal, stop.signal]) : stop.signal);
    this.running.set(done, stop);
    return done.finally(() => this.running.delete(done));
  }
  pending() { return this.running.size; }
  /** Before the app quits: what is under way is stopped and has cleaned up when this resolves. Nothing new starts afterwards. */
  async cancel() {
    this.closed = true; clearTimeout(this.timer);
    for (const stop of this.running.values()) stop.abort();
    await Promise.allSettled([...this.running.keys()]);
  }

  private ids() { return readdirSync(this.folder).filter((f) => !f.startsWith(".") && existsSync(join(this.folder, f, "machine.json"))); }
  private read(id: string): Stored {
    if (!this.ids().includes(id)) throw new Error("There is no such machine.");
    const m = sane(JSON.parse(readFileSync(join(this.folder, id, "machine.json"), "utf8")), id);
    // Nothing is done with a machine before the state it names and that state's disk are seen.
    if (!hasDisk(join(this.folder, id, m.state))) throw new Error("This machine's disk is not there.");
    return m;
  }
  private write(m: Stored, dir = join(this.folder, m.id)) {
    const part = join(dir, "machine.json.part");
    try { writeFileSync(part, JSON.stringify(m, null, 1), { mode: 0o600 }); renameSync(part, join(dir, "machine.json")); }
    finally { attempt(() => remove(part)); }
    this.changed();
  }
  private state(id: string) { return join(this.folder, id, this.read(id).state); }
  /** Who uses it. `look`: nothing is tidied up on the way. */
  private used(id: string, look = false): Listed["used"] {
    const dir = join(this.folder, id), lock = join(dir, "lock"), what = holder(lock, dir);
    if (what !== null) return what === "setup" ? "setup" : "job";
    if (!look && existsSync(lock)) attempt(() => remove(lock));       // left by a process that is gone
    return this.jobs.get(id) ? "job" : "";
  }
  private point(id: string, at: number) { return join(this.folder, id, "restore", String(at)); }
  private points(id: string) { return entries(join(this.folder, id, "restore")).filter((f) => /^\d+$/.test(f)).map(Number).sort((a, b) => b - a); }
  get(id: string, look = false): Listed {
    const { state, ...m } = this.read(id), used = this.used(id, look);
    return { ...m, used, unclean: !used && existsSync(join(this.folder, id, state, "open")), installing: existsSync(join(this.folder, id, "install.iso")), blank: blank(join(this.folder, id, state)), points: this.points(id) };
  }
  /** The ready desktop first, then by name. */
  list(look = false): Listed[] { return this.ids().flatMap((id) => { try { return [this.get(id, look)]; } catch { return []; } }).sort((a, b) => Number(b.ready) - Number(a.ready) || a.name.localeCompare(b.name)); }
  /** Folders that hold something and cannot be shown as a machine: damaged, or just not readable now. Their files are still there. */
  damaged(): string[] {
    return entries(this.folder).filter((id) => {
      if (id.startsWith(".")) return false;
      try { if (!readdirSync(join(this.folder, id)).length) return false; this.get(id); return false; }
      catch (e) { return (e as NodeJS.ErrnoException).code !== "ENOTDIR"; }
    }).map((id) => join(this.folder, id));
  }
  /** What lies in a machine's folder and is not in use, for example after a step that was cut short. It is never removed. */
  spare(): { id: string; name: string; path: string }[] {
    return this.list().flatMap(({ id, name }) => {
      const dir = join(this.folder, id), points = join(dir, "restore");
      let known: string[];
      try { known = [this.read(id).state, "restore", "machine.json", "lock", "install.iso"]; } catch { return []; }
      const path = [...entries(dir).filter((f) => !known.includes(f) && !f.startsWith(".") && !TEMP.test(f)).map((f) => join(dir, f)),
        ...entries(points).filter((f) => !/^\d+$/.test(f) && !f.startsWith(".")).map((f) => join(points, f))][0];
      return path ? [{ id, name, path }] : [];
    });
  }
  /** As a person or another program writes it. */
  named(name: string, look = false): Listed | null { const n = name.trim().toLowerCase(); return this.list(look).find((m) => m.name.toLowerCase() === n) ?? null; }

  /** The machine `named` finds, if other programs may use it. Only looks. */
  shared(name: string): string | null { const m = this.named(name, true); return m?.others ? m.id : null; }

  private name(x: unknown, own = ""): string {
    const name = String(x ?? "").replace(/[\p{Cc}\p{Cf}]/gu, "").trim();
    if (!name || name.length > 60) throw new Error("Give the machine a name of at most 60 characters.");
    if (name.toLowerCase() === "browser" || this.list().some((m) => m.id !== own && m.name.toLowerCase() === name.toLowerCase())) throw new Error("There is already a machine with this name.");
    return name;
  }
  /** The first of "name", "name 2", "name 3" that is not taken. */
  freeName(name: string) { let n = 1, out = name; while (this.named(out)) out = `${name} ${++n}`; return out; }

  private need(bytes: number, doing: string) {
    const have = this.free(), say = (b: number) => `${(b / GB).toFixed(1)} GB`;
    if (have < bytes) throw new Error(`Not enough free space to ${doing}: ${say(bytes)} are needed, ${say(have)} are free. Free some space, or delete a machine you no longer use.`);
  }
  /** On the same volume a copy shares its blocks with the original and takes no space until one of them changes. */
  private async copy(from: string, to: string, doing: string, signal?: AbortSignal) {
    this.need(statSync(from).dev === statSync(dirname(to)).dev ? ROOM : statSync(from).size + ROOM, doing);
    await run("/bin/cp", ["-cp", from, to], signal);
    await run("/usr/bin/chflags", ["nouchg", to]);        // a file locked in the Finder gives a locked copy
    chmodSync(to, 0o600);                                  // the chosen file may be read-only, the machine writes into its own
  }
  /** The disk with everything that belongs to it, and those notes, into a new folder. */
  private async copyState(from: string, to: string, notes: string[], doing: string, signal?: AbortSignal) {
    mkdirSync(to, { recursive: true });
    for (const f of [...disks(from), ...notes.filter((f) => existsSync(join(from, f)))]) { signal?.throwIfAborted(); await this.copy(join(from, f), join(to, f), doing, signal); }
  }

  /** A new machine. The file the person chose is only read. */
  create(name: string, source: Source): Promise<Listed> {
    return this.track(async (signal) => {
      const m: Stored = { ...DEFAULTS, id: randomUUID(), name: this.name(name), ready: "ready" in source, controls: "ready" in source, state: `state-${randomUUID()}` };
      const dir = join(this.folder, `.new-${m.id}`), disk = join(dir, m.state, "disk.raw"), owner = join(dir, "owner"), doing = `create “${m.name}”`;
      const file = "iso" in source ? source.iso : "image" in source ? source.image : source.ready;
      if (!isAbsolute(file) || !existsSync(file) || !statSync(file).isFile()) throw new Error("This file is not there.");
      try {
        mkdirSync(join(dir, m.state), { recursive: true, mode: 0o700 });
        claim(owner, "new");
        writeFileSync(join(dir, m.state, "log.json"), "[]");
        if ("iso" in source) {
          await checkIso(file);
          this.need(INSTALL, doing);
          await this.copy(file, join(dir, "install.iso"), doing, signal);
          writeFileSync(disk, ""); truncateSync(disk, DISK);             // empty, and takes no space until the system is installed
          writeFileSync(join(dir, m.state, "installing"), "");
        } else if (diskKind(file) === "qcow2") {
          if (!this.qemu) throw new Error("This is a qcow2 image. HangarDive needs qemu-img to read it: install it with “brew install qemu”, or convert the image to a raw one yourself.");
          this.need(statSync(file).size * 3 + ROOM, doing);
          await run(this.qemu, ["convert", "-f", "qcow2", "-O", "raw", file, disk], signal);
          diskKind(disk);
        } else {
          await this.copy(file, disk, doing, signal);
          if (existsSync(`${file}.efi`)) await this.copy(`${file}.efi`, `${disk}.efi`, doing, signal);
        }
        signal.throwIfAborted();
        this.write(m, dir);
        this.name(m.name);                                    // another one may have taken it while this one was copied
        remove(owner);
        renameSync(dir, join(this.folder, m.id));
      } finally { mine.delete(owner); attempt(() => remove(dir)); }
      this.changed();
      return this.get(m.id);
    });
  }

  /** The folders of a machine after such a change, before it is made. */
  folders(id: string, x: Change): Folder[] {
    const { folders } = this.read(id), added = x.share === undefined ? folders : addFolder(folders, pick(String(x.share), this.own), false);
    if (x.folder === undefined) return added;
    const next = changeFolder(added, x.folder, false);
    if (x.folder?.drop !== true) chosen(next.find((f) => f.path === x.folder!.path)!, this.own);      // the same folder, another permission
    return next;
  }
  /** Changes what the person can change, and nothing else. */
  update(id: string, x: Change): Listed {
    const m = this.read(id), next = { ...m };
    if (this.used(id)) throw new Error("This machine is in use. Change it when it is free.");
    if (x.name !== undefined) next.name = this.name(x.name, id);
    if (x.after !== undefined) { if (x.after !== "reset" && x.after !== "keep") throw new Error("After a job a machine is reset or kept."); next.after = x.after; }
    if (x.network !== undefined) { if (!MODES.includes(x.network)) throw new Error("There is no such choice for the network."); next.network = x.network; }
    if (x.targets !== undefined) {
      if (!Array.isArray(x.targets) || x.targets.length > MOST) throw new Error(`A machine can have at most ${MOST} targets.`);
      next.targets = readTargets(x.targets.map(readTarget));
    }
    for (const k of ["cpus", "memoryMb", "width", "height"] as const) {
      if (x[k] === undefined) continue;
      const [low, high] = LIMITS[k], v = x[k];
      if (!Number.isInteger(v) || v < low || v > high) throw new Error(`${({ cpus: "Processors", memoryMb: "Memory in MB", width: "Screen width", height: "Screen height" })[k]}: a whole number from ${low} to ${high}.`);
      next[k] = v;
    }
    if (x.others !== undefined) next.others = x.others === true;
    if (x.mode !== undefined) next.mode = readMode(x.mode);
    if (x.controls !== undefined) next.controls = x.controls === true;
    next.folders = this.folders(id, x);
    this.write(next);
    return this.get(id);
  }
  private lock(id: string, what: "setup" | "job") {
    if (this.used(id) === "setup") throw new Error(SETUP);
    if (this.copying.get(id)) throw new Error("A job is just starting on this machine. Try again in a moment.");
    try { claim(join(this.folder, id, "lock"), what); }
    catch (e) { throw (e as NodeJS.ErrnoException).code === "EEXIST" ? new Error(JOB) : e; }
    this.changed();
  }
  private unlock(id: string) {
    const lock = join(this.folder, id, "lock");
    mine.delete(lock); attempt(() => remove(lock)); this.changed();
  }

  /** Puts the current state aside as the newest restore point, which appears whole or not at all. */
  private async save(id: string, signal?: AbortSignal): Promise<number> {
    const at = Math.max(Date.now(), (this.points(id).find((p) => TIME.test(String(p))) ?? 0) + 1), to = join(this.folder, id, "restore"), part = join(to, `.new-${at}`);
    mkdirSync(to, { recursive: true });
    try { await this.copyState(this.state(id), part, CARRIED, "save a restore point", signal); signal?.throwIfAborted(); renameSync(part, this.point(id, at)); }
    finally { attempt(() => remove(part)); }
    return at;
  }
  /** Those that are a way back. A person may have put something else there, or taken a disk out. */
  private whole(id: string) { return this.points(id).filter((p) => isPoint(this.point(id, p))); }
  private drop(id: string, at: number) {
    const old = join(this.folder, id, "restore", `.old-${at}`);
    renameSync(this.point(id, at), old); attempt(() => remove(old));
  }
  /** The last three stay, and among them always the newest from a state that was shut down cleanly. One that only repeats a newer one goes first. */
  private prune(id: string) {
    for (let all = this.whole(id); all.length > KEPT; all = this.whole(id)) {
      const held = all.map((p) => print(this.point(id, p))), clean = all.find((p) => !existsSync(join(this.point(id, p), "open")));
      const twin = all.findIndex((p, i) => p !== clean && held.indexOf(held[i]) < i);
      this.drop(id, all[twin < 0 ? all.findLastIndex((p) => p !== clean) : twin]);
    }
  }

  /**
   * A session that changes the current state. What has to be noted is written before it starts, so that its end only removes.
   * `end` takes why the machine ended, null if it never ran, and says whether anything was touched; if not, all is as before:
   * the restore point made for it goes again, and no older one makes room for it. So a point stays only if the machine really ran.
   */
  private async session(id: string, what: Entry["what"], signal?: AbortSignal) {
    const state = this.state(id), open = join(state, "open"), saved = join(state, "saved");
    const wasOpen = existsSync(open), wasSaved = existsSync(saved), log: Entry[] = logOf(state) ?? [{ id: randomUUID(), at: Date.now(), what: "unknown" }];
    const kept = wasSaved && this.whole(id).length > 0;     // the person may have deleted the points
    const point = what === "job" && kept ? null : await this.save(id, signal);
    const files = disks(state), before = print(state, files);             // a file that a start which failed left behind does not count
    const note = (list: Entry[]) => { writeFileSync(`${state}.log.part`, JSON.stringify(list)); renameSync(`${state}.log.part`, join(state, "log.json")); };
    return {
      point,
      begin: () => {
        if (what === "setup") remove(saved); else writeFileSync(saved, "");
        writeFileSync(open, "");
        note([...log, { id: randomUUID(), at: Date.now(), what }]);
      },
      end: (why: string | null) => {
        let touched = why === "shutdown";
        if (!touched && why !== null) touched = !attempt(() => { if (print(state, files) !== before) throw new Error(); });  // unsure counts as touched
        if (why === "shutdown") attempt(() => remove(open));
        if (touched) attempt(() => this.prune(id));
        else {
          if (!wasOpen) attempt(() => remove(open));
          attempt(() => (wasSaved ? writeFileSync(saved, "") : remove(saved)));
          attempt(() => note(log));
          if (point !== null) attempt(() => this.drop(id, point));
        }
        return touched;
      },
    };
  }

  /** What has happened on the machine since this restore point, and would be gone after going back. */
  lost(id: string, point: number): Lost {
    if (!this.points(id).includes(point)) throw new Error("There is no such restore point.");
    const then = logOf(this.point(id, point)), now = logOf(this.state(id)), since = without(now ?? [], then ?? []);
    // Unsure also if each side knows something the other does not: the point is from another line of work.
    const unsure = !then || !now || since.some((e) => e.what === "unknown") || (since.length > 0 && without(then, now).length > 0);
    return { setups: since.filter((e) => e.what === "setup").length, jobs: since.filter((e) => e.what === "job").length, last: Math.max(0, ...since.map((e) => e.at)), unsure, blank: blank(this.point(id, point)) };
  }

  /** Puts a restore point in place again. It stays, so it can be used once more. How the machine is now becomes a restore point too, so that this can be undone. */
  restore(id: string, point: number): Promise<Listed> {
    return this.track(async (signal) => {
      this.read(id);
      if (!this.points(id).includes(point)) throw new Error("There is no such restore point.");
      if (!hasDisk(this.point(id, point))) throw new Error("This restore point has no disk, so it cannot be used.");
      this.lock(id, "setup");
      const dir = join(this.folder, id), old = this.read(id).state, next = `state-${randomUUID()}`, part = join(dir, `.new-${next}`);
      let kept: number | null = null;
      try {
        await this.copyState(this.point(id, point), part, CARRIED, "go back", signal);
        kept = await this.save(id, signal);
        signal.throwIfAborted();                              // the last moment to call it off
        renameSync(part, join(dir, next));
        this.write({ ...this.read(id), state: next });        // the switch
        // The old folder goes only now, with the new state and the point that holds it both seen.
        if (hasDisk(join(dir, next)) && hasDisk(this.point(id, kept))) attempt(() => discard(join(dir, old)));
        attempt(() => this.prune(id));                        // the one just made is the newest and stays
      } finally {
        // If it did not switch, what this step made itself goes again.
        attempt(() => {
          if (this.read(id).state !== old) return;
          if (kept !== null) attempt(() => this.drop(id, kept!));
          attempt(() => remove(part));
          attempt(() => discard(join(dir, next)));
        });
        this.unlock(id);
      }
      return this.get(id);
    });
  }

  remove(id: string): Promise<void> {
    return this.track(async () => {
      const m = this.read(id);
      if (this.used(id)) throw new Error("This machine is in use. Delete it when it is free.");
      await this.trash(join(this.folder, m.id));
      this.changed();
    });
  }

  /** Takes the installation disk out: the person says the system is installed. */
  eject(id: string) {
    const state = this.state(id);
    if (this.used(id) || this.copying.get(id)) throw new Error("Shut the machine down first.");
    rmSync(join(state, "installing"), { force: true }); rmSync(join(this.folder, id, "install.iso"), { force: true }); this.changed();
  }
  /** Puts an installation disk in again, for a machine whose system is not installed yet. */
  attach(id: string, file: string): Promise<Listed> {
    return this.track(async (signal) => {
      const m = this.read(id), dir = join(this.folder, id), part = join(dir, "install.iso.part"), doing = `attach the installation disk to “${m.name}”`;
      if (!isAbsolute(file) || !existsSync(file) || !statSync(file).isFile()) throw new Error("This file is not there.");
      this.lock(id, "setup");
      try {
        await checkIso(file);
        await this.copy(file, part, doing, signal);
        signal.throwIfAborted();
        renameSync(part, join(dir, "install.iso"));
      } finally { attempt(() => remove(part)); this.unlock(id); }
      return this.get(id);
    });
  }

  /** What the helper is started with. The folders are looked at again, right before the start. In place of one it may only add to, the machine gets an empty one from `box`. */
  private options(m: Stored, disk: string, box: Boxed | null): MachineOptions {
    const names = labels(m.folders);
    const folders = m.folders.map((f, i) => { chosen(f, this.own); return { name: m.folders.length > 1 ? names[i]! : "", path: f.use === "write" ? box?.places.find((p) => p.path === f.path)?.at ?? "" : f.path, write: writes(f) }; });
    return { disk, cpus: m.cpus, memoryMb: m.memoryMb, width: m.width, height: m.height, net: m.network === "off" ? false : { mode: m.network, only: m.targets }, folders, title: m.name };
  }

  /** The empty folders for one start of a machine, null if it needs none. What they are for is written down with them, so that a later start of the app still knows. */
  private box(m: Stored): Boxed | null {
    const names = labels(m.folders), to = m.folders.flatMap((f, i) => (f.use === "write" ? [{ path: f.path, is: f.is, name: names[i]! }] : [])); if (!to.length) return null;
    if (!this.deliver) throw new Error("This machine has a folder for new files, and nothing here can bring them there.");
    const dir = join(this.folder, ".out", randomUUID()), places = to.map((f, i) => ({ ...f, at: join(dir, String(i)) }));
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 }); claim(join(dir, "owner"), "out");
      writeFileSync(join(dir, "box.json"), JSON.stringify({ id: m.id, machine: m.name, count: to.length, to: to.map((f, at) => ({ ...f, at })) }), { mode: 0o600 });
      for (const p of places) mkdirSync(p.at, { mode: 0o700 });
    } catch (e) { mine.delete(join(dir, "owner")); attempt(() => remove(dir)); throw e; }
    return { dir, id: m.id, machine: m.name, places };
  }
  /** A box as it was written down. Null if that cannot be read: then nobody knows where its files belong, and it stays. */
  private boxed(dir: string): Boxed | null {
    try {
      const x = JSON.parse(readFileSync(join(dir, "box.json"), "utf8")); let bad = !Array.isArray(x.to) || x.to.length !== x.count || x.to.some((f: any, i: number) => f?.at !== i);       // each has to be the one it was made for
      if (readdirSync(dir).some((n) => n !== "owner" && n !== "box.json" && !x.to.some((_: unknown, i: number) => n === String(i)))) bad = true;       // and none may be missing in the note
      const to = readFolders(x.to.map((f: any) => ({ path: f?.path, is: f?.is, use: "write" })), () => { bad = true; }), names = labels(to);
      return bad ? null : { dir, id: String(x.id), machine: String(x.machine ?? ""), places: to.map((f, i) => ({ path: f.path, is: f.is, name: names[i]!, at: join(dir, String(i)) })) };
    } catch { return null; }
  }
  /** Once the machine is gone: its new files go where the person wanted them, and the box goes if nothing is left in it. Never throws. */
  private async empty(box: Boxed, out: Emptied | null, signal?: AbortSignal): Promise<void> {
    const stop = new AbortController(), began = Date.now(), owner = join(box.dir, "owner"), got: Going["got"] = { files: [], notes: [], left: 0, kept: [] }; let last = began;
    const over = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal, w = this.waits, tick = Math.min(500, w.quitStill), late = (since: number) => Date.now() - since > (this.closed || signal?.aborted ? w.quitStill : w.still);
    const watch = setInterval(() => { if (late(last) || Date.now() - began > (this.closed ? w.quitAll : w.all)) stop.abort(new Error("The disk took too long.")); }, tick);
    // Something that hangs in a disk cannot be called back. It ends by itself some time: until then the box is not touched by anybody else.
    const under = new Set<Promise<unknown>>(), begun = <T>(p: Promise<T>) => { under.add(p); void p.catch(() => {}).then(() => under.delete(p)); return p; };
    /** For everything but the delivery itself: `or` if it takes too long, also when the app begins to quit meanwhile. */
    const within = async <T, O>(p: Promise<T>, or: O, inBox = true): Promise<T | O> => { const since = Date.now(); let t!: ReturnType<typeof setInterval>; try { return await Promise.race([inBox ? begun(p) : p, new Promise<O>((ok) => { t = setInterval(() => { if (late(since)) ok(or); }, tick); })]); } finally { clearInterval(t); } };
    const away = () => within(rm(box.dir, { recursive: true, force: true }).catch(() => {}), null), at = box.places.map((p) => p.at);
    const free = () => { mine.delete(owner); attempt(() => rmSync(owner, { force: true })); this.stuck.delete(box.dir); this.changed(); };
    try {
      const may = async (p: Place) => {
        // Only as long as the machine still has it, for new files.
        const has = () => { let all: Folder[]; try { all = this.read(box.id).folders; } catch { throw new Error("The machine is not there any more."); } if (!all.some((f) => f.path === p.path && f.is === p.is && f.use === "write")) throw new Error("The machine does not have this folder for new files any more."); };
        has(); await still(p, this.own); has();
      };
      if (!await within(holds(at), true)) { await away(); return; }
      out?.begins?.(); last = Date.now();
      const work = begun(this.deliver!(box, may, out?.hold ?? null, { signal: over, moved: () => { last = Date.now(); }, got }));
      try { await Promise.race([work, new Promise<never>((_, no) => { const end = () => no(over.reason); if (over.aborted) end(); else over.addEventListener("abort", end, { once: true }); })]); }
      catch (e) { got.left++; got.notes.push(over.aborted ? `Not everything “${box.machine}” saved is in your folders yet: ${stop.signal.aborted ? "a disk took too long." : "HangarDive was quit."} HangarDive tries the rest again when it starts. See Settings, Machines` : `What “${box.machine}” saved could not be looked at: ${(e as Error).message} See Settings, Machines`); }
      const told = { files: [...got.files], notes: [...got.notes], left: got.left }, kept = [...got.kept];
      // Writing down can take long, too. Without a word that it is done, the files stay here. It touches nothing in the box, so it does not hold it either.
      const noted = out ? await within(Promise.resolve(out.done(told)).catch(() => false), false, false) : true;
      if (noted !== false) await within(Promise.all(kept.map((f) => rm(f, { force: true }).catch(() => {}))), null);
      if (!told.left && !under.size && !await within(holds(at, true), true)) await away();
    } catch (e) { attempt(() => out?.done({ files: [], notes: [`What “${box.machine}” saved could not be looked at: ${(e as Error).message} See Settings, Machines`], left: 1 })); }
    finally { clearInterval(watch); if (under.size) { this.stuck.add(box.dir); this.changed(); const wait = setInterval(() => { if (!under.size) { clearInterval(wait); free(); } }, 1000); wait.unref(); } else free(); }
  }
  /** One that is left from a start before. False: its machine still runs. */
  private unpack(dir: string): boolean {
    const owner = join(dir, "owner"); if (holder(owner, dir) !== null) return mine.has(owner);
    const box = this.boxed(dir); if (!box || !this.deliver) return true;
    rmSync(owner, { force: true }); claim(owner, "out");
    void this.track((signal) => this.empty(box, null, signal)).catch(() => { mine.delete(owner); }); return true;
  }
  /** Boxes that still hold something nobody brings away any more: a folder is gone, or its disk is full. */
  left(): { id: string; name: string; path: string }[] {
    const all = join(this.folder, ".out");
    return entries(all).filter((c) => COPY.test(c) && (this.stuck.has(join(all, c)) || !mine.has(join(all, c, "owner")))).flatMap((c) => (this.stuck.has(join(all, c)) || holder(join(all, c, "owner"), join(all, c)) === null ? [{ id: c, name: this.boxed(join(all, c))?.machine ?? "A machine", path: join(all, c) }] : []));
  }

  /** "Set up": the original in a window of its own, used by the person. `net`: what it reaches while it is open. Resolves when the window is open, `done` when it has ended; `point` is the restore point from before, null if nothing was touched, `told` what did not get to a folder of the person. */
  setUp(id: string, net: Net | false, start: Start): Promise<{ machine: Machine; done: Promise<{ clean: boolean; why: string; point: number | null; told: string[] }> }> {
    return this.track((signal) => this.opening(id, net, start, signal));
  }
  private async opening(id: string, net: Net | false, start: Start, signal: AbortSignal): Promise<{ machine: Machine; done: Promise<{ clean: boolean; why: string; point: number | null; told: string[] }> }> {
    if (net && !MODES.includes(net)) throw new Error("There is no such choice for the network.");
    const m = this.read(id), iso = join(this.folder, id, "install.iso");
    if (!existsSync(iso) && blank(this.state(id))) throw new Error(`No system is installed on “${m.name}” yet. Attach an installation disk first.`);
    this.lock(id, "setup");
    let machine: Machine, session: Awaited<ReturnType<Machines["session"]>> | null = null, box: Boxed | null = null;
    try {
      session = await this.session(id, "setup", signal);
      signal.throwIfAborted();                              // no window opens while the app is quitting
      box = this.box(m); session.begin();
      machine = start({ ...this.options({ ...m, network: net || "off" }, join(this.state(id), "disk.raw"), box), show: true, interactive: true, ...(existsSync(iso) ? { cdrom: iso } : {}) });
    } catch (e) { session?.end(null); this.unlock(id); if (box) void this.empty(box, null); throw e; }
    const { end, point } = session;
    const done = machine.gone.catch((e) => String(e.message)).then(async (why) => {
      let touched = true;
      let told: string[] = [];
      try { touched = end(why); if (box) await this.empty(box, { hold: null, done: (d) => { if (d.left) told = d.notes; } }); } finally { this.unlock(id); }
      return { clean: why === "shutdown", why, point: touched ? point : null, told };
    });
    return { machine, done };
  }

  /** For one job: a clone that is deleted afterwards, or for "keep" the original, which only one can use at a time. */
  lease(id: string, signal?: AbortSignal): Promise<Lease> {
    return this.track((signal) => this.prepare(id, signal), signal);
  }
  /** Why a job cannot start on this machine now, or null, in the order in which `lease` finds out. Only looks. `room`: a job on it is about to make room. */
  hinders(id: string, room = false): { busy: boolean; why: string } | null {
    try {
      const m = this.read(id), used = this.used(id, true); if (used === "setup") return { busy: true, why: SETUP };
      this.fit(m); return used && m.after === "keep" && !room ? { busy: true, why: JOB } : null;
    } catch (e) { return { busy: false, why: (e as Error).message }; }
  }
  /** Throws a sentence if no job can start on a machine like this. */
  private fit(m: Stored) {
    const { id } = m;
    if (m.os !== "linux") throw new Error("Only Linux machines start so far.");
    if (existsSync(join(this.folder, id, "install.iso"))) throw new Error(`“${m.name}” still has its installation disk in. Install the system with “Set Up”, then take the disk out.`);
    if (blank(this.state(id))) throw new Error(`No system is installed on “${m.name}” yet. Attach an installation disk and install it with “Set Up”.`);
    this.options(m, "", null);                              // fails here, not in the middle of the job
  }
  private async prepare(id: string, signal: AbortSignal): Promise<Lease> {
    const m = this.read(id);
    if (this.used(id) === "setup") throw new Error(SETUP);
    this.fit(m);
    let disk: string, begin = () => {}, release: (why: string | null) => void, trouble: ReturnType<Lease["trouble"]> = "";
    if (m.after === "keep") {
      this.lock(id, "job");
      let session: Awaited<ReturnType<Machines["session"]>>;
      try { session = await this.session(id, "job", signal); } catch (e) { this.unlock(id); throw e; }
      disk = join(this.state(id), "disk.raw"); begin = session.begin;
      release = (why) => { try { if (session.end(why) && why !== "shutdown") trouble = "unclean"; } finally { this.unlock(id); } };
    } else {
      const clone = join(this.folder, ".jobs", randomUUID()), owner = join(clone, "owner"), count = (map: Map<string, number>, by: number) => map.set(id, (map.get(id) ?? 0) + by);
      release = () => {
        mine.delete(owner);
        if (!attempt(() => remove(clone))) trouble = "leftover";
        if (trouble) this.again();
        count(this.jobs, -1); this.changed();
      };
      count(this.jobs, 1); count(this.copying, 1);
      try { mkdirSync(clone, { recursive: true }); claim(owner, "job"); await this.copyState(this.state(id), clone, [], `make a copy of “${m.name}” for this job`, signal); signal.throwIfAborted(); }
      catch (e) { release(null); throw e; }
      finally { count(this.copying, -1); }
      disk = join(clone, "disk.raw");
      this.changed();
    }
    let used = false;
    return {
      spec: m,
      trouble: () => trouble,
      drop: () => { if (!used) { used = true; release(null); } },
      start: (start, out) => {
        if (used) throw new Error("This copy was used already.");
        used = true;
        let machine: Machine, box: Boxed | null = null;
        try { box = this.box(m); begin(); machine = start({ ...this.options(m, disk, box), ...(m.after === "keep" ? { keep: true } : {}), ...(m.controls ? { controls: true } : {}) }); } catch (e) { release(null); if (box) void this.empty(box, null); throw e; }
        return held(machine, m.after === "keep", release, this.patience, () => (box ? this.empty(box, out ?? null) : null));
      },
    };
  }
}

/** A machine whose disk is still being copied. It can be ended before that is done: `stop` ends the copying, and nothing of it stays. */
export function later(made: Promise<Machine>, stop: () => void): Machine {
  return {
    frame: async (o) => (await made).frame(o), input: async (e, size) => (await made).input(e, size), release: async () => (await made).release(), show: async (on) => (await made).show(on), shutdown: async () => (await made).shutdown(), controls: async (what, ms) => await (await made).controls?.(what, ms) ?? null,
    end: () => { stop(); void made.then((m) => m.end(), () => {}); },
    gone: made.then((m) => m.gone, (e) => String(e.message)),
  };
}

/** Whether something is in one of them. `real`: more than empty folders. What cannot be looked at counts. */
async function holds(dirs: string[], real = false): Promise<boolean> {
  for (const dir of dirs) try { for await (const e of await opendir(dir)) if (!real || !e.isDirectory() || await holds([join(dir, e.name)], true)) return true; } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") return true; }
  return false;
}
/** The same machine, with its files cleaned up and what it saved for the person brought there before `gone` resolves. A machine that keeps its disk is shut down properly, not switched off. */
function held(machine: Machine, keep: boolean, release: (why: string) => void, patience: number, empty: () => Promise<void> | null): Machine {
  const gone = machine.gone.catch((e) => String(e.message)).then(async (why) => { attempt(() => release(why)); await empty(); return why; });
  let asked: Promise<void> | null = null, ending = false;
  const shutdown = () => (asked ??= machine.shutdown());
  return {
    frame: (o) => machine.frame(o), input: (e, size) => machine.input(e, size), release: () => machine.release(), show: (on) => machine.show(on), shutdown, ...(machine.controls ? { controls: machine.controls } : {}),
    end: () => {
      if (!keep) return machine.end();
      if (ending) return; ending = true;
      const t = setTimeout(() => machine.end(), patience);
      void gone.finally(() => clearTimeout(t));
      shutdown().catch(() => machine.end());
    },
    gone,
  };
}
