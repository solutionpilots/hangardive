// The copies of the browser's machine that are left after a crash, and what takes space. Small files in temporary folders only.
import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, test } from "node:test";
import { copies, sweepCopies } from "../src/platform/copies.ts";
import { me, opened } from "../src/platform/owner.ts";
import { spaceUsed, taken } from "../src/platform/space.ts";

const made: string[] = [], temp = () => { const dir = mkdtempSync(join(tmpdir(), "c-")); made.push(dir); return dir; };
after(() => { for (const dir of made) rmSync(dir, { recursive: true, force: true }); });
const OLD = new Date(Date.now() - 3600000), GONE = "999999 Thu Jan  1 00:00:00 2026";
/** A copy as scripts/run-vm.sh leaves it. `note`: what its owner file says, null for none. */
function copy(work: string, name: string, note: string | null) {
  const dir = join(work, `job-${name}`); mkdirSync(dir);
  for (const f of ["disk.raw", "disk.raw.efi"]) writeFileSync(join(dir, f), "x");
  if (note !== null) writeFileSync(join(dir, "owner"), `${note}    \n`);
  utimesSync(dir, OLD, OLD);
  return dir;
}
const until = async (what: string, f: () => unknown) => { for (let n = 0; n < 200; n++) { if (f()) return; await new Promise((r) => setTimeout(r, 50)); } assert.fail(`never: ${what}`); };
const gone = (p: ChildProcess) => (p.exitCode !== null || p.signalCode ? Promise.resolve() : new Promise((r) => p.once("close", r)));

test("a copy whose process is gone is deleted; one in use stays; one nobody can tell about stays and is told", async () => {
  const work = temp();
  const dead = copy(work, "dead00", GONE), mine = copy(work, "mine00", me()), named = copy(work, "named0", GONE);
  const silent = copy(work, "nonote", null), torn = copy(work, "torn00", "123"), half = copy(work, "half00", "999999 Thu Jan"), empty = copy(work, "empty0", "");
  // A helper that still runs names a file of the copy, however the folder before it is spelled.
  const helper = spawn("/bin/sh", ["-c", "sleep 20; :", "x", "relative/job-named0/disk.raw"], { stdio: "ignore" });
  try {
    await until("the helper", () => copies(work).find((c) => c.name === "job-named0")?.held === "used");
    const got = sweepCopies(work);
    assert.equal(existsSync(dead), false);
    for (const dir of [mine, named, silent, torn, half, empty]) assert.deepEqual(readdirSync(dir).includes("disk.raw"), true, dir);
    assert.deepEqual(got.unclear.sort(), ["job-empty0", "job-half00", "job-nonote", "job-torn00"]);
    assert.deepEqual([got.stuck, got.left], [[], true]);
  } finally { helper.kill("SIGKILL"); }
  await gone(helper);
  await until("deleted once the helper is gone", () => { sweepCopies(work); return !existsSync(named); });
  assert.equal(existsSync(mine), true);
});

test("a copy without a note that was just made counts as in use, and nothing else in the folder is touched", () => {
  const work = temp(), elsewhere = temp();
  const young = copy(work, "young0", null); utimesSync(young, new Date(), new Date());
  assert.deepEqual(copies(work).map((c) => c.held), ["young"]);
  // A link and names the script never gives are not copies, whatever their notes say.
  const target = copy(elsewhere, "target", GONE); symlinkSync(target, join(work, "job-link00"));
  for (const name of ["job-abc", "job-abcdefg", "job-abc.ef", "desktop.backup"]) { mkdirSync(join(work, name)); writeFileSync(join(work, name, "owner"), GONE); }
  writeFileSync(join(work, "job-file00"), GONE);
  const before = readdirSync(work).sort();
  assert.deepEqual(sweepCopies(work), { left: true, stuck: [], unclear: [], more: [] });
  assert.deepEqual(readdirSync(work).sort(), before);
  assert.equal(existsSync(join(target, "disk.raw")), true);
  assert.deepEqual(sweepCopies(join(work, "not there")), { left: false, stuck: [], unclear: [], more: [] });
});

