// The store of machines, with the stand-in instead of a virtual machine. Small files in a temporary folder.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { after } from "node:test";
import { buildDesktop, buildImage, desktopLog, desktopState, finishImage, imageBuilt, imageDue, imageState, installed, left, loaded, renewImage, setupLog, sweepBuilds, type Progress } from "../src/platform/image-mac.ts";
import { startMachine as startReal, sweepHelpers } from "../src/platform/machine-mac.ts";
import type { Machine } from "../src/core/machine.ts";
import { later, Machines } from "../src/platform/machines.ts";
import { alive, inUse } from "../src/platform/owner.ts";
import { startVm } from "../src/platform/vm-mac.ts";
import { machines, startMachine, type Fake } from "./fake-machine.ts";
import { test } from "./part.ts";

const start = (o: Parameters<typeof startMachine>[1]) => startMachine(null, o);
const last = () => machines.at(-1)!;
/** A disk with an old-fashioned partition table, which says nothing about the processor. */
const plain = (mark: string) => { const b = Buffer.alloc(4096); b.write(mark); b.writeUInt16LE(0xaa55, 510); return b; };
const made: string[] = [], temp = (prefix: string) => { const dir = mkdtempSync(join(tmpdir(), prefix)); made.push(dir); return dir; };
after(() => { for (const dir of made) rmSync(dir, { recursive: true, force: true }); });
function setup(o: ConstructorParameters<typeof Machines>[1] extends infer O ? Partial<O> : never = {}) {
  const data = temp("m-"), folder = join(data, "machines"), trash = join(data, "trash"), files = temp("f-");
  mkdirSync(trash);
  const make = () => new Machines(folder, { trash: async (p) => renameSync(p, join(trash, p.split("/").pop()!)), ...o });
  const image = join(files, "linux.raw"); writeFileSync(image, plain("one"));
  return { data, folder, trash, files, image, make, store: make() };
}
/** A file of the machine's current state. */
const current = (folder: string, id: string, file = "disk.raw") => join(folder, id, JSON.parse(readFileSync(join(folder, id, "machine.json"), "utf8")).state ?? "", file);
/** The disk of a restore point. */
const pointDisk = (folder: string, id: string, at: number) => { const p = join(folder, id, "restore", String(at)); return existsSync(p) ? join(p, "disk.raw") : `${p}.raw`; };
const disk = (folder: string, id: string) => readFileSync(current(folder, id)).toString("latin1").replace(/\0/g, "").replace(/U.$/, "");
const has = (folder: string, id: string, text: string) => readFileSync(current(folder, id)).includes(text);
/** A disk with a file beside it, as with UEFI. Both get the same text added, so that a mixed pair shows. */
function withEfi(o?: Parameters<typeof setup>[0]) { const x = setup(o); writeFileSync(`${x.image}.efi`, "efi:"); return x; }
/** An action in a process of its own, see crash.ts: how it ended, and how many changes to files it made. */
function apart(folder: string, how: "crash" | "full", n: number, action: string, id: string, arg = "") {
  const r = spawnSync(process.execPath, [new URL("./crash.ts", import.meta.url).pathname, folder, how, String(n), action, id, arg], { encoding: "utf8" });
  return { status: r.status, steps: Number(r.stdout) || 0, error: r.stderr };
}
const text = (path: string, from: number) => readFileSync(path).subarray(from).toString("latin1");
/** Disk and the file beside it are from the same moment. */
const whole = (path: string, when: string) => { const a = text(path, 4096); assert.equal(text(`${path}.efi`, 4), a, `disk and EFI are mixed ${when}`); return a; };
/** Nothing is mixed, half made or left in use. */
function sound(store: Machines, folder: string, id: string, when: string) {
  const m = store.get(id);
  assert.equal(m.used, "", `still in use ${when}`);
  whole(current(folder, id), when);
  assert.ok(m.points.length <= 4, `${m.points.length} restore points ${when}`);     // one too many until the next session: tidying up removes none
  for (const p of m.points) whole(pointDisk(folder, id, p), `in a restore point ${when}`);
  // A step cut short right at the switch can leave a second state folder. It is not used, stays, and is shown.
  const unused = readdirSync(join(folder, id)).filter((f) => f.startsWith("state-") && join(folder, id, f) !== dirname(current(folder, id)));
  assert.ok(unused.length <= 1, `${unused.length} unused states ${when}`);
  if (unused.length) { whole(join(folder, id, unused[0], "disk.raw"), `in the unused state ${when}`); assert.deepEqual(store.spare().map((s) => s.path), [join(folder, id, unused[0])], `not shown ${when}`); }
  assert.deepEqual(readdirSync(join(folder, id)).filter((f) => f.startsWith(".") || f.endsWith(".part") || f === "lock"), [], `leftovers ${when}`);
  assert.deepEqual(readdirSync(join(folder, id, "restore")).filter((f) => !/^\d+$/.test(f)), [], `half a restore point ${when}`);
}
/** One job that types into its machine and ends it. */
async function job(store: Machines, id: string, text: string) {
  const m = (await store.lease(id)).start(start);
  await m.input([{ t: "text", text }]); m.end(); return m.gone;
}
/** "Set up": the person types something and shuts the system down, or not. */
async function setUp(store: Machines, id: string, text: string, why = "shutdown") {
  const { machine, done } = await store.setUp(id, false, start);
  await machine.input([{ t: "text", text }]); last().finish(why); return done;
}

test("a new machine copies the chosen file, never changes it, and starts with safe settings", async () => {
  const { folder, image, store } = setup();
  chmodSync(image, 0o400); const before = statSync(image).mtimeMs;
  const m = await store.create("  Work  ", { image });
  assert.deepEqual([m.name, m.kind, m.os, m.after, m.network, m.folders, m.ready, m.installing], ["Work", "own", "linux", "reset", "off", [], false, false]);
  assert.deepEqual([m.memoryMb, m.width, m.height, m.points], [4096, 1280, 800, []]);
  assert.equal(statSync(current(folder, m.id)).mode & 0o777, 0o600);
  assert.equal(statSync(image).mtimeMs, before); assert.equal(statSync(image).mode & 0o777, 0o400);
  assert.equal(store.named("work")!.id, m.id);
  for (const name of ["work", "Browser", " ", "x".repeat(61)]) await assert.rejects(store.create(name, { image }), /name/);
  assert.equal(store.freeName("Work"), "Work 2");
  assert.deepEqual(readdirSync(folder), [m.id]);
});

test("the ready desktop is listed first", async () => {
  const { image, store } = setup();
  await store.create("Alpha", { image }); await store.create("Linux desktop", { ready: image });
  assert.deepEqual(store.list().map((m) => [m.name, m.ready]), [["Linux desktop", true], ["Alpha", false]]);
});

test("files that cannot work are refused with a clear sentence, and nothing is left", async () => {
  const { folder, files, store } = setup({ qemu: null });
  const file = (name: string, b: Buffer) => { const p = join(files, name); writeFileSync(p, b); return p; };
  /** A disk with a partition table of today and one partition. */
  const gpt = (type: string, inside = "") => {
    const b = Buffer.alloc(64 * 512), guid = Buffer.from(type.replaceAll("-", ""), "hex");
    b.write("EFI PART", 512); b.writeBigUInt64LE(2n, 512 + 72); b.writeUInt32LE(4, 512 + 80); b.writeUInt32LE(128, 512 + 84);
    for (const [from, to] of [[0, 4], [4, 6], [6, 8]]) guid.subarray(from, to).reverse();
    guid.copy(b, 1024); b.writeBigUInt64LE(8n, 1024 + 32); b.writeBigUInt64LE(63n, 1024 + 40); b.write(inside, 8 * 512 + 100);
    return b;
  };
  const esp = "c12a7328-f81f-11d2-ba4b-00a0c93ec93b";
  await assert.rejects(store.create("a", { image: file("x86.raw", gpt(esp, "BOOTX64 EFI")) }), /Intel processors/);
  await assert.rejects(store.create("a", { image: file("root.raw", gpt("4f68bce3-e8cd-4db1-96e7-fbcaf984b709")) }), /Intel processors/);
  await assert.rejects(store.create("a", { image: file("text.raw", Buffer.from("hello")) }), /not a disk image/);
  await assert.rejects(store.create("a", { image: file("packed.raw.xz", Buffer.from("fd377a585a0000", "hex")) }), /compressed \(\.xz\)/);
  await assert.rejects(store.create("a", { image: file("v.vmdk", Buffer.from("KDMV")) }), /not supported/);
  const cd = Buffer.alloc(40000); cd.write("CD001", 32769);
  await assert.rejects(store.create("a", { image: file("cd.iso", cd) }), /installation ISO/);
  await assert.rejects(store.create("a", { iso: file("no.iso", plain("x")) }), /not an installation ISO/);
  const qcow = Buffer.alloc(200); qcow.write("QFI\xfb", "latin1"); qcow.writeUInt32BE(3, 4);
  await assert.rejects(store.create("a", { image: file("a.qcow2", qcow) }), /brew install qemu/);
  qcow.writeBigUInt64BE(104n, 8);
  await assert.rejects(store.create("a", { image: file("b.qcow2", qcow) }), /depends on another file/);
  qcow.writeBigUInt64BE(0n, 8); qcow.writeBigUInt64BE(4n, 72);
  await assert.rejects(store.create("a", { image: file("c.qcow2", qcow) }), /depends on another file/);
  await assert.rejects(store.create("a", { image: join(files, "nothing") }), /not there/);
  await assert.rejects(store.create("a", { image: "relative.raw" }), /not there/);
  assert.deepEqual(readdirSync(folder), []);
  for (const [name, b] of [["arm.raw", gpt(esp, "BOOTAA64EFI")], ["both.raw", gpt(esp, "BOOTX64 EFI BOOTAA64EFI")], ["root-arm.raw", gpt("b921b045-1df0-41c3-af44-4c6f280d3fae")], ["unknown.raw", gpt("0fc63daf-8483-4772-8e79-3d69d8477de4")]] as const) await store.create(name, { image: file(name, b) });
  assert.equal(store.list().length, 4);
});

test("a qcow2 image is converted with qemu-img", async () => {
  const { folder, files } = setup();
  // A stand-in for qemu-img: it writes a disk with a partition table where it is told to.
  const qemu = join(files, "qemu-img"); writeFileSync(qemu, `#!/bin/sh\n[ "$1 $2 $3 $4 $5" = "convert -f qcow2 -O raw" ] && cp "${join(files, "out")}" "$7"\n`, { mode: 0o755 });
  writeFileSync(join(files, "out"), plain("converted"));
  const qcow = join(files, "a.qcow2"); writeFileSync(qcow, Buffer.concat([Buffer.from("514649fb00000003", "hex"), Buffer.alloc(200)]));
  const store = new Machines(join(folder, "..", "q"), { trash: async () => {}, qemu }), m = await store.create("Q", { image: qcow });
  assert.equal(disk(store.folder, m.id), "converted");
});

