// The machines the person owns. See docs/development/machines.md.
//
//   <id>/machine.json      what the person chose, and which folder is the current state
//   <id>/state-…/          a state: disk.raw and what belongs to it, never changed file by file from outside a session
//   <id>/install.iso       the installation disk, while it is in
//   <id>/restore/<time>/   a restore point: a state put aside
//   <id>/lock              who changes the current state right now
//
// A state is switched with one rename of machine.json, a restore point appears with one rename of its folder.
//
// Tidying up after a crash removes only what the app named as temporary: a lock of nobody, .new-… and .old-…, …part, and copies
// in .jobs. It does so only for a machine whose current state and disk are there. Everything else stays, and the person is told.
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statfsSync, statSync, truncateSync, writeFileSync } from "node:fs";
import { cpus, totalmem } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";
import type { Machine, MachineOptions } from "../core/machine.ts";
import { readMode, type Mode } from "../core/rules.ts";
import { MOST, readTarget, readTargets, type Mode as Net, type Target } from "../core/reach.ts";
import { checkIso, diskKind } from "./disk-image.ts";
import { alive, inUse, me } from "./owner.ts";

export type MachineSpec = {
  id: string; name: string; kind: "browser" | "own";
  os: "linux" | "macos" | "windows";      // only linux starts today
  after: "reset" | "keep";
  network: Net;
  targets: Target[];                      // what it reaches with "only". They stay when another choice is made
  cpus: number; memoryMb: number; width: number; height: number;
  share: { path: string; write: boolean } | null;
  others: boolean;                        // other programs may hand over jobs for it
  mode: Mode;                             // how much its jobs ask
};
/** `ready`: made from the ready desktop. `state`: the folder with the current state. `shareIs`: the number of the folder that was chosen to be shared. */
type Stored = MachineSpec & { ready: boolean; state: string; shareIs: number };
/** `installing`: the installation disk is in. `blank`: no system is installed yet. */
export type Listed = MachineSpec & { ready: boolean; unclean: boolean; used: "" | "setup" | "job"; installing: boolean; blank: boolean; points: number[] };
/** What happened to a state: a "Set up" or a job that keeps, and when. "unknown": what was before cannot be told. Entries from before had no id. */
type Entry = { id?: string; at: number; what: "setup" | "job" | "unknown" };
/** What going back would lose. `unsure`: perhaps more than this. `blank`: no system was installed yet at that time. */
export type Lost = { setups: number; jobs: number; last: number; unsure: boolean; blank: boolean };
export type Source = { iso: string } | { image: string } | { ready: string };
export type Start = (o: MachineOptions) => Machine;
/** A machine prepared for one job. `start` once; `drop` if it is never started. `trouble`, once it has ended: not shut down cleanly, or its copy is still there. */
export type Lease = { spec: MachineSpec; start: (s: Start) => Machine; drop: () => void; trouble: () => "" | "unclean" | "leftover" };

const GB = 1e9, ROOM = 2 * GB, INSTALL = 10 * GB, DISK = 64 * GB, KEPT = 3;
export const DEFAULTS = { kind: "own", os: "linux", after: "reset", network: "off", targets: [] as Target[], cpus: Math.min(2, cpus().length), memoryMb: 4096, width: 1280, height: 800, share: null, others: false, mode: "usual" } as const;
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
const sameFile = (a: string, b: string) => { const x = statSync(a), y = statSync(b); return x.dev === y.dev && x.ino === y.ino; };
/** machine.json is read like any input: what does not fit falls back to the safe default, and `state` can only name a folder of this machine.
 *  "web" is from an earlier version: the internet and the internal network, as the person was told then. Now without the Mac itself. */