test("a process that has the note open keeps the copy, whatever the note says and without naming the disk", async () => {
  // So is it right after the script started its helper, and if the clock of the Mac was moved to another zone while the script runs.
  const work = temp(), dir = copy(work, "handed", GONE), zone = copy(work, "zone00", null);
  const holds = (path: string) => spawn("/bin/sh", ["-c", 'exec 9< owner; cd /; echo >&3; exec sleep 30'], { cwd: path, stdio: ["ignore", "ignore", "ignore", "pipe"] });
  writeFileSync(join(zone, "owner"), ""); const child = holds(dir), maker = holds(zone);
  const ready = Promise.all([child, maker].map((p) => once(p.stdio[3]!, "data")));
  try {
    const at = execFileSync("/bin/ps", ["-o", "lstart=", "-p", String(maker.pid)], { env: { LC_ALL: "C", TZ: "Pacific/Kiritimati" }, encoding: "utf8" });
    await ready;                                             // they work elsewhere, only the note is open
    writeFileSync(join(zone, "owner"), `${maker.pid} ${at}`);
    assert.equal(opened([join(dir, "owner")]), true);
    assert.deepEqual(sweepCopies(work), { left: true, stuck: [], unclear: [], more: [] });
    for (const d of [dir, zone]) assert.equal(existsSync(join(d, "disk.raw")), true);
    // If the system does not say, it stays, too.
    assert.deepEqual(sweepCopies(work, () => null).unclear.sort(), ["job-handed", "job-zone00"]);
    assert.equal(opened([join(dir, "disk.raw"), join(work, "not there")]), null);
  } finally { child.kill("SIGKILL"); maker.kill("SIGKILL"); await Promise.all([gone(child), gone(maker)]); }
  assert.equal(opened([join(dir, "owner")]), false);
  assert.deepEqual(sweepCopies(work), { left: false, stuck: [], unclear: [], more: [] });
  assert.deepEqual(readdirSync(work), []);
});

test("a note that is no note is not believed: a link, a pipe, a date that does not exist, too long", () => {
  const work = temp(), stale = join(temp(), "stale"); writeFileSync(stale, GONE);
  const at = (name: string) => join(copy(work, name, null), "owner");
  symlinkSync(stale, at("link00")); execFileSync("/usr/bin/mkfifo", [at("pipe00")]); mkdirSync(at("dir000"));
  writeFileSync(at("date00"), "999999 Foo Bar 99 99:99:99 2026"); writeFileSync(at("feb000"), "999999 Sat Feb 31 12:00:09 2026"); writeFileSync(at("secs00"), "999999 Thu Jan  1 12:00:69 2026"); writeFileSync(at("wday00"), "999999 Mon Jan  1 12:00:09 2026"); writeFileSync(at("long00"), `${GONE}${" ".repeat(300)}`);
  for (const f of readdirSync(work)) utimesSync(join(work, f), OLD, OLD);
  const all = readdirSync(work).sort();
  assert.deepEqual(sweepCopies(work), { left: false, stuck: [], unclear: all, more: [] });
  assert.deepEqual(readdirSync(work).sort(), all);
});

test("a copy with anything in it that the script does not put there stays: nobody looks into it", () => {
  const work = temp(), all = ["folder", "extra0", "linked"].map((n) => copy(work, n, GONE));
  mkdirSync(join(all[0], "more")); writeFileSync(join(all[1], "letter.txt"), "x"); rmSync(join(all[2], "disk.raw")); symlinkSync(join(all[1], "letter.txt"), join(all[2], "disk.raw"));
  assert.deepEqual(sweepCopies(work), { left: false, stuck: [], unclear: [], more: ["job-extra0", "job-folder", "job-linked"] });
  for (const d of all) assert.equal(existsSync(join(d, "disk.raw.efi")), true);
  // Another folder that takes the place of one while it is looked at.
  const other = temp(), dir = copy(other, "taken0", GONE), away = join(other, "away");
  assert.deepEqual(sweepCopies(other, (paths) => { assert.equal(paths[0], dir); renameSync(dir, away); copy(other, "taken0", GONE); return false; }).unclear, ["job-taken0"]);
  assert.equal(existsSync(join(dir, "disk.raw")) && existsSync(join(away, "disk.raw")), true);
});

test("each copy is judged right before it is deleted, not while an earlier one is", () => {
  const work = temp(), first = copy(work, "aaaaaa", GONE), later = copy(work, "bbbbbb", GONE), away = join(work, "away");
  const swap = () => { if (!existsSync(away)) { renameSync(later, away); copy(work, "bbbbbb", null); } return false; };
  assert.deepEqual(sweepCopies(work, swap), { left: false, stuck: [], unclear: ["job-bbbbbb"], more: [] });
  assert.deepEqual([first, later, away].map((d) => existsSync(join(d, "disk.raw"))), [false, true, true]);
});