test("installation ISOs: an empty disk, the ISO attached at Set up until it is taken out, Intel refused", async () => {
  const { folder, files, store } = setup();
  const iso = (arch: string) => {
    const src = join(files, arch); mkdirSync(join(src, "EFI/BOOT"), { recursive: true }); writeFileSync(join(src, `EFI/BOOT/BOOT${arch}.EFI`), "x");
    execFileSync("/usr/bin/hdiutil", ["makehybrid", "-quiet", "-iso", "-joliet", "-o", join(files, `${arch}.iso`), src]); return join(files, `${arch}.iso`);
  };
  await assert.rejects(store.create("Intel", { iso: iso("X64") }), /Intel processors/);
  const m = await store.create("Fresh", { iso: iso("AA64") });
  assert.equal(m.installing, true); assert.equal(statSync(current(folder, m.id)).size, 64e9); assert.ok(statSync(current(folder, m.id)).blocks < 100);
  await assert.rejects(store.lease(m.id), /installation disk/);
  const { machine, done } = await store.setUp(m.id, false, start);
  assert.equal(last().o.cdrom, join(folder, m.id, "install.iso")); assert.throws(() => store.eject(m.id), /Shut the machine down/);
  assert.equal(store.get(m.id).blank, true);
  await machine.input([{ t: "text", text: "a system" }]);
  last().finish("shutdown"); await done;
  assert.equal(store.get(m.id).blank, true);                 // until the person says that it is installed
  store.eject(m.id); assert.deepEqual([store.get(m.id).installing, store.get(m.id).blank], [false, false]);
  const again = await store.setUp(m.id, false, start); assert.equal(last().o.cdrom, undefined); last().finish("shutdown"); await again.done;
});

test("reset: every job works in a clone, several at once, and nothing stays", async () => {
  const { folder, image, store } = setup();
  const m = await store.create("Work", { image });
  const one = (await store.lease(m.id)).start(start), a = last(), two = (await store.lease(m.id)).start(start), b = last();
  assert.notEqual(a.o.disk, b.o.disk); assert.ok(a.o.disk.startsWith(join(folder, ".jobs/")));
  assert.deepEqual([a.o.cpus, a.o.memoryMb, a.o.width, a.o.height, a.o.net, a.o.folders, a.o.interactive, a.o.show], [Math.min(2, a.o.cpus), 4096, 1280, 800, false, [], undefined, undefined]);
  assert.equal(store.get(m.id).used, "job"); assert.throws(() => store.update(m.id, { cpus: 1 }), /in use/); await assert.rejects(store.remove(m.id), /in use/);
  await one.input([{ t: "text", text: "from the job" }]); assert.ok(readFileSync(a.o.disk).includes("from the job"));
  one.end(); two.end(); await Promise.all([one.gone, two.gone]);
  assert.deepEqual(a.asked, ["end"]);                        // a copy is just switched off
  assert.deepEqual(readdirSync(join(folder, ".jobs")), []); assert.equal(has(folder, m.id, "from the job"), false);
  assert.deepEqual([store.get(m.id).used, store.get(m.id).unclean, store.get(m.id).points], ["", false, []]);
  const unused = await store.lease(m.id); unused.drop(); unused.drop(); assert.deepEqual(readdirSync(join(folder, ".jobs")), []); assert.equal(store.get(m.id).used, "");
});

test("keep: the job works on the original, alone, after a restore point, and is shut down properly", async () => {
  const { folder, image, store } = setup();
  const m = await store.create("Keeps", { image }); store.update(m.id, { after: "keep", network: "all" });
  const held = (await store.lease(m.id)).start(start), fake = last();
  assert.equal(fake.o.disk, current(folder, m.id)); assert.deepEqual(fake.o.net, { mode: "all", only: [] }); assert.equal(store.get(m.id).points.length, 1);
  await assert.rejects(store.lease(m.id), /A job is using/); await assert.rejects(store.setUp(m.id, false, start), /A job is using/);
  await assert.rejects(store.restore(m.id, store.get(m.id).points[0]), /A job is using/); assert.throws(() => store.update(m.id, { after: "reset" }), /in use/);
  await held.input([{ t: "text", text: "kept" }]);
  await held.shutdown(); held.end(); held.end(); await held.gone;          // as a job may do it: asked once
  assert.deepEqual(fake.asked, ["shutdown"]);
  assert.equal(has(folder, m.id, "kept"), true); assert.deepEqual([store.get(m.id).used, store.get(m.id).unclean], ["", false]);
  await job(store, m.id, "again"); assert.equal(store.get(m.id).points.length, 1, "only before the first such job");
  await store.restore(m.id, store.get(m.id).points[0]); assert.equal(has(folder, m.id, "kept"), false);
});

test("keep: a machine that does not shut down is switched off, and that is noted", async () => {
  const { image, store } = setup({ patience: 50 });
  const m = await store.create("deaf", { image }); store.update(m.id, { after: "keep" });
  const held = (await store.lease(m.id)).start(start); await held.input([{ t: "text", text: "x" }]); held.end(); assert.equal(await held.gone, "ended by the app");
  assert.deepEqual(last().asked, ["shutdown", "end"]); assert.equal(store.get(m.id).unclean, true);
});

test("whether a job can have a machine now: a copy always, the original only one at a time, or once its job makes room", async () => {
  const { folder, files, image, store } = setup(), m = await store.create("Work", { image });
  const copy = await store.lease(m.id); assert.equal(store.hinders(m.id), null); copy.drop(); const shared = join(files, "shared"); mkdirSync(shared);
  store.update(m.id, { after: "keep", share: shared }); store.update(m.id, { folder: { path: realpathSync(shared), use: "read" } }); assert.equal(store.hinders(m.id), null); const own = await store.lease(m.id);
  assert.deepEqual(store.hinders(m.id), { busy: true, why: "A job is using this machine." }); await assert.rejects(store.lease(m.id), /A job is using this machine/); assert.equal(store.hinders(m.id, true), null);
  renameSync(shared, `${shared}-gone`); const no = store.hinders(m.id)!; assert.equal(no.busy, false); await assert.rejects(store.lease(m.id), (e: Error) => e.message === no.why); renameSync(`${shared}-gone`, shared);
  own.drop(); assert.equal(store.hinders(m.id), null);
  // A lock left by a crash is no hindrance, and looking leaves even that where it is.
  const lock = join(folder, m.id, "lock"); writeFileSync(lock, JSON.stringify({ what: "setup", owner: "999999 never" })); assert.equal(store.hinders(m.id), null);
  assert.equal(store.shared("work"), null); assert.equal(store.shared("Nothing"), null); assert.ok(existsSync(lock)); (await store.lease(m.id)).drop(); assert.ok(!existsSync(lock));
  store.update(m.id, { others: true }); assert.equal(store.shared(" work "), m.id);
  // Two with one name, as after a damaged one came back: always the one that is found by its name elsewhere, too.
  for (const ready of ["a", "z"]) {
    for (const id of ["a", "z"]) { const dir = join(folder, id); mkdirSync(join(dir, "state-1"), { recursive: true }); writeFileSync(join(dir, "state-1", "disk.raw"), "disk"); writeFileSync(join(dir, "machine.json"), JSON.stringify({ name: "Twin", state: "state-1", ready: id === ready, others: id !== ready })); }
    assert.equal(store.named("Twin")!.id, ready); assert.equal(store.shared("Twin"), null);
  }
});
test("set up: the original in a window, a restore point before each, network only if switched on", async () => {
  const { folder, image, store } = setup();
  const m = await store.create("Work", { image });
  const { done } = await store.setUp(m.id, "internet", start), o = last().o;
  assert.deepEqual([o.disk, o.interactive, o.show, o.net, o.title], [current(folder, m.id), true, true, { mode: "internet", only: [] }, "Work"]);
  assert.equal(store.get(m.id).used, "setup");
  await assert.rejects(store.lease(m.id), /being set up/); await assert.rejects(store.setUp(m.id, false, start), /being set up/); assert.match(store.hinders(m.id)!.why, /being set up/); assert.equal(store.hinders(m.id)!.busy, true);
  last().finish("shutdown"); assert.deepEqual(await done, { clean: true, why: "shutdown", point: store.get(m.id).points[0], told: [] });
  assert.equal(store.get(m.id).used, ""); assert.equal(store.get(m.id).network, "off", "the window's network is not the machine's");
  const stopped = await setUp(store, m.id, "x", "the machine stopped");
  assert.deepEqual([stopped.clean, stopped.why, stopped.point], [false, "the machine stopped", store.get(m.id).points[0]]);
  assert.equal(last().o.net, false); assert.equal(store.get(m.id).unclean, true);
  await assert.rejects(store.setUp(m.id, false, () => { throw new Error("no helper"); }), /no helper/); assert.equal(store.get(m.id).used, "");
});

test("restore points: the last three are kept, going back puts one in place and keeps it", async () => {
  const { folder, image, store } = setup();
  const m = await store.create("Work", { image });
  for (const n of ["1", "2", "3", "4"]) await setUp(store, m.id, `<${n}>`);
  const points = store.get(m.id).points;
  assert.equal(points.length, 3); assert.ok(points[0] > points[1] && points[1] > points[2]);
  assert.equal(readdirSync(join(folder, m.id, "restore")).length, 3);
  writeFileSync(current(folder, m.id, "disk.raw.efi"), "new");
  await store.restore(m.id, points[1]);                     // as it was before the third time
  assert.deepEqual(["<1>", "<2>", "<3>", "<4>"].map((t) => has(folder, m.id, t)), [true, true, false, false]);
  // How it was a moment ago is a point of its own now, and the oldest one made room for it.
  const now = store.get(m.id).points;
  assert.deepEqual(now.slice(1), points.slice(0, 2));
  assert.ok(readFileSync(pointDisk(folder, m.id, now[0])).includes("<4>"));
  await store.restore(m.id, now[0]);
  assert.deepEqual(["<1>", "<2>", "<3>", "<4>"].map((t) => has(folder, m.id, t)), [true, true, true, true]);
  await assert.rejects(store.restore(m.id, 1), /no such restore point/);
});

test("after a crash: copies for jobs and half-made things are removed, a lock that is left says so", async () => {
  const { folder, image, store, make } = withEfi();
  const m = await store.create("Work", { image }), k = await store.create("Keeps", { image }); store.update(k.id, { after: "keep" });
  assert.equal(apart(folder, "crash", 0, "die in job", m.id).status, 9); assert.equal(apart(folder, "crash", 0, "die in job", k.id, "+k").status, 9);
  const half = `.new-${randomUUID()}`;
  mkdirSync(join(folder, half)); mkdirSync(join(folder, k.id, "restore", ".new-5"), { recursive: true });
  const after = make(); after.recover();
  assert.deepEqual(readdirSync(join(folder, ".jobs")), []); assert.equal(existsSync(join(folder, half)), false); assert.equal(existsSync(join(folder, k.id, "restore", ".new-5")), false);
  assert.deepEqual(after.list().map((x) => [x.name, x.used, x.unclean]), [["Keeps", "", true], ["Work", "", false]]);
  assert.equal(after.get(k.id).points.length, 1, "the restore point from before the job is offered");
});

test("no space: a clear sentence, and nothing half-made stays", async () => {
  let free = 1e12;
  const { folder, image, store } = setup({ free: () => free });
  const m = await store.create("Work", { image });
  free = 5e8;
  await assert.rejects(store.create("More", { image }), /Not enough free space to create “More”: 2\.0 GB are needed, 0\.5 GB are free/);
  await assert.rejects(store.lease(m.id), /Not enough free space to make a copy of “Work”/);
  await assert.rejects(store.setUp(m.id, false, start), /Not enough free space to save a restore point/);
  store.update(m.id, { after: "keep" }); await assert.rejects(store.lease(m.id), /restore point/);
  assert.deepEqual([store.get(m.id).used, store.list().length], ["", 1]);
  assert.deepEqual(readdirSync(folder).filter((f) => f !== ".jobs"), [m.id]); assert.deepEqual(readdirSync(join(folder, ".jobs")), []);
  assert.deepEqual(readdirSync(join(folder, m.id, "restore")), []);
  free = 3e9; await job(store, m.id, "fits");
});