function sane(x: any, id: string): Stored {
  if (!/^state-[\w-]+$/.test(x?.state)) throw new Error("This machine's file is damaged.");
  const number = (k: keyof typeof LIMITS) => (Number.isInteger(x[k]) ? (x[k] as number) : DEFAULTS[k]);
  return {
    id, name: String(x.name ?? ""), kind: "own", os: ["macos", "windows"].includes(x.os) ? x.os : "linux", after: x.after === "keep" ? "keep" : "reset", network: MODES.includes(x.network) ? x.network : x.network === "web" ? "all" : "off", targets: readTargets(x.targets),
    cpus: number("cpus"), memoryMb: number("memoryMb"), width: number("width"), height: number("height"), others: x.others === true, mode: readMode(x.mode),
    share: typeof x.share?.path === "string" ? { path: x.share.path, write: x.share.write === true } : null, ready: x.ready === true, state: x.state, shareIs: Number(x.shareIs),
  };
}
/** Whether `path` is `folder` or lies in it. Compared as files, not as text: a folder has more than one spelling. */
const within = (path: string, folder: string): boolean => { for (let p = path; ; p = dirname(p)) { if (sameFile(p, folder)) return true; if (p === dirname(p)) return false; } };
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
  private retry: number;
  private timer: NodeJS.Timeout | undefined;

  private own: string[];                                    // folders a machine must never see

  /** `folder`: inside the app's own data. `own`: further folders of the app, never to be shared. */
  /** `sweep`: tidies what else a crash can leave, and says whether something is still there. `retry`: when to look again then. */
  constructor(folder: string, o: { trash: (path: string) => Promise<void>; own?: string[]; free?: () => number; qemu?: string | null; changed?: () => void; patience?: number; sweep?: () => boolean; retry?: number }) {
    this.others = o.sweep ?? (() => false); this.retry = o.retry ?? 30000;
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
    const { state, shareIs: _, ...m } = this.read(id), used = this.used(id, look);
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
      const m: Stored = { ...DEFAULTS, id: randomUUID(), name: this.name(name), ready: "ready" in source, state: `state-${randomUUID()}`, shareIs: 0 };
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

  /** Changes what the person can change, and nothing else. */
  update(id: string, x: Partial<Omit<MachineSpec, "share">> & { share?: { path?: string; write: boolean } | null }): Listed {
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
    if (x.share === null) next.share = null;
    else if (x.share?.path === undefined) { if (x.share) next.share = this.chosen(m) && { ...m.share!, write: x.share.write === true }; }   // the same folder, another permission
    else { next.share = this.share(x.share as NonNullable<MachineSpec["share"]>); next.shareIs = statSync(next.share.path).ino; }
    this.write(next);
    return this.get(id);
  }
  private share(x: { path: string; write: boolean }) {
    let path: string;
    try { path = realpathSync.native(String(x.path)); if (!isAbsolute(String(x.path)) || !statSync(path).isDirectory()) throw new Error(); }
    catch { throw new Error("Choose a folder to share."); }
    // A machine must not reach the settings, logins, other machines or the app itself. /System also holds everybody's files, in /System/Volumes/Data.
    if (this.own.filter((o) => existsSync(o)).some((o) => within(path, o) || within(realpathSync.native(o), path))) throw new Error("This folder holds HangarDive's own files. Choose another one.");
    if (/^\/System(\/|$)/i.test(path)) throw new Error("Folders of macOS cannot be shared. Choose another one.");
    return { path, write: x.write === true };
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

  /** The shared folder, if it is still the very one that was chosen and may still be shared. */
  private chosen(m: Stored): MachineSpec["share"] {
    if (!m.share) return null;
    if (!existsSync(m.share.path)) throw new Error("The shared folder is not there. Choose it again.");
    const share = this.share(m.share);
    if (share.path !== m.share.path || statSync(share.path).ino !== m.shareIs) throw new Error("The shared folder is not the one you chose any more. Choose it again.");
    return share;
  }
  /** What the helper is started with. The folder to share is looked at again, right before the start. */
  private options(m: Stored, disk: string): MachineOptions {
    return { disk, cpus: m.cpus, memoryMb: m.memoryMb, width: m.width, height: m.height, net: m.network === "off" ? false : { mode: m.network, only: m.targets }, share: this.chosen(m), title: m.name };
  }

  /** "Set up": the original in a window of its own, used by the person. `net`: what it reaches while it is open. Resolves when the window is open, `done` when it has ended; `point` is the restore point from before, null if nothing was touched. */
  setUp(id: string, net: Net | false, start: Start): Promise<{ machine: Machine; done: Promise<{ clean: boolean; why: string; point: number | null }> }> {
    return this.track((signal) => this.opening(id, net, start, signal));
  }
  private async opening(id: string, net: Net | false, start: Start, signal: AbortSignal): Promise<{ machine: Machine; done: Promise<{ clean: boolean; why: string; point: number | null }> }> {
    if (net && !MODES.includes(net)) throw new Error("There is no such choice for the network.");
    const m = this.read(id), iso = join(this.folder, id, "install.iso");
    if (!existsSync(iso) && blank(this.state(id))) throw new Error(`No system is installed on “${m.name}” yet. Attach an installation disk first.`);
    this.lock(id, "setup");
    let machine: Machine, session: Awaited<ReturnType<Machines["session"]>> | null = null;
    try {
      session = await this.session(id, "setup", signal);
      signal.throwIfAborted();                              // no window opens while the app is quitting
      session.begin();
      machine = start({ ...this.options({ ...m, network: net || "off" }, join(this.state(id), "disk.raw")), show: true, interactive: true, ...(existsSync(iso) ? { cdrom: iso } : {}) });
    } catch (e) { session?.end(null); this.unlock(id); throw e; }
    const { end, point } = session;
    const done = machine.gone.catch((e) => String(e.message)).then((why) => {
      let touched = true;
      try { touched = end(why); } finally { this.unlock(id); }
      return { clean: why === "shutdown", why, point: touched ? point : null };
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
    this.options(m, "");                                    // fails here, not in the middle of the job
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
      start: (start) => {
        if (used) throw new Error("This copy was used already.");
        used = true;
        let machine: Machine;
        try { begin(); machine = start({ ...this.options(m, disk), ...(m.after === "keep" ? { keep: true } : {}) }); } catch (e) { release(null); throw e; }
        return held(machine, m.after === "keep", release, this.patience);
      },
    };
  }
}

/** A machine whose disk is still being copied. It can be ended before that is done: `stop` ends the copying, and nothing of it stays. */
export function later(made: Promise<Machine>, stop: () => void): Machine {
  return {
    frame: async (o) => (await made).frame(o), input: async (e, size) => (await made).input(e, size), release: async () => (await made).release(), show: async (on) => (await made).show(on), shutdown: async () => (await made).shutdown(),
    end: () => { stop(); void made.then((m) => m.end(), () => {}); },
    gone: made.then((m) => m.gone, (e) => String(e.message)),
  };
}

/** The same machine, with its files cleaned up before `gone` resolves. A machine that keeps its disk is shut down properly, not switched off. */
function held(machine: Machine, keep: boolean, release: (why: string) => void, patience: number): Machine {
  const gone = machine.gone.catch((e) => String(e.message)).then((why) => { attempt(() => release(why)); return why; });
  let asked: Promise<void> | null = null, ending = false;
  const shutdown = () => (asked ??= machine.shutdown());
  return {
    frame: (o) => machine.frame(o), input: (e, size) => machine.input(e, size), release: () => machine.release(), show: (on) => machine.show(on), shutdown,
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