test("a file that takes the place of another while the system is asked is not deleted", () => {
  for (const f of ["disk.raw", "disk.raw.efi", "owner"]) {
    const work = temp(), dir = copy(work, "backup", GONE), back = join(temp(), "back"); writeFileSync(back, f === "owner" ? GONE : "mine");
    assert.deepEqual(sweepCopies(work, () => { renameSync(back, join(dir, f)); return false; }).unclear, ["job-backup"], f);
    assert.deepEqual(readdirSync(dir).sort(), ["disk.raw", "disk.raw.efi", "owner"]);
  }
});

test("a program that works in the folder keeps it", async () => {
  const work = temp(), dir = copy(work, "inside", GONE), p = spawn("/bin/sleep", ["30"], { cwd: dir, stdio: "ignore" });
  try { await until("it started", () => opened([dir])); assert.equal(sweepCopies(work).left, true); assert.equal(existsSync(join(dir, "disk.raw")), true); }
  finally { p.kill("SIGKILL"); await gone(p); }
});

test("what cannot be read is told, too", () => {
  const work = temp(), dir = copy(work, "shut00", GONE), none = { swept: { stuck: [], unclear: ["job-shut00"] }, busy: false }; chmodSync(dir, 0);
  try {
    const { unclear, stuck } = sweepCopies(work); assert.deepEqual([unclear, stuck], [["job-shut00"], []]);
    assert.deepEqual(spaceUsed(work, join(work, "none"), [], none).map((r) => r.id), ["copy:job-shut00"]);
  } finally { chmodSync(dir, 0o700); }
  chmodSync(work, 0o500);                                    // nothing can be taken out of it: then the copy stays whole, and is told
  try {
    const swept = sweepCopies(work); assert.deepEqual(swept, { left: false, stuck: ["job-shut00"], unclear: [], more: [] });
    assert.equal(existsSync(join(dir, "owner")) && existsSync(join(dir, "disk.raw")), true);
    // What is seen now counts more than what was found then.
    const note = readFileSync(join(dir, "owner")); writeFileSync(join(dir, "owner"), me());
    assert.deepEqual(spaceUsed(work, join(work, "none"), [], { swept, busy: false }).map((r) => r.id), ["copies"]); writeFileSync(join(dir, "owner"), note);
    rmSync(join(dir, "owner")); utimesSync(dir, new Date(), new Date());      // also if it looks new
    assert.match(spaceUsed(work, join(work, "none"), [], { swept, busy: false })[0].about, /could not delete it/);
  } finally { chmodSync(work, 0o700); }
  chmodSync(work, 0);
  try {
    assert.deepEqual(sweepCopies(work), { left: false, stuck: [], unclear: [], more: [] });
    assert.deepEqual(spaceUsed(work, join(work, "none"), [], none).map((r) => r.id), ["unread"]);
  } finally { chmodSync(work, 0o700); }
});

test("a copy that cannot be deleted is told, keeps its note, and goes at the next start. Nobody looks again and again for it", () => {
  const work = temp(), dir = copy(work, "locked", GONE);
  execFileSync("/usr/bin/chflags", ["uchg", join(dir, "disk.raw")]);
  try {
    assert.deepEqual(sweepCopies(work), { left: false, stuck: ["job-locked"], unclear: [], more: [] });
    assert.equal(readFileSync(join(dir, "owner"), "utf8").startsWith(GONE), true);
  } finally { execFileSync("/usr/bin/chflags", ["nouchg", join(dir, "disk.raw")]); }
  assert.deepEqual(sweepCopies(work), { left: false, stuck: [], unclear: [], more: [] });
  assert.equal(existsSync(dir), false);
});