test("delete goes to the Trash", async () => {
  const { trash, folder, image, store } = setup();
  const m = await store.create("Work", { image });
  await store.remove(m.id);
  assert.deepEqual(store.list(), []); assert.equal(existsSync(join(folder, m.id)), false); assert.equal(existsSync(current(trash, m.id)), true);
});

test("settings are checked; a shared folder can never hold the app's own files", async () => {
  const { data, files, image, store } = setup();
  const m = await store.create("Work", { image });
  for (const bad of [{ cpus: 0 }, { cpus: 1000 }, { memoryMb: 100 }, { width: 100 }, { height: 1.5 }, { network: "lan" }, { after: "drop" }]) assert.throws(() => store.update(m.id, bad as any));
  for (const path of [data, join(data, "machines"), join(data, "machines", m.id), "/", tmpdir(), "relative", image]) assert.throws(() => store.update(m.id, { share: path }), /folder/i);
  store.update(m.id, { share: files }); const path = realpathSync(files), [shared] = store.update(m.id, { folder: { path, use: "read" } }).folders;
  assert.deepEqual(shared, { path, is: statSync(files).ino, use: "read" }); (await store.lease(m.id)).start(start); assert.deepEqual(last().o.folders, [{ name: "", path, write: false }]); last().end();
  assert.equal(store.hinders(m.id), null); renameSync(files, `${files}-gone`); await assert.rejects(store.lease(m.id), /The folder “.*” is not there/); assert.match(store.hinders(m.id)!.why, /is not there/); assert.equal(store.hinders(m.id)!.busy, false);
  assert.deepEqual(store.update(m.id, { folder: { path, drop: true } }).folders, []);
  assert.equal(store.update(m.id, { name: "Other", id: "x", kind: "browser", ready: true } as any).id, m.id); assert.deepEqual([store.get(m.id).name, store.get(m.id).kind, store.get(m.id).ready], ["Other", "own", false]);
});

test("going back changes everything at once: a crash or a full disk at any step leaves the old state or the new one", async () => {
  for (const before of [0, 3]) for (const how of ["crash", "full"] as const) for (let n = 1; ; n++) {
    const { folder, image, store, make } = withEfi();
    const m = await store.create("Work", { image });
    for (let i = 0; i < before; i++) await setUp(store, m.id, "");       // the points are full already
    assert.equal(apart(folder, "crash", 0, "setup", m.id, "+new").status, 0);
    const r = apart(folder, how, n, "restore", m.id, String(store.get(m.id).points[0])), when = `after "${how}" at step ${n}`;
    assert.notEqual(r.status, 3, `left in use ${when}`);
    const after = make(); after.recover();
    assert.ok(["", "+new"].includes(whole(current(folder, m.id), when)));
    sound(after, folder, m.id, when);
    if (r.steps < n) { assert.ok(n > 8, `only ${n} steps were tried`); assert.equal(whole(current(folder, m.id), "at the end"), ""); assert.equal(after.get(m.id).unclean, false); break; }
  }
});

test("going back also takes away what the point did not have", async () => {
  const { folder, image, store } = setup();
  const m = await store.create("Fresh", { image });
  const { done } = await store.setUp(m.id, false, start);
  writeFileSync(`${last().o.disk}.efi`, "written by the installer"); last().finish("shutdown"); await done;
  await store.restore(m.id, store.get(m.id).points[0]);
  assert.equal(existsSync(current(folder, m.id, "disk.raw.efi")), false);
});

test("a session on the original, cut short at any step: nothing is mixed, whole restore points, nothing stays in use", async () => {
  for (const how of ["crash", "full"] as const) for (const action of ["setup", "keep"]) for (let n = 1; ; n++) {
    const { folder, image, store, make } = withEfi();
    const m = await store.create("Work", { image });
    for (const t of ["+1", "+2", "+3"]) assert.equal(apart(folder, "crash", 0, "setup", m.id, t).status, 0);
    if (action === "keep") store.update(m.id, { after: "keep" });
    const r = apart(folder, how, n, action, m.id, "+4"), when = `after "${how}" at step ${n} of ${action}`;
    assert.notEqual(r.status, 3, `left in use ${when}`);
    assert.equal(apart(folder, "full", 1, "recover", m.id).status, 0, `the next start fails on a full disk ${when}`);
    const after = make(); after.recover();
    sound(after, folder, m.id, when);
    if (r.steps < n) { assert.ok(n > 10, `only ${n} steps were tried`); break; }
  }
});

test("a machine that never ran costs no restore point", async () => {
  const { image, store } = withEfi();
  const m = await store.create("Work", { image });
  for (const t of ["<1>", "<2>", "<3>"]) await setUp(store, m.id, t);
  const points = store.get(m.id).points;
  await assert.rejects(store.setUp(m.id, false, () => { throw new Error("no helper"); }), /no helper/);
  assert.deepEqual(store.get(m.id).points, points);
  const { done } = await store.setUp(m.id, false, start); last().finish("The VM stopped."); assert.equal((await done).point, null);
  assert.deepEqual(store.get(m.id).points, points); assert.equal(store.get(m.id).unclean, false);
  store.update(m.id, { after: "keep" });
  (await store.lease(m.id)).drop(); assert.deepEqual([store.get(m.id).points, store.get(m.id).used], [points, ""]);
  const lease = await store.lease(m.id); assert.throws(() => lease.start(() => { throw new Error("no helper"); }), /no helper/);
  assert.deepEqual([store.get(m.id).points, store.get(m.id).used, store.get(m.id).unclean], [points, "", false]);
});

test("the restore point before jobs that keep cannot go stale, also after a crash in Set up and after going back", async () => {
  const { folder, image, store, make } = withEfi();
  const m = await store.create("Keeps", { image }); store.update(m.id, { after: "keep" });
  assert.equal(apart(folder, "crash", 0, "keep", m.id, "+job").status, 0);
  assert.equal(apart(folder, "crash", 0, "die in setup", m.id, "+setup").status, 9);
  const after = make(); after.recover();
  await job(after, m.id, "+later");
  assert.equal(text(pointDisk(folder, m.id, after.get(m.id).points[0]), 4096), "+job+setup", "the newest point is from before this job");
  const old = after.get(m.id).points.at(-1)!;
  await after.restore(m.id, old);
  await job(after, m.id, "+again");
  assert.equal(text(pointDisk(folder, m.id, after.get(m.id).points[0]), 4096), "", "and again after going back");
  assert.equal(after.get(m.id).points.length, 3);
});

test("restore points that the person deleted: the next job that keeps changes saves one again", async () => {
  const { folder, image, store } = setup();
  const m = await store.create("Keeps", { image }); store.update(m.id, { after: "keep" });
  await job(store, m.id, "a"); assert.equal(store.get(m.id).points.length, 1);
  rmSync(join(folder, m.id, "restore"), { recursive: true });      // as the settings say one may, in the Finder
  await job(store, m.id, "b");
  assert.equal(store.get(m.id).points.length, 1);
  // Only the disk in it: what is left is no way back.
  rmSync(join(folder, m.id, "restore", String(store.get(m.id).points[0]), "disk.raw"));
  await job(store, m.id, "c");
  const [newest] = store.get(m.id).points; assert.equal(existsSync(join(folder, m.id, "restore", String(newest), "disk.raw")), true);
  // What a person put there is neither counted nor removed, also if its name is a number.
  const points = join(folder, m.id, "restore"), own = ["20260101", "20260102", "20261231002517"]; rmSync(points, { recursive: true });
  for (const f of own) { mkdirSync(join(points, f), { recursive: true }); writeFileSync(join(points, f, "letter"), "mine"); }
  await job(store, m.id, "d");
  for (const f of own) assert.equal(readFileSync(join(points, f, "letter"), "utf8"), "mine");
  assert.equal(readdirSync(points).length, 4);
  // Nor does it change how a new one is called: they are still counted, at most three.
  for (const text of ["e", "f", "g", "h"]) await setUp(store, m.id, text);
  assert.equal(readdirSync(points).filter((f) => /^\d{13}$/.test(f)).length, 3); assert.equal(readdirSync(points).length, 6);
});

test("what going back would lose is counted, also jobs that came later", async () => {
  const { image, store } = setup();
  const m = await store.create("Work", { image });
  const { done } = await store.setUp(m.id, false, start); last().finish("shutdown"); const before = (await done).point!;
  assert.deepEqual([store.lost(m.id, before).setups, store.lost(m.id, before).jobs], [1, 0]);
  store.update(m.id, { after: "keep" }); await job(store, m.id, "a"); await job(store, m.id, "b");
  const lost = store.lost(m.id, before);
  assert.deepEqual([lost.setups, lost.jobs], [1, 2]); assert.ok(Date.now() - lost.last < 60000);
  await store.restore(m.id, before);
  assert.deepEqual(store.lost(m.id, before), { setups: 0, jobs: 0, last: 0, unsure: false, blank: false });
  // The point made while going back is ahead: going there loses nothing.
  assert.deepEqual([store.lost(m.id, store.get(m.id).points[0]).jobs, store.lost(m.id, store.get(m.id).points[0]).unsure], [0, false]);
});

test("a lock lasts as long as its process or its helper", async () => {
  const { folder, image, store, make } = setup();
  const m = await store.create("Work", { image }), k = await store.create("Keeps", { image }); store.update(k.id, { after: "keep" });
  const copy = (await store.lease(m.id)).start(start), open = await store.setUp(m.id, false, start);
  const second = make(); second.recover();                  // another look at the same folder while this one is at work
  assert.equal(second.get(m.id).used, "setup"); await assert.rejects(second.lease(m.id), /being set up/);
  assert.equal(readdirSync(join(folder, ".jobs")).length, 1);
  machines.at(-1)!.finish("shutdown"); await open.done; copy.end(); await copy.gone;

  // The app died and its helper still runs: it holds the disk until it is gone.
  assert.equal(apart(folder, "crash", 0, "die in job", k.id, "+").status, 9);
  const helper = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)", "--", current(folder, k.id)], { stdio: "ignore" });
  const gone = new Promise((ok) => helper.on("exit", ok));
  try {
    await new Promise((ok) => setTimeout(ok, 200));
    const after = make(); after.recover();
    assert.equal(after.get(k.id).used, "job"); await assert.rejects(after.lease(k.id), /A job is using/);
  } finally { helper.kill(); await gone; }
  assert.deepEqual([make().get(k.id).used, make().get(k.id).unclean], ["", true]);
});

test("no Set up and no going back while a copy for a job is still being made", async () => {
  const { image, store } = setup();
  const m = await store.create("Work", { image }); await setUp(store, m.id, "x");
  const lease = store.lease(m.id);
  await assert.rejects(store.setUp(m.id, false, start), /just starting/);
  await assert.rejects(store.restore(m.id, store.get(m.id).points[0]), /just starting/);
  (await lease).drop();
  const { done } = await store.setUp(m.id, false, start); last().finish("shutdown"); await done;
});

test("a copy for a job can be stopped while it is made, and nothing of it stays", async () => {
  const { folder, image, store } = setup();
  for (const keep of [false, true]) {
    const m = await store.create(`Work ${keep}`, { image }); if (keep) store.update(m.id, { after: "keep" });
    const stop = new AbortController(), lease = store.lease(m.id, stop.signal); stop.abort(); await assert.rejects(lease);
    assert.deepEqual([store.get(m.id).used, store.get(m.id).points, readdirSync(join(folder, ".jobs"), { withFileTypes: true }).length], ["", [], 0]);
    (await store.lease(m.id)).drop();
  }
});

test("a copy that cannot be deleted does not stay in use, and the job is told what happened", async () => {
  const { folder, image, store, make } = setup({ patience: 50 });
  const m = await store.create("deaf", { image });
  const lease = await store.lease(m.id), held = lease.start(start), dir = dirname(last().o.disk);
  chmodSync(dir, 0o500);
  try { held.end(); await held.gone; } finally { chmodSync(dir, 0o700); }
  assert.deepEqual([store.get(m.id).used, lease.trouble()], ["", "leftover"]);
  make().recover(); assert.deepEqual(readdirSync(join(folder, ".jobs")), []);
  store.update(m.id, { after: "keep" });
  const kept = await store.lease(m.id), on = kept.start(start); await on.input([{ t: "text", text: "x" }]); on.end(); await on.gone;
  assert.equal(kept.trouble(), "unclean");
});

test("a damaged machine file and a disk that takes nothing do not stop anything", async () => {
  const { folder, image, store, make } = setup();
  const m = await store.create("Work", { image }), bad = await store.create("Bad", { image });
  writeFileSync(join(folder, bad.id, "machine.json"), ""); writeFileSync(join(folder, bad.id, "lock"), "job");
  const after = make(); after.recover();
  assert.deepEqual(after.list().map((x) => x.name), ["Work"]);
  await after.create("New", { image });
  // The write that fails at the end of a job, as on a full disk.
  after.update(m.id, { after: "keep" });
  const held = (await after.lease(m.id)).start(start);
  mkdirSync(join(folder, m.id, "machine.json.part"));
  held.end(); await held.gone;
  assert.equal(after.get(m.id).used, "");
});

test("a Set up that never ran costs no good state, and the newest clean one is never pushed out", async () => {
  const { image, store } = withEfi();
  const m = await store.create("Work", { image }), of = (at: number) => text(pointDisk(store.folder, m.id, at), 4096);
  for (const t of ["<1>", "<2>", "<3>"]) await setUp(store, m.id, t);
  await setUp(store, m.id, "<broken>", "the machine stopped");
  const points = store.get(m.id).points;
  await assert.rejects(store.setUp(m.id, false, () => { throw new Error("no helper"); }), /no helper/);
  // The helper wrote its start settings and then did not start.
  for (let n = 0; n < 3; n++) {
    const { done } = await store.setUp(m.id, false, (o) => { const machine = startMachine(null, o); if (!existsSync(`${o.disk}.new`)) writeFileSync(`${o.disk}.new`, "left behind"); (machine as Fake).finish("Not enough memory."); return machine; });
    assert.equal((await done).point, null);
  }
  assert.deepEqual(store.get(m.id).points, points);
  for (const t of ["<4>", "<5>", "<6>", "<7>"]) await setUp(store, m.id, t, "the machine stopped");
  assert.equal(store.get(m.id).points.length, 3);
  assert.ok(store.get(m.id).points.map(of).includes("<1><2><3>"), "the state after the last clean shutdown is still there");
});

test("a shared folder stays the very one that was chosen, and never holds the app", async () => {
  const { data, files, image } = setup();
  const app = join(files, "app"), out = join(files, "out"); mkdirSync(join(app, "bin"), { recursive: true }); mkdirSync(out);
  const store = new Machines(join(data, "machines"), { trash: async () => {}, own: [app] });
  const m = await store.create("Work", { image });
  const refused = (path: string) => assert.throws(() => store.update(m.id, { share: path }), /own files|Choose a folder/, path);
  for (const path of [app, join(app, "bin"), files]) refused(path);
  // Other spellings of the same folders.
  for (const path of [`/System/Volumes/Data${realpathSync(data)}`, realpathSync(app).replace(/app$/, "APP")]) if (existsSync(path)) refused(path);
  store.update(m.id, { share: out }); const path = realpathSync(out);
  assert.equal(store.update(m.id, { folder: { path, use: "both" } }).folders[0]!.use, "both");
  renameSync(out, `${out}-old`); symlinkSync(data, out);
  await assert.rejects(store.lease(m.id), /own files/);
  rmSync(out); mkdirSync(out);
  await assert.rejects(store.lease(m.id), /not the one you chose/);
  assert.throws(() => store.update(m.id, { folder: { path, use: "read" } }), /not the one you chose/);
  // Also right before the start, after the copy was made.
  store.update(m.id, { folder: { path, drop: true } }); store.update(m.id, { share: `${out}-old` }); store.update(m.id, { folder: { path: `${path}-old`, use: "both" } });
  const lease = await store.lease(m.id);
  renameSync(`${out}-old`, `${out}-moved`); symlinkSync(app, `${out}-old`);
  assert.throws(() => lease.start(start), /own files/); assert.equal(store.get(m.id).used, "");
});

test("the network: four choices, a list that stays, and files from earlier versions", async () => {
  const { folder, image, store } = setup(), m = await store.create("Work", { image }), file = join(folder, m.id, "machine.json"), reach = async () => { const l = await store.lease(m.id); const held = l.start(start), { net } = last().o; held.end(); await held.gone; return net; };
  store.update(m.id, { targets: ["DB.example.com:1433", { to: "erp.example", ports: "", inside: true }, "10.1.2.3/16", "10.1.0.0/16"] as any });
  const only = [{ to: "db.example.com", ports: "1433", inside: false }, { to: "erp.example", ports: "", inside: true }, { to: "10.1.0.0/16", ports: "", inside: false }];
  assert.deepEqual(store.get(m.id).targets, only); assert.equal(await reach(), false, "a list alone switches nothing on");
  for (const network of ["only", "internet", "all"] as const) { store.update(m.id, { network }); assert.deepEqual(await reach(), { mode: network, only }); }
  for (const bad of [{ network: "web" }, { targets: "x" }, { targets: ["*"] }, { targets: ["a.example", "10.1.2.3/99"] }, { targets: Array(201).fill("a.example") }]) assert.throws(() => store.update(m.id, bad as any));
  assert.deepEqual(store.get(m.id).targets, only); await assert.rejects(store.setUp(m.id, "web" as any, start), /no such choice/); assert.equal(store.get(m.id).used, "");
  const put = (x: object) => writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), ...x }));
  put({ network: "web", targets: undefined }); assert.deepEqual([store.get(m.id).network, store.get(m.id).targets], ["all", []]);      // the internet and the internal network, as before
  put({ network: "off" }); assert.equal(await reach(), false);
  put({ network: "only", targets: [{ to: "a.example", ports: "80,x", inside: false }, { to: "*", ports: "" }, { to: "b.example", ports: "80", inside: 1 }] }); assert.deepEqual(await reach(), { mode: "only", only: [{ to: "b.example", ports: "80", inside: false }] });
});
test("what is in machine.json is checked like any input, and a name is only ever a name", async () => {
  const { folder, image, store } = setup();
  const m = await store.create("--net", { image }), file = join(folder, m.id, "machine.json");
  (await store.lease(m.id)).start(start); assert.deepEqual([last().o.title, last().o.net], ["--net", false]); last().end();
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), cpus: "--net", network: "Web", after: "x", folders: undefined, share: { path: folder, write: "yes" }, shareIs: 7, others: "yes" }));
  const x = store.get(m.id);
  assert.deepEqual([x.cpus, x.network, x.after, x.others, x.folders[0]!.use], [store.get(m.id).cpus, "off", "reset", false, "read"]); assert.equal(typeof x.cpus, "number");
  await assert.rejects(store.lease(m.id), /own files/);
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), folders: [], state: "state-/../../x" }));
  assert.throws(() => store.get(m.id), /damaged/);
});

test("other programs: off for every machine until the person switches it on", async () => {
  const { image, store } = setup();
  const m = await store.create("Work", { image });
  assert.equal(m.others, false); assert.equal(store.update(m.id, { others: true }).others, true); assert.equal(store.update(m.id, { others: "yes" as any }).others, false);
});

test("how much a machine asks: as usual by default, about everything if that cannot be read, and going back changes nothing", async () => {
  const { folder, image, store } = setup(), m = await store.create("Work", { image }), file = join(folder, m.id, "machine.json");
  assert.equal(m.mode, "usual"); assert.equal(store.update(m.id, { mode: "all" }).mode, "all"); assert.equal(store.update(m.id, { name: "Other" }).mode, "all"); assert.equal(store.update(m.id, { mode: "ask" }).mode, "ask");
  for (const mode of ["ALL", "free", 1, null, true, {}]) { assert.equal(store.update(m.id, { mode: mode as any }).mode, "ask"); writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), mode })); assert.equal(store.get(m.id).mode, "ask"); }
  store.update(m.id, { mode: "all" }); await setUp(store, m.id, "x"); store.update(m.id, { mode: "usual" }); assert.equal((await store.restore(m.id, store.get(m.id).points[0])).mode, "usual");
});

test("whether a machine says which controls it shows: on for a new ready desktop, off for every other one and for those of earlier versions", async () => {
  const { folder, image, store } = setup(), own = await store.create("Own", { image }), m = await store.create("Linux desktop", { ready: image }), file = join(folder, m.id, "machine.json");
  assert.deepEqual([own.controls, m.controls], [false, true]);
  let got: any; const asked = async (id: string) => { const x = (await store.lease(id)).start((o) => { got = o; return Object.assign(start(o), o.controls ? { controls: async (what: string) => `said ${what}` } : {}); }); const r = x.controls ? await x.controls("look", 5) : "not asked"; x.end(); await x.gone; return [got.controls, r]; };
  assert.deepEqual(await asked(m.id), [true, "said look"]); assert.deepEqual(await asked(own.id), [undefined, "not asked"]);
  const made = Promise.withResolvers<Machine>(), early = later(made.promise, () => {}); made.resolve({ ...start(got), controls: async (what: string) => `said ${what}` }); assert.equal(await early.controls!("look", 5), "said look"); assert.equal(await later(Promise.resolve(start(got)), () => {}).controls!("look", 5), undefined);
  // While the person sets it up, nothing is asked of it.
  const set = await store.setUp(m.id, false, (o) => { got = o; return start(o); }); assert.equal(got.controls, undefined); last().finish("shutdown"); await set.done;
  assert.equal(store.update(m.id, { controls: false }).controls, false); assert.equal(store.update(m.id, { name: "Other" }).controls, false); assert.equal(store.update(m.id, { controls: "yes" as any }).controls, false);
  const { controls: _, ...old } = JSON.parse(readFileSync(file, "utf8")); writeFileSync(file, JSON.stringify(old)); assert.equal(store.get(m.id).controls, false);
});

test("the browser's machine can be set up while a desktop is being built", async () => {
  const root = temp("r-"), place = { root, bin: root, work: join(root, "work") };
  mkdirSync(join(root, "scripts")); for (const s of ["make-image.sh", "make-desktop.sh"]) writeFileSync(join(root, "scripts", s), "sleep 0.3\n");
  const desktop = buildDesktop(place, () => {}), browser = buildImage(place, () => {});
  await assert.rejects(buildImage(place, () => {}), /already being set up/);
  await Promise.all([desktop, browser]);
});