test("the real script notes whose its copy is: kept while it or its helper runs, deleted after both were killed", async () => {
  const bin = temp(), work = temp(), pid = join(work, "pid");
  for (const f of ["base.raw", "base.raw.efi"]) writeFileSync(join(work, f), "one"); writeFileSync(join(work, "version"), "1");
  writeFileSync(join(bin, "hangardive-vm"), `#!/bin/sh\necho $$ > "${pid}.new"; mv "${pid}.new" "${pid}"\nsleep 30; :\n`, { mode: 0o755 });
  const script = spawn("scripts/run-vm.sh", ["30"], { cwd: resolve(import.meta.dirname, ".."), env: { ...process.env, HD_BIN: bin, HD_WORK: work }, stdio: "ignore", detached: true });
  const names = () => readdirSync(work).filter((f) => f.startsWith("job-"));
  try {
    await until("the helper", () => existsSync(pid));
    const dir = join(work, names()[0]);
    assert.match(readFileSync(join(dir, "owner"), "utf8"), new RegExp(`^${script.pid} \\S`));
    assert.deepEqual(copies(work).map((c) => c.held), ["used"]);
    script.kill("SIGKILL"); await gone(script);
    // The script is gone, its helper is not: it names the disk, and has the note open from the script.
    assert.equal(opened([join(dir, "owner")]), true);
    assert.deepEqual(sweepCopies(work), { left: true, stuck: [], unclear: [], more: [] });
    assert.equal(existsSync(join(dir, "disk.raw")), true);
    process.kill(-script.pid!, "SIGKILL");
    await until("deleted", () => { sweepCopies(work); return !names().length; });
  } finally { try { process.kill(-script.pid!, "SIGKILL"); } catch { /* all gone */ } }
});

test("what takes space: each thing apart, with what can be removed, and a shared part counted where it lies", () => {
  const work = temp(), machines = temp(), big = Buffer.alloc(1 << 20, 1);
  const put = (...path: string[]) => { mkdirSync(join(path[0], ...path.slice(1, -1)), { recursive: true }); writeFileSync(join(...path), big); };
  put(work, "base.raw"); put(work, "dl", "debian.tar.xz"); put(work, "desktop.raw"); put(work, "tmp-desktop.abc123", "disk.raw"); put(work, "console.log");
  put(machines, "m1", "state-a", "disk.raw"); put(machines, "m1", "install.iso"); put(machines, "m1", "restore", "1767225600000", "disk.raw");
  put(machines, "m2", "state-b", "disk.raw"); put(machines, "gone", "state-c", "disk.raw");
  put(machines, ".jobs", "x", "disk.raw"); put(machines, ".new-y", "state-d", "disk.raw");
  const used = copy(work, "used00", me()); put(used, "more"); put(copy(work, "nonote", null), "disk.raw"); put(copy(work, "stuck0", GONE), "disk.raw"); put(copy(work, "later0", GONE), "disk.raw"); put(copy(work, "doubt0", GONE), "disk.raw"); put(copy(work, "more00", GONE), "letter");
  // A link counts itself, not what it leads to.
  const outside = temp(); put(outside, "big"); symlinkSync(outside, join(machines, "m2", "link"));

  const named = [{ id: "m1", name: "One", used: "" }, { id: "m2", name: "Two", used: "" }], swept = { stuck: ["job-stuck0"], unclear: ["job-doubt0"] };
  const rows = spaceUsed(work, machines, named, { swept, busy: false });
  const by = Object.fromEntries(rows.map((r) => [r.id, r])), mb = (id: string) => Math.round(by[id].bytes / (1 << 20));
  assert.deepEqual(rows.map((r) => r.id), ["browser", "copies", "copy:job-doubt0", "copy:job-later0", "copy:job-more00", "copy:job-nonote", "copy:job-stuck0", "desktop", "building", "machine:m1", "points:m1", "machine:m2", "other:gone"]);
  assert.deepEqual(rows.map((r) => mb(r.id)), [2, 3, 1, 1, 1, 1, 1, 1, 1, 2, 1, 1, 1]);
  assert.match(by.browser.about, /Keep it/);
  assert.match(by["copy:job-nonote"].about, /cannot tell.*restart your Mac/);
  assert.match(by["copy:job-stuck0"].about, /could not delete it/);
  assert.match(by["copy:job-later0"].about, /next start.*if nothing uses it/);
  assert.match(by["copy:job-doubt0"].about, /cannot tell/);     // a process had it open, or the system did not say
  assert.match(by["copy:job-more00"].about, /Look at that before/); assert.doesNotMatch(by["copy:job-more00"].about, /restart/);
  assert.match(by.desktop.about, /Safe to delete/);
  assert.match(by["points:m1"].about, /delete/); assert.match(by["points:m1"].title, /One/);
  // Only what may be deleted by hand, or looked at, can be shown in the Finder. Nothing in use and nothing needed.
  assert.deepEqual(rows.filter((r) => r.path).map((r) => r.id), ["copy:job-doubt0", "copy:job-more00", "copy:job-nonote", "copy:job-stuck0", "desktop", "points:m1"]);
  assert.equal(by.desktop.path, join(work, "desktop.raw")); assert.equal(by["points:m1"].path, join(machines, "m1", "restore"));
  // While a machine runs its restore points are its way back, and while a desktop is built or copied it is needed: neither is offered then.
  const shown = (o: { used?: string; busy?: boolean }) => spaceUsed(work, machines, [{ ...named[0], used: o.used ?? "" }], { swept, busy: !!o.busy }).filter((r) => r.path && !r.id.startsWith("copy:"));
  assert.deepEqual([shown({}), shown({ used: "job" }), shown({ used: "setup" }), shown({ busy: true })].map((x) => x.map((r) => r.id)), [["desktop", "points:m1"], ["desktop"], ["desktop"], ["points:m1"]]);
  assert.deepEqual(spaceUsed(work, machines, [{ ...named[0], used: "job" }], { swept, busy: true }).filter((r) => /^(desktop|points)/.test(r.id) && /delete it|can delete/i.test(r.about)), []);
  // Somebody's own files among the restore points: nobody says they can go. Without its disk the ready desktop is gone.
  put(machines, "m1", "restore", "my backup", "disk.raw"); rmSync(join(work, "desktop.raw")); put(work, "desktop.raw.efi");
  const mixed = spaceUsed(work, machines, named, { swept, busy: false });
  for (const own of [[".backup"], ["1767225600001"], ["20261231", "disk.raw"], ["1767225600001", "disk.raw", "letter"]]) {      // hidden, without a disk, another number, a folder for a disk
    const all = temp(), dir = join(all, "m1", "restore"); put(dir, "1767225600000", "disk.raw"); if (own.length > 1) put(dir, ...own); else mkdirSync(join(dir, own[0]));
    assert.match(spaceUsed(work, all, [named[0]], { swept, busy: false }).find((r) => r.id === "points:m1")!.about, /something else/);
  }
  assert.match(mixed.find((r) => r.id === "points:m1")!.about, /something else.*Look at it/); assert.equal(mixed.some((r) => r.id === "desktop"), false);
  // What the Finder leaves in a folder is not a copy for a job.
  const finder = temp(); put(finder, ".DS_Store");
  assert.deepEqual(spaceUsed(temp(), finder, [], { swept: { stuck: [], unclear: [] }, busy: false }), []);
  assert.deepEqual(spaceUsed(temp(), join(temp(), "none"), [], { swept: { stuck: [], unclear: [] }, busy: false }), []);
  assert.equal(taken(join(work, "not there")), 0);
});