test("how far a setup is: the percentage of the download, the packages in the VM, and the reason if it fails", async () => {
  assert.equal(loaded("###   12.3%\r#####  45.6%"), 0.456); assert.equal(loaded("nothing yet"), null);
  assert.equal(left(0.5, 60000), "less than a minute left"); assert.equal(left(0.1, 60000), "about 9 minutes left"); assert.equal(left(0.5, 1000), "");
  const log = `2 upgraded, 1 newly installed, 0 to remove\nGet:1 http://a\nUnpacking a\nSetting up a\n0 upgraded, 30 newly installed, 0 to remove\n${"Get:1 http://a\n".repeat(30)}${"Unpacking x\n".repeat(15)}`;
  assert.deepEqual(installed(log), { part: 0.5, more: "15 of 30 packages unpacked" }); assert.equal(installed("2 upgraded, 1 newly installed"), null); assert.equal(installed(""), null); assert.equal(installed(log + "HANGARDIVE-PROVISIONED-OK\n")!.part, 1);
  const root = temp("p-"), place = { root, bin: root, work: join(root, "work") }, heard: Progress[] = []; mkdirSync(join(root, "scripts"));
  writeFileSync(join(root, "scripts/make-image.sh"), `echo "Downloading Debian"; printf '####  40.0%%\r' >&2; sleep 0.8; echo "Checking the download"; mkdir -p "$HD_WORK/setup"; echo "Installing the browser"; printf '%s\n' '0 upgraded, 30 newly installed' 'Get:1 http://a' > "$HD_WORK/setup/console.log"; sleep 0.8; printf '\n####  80.0%%\rcurl: (28) too slow\n' >&2; exit 28\n`);
  await assert.rejects(buildImage(place, (p) => heard.push(p)), /The setup failed: .*curl: \(28\) too slow$/);
  assert.deepEqual(heard[0], { step: "Step 1 of 3: Downloading Debian", part: null, more: "" }); assert.ok(heard.some((p) => p.part === 0.4 && p.more === "40 %")); assert.ok(heard.some((p) => /^Step 2/.test(p.step) && p.part === null)); assert.ok(heard.some((p) => /^Step 3/.test(p.step) && p.more === "1 of 30 packages loaded"));
});

test("a setup that goes wrong says why, ends its VM at once, and only then is a second try worth it", async () => {
  const root = temp("v-"), dir = join(root, "setup"), kept = join(root, "failed.log"); mkdirSync(dir);
  const run = (vm: string) => { writeFileSync(join(root, "hangardive-vm"), `#!/bin/sh\nL=${dir}/console.log\n${vm}\n`, { mode: 0o755 }); rmSync(kept, { force: true }); const at = Date.now(), r = spawnSync("scripts/provision.sh", [dir, "ALL-WELL", kept, "--seconds", "9"], { encoding: "utf8", env: { ...process.env, HD_BIN: root, HD_LOOK: "0.1" } }); return { code: r.status, text: r.stderr.trim(), ms: Date.now() - at }; };
  assert.equal(run('echo ALL-WELL > "$L"').code, 0);
  // As on a real Mac: the disk fails, and the system can no longer shut down.
  const disk = run(`echo "dpkg: unrecoverable fatal error, aborting:" > "$L"; echo " cannot open /var/lib/dpkg/diversions file: Input/output error" >> "$L"; exec sleep 30`);
  assert.equal(disk.code, 75); assert.match(disk.text, /^The disk of the virtual machine had an error/); assert.ok(disk.ms < 20000); assert.match(readFileSync(kept, "utf8"), /Input\/output/);
  // One error on the way to a good end is no failure.
  assert.equal(run('echo "Input/output error" > "$L"; sleep 0.6; echo ALL-WELL >> "$L"; sleep 0.3').code, 0);
  // A VM that does not listen is ended by force.
  const deaf = run(`trap "" TERM; echo "Input/output error" > "$L"; echo $$ > ${root}/pid; while :; do sleep 0.2; done`); assert.equal(deaf.code, 75); assert.throws(() => process.kill(Number(readFileSync(join(root, "pid"), "utf8")), 0));
  const net = run('echo "E: Failed to fetch http://a" > "$L"'); assert.equal(net.code, 75); assert.match(net.text, /Check the internet connection/);
  const part = run('echo something > "$L"'); assert.equal(part.code, 75); assert.match(part.text, /not installed completely/);
  const late = run('echo something > "$L"; exit 2'); assert.equal(late.code, 1); assert.match(late.text, /took too long/);
  const start = run('echo "error start: no more machines"; exit 1'); assert.equal(start.code, 75); assert.match(start.text, /ended early\. error start: no more machines/);
});

/** A folder with an image that fits the guest files, and a script in the place of the one that makes it. */
function browserImage(script: string) {
  const root = temp("b-"), place = { root, bin: root, work: join(root, "work") }, h = createHash("sha256");
  for (const d of ["guest", "scripts", "work"]) mkdirSync(join(root, d));
  for (const f of ["user-data", "report.py", "executor.py", "net.py", "fixture.html", "start.html"]) { writeFileSync(join(root, "guest", f), f); h.update(f); }
  for (const f of ["base.raw", "base.raw.efi"]) writeFileSync(join(place.work, f), "old"); writeFileSync(join(place.work, "version"), h.digest("hex")); writeFileSync(join(root, "scripts/make-image.sh"), script);
  return { place, file: (name: string) => join(place.work, name), born: (ms: number) => writeFileSync(join(place.work, "built"), String(Math.round(ms / 1000))) };
}
const DAY = 24 * 3600000;
test("the browser's image is due after 30 days, also one without a date", () => {
  const { place, file, born } = browserImage(""), now = Date.now(), days = (n: number) => { born(now - n * DAY); return imageDue(place, now); };
  assert.deepEqual([0, 29, 31, 900, -400].map(days), [false, false, true, true, true]); assert.equal(imageState(place), "ready");       // it can be used all the while
  rmSync(file("built")); assert.equal(imageDue(place, now), false); utimesSync(file("version"), new Date("2024-01-01"), new Date("2024-01-01")); assert.equal(imageBuilt(place), Date.parse("2024-01-01")); assert.equal(imageDue(place, now), true);
  for (const bad of ["nonsense", "1e20", "Infinity", "-5", ""]) { writeFileSync(file("built"), bad); assert.equal(imageBuilt(place), Date.parse("2024-01-01"), bad); assert.equal(imageDue(place, now), true); }
  writeFileSync(file("version"), "another"); assert.equal(imageDue(place, now), false); rmSync(file("base.raw")); assert.equal(imageDue(place, now), false);      // these are set up again in another way
});
test("a new image that cannot be made leaves the old one as it is and is not tried again for a day", async () => {
  const { place, file, born } = browserImage("echo no network >&2; exit 6\n"), now = Date.now(); born(now - 40 * DAY);
  await assert.rejects(renewImage(place), /no network/);
  assert.equal(imageState(place), "ready"); assert.equal(readFileSync(file("base.raw"), "utf8"), "old"); assert.equal(imageDue(place, now), false); assert.equal(imageDue(place, now + 23 * 3600000), false); assert.equal(imageDue(place, now + 25 * 3600000), true);
  writeFileSync(join(place.root, "scripts/make-image.sh"), 'date +%s > "$HD_WORK/built"\n'); await renewImage(place); assert.equal(imageDue(place, now + 25 * 3600000), false);
});
/** The real script that changes the images, cut short before one of its steps. The step waits in a stand-in for mv, as nothing else would be fast enough. */
test("a change of images that is cut short at any step is finished afterwards, without a new download", async () => {
  const files = ["base.raw", "base.raw.efi", "built", "version"];
  for (const signal of ["SIGKILL", "SIGTERM"] as const) for (const step of files) {
    const { place, file } = browserImage(""), version = readFileSync(file("version"), "utf8"), bin = temp("s-"), here = join(bin, "here");
    writeFileSync(join(place.root, "scripts/swap-image.sh"), readFileSync("scripts/swap-image.sh")); mkdirSync(file("next")); writeFileSync(file("built"), "1");
    for (const f of files) writeFileSync(join(file("next"), f), f === "version" ? version : f === "built" ? "1700000000" : "new");
    writeFileSync(join(bin, "mv"), `#!/bin/sh\ncase "$2" in ${step === "version" ? "*/version.*" : `*/next/${step}`}) touch "${here}"; sleep 0.3;; esac\nexec /bin/mv "$@"\n`, { mode: 0o755 });
    const c = spawn("/bin/sh", ["scripts/swap-image.sh"], { cwd: place.root, env: { PATH: `${bin}:/usr/bin:/bin`, HD_WORK: place.work }, stdio: "ignore", detached: true }), gone = new Promise((r) => c.once("close", r));
    for (let n = 0; n < 200 && !existsSync(here); n++) await new Promise((r) => setTimeout(r, 10)); assert.ok(existsSync(here)); assert.notEqual(imageState(place), "ready");
    process.kill(-c.pid!, signal); await gone;
    if (signal === "SIGTERM") assert.equal(existsSync(file("next")), false); else { assert.equal(imageState(place), "old", step); finishImage(place); }      // asked to stop, it first ends what takes a moment
    assert.equal(imageState(place), "ready", step); assert.deepEqual(files.slice(0, 3).map((f) => readFileSync(file(f), "utf8")), ["new", "new", "1700000000"]); assert.equal(existsSync(file("next")), false);
  }
});
test("two that change the image at once, as after a crash of the app, leave a whole one", async () => {
  const { place, file } = browserImage(""), files = ["base.raw", "base.raw.efi", "built", "version"], version = readFileSync(file("version"), "utf8"), bin = temp("s-"), here = join(bin, "here");
  writeFileSync(join(place.root, "scripts/swap-image.sh"), readFileSync("scripts/swap-image.sh")); mkdirSync(file("next"));
  for (const f of files) writeFileSync(join(file("next"), f), f === "version" ? version : "new");
  // The first one is slow just before it takes the old version away. Meanwhile the app starts again.
  writeFileSync(join(bin, "rm"), `#!/bin/sh\ncase "$2" in */version) touch "${here}"; sleep 1;; esac\nexec /bin/rm "$@"\n`, { mode: 0o755 });
  const c = spawn("/bin/sh", ["scripts/swap-image.sh"], { cwd: place.root, env: { PATH: `${bin}:/usr/bin:/bin`, HD_WORK: place.work }, stdio: "ignore" }), gone = new Promise((r) => c.once("close", r));
  for (let n = 0; n < 200 && !existsSync(here); n++) await new Promise((r) => setTimeout(r, 10)); assert.ok(existsSync(here));
  finishImage(place); await gone; assert.equal(imageState(place), "ready"); assert.equal(readFileSync(file("base.raw"), "utf8"), "new"); assert.equal(existsSync(file("next")), false);
});
test("a new image that is not moved into place yet comes there when the build ends, also after a failure", async () => {
  const { place, file } = browserImage('mkdir "$HD_WORK/next"; for f in base.raw base.raw.efi built; do echo new > "$HD_WORK/next/$f"; done; mv "$HD_WORK/version" "$HD_WORK/next/version"; exit 1\n');
  writeFileSync(join(place.root, "scripts/swap-image.sh"), readFileSync("scripts/swap-image.sh"));
  await assert.rejects(buildImage(place, () => {}), /failed/); assert.equal(imageState(place), "ready"); assert.equal(readFileSync(file("base.raw"), "utf8"), "new\n");
});
test("a setup that fails leaves its own log, never the one of an earlier try", async () => {
  const { place, file } = browserImage('echo broken > "$HD_WORK/setup-failed.log"; exit 1\n');
  assert.equal(setupLog(place), ""); await assert.rejects(buildImage(place, () => {}), /failed/); assert.equal(setupLog(place), file("setup-failed.log"));
  writeFileSync(join(place.root, "scripts/make-image.sh"), "echo no network >&2; exit 6\n"); await assert.rejects(buildImage(place, () => {}), /no network/); assert.equal(setupLog(place), "");
  // One that cannot be deleted stops nothing and is not offered.
  mkdirSync(join(file("setup-failed.log"), "x"), { recursive: true }); utimesSync(file("setup-failed.log"), 1, 1); await assert.rejects(buildImage(place, () => {}), /no network/); assert.equal(setupLog(place), "");
});
test("the Linux desktop has a log of its own, also only of the last try", async () => {
  const { place, file } = browserImage(""), script = (s: string) => writeFileSync(join(place.root, "scripts/make-desktop.sh"), s);
  script('echo broken > "$HD_WORK/desktop-failed.log"; exit 1\n'); await assert.rejects(buildDesktop(place, () => {}), /failed/); assert.equal(desktopLog(place), file("desktop-failed.log")); assert.equal(setupLog(place), "");
  script("echo no network >&2; exit 6\n"); await assert.rejects(buildDesktop(place, () => {}), /no network/); assert.equal(desktopLog(place), "");
});
test("the log of a job and the log of the image that is being made are two files", () => {
  const made = readFileSync("scripts/make-image.sh", "utf8"), used = readFileSync("scripts/run-vm.sh", "utf8");
  const work = (s: string) => /^(?:"\$B\/hangardive-vm" .*--work|install\(\) \{ .*scripts\/provision\.sh) "([^"]+)"/m.exec(s)![1]; assert.notEqual(work(made), work(used)); assert.equal(work(made), "$W/setup");
});

/** The real script for a job, with a stand-in for the helper that writes down how it was started and lives until its line closes. */
const started: ReturnType<typeof startVm>[] = []; after(() => { for (const vm of started) vm.end(); });
function jobs() {
  const bin = temp("v-"), work = temp("w-"), log = join(bin, "log"); for (const f of ["base.raw", "base.raw.efi"]) writeFileSync(join(work, f), "one"); writeFileSync(join(work, "version"), "1");
  writeFileSync(join(bin, "hangardive-vm"), `#!/bin/sh\necho "$@" > "${log}.new"; mv "${log}.new" "${log}"; cat <&3 >/dev/null; echo ended >> "${log}"\n`, { mode: 0o755 });
  const place = { root: resolve("."), bin, work }, read = () => { try { return readFileSync(log, "utf8"); } catch { return ""; } };
  const until = async (what: string, f: () => boolean) => { for (let n = 0; n < 100; n++) { if (f()) return; await new Promise((r) => setTimeout(r, 50)); } throw new Error(`never: ${what}`); };
  return { place, work, read, until, start: (seconds?: number) => { const vm = startVm(place, undefined, seconds); started.push(vm); return vm; }, copies: () => readdirSync(work).filter((f) => f.startsWith("job-")) };
}
test("a job has no time limit, and its VM ends with the app, also if that crashes", async () => {
  const { place, read, until, copies, start } = jobs();
  const vm = start(); await until("started", () => !!read()); assert.match(read(), /--channel/); assert.doesNotMatch(read(), /--seconds/); vm.end(); await vm.gone; assert.match(read(), /ended/); assert.deepEqual(copies(), []);
  const timed = start(60); await until("started again", () => /--seconds 60 /.test(read())); timed.end(); await timed.gone;
  writeFileSync(join(place.bin, "log"), ""); const app = spawn(process.execPath, ["--input-type=module", "-e", `const { startVm } = await import(${JSON.stringify(join(place.root, "src/platform/vm-mac.ts"))}); startVm(${JSON.stringify(place)}); setInterval(() => {}, 1000);`], { stdio: "ignore" });
  await until("the app's VM", () => /--channel/.test(read())); assert.equal(copies().length, 1); app.kill("SIGKILL"); await until("the end after a crash", () => /ended/.test(read()) && !copies().length);
  assert.equal(spawnSync("scripts/run-vm.sh", ["0"], { env: { ...process.env, HD_BIN: place.bin, HD_WORK: place.work } }).status, 2);       // without a line nothing would ever end it
});
test("a VM that hears neither its line nor a friendly end is ended by force", async () => {
  const { place, work, until, copies, start } = jobs(), pid = join(work, "pid"); writeFileSync(join(place.bin, "hangardive-vm"), `#!/bin/sh\ntrap "" TERM INT HUP PIPE\necho $$ > "${pid}.new"; mv "${pid}.new" "${pid}"\nwhile :; do sleep 0.2; done\n`, { mode: 0o755 });
  const vm = start(); await until("started", () => existsSync(pid)); vm.end(); await vm.gone;
  assert.throws(() => process.kill(Number(readFileSync(pid, "utf8")), 0)); assert.deepEqual(copies(), []);
});
test("a job that starts while the image is replaced gets both files from the same one", async () => {
  const { work, read, until, copies, start } = jobs(); rmSync(join(work, "version")); writeFileSync(join(work, "base.raw"), "two");      // in the middle of the change
  const vm = start(); await new Promise((r) => setTimeout(r, 400)); assert.equal(read(), "");
  writeFileSync(join(work, "new"), "two"); renameSync(join(work, "new"), join(work, "base.raw.efi")); writeFileSync(join(work, "version"), "2");
  await until("started", () => !!read()); assert.deepEqual(["disk.raw", "disk.raw.efi"].map((f) => readFileSync(join(work, copies()[0], f), "utf8")), ["two", "two"]); vm.end(); await vm.gone;
});

test("folders of macOS are never shared, a locked image can be used, and a damaged machine is named", async () => {
  const x = setup(), m = await x.store.create("A", { image: x.image });
  for (const path of ["/System", "/System/Volumes/Data", "/system/Library"]) assert.throws(() => x.store.update(m.id, { share: path }), /cannot be shared/);
  execFileSync("/usr/bin/chflags", ["uchg", x.image]);
  try { const b = await x.store.create("B", { image: x.image }); await x.store.remove(b.id); } finally { execFileSync("/usr/bin/chflags", ["nouchg", x.image]); }
  assert.deepEqual(readdirSync(x.folder).filter((f) => f.startsWith(".new")), []);
  assert.deepEqual(x.store.damaged(), []);
  writeFileSync(join(x.folder, m.id, "machine.json"), "");
  assert.deepEqual([x.store.list().length, x.store.damaged()], [0, [join(x.folder, m.id)]]);
});
test("a helper that still runs is seen in a folder with any letters in its name", async () => {
  const dir = join(temp("m-"), "Jörg ü"); mkdirSync(dir);
  const c = spawn("/bin/sh", ["-c", "sleep 20; :", join(dir, "disk.raw")]);
  try { await new Promise((r) => setTimeout(r, 200)); assert.equal(inUse(dir), true); } finally { c.kill(); }
});

const until = async (f: () => unknown) => { for (let n = 0; n < 200; n++) { if (await f()) return; await new Promise((r) => setTimeout(r, 25)); } assert.fail(`did not happen: ${f}`); };
const script = (path: string, body: string) => writeFileSync(path, `#!/bin/sh\n${body}\n`, { mode: 0o700 });
/** An installation ISO for this kind of processor. */
function installer(files: string) {
  const src = join(files, "iso"); mkdirSync(join(src, "EFI/BOOT"), { recursive: true }); writeFileSync(join(src, "EFI/BOOT/BOOTAA64.EFI"), "x");
  execFileSync("/usr/bin/hdiutil", ["makehybrid", "-quiet", "-iso", "-joliet", "-o", join(files, "arm.iso"), src]); return join(files, "arm.iso");
}