test("a machine that is ended twice leaves no copy, also if it does not listen", async () => {
  const bin = temp(), work = temp();
  for (const f of ["base.raw", "base.raw.efi", "version"]) writeFileSync(join(work, f), "x");
  // Plays the machine: goes on until it is killed by force.
  writeFileSync(join(bin, "hangardive-vm"), "#!/bin/sh\ntrap '' TERM\necho $$ > \"$4/up\"\nwhile :; do sleep 0.2; done\n"); chmodSync(join(bin, "hangardive-vm"), 0o755);
  const p = spawn("scripts/run-vm.sh", ["0", "--channel"], { env: { ...process.env, HD_BIN: bin, HD_WORK: work }, stdio: "ignore" });
  await until("the machine", () => existsSync(join(work, "up")) && readFileSync(join(work, "up"), "utf8").trim());
  const machine = Number(readFileSync(join(work, "up"), "utf8"));
  // The app ends it at a Stop and again when the job is over, each time with a signal five seconds later.
  p.kill("SIGTERM"); await new Promise((r) => setTimeout(r, 500)); p.kill("SIGTERM");
  await until("the script ended", () => p.exitCode !== null || p.signalCode);
  assert.throws(() => process.kill(machine, 0), { code: "ESRCH" }, "the machine still runs");
  assert.deepEqual(readdirSync(work).filter((n) => n.startsWith("job-")), []);
});