test("the machine is owned from the moment its helper runs: nothing after the start can let go of the disk while it lives", async () => {
  const { folder, image, store } = setup(), bin = temp("b-"), fs = process.getBuiltinModule("node:fs"), cp = process.getBuiltinModule("node:child_process");
  script(join(bin, "hangardive-vm"), 'sleep 0.3; while [ "$1" != "--disk" ]; do shift; done; echo late >> "$2"');
  const m = await store.create("Work", { image }), real = { spawn: cp.spawn, write: fs.writeFileSync };
  const place = { root: bin, bin, work: bin };
  // As on a full disk: no file can be written once the helper runs, and listening to it fails too.
  for (const broken of ["writes", "listening"]) {
    let machine: ReturnType<typeof startReal> | undefined;
    (cp as any).spawn = (...a: Parameters<typeof real.spawn>) => {
      const child = (real.spawn as any)(...a);
      if (a[0].endsWith("/hangardive-vm")) {
        (fs as any).writeFileSync = () => { throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" }); };
        if (broken === "listening") child.stdio[3].on = () => { throw new Error("no space left on device"); };
      }
      return child;
    };
    syncBuiltinESMExports();
    const size = statSync(current(folder, m.id)).size;
    let session: Awaited<ReturnType<typeof store.setUp>>;
    try { session = await store.setUp(m.id, false, (o) => (machine = startReal(place, o))); }
    finally { cp.spawn = real.spawn; fs.writeFileSync = real.write; syncBuiltinESMExports(); }
    // Until the helper has ended, nobody else gets the disk, and the point from before is kept.
    assert.equal(store.get(m.id).used, "setup"); await assert.rejects(store.setUp(m.id, false, start), /being set up/);
    assert.ok(store.get(m.id).points.length >= 1);
    const end = await session.done;
    assert.equal(end.clean, false); assert.equal(store.get(m.id).used, ""); assert.ok(machine);
    if (broken === "listening") { await new Promise((r) => setTimeout(r, 500)); assert.equal(statSync(current(folder, m.id)).size, size, "the helper was stopped"); }
  }
});

test("a history that is missing or from another line of work is said, also with a clock that stands still", async () => {
  const { folder, image, store } = setup(), m = await store.create("Work", { image });
  store.update(m.id, { after: "keep" });
  const real = Date.now, at = real(); Date.now = () => at;
  try {
    await job(store, m.id, "A"); const beforeA = store.get(m.id).points[0];
    await job(store, m.id, "B"); await setUp(store, m.id, "s");
    await job(store, m.id, "B2"); const beforeB2 = store.get(m.id).points[0];
    await store.restore(m.id, beforeA); await job(store, m.id, "C");
    const lost = store.lost(m.id, beforeB2);
    assert.deepEqual([lost.jobs, lost.unsure], [1, true], "C is lost, although the clock never moved");
  } finally { Date.now = real; }
  const point = store.get(m.id).points[0];
  writeFileSync(current(folder, m.id, "log.json"), '[{"at"');
  assert.equal(store.lost(m.id, point).unsure, true);
  // A job on such a machine does not make the history look whole again.
  await job(store, m.id, "D");
  assert.equal(store.lost(m.id, point).unsure, true);
  rmSync(current(folder, m.id, "log.json"));
  assert.equal(store.lost(m.id, point).unsure, true);
  // Entries from before there were ids still count.
  writeFileSync(current(folder, m.id, "log.json"), '[{"at":1,"what":"job"},{"at":2,"what":"setup"}]');
  writeFileSync(join(pointDisk(folder, m.id, point), "..", "log.json"), '[{"at":1,"what":"job"}]');
  assert.deepEqual(store.lost(m.id, point), { setups: 1, jobs: 0, last: 2, unsure: false, blank: false });
});

test("going back keeps how it is now, whatever the three points hold, and nothing changes when that cannot be saved", async () => {
  let free = 1e12;
  const { folder, image, store } = withEfi({ free: () => free }), m = await store.create("Work", { image });
  for (const n of ["1", "2", "3"]) await setUp(store, m.id, `<${n}>`);
  await setUp(store, m.id, "<unclean>", "stopped");
  const points = store.get(m.id).points, now = readFileSync(current(folder, m.id), "latin1");
  free = 5e8;
  await assert.rejects(store.restore(m.id, points[2]), /Not enough free space/);
  assert.deepEqual([store.get(m.id).points, readFileSync(current(folder, m.id), "latin1") === now, store.get(m.id).used], [points, true, ""]);
  free = 1e12;
  await store.restore(m.id, points[2]);
  const kept = store.get(m.id).points[0];
  assert.ok(!points.includes(kept), "the one just made stays"); assert.equal(store.get(m.id).points.length, 3);
  await store.restore(m.id, kept);
  assert.equal(readFileSync(current(folder, m.id), "latin1"), now); assert.equal(store.get(m.id).unclean, true);
});

test("back before the system was installed: said before, no jobs there, and the installation disk can be put in again", async () => {
  const { files, store } = setup(), iso = installer(files), m = await store.create("Fresh", { iso });
  await setUp(store, m.id, "installed"); const before = store.get(m.id).points[0];
  store.eject(m.id); (await store.lease(m.id)).drop();
  assert.equal(store.lost(m.id, before).blank, true);
  const back = await store.restore(m.id, before);
  assert.deepEqual([back.installing, back.blank], [false, true]);
  await assert.rejects(store.lease(m.id), /No system is installed/);
  await assert.rejects(store.setUp(m.id, false, start), /Attach an installation disk/);
  assert.equal((await store.attach(m.id, iso)).installing, true);
  await assert.rejects(store.lease(m.id), /No system is installed|installation disk/);
  await setUp(store, m.id, "installed again"); assert.equal(last().o.cdrom, join(store.folder, m.id, "install.iso"));
  store.eject(m.id); (await store.lease(m.id)).drop();
  // What was installed is still a point, and going there is allowed to run jobs.
  await store.restore(m.id, store.get(m.id).points.find((p) => !existsSync(join(pointDisk(store.folder, m.id, p), "..", "installing")))!);
  assert.equal(store.get(m.id).blank, false);
});

test("quitting stops what is being copied, waits for it and starts nothing new", async () => {
  const { folder, image, store, make } = setup();
  const m = await store.create("Work", { image }), keeps = await store.create("Keeps", { image }); store.update(keeps.id, { after: "keep" });
  const cp = process.getBuiltinModule("node:child_process"), real = cp.execFile;
  // A copy that takes as long as it is let.
  (cp as any).execFile = (file: string, args: string[], o: object, done: (...a: unknown[]) => void) => (file === "/bin/cp" ? (real as any)("/bin/sleep", ["20"], o, done) : (real as any)(file, args, o, done));
  syncBuiltinESMExports();
  try {
    const slow = [store.create("More", { image }), store.lease(m.id), store.lease(keeps.id), store.setUp(m.id, false, start)].map((p) => p.then(() => "done", () => "stopped"));
    assert.equal(store.pending(), 4);
    const began = Date.now(), count = machines.length;
    await store.cancel();
    assert.ok(Date.now() - began < 5000);
    assert.deepEqual(await Promise.all(slow), ["stopped", "stopped", "stopped", "stopped"]);
    assert.equal(machines.length, count, "no window opened");
  } finally { cp.execFile = real; syncBuiltinESMExports(); }
  assert.equal(store.pending(), 0);
  await assert.rejects(store.lease(m.id), /quitting/);
  assert.deepEqual(readdirSync(folder).sort(), [".jobs", m.id, keeps.id].sort()); assert.deepEqual(readdirSync(join(folder, ".jobs")), []);
  assert.deepEqual([make().get(keeps.id).used, existsSync(join(folder, keeps.id, "lock")), make().get(m.id).used], ["", false, ""]);
});

test("only a machine that keeps its changes is told to shut down properly when the app is gone", async () => {
  const { image, store } = setup(), m = await store.create("Work", { image });
  const once = (await store.lease(m.id)).start(start); assert.equal(last().o.keep, undefined); once.end(); await once.gone;
  store.update(m.id, { after: "keep" });
  const held = (await store.lease(m.id)).start(start); assert.equal(last().o.keep, true); held.end(); await held.gone;
});

test("what was left in use is tidied once its process has ended, without another start", async () => {
  const { folder, image, store, make } = setup({ retry: 50 }), m = await store.create("Work", { image });
  // The copy of an app that is gone, with its helper still running.
  const copy = join(folder, ".jobs", randomUUID()); mkdirSync(copy, { recursive: true });
  writeFileSync(join(copy, "owner"), JSON.stringify({ what: "job", owner: "1 long ago" }));
  const helper = spawn("/bin/sh", ["-c", "sleep 20; :", join(copy, "disk.raw")], { stdio: "ignore" });
  let after: Machines | undefined;
  try {
    await new Promise((r) => setTimeout(r, 100));
    after = make(); after.recover();
    assert.equal(existsSync(copy), true);
    helper.kill("SIGKILL");
    await until(() => !existsSync(copy));
  } finally { helper.kill("SIGKILL"); await after?.cancel(); }
  assert.equal(store.get(m.id).used, "");
});

test("helper folders that a killed app left go once nothing runs from them", async () => {
  const tmp = temp("t-"), save = process.env.TMPDIR, old = new Date(Date.now() - 3600000);
  process.env.TMPDIR = tmp;
  const dir = (name: string) => { const d = join(tmp, `hangardive-vm-${name}`); mkdirSync(d); script(join(d, "hangardive-vm"), "sleep 20; :"); utimesSync(d, old, old); return d; };
  const gone = dir("gone00"), busy = dir("busy00"), helper = spawn("/bin/sh", [join(busy, "hangardive-vm")], { stdio: "ignore" });
  const young = dir("young0"); utimesSync(young, new Date(), new Date());
  try {
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(sweepHelpers(), true);
    assert.deepEqual([gone, busy, young].map((d) => existsSync(d)), [false, true, true]);
    helper.kill("SIGKILL"); await new Promise((r) => helper.once("close", r)); utimesSync(young, old, old);
    assert.equal(sweepHelpers(), false);
    assert.deepEqual(readdirSync(tmp), []);
  } finally { helper.kill("SIGKILL"); if (save === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = save; }
});

/** The real script that builds the ready desktop, with everything it calls replaced. `download`: what curl does. `checked`: the stand-in's file cannot have the real sum, so false lets shasum look for itself. */
function building(download: string, checked = true) {
  const root = join(import.meta.dirname, ".."), work = temp("w-"), bin = temp("b-");
  script(join(bin, "df"), "echo x; echo x x x 99999999 x");
  script(join(bin, "curl"), `while [ "$1" != -o ]; do shift; done; echo "$3" >> "${bin}/urls"; ${download}`);
  if (checked) script(join(bin, "shasum"), `case "$*" in *-c*) cat > "${bin}/sum";; *) exec /usr/bin/shasum "$@";; esac`);
  script(join(bin, "tar"), `touch "${bin}/unpacked"; echo disk > "$4/disk.raw"`);
  script(join(bin, "hdiutil"), `for last; do :; done; cp "$last/user-data" "${bin}/user-data"`);
  script(join(bin, "hangardive-vm"), 'while [ $# -gt 1 ]; do [ "$1" = --work ] && d=$2; shift; done; echo DESKTOP-READY > "$d/console.log"; echo efi > "$d/disk.raw.efi"');
  const child = spawn("/bin/sh", ["scripts/make-desktop.sh"], { cwd: root, env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, HD_BIN: bin, HD_WORK: work }, stdio: "ignore", detached: true });
  return { place: { root, bin, work }, child, done: new Promise<number | null>((ok) => child.once("close", ok)) };
}
// The server also has a sum that fits its own file. It is not the one that counts.
const DOWNLOAD = 'case "$2" in *SHA512SUMS) echo "$(echo debian | shasum -a 512 | cut -c1-128)  debian-13-generic-arm64.tar.xz" > "$2";; *) echo debian > "$2";; esac';

test("the ready desktop starts from one fixed Debian image with a sum of its own", async () => {
  const { place, done } = building(DOWNLOAD);
  assert.equal(await done, 0);
  const asked = readFileSync(join(place.bin, "urls"), "utf8").trim();
  const [, version] = asked.match(/^https:\/\/cloud\.debian\.org\/images\/cloud\/trixie\/(\d{8}-\d+)\/debian-13-generic-arm64-\1\.tar\.xz$/) ?? [];
  assert.ok(version, `one download, of a fixed version: ${asked}`);
  assert.match(readFileSync(join(place.bin, "sum"), "utf8"), new RegExp(`^[0-9a-f]{128}  debian-13-generic-arm64-${version}\\.tar\\.xz\\n$`));
});

test("another file than the one the desktop was made for is refused before it is unpacked", async () => {
  const { place, done } = building(DOWNLOAD, false);
  assert.equal(await done, 1);
  assert.ok(existsSync(join(place.bin, "urls")), "it was loaded, so it is the sum that ended the build");
  assert.equal(existsSync(join(place.bin, "unpacked")), false);
  assert.deepEqual(readdirSync(place.work), []);
});

test("a desktop whose packages could not be brought up to date is not reported as ready", async () => {
  const { place, done } = building(DOWNLOAD);
  assert.equal(await done, 0);
  const cloud = readFileSync(join(place.bin, "user-data"), "utf8");
  assert.match(cloud, /^package_upgrade: true$/m);
  // What cloud-init does with runcmd: one script, which goes on after a step that fails.
  const steps = cloud.split("\nruncmd:\n")[1].split("\npower_state:")[0].replace(/^  - \|\n/gm, "").replace(/^  - "(.*)"$/gm, "$1").replace(/^  (- )?/gm, "");
  const NONE = "0 upgraded, 0 newly installed, 0 to remove and 0 not upgraded.";
  const ready = (apt: string, left = NONE, code = 0, reader = 0) => {
    const vm = temp("g-"), bin = temp("b-");
    for (const d of ["dev", "etc/cloud", "run", "home/user/Desktop", "home/user/Shared"]) mkdirSync(join(vm, d), { recursive: true });
    for (const name of ["dpkg", "install", "sed", "sudo", "systemctl"]) script(join(bin, name), "exit 0");
    script(join(bin, "python3"), `exit ${reader}`);
    script(join(bin, "grep"), 'case "$*" in *upgraded*) exec /usr/bin/grep "$@";; esac');
    script(join(bin, "apt-get"), `case " $* " in *" -s "*) echo "${left}"; exit ${code};; esac; ${apt}`);
    spawnSync("/bin/sh", ["-c", steps.replace(/\/(dev|etc|run|home)\//g, `${vm}/$1/`)], { env: { PATH: `${bin}:/usr/bin:/bin` } });
    return existsSync(join(vm, "dev/hvc0")) && readFileSync(join(vm, "dev/hvc0"), "utf8").includes("DESKTOP-READY");
  };
  assert.equal(ready("exit 0"), true);
  // Without the switch apt only warns about a list it could not load.
  assert.equal(ready('case "$*" in "update "*--error-on=any*) exit 100;; esac'), false, "update");
  assert.equal(ready('case " $* " in *" dist-upgrade "*) exit 100;; esac'), false, "dist-upgrade");
  assert.equal(ready('case " $* " in *" --no-remove "*) exit 100;; esac'), false, "a program would have to go");
  assert.equal(ready("exit 0", "0 upgraded, 0 newly installed, 0 to remove and 1 not upgraded."), false, "one is held back");
  assert.equal(ready("exit 0", NONE, 100), false, "what is left could not be found out");
  assert.equal(ready("exit 0", NONE, 0, 1), false, "the reader for the controls is not whole");
});

test("the ready desktop has a version of its own, and an older one is seen", async () => {
  const { place, done } = building(DOWNLOAD);
  assert.equal(desktopState(place), "missing");
  assert.equal(await done, 0);
  assert.equal(desktopState(place), "ready");
  assert.deepEqual(readdirSync(place.work).sort(), ["desktop.raw", "desktop.raw.efi", "desktop.version"]);
  // The reader for its controls is part of it: with another one the desktop is old, too.
  const other = temp("r-"); mkdirSync(join(other, "scripts")); mkdirSync(join(other, "guest")); writeFileSync(join(other, "scripts/make-desktop.sh"), readFileSync("scripts/make-desktop.sh")); writeFileSync(join(other, "guest/controls.py"), readFileSync("guest/controls.py"));
  assert.equal(desktopState({ ...place, root: other }), "ready"); writeFileSync(join(other, "guest/controls.py"), "another"); assert.equal(desktopState({ ...place, root: other }), "old");
  writeFileSync(join(place.work, "desktop.version"), "of an earlier script");
  assert.equal(desktopState(place), "old");
  rmSync(join(place.work, "desktop.version"));
  assert.equal(desktopState(place), "old");
});

test("a build of the desktop that was killed leaves nothing behind, a running one is left alone", async () => {
  const { place, child, done } = building("sleep 30");
  mkdirSync(join(place.work, "desktop.backup"), { recursive: true }); utimesSync(join(place.work, "desktop.backup"), new Date(0), new Date(0));    // not a name the script gives
  const staging = () => (existsSync(place.work) ? readdirSync(place.work).filter((f) => f.startsWith("tmp-desktop.")) : []);
  try {
    await until(() => staging().length === 1 && existsSync(join(place.work, staging()[0], "owner")) && readFileSync(join(place.work, staging()[0], "owner"), "utf8").endsWith("\n"));
    assert.equal(alive(readFileSync(join(place.work, staging()[0], "owner"), "utf8").trim()), true);
    assert.equal(sweepBuilds(place), true); assert.equal(staging().length, 1);
  } finally { process.kill(-child.pid!, "SIGKILL"); }
  await done;
  await until(() => !sweepBuilds(place));
  assert.deepEqual(staging(), []);
  assert.equal(existsSync(join(place.work, "desktop.backup")), true);
});

test("a machine that cannot be read is listed apart, with its files, and is never taken for deleted", async () => {
  const { folder, image, store } = setup(), m = await store.create("Work", { image }), file = join(folder, m.id, "machine.json");
  mkdirSync(join(folder, "empty"));
  assert.deepEqual(store.damaged(), []);
  chmodSync(file, 0o000);
  try { assert.deepEqual([store.list(), store.damaged()], [[], [join(folder, m.id)]]); } finally { chmodSync(file, 0o600); }
  assert.deepEqual([store.list().length, store.damaged()], [1, []]);
  rmSync(file);
  assert.deepEqual(store.damaged(), [join(folder, m.id)], "a folder with a state and no machine.json is not forgotten");
});

/** Every file under a folder, with its content's length. */
const all = (dir: string) => (readdirSync(dir, { recursive: true }) as string[]).sort().map((f) => `${f} ${statSync(join(dir, f)).isFile() ? statSync(join(dir, f)).size : ""}`);

test("nothing is removed before the named state and its disk are seen", async () => {
  const how: Record<string, (dir: string, state: string) => void> = {
    "the state named is not there": (dir) => { const file = join(dir, "machine.json"); writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), state: `state-${randomUUID()}` })); },
    "the state folder has another name": (dir, state) => renameSync(join(dir, state), join(dir, `state-${randomUUID()}`)),
    "the state has no disk": (dir, state) => rmSync(join(dir, state, "disk.raw")),
    "the state named is empty, the only disk lies elsewhere": (dir) => { const empty = `state-${randomUUID()}`, file = join(dir, "machine.json"); mkdirSync(join(dir, empty)); writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), state: empty })); },
  };
  for (const [name, harm] of Object.entries(how)) for (const points of [0, 2]) {
    const { folder, image, store, make } = setup(), m = await store.create("Work", { image }), dir = join(folder, m.id);
    for (let i = 0; i < points; i++) await setUp(store, m.id, "x");
    harm(dir, basename(dirname(current(folder, m.id))));
    for (const temp of [`.new-state-${randomUUID()}`, `.old-state-${randomUUID()}`]) mkdirSync(join(dir, temp));
    writeFileSync(join(dir, "machine.json.part"), "half");
    writeFileSync(join(dir, "lock"), JSON.stringify({ what: "job", owner: "1 long ago" }));
    const before = all(dir), after = make(); after.recover();
    assert.deepEqual(all(dir), before, `${name}, ${points} points`);
    assert.deepEqual([after.list(), after.damaged()], [[], [dir]], name);
    await assert.rejects(after.lease(m.id), /disk is not there/, name);
    await assert.rejects(after.setUp(m.id, false, start), /disk is not there/, name);
    assert.deepEqual(all(dir), before, name);
  }
});

test("tidying up removes only what has a temporary name of the app's own, and shows the rest", async () => {
  const { folder, image, store, make } = setup(), m = await store.create("Work", { image }), dir = join(folder, m.id), id = () => randomUUID();
  await setUp(store, m.id, "x");
  const point = store.get(m.id).points[0];
  const temp = [join(dir, `.new-state-${id()}`), join(dir, `.old-state-${id()}`), join(dir, "machine.json.part"), join(dir, "install.iso.part"), join(dir, `lock.${id()}.part`),
    join(dir, `state-${id()}.log.part`), join(dir, "restore", ".new-5"), join(dir, "restore", ".old-6"), join(folder, `.new-${id()}`), join(folder, ".jobs", id())];
  const theirs = [join(dir, `state-${id()}`), join(dir, "notes.part"), join(dir, ".old-things"), join(dir, "restore", "12 copy"), join(folder, ".jobs", "mine"), join(folder, ".new-mine")];
  for (const path of [...temp, ...theirs]) mkdirSync(path, { recursive: true });
  // More restore points than are kept, as a step cut short can leave. Tidying up removes none of them.
  for (const extra of [1, 2, 3]) execFileSync("/bin/cp", ["-Rc", join(dir, "restore", String(point)), join(dir, "restore", String(point + extra))]);
  const after = make(); after.recover();
  assert.deepEqual(temp.filter((p) => existsSync(p)), []);
  assert.deepEqual(theirs.filter((p) => !existsSync(p)), []);
  assert.equal(after.get(m.id).points.length, 4);
  assert.deepEqual(after.spare().map((s) => [s.id, s.name, theirs.includes(s.path)]), [[m.id, "Work", true]]);
  await setUp(after, m.id, "y");                              // the next session keeps the last three again
  assert.equal(after.get(m.id).points.length, 3);
});

test("a restore point from an earlier version of a machine not yet installed: no jobs there, and the disk can be put in again", async () => {
  for (const attached of [false, true]) {
    const { folder, files, store } = setup(), iso = installer(files), m = await store.create("Old", { iso });
    rmSync(current(folder, m.id, "installing"));              // as an earlier version made it: an empty disk, no mark
    if (!attached) store.eject(m.id);
    else {
      assert.equal(store.get(m.id).blank, true);
      await setUp(store, m.id, ""); store.eject(m.id);        // nothing was installed
      assert.equal(store.get(m.id).blank, true);
      await assert.rejects(store.lease(m.id), /No system is installed/);
      await store.attach(m.id, iso);
    }
    if (!attached) await store.attach(m.id, iso);
    await setUp(store, m.id, "installed"); const before = store.get(m.id).points[0]; store.eject(m.id);
    (await store.lease(m.id)).drop();
    assert.equal(store.lost(m.id, before).blank, true);
    assert.equal((await store.restore(m.id, before)).blank, true);
    await assert.rejects(store.lease(m.id), /No system is installed/);
    assert.equal((await store.attach(m.id, iso)).installing, true);
  }
});

test("a call off during the last copy: nothing is switched, no installation disk appears", async () => {
  const cp = process.getBuiltinModule("node:child_process"), real = cp.execFile;
  /** Calls off while the last step of the copy named `last` runs. */
  const during = (store: Machines, last: RegExp) => {
    (cp as any).execFile = (file: string, args: string[], o: object, done: (...a: unknown[]) => void) => { if (file.endsWith("chflags") && last.test(args.at(-1)!)) void store.cancel(); return (real as any)(file, args, o, done); };
    syncBuiltinESMExports();
  };
  try {
    for (const last of [/\.new-state-[^/]+\/log\.json$/, /restore\/\.new-\d+\/log\.json$/]) {
      const { folder, image, store, make } = setup(), m = await store.create("Work", { image });
      await setUp(store, m.id, "kept");
      const before = all(join(folder, m.id));
      during(store, last);
      await assert.rejects(store.restore(m.id, store.get(m.id).points[0]));
      cp.execFile = real; syncBuiltinESMExports();
      assert.deepEqual(all(join(folder, m.id)), before, String(last));
      assert.equal(make().get(m.id).used, "");
    }
    const { folder, files, store } = setup(), iso = installer(files), m = await store.create("Fresh", { iso });
    store.eject(m.id);
    during(store, /install\.iso\.part$/);
    await assert.rejects(store.attach(m.id, iso));
    assert.deepEqual(readdirSync(join(folder, m.id)).filter((f) => f.startsWith("install")), []);
  } finally { cp.execFile = real; syncBuiltinESMExports(); }
});

test("what is shown learns that a lock left by another process has gone", async () => {
  let freed = false, watched = "";
  const { folder, image, store, make } = setup({ retry: 50, changed: () => { if (watched && !existsSync(watched)) freed = true; } }), m = await store.create("Work", { image });
  const lock = join(folder, m.id, "lock");
  writeFileSync(lock, JSON.stringify({ what: "setup", owner: "1 long ago" }));
  const helper = spawn("/bin/sh", ["-c", "sleep 20; :", join(folder, m.id, "disk")], { stdio: "ignore" });
  let after: Machines | undefined;
  try {
    await new Promise((r) => setTimeout(r, 100));
    after = make(); after.recover();
    assert.equal(after.get(m.id).used, "setup");
    watched = lock; helper.kill("SIGKILL");
    await until(() => freed);
    assert.equal(after.get(m.id).used, "");
  } finally { helper.kill("SIGKILL"); await after?.cancel(); }
});

test("an empty file is no disk: recovery leaves the old state beside it alone", async () => {
  const { folder, image, store, make } = setup();
  const m = await store.create("Work", { image }), state = dirname(current(folder, m.id)), old = join(folder, m.id, `.old-${basename(state)}`);
  renameSync(state, old); mkdirSync(state); writeFileSync(join(state, "disk.raw"), "");
  const after = make(); after.recover();
  assert.ok(existsSync(join(old, "disk.raw")), "the only disk is still there");
  assert.deepEqual(after.list(), []); assert.equal(after.damaged().length, 1);
});

test("two different states within the same millisecond are not taken for the same", async () => {
  const { folder, image, store } = setup();
  const m = await store.create("Work", { image });
  // Times as text: a number of seconds is not exact enough here.
  const time = (nano: string) => execFileSync("/usr/bin/python3", ["-c", "import os,sys; os.utime(sys.argv[1], ns=(int(sys.argv[2]),)*2)", current(folder, m.id), nano]);
  for (const [n, nano] of [["1", "1800000000000100000"], ["2", "1800000000000200000"], ["3", "1800000000000300000"], ["4", "1800000000000400000"]]) { await setUp(store, m.id, `<${n}>`); writeFileSync(current(folder, m.id), plain(`same size ${n}`)); time(nano); }
  const [newest, second, oldest] = store.get(m.id).points;
  await store.restore(m.id, oldest);
  assert.deepEqual(store.get(m.id).points.slice(1), [newest, second], "the oldest goes, not one that looks alike");
});
