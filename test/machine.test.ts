// Needs scripts/build.sh and scripts/make-desktop.sh. Run node --test test/machine.test.ts,
// set CYCLES=30 for endurance, HD_LOCK=1 on a locked Mac or HD_SLEEP=1 to put the display to sleep.
// HD_APPS=1 opens the desktop apps, HD_NET=1 installs packages online, HD_ISO=path tests Debian netinst.
// HD_WINDOW=1 tests the capture fallback, fixed job window and Set Up with events posted inside the helper.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, truncateSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileStore } from "../src/app/files.ts";
import { delivery } from "../src/app/outbox.ts";
import { DesktopJob } from "../src/core/desktop.ts";
import type { HostInput, Machine, MachineOptions, Picture } from "../src/core/machine.ts";
import { startMachine } from "../src/platform/machine-mac.ts";
import { Machines, type Delivered } from "../src/platform/machines.ts";
import { placeFor } from "../src/platform/place.ts";
import { quarantine } from "../src/platform/quarantine.ts";
import { startReader } from "../src/platform/read-mac.ts";

const place = placeFor(process.cwd(), ".work");
const base = process.env.HD_DESKTOP ?? join(place.work, "desktop.raw");
const dir = mkdtempSync(join(place.work, "machine-")), probe = join(dir, "probe");
const cycles = Number(process.env.CYCLES ?? 0);
const watch = () => spawn(probe, ["--watch"], { stdio: ["pipe", "pipe", "inherit"] });
let host: ReturnType<typeof watch>;
before(async () => {
  execFileSync("swiftc", ["test/machine.swift", "-o", probe]);
  host = watch();
  assert.match(String((await once(host.stdout, "data"))[0]), /ready/);
});
after(async () => {
  try {
    if (host) {
      const done = once(host, "close");
      host.stdout.pipe(process.stdout);
      host.stdin.end();
      assert.equal((await done)[0], 0, "The Mac's pointer or frontmost app changed.");
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

function clone(name: string) {
  const disk = join(dir, name + ".raw");
  for (const suffix of ["", ".efi"]) execFileSync("/bin/cp", ["-c", base + suffix, disk + suffix]);
  return disk;
}
async function run(disk: string, use: (m: Machine) => Promise<void>, options: Partial<MachineOptions> = {}) {
  const m = startMachine(place, { disk, cpus: 2, memoryMb: 4096, width: 1280, height: 800, net: false, folders: [], ...options });
  const timer = setTimeout(() => m.end(), 60000);
  try {
    await use(m);
    await m.shutdown();
    assert.equal(await m.gone, "shutdown");
  } finally {
    m.end();
    await m.gone;
    clearTimeout(timer);
  }
}

const key = (key: string, down: boolean): HostInput => ({ t: "key", key, down });
const chord = (...keys: string[]) => [...keys.map(k => key(k, true)), ...keys.reverse().map(k => key(k, false))];
const pause = (ms: number): HostInput => ({ t: "pause", ms });
const text = (text: string): HostInput => ({ t: "text", text });
const click = (x: number, y: number): HostInput[] => [
  { t: "down", x, y, button: "left" }, pause(50), { t: "up", x, y, button: "left" },
];
function wheel(dy: number): HostInput[] {
  return Array.from({ length: 3 }, (): HostInput[] => [{ t: "wheel", x: 180, y: 220, dx: 0, dy }, pause(200)]).flat();
}
const read = (p: Picture, ...args: string[]) => execFileSync(probe, args, { input: p.jpeg, encoding: "utf8", timeout: 30000 });
async function see(m: Machine, expected: RegExp) {
  let words = "", seq = 0;
  const until = performance.now() + 8000;
  do {
    const p = await m.frame({ after: seq, waitMs: 200 });
    if (p.seq !== seq) words = read(p);
    if (expected.test(words)) return p;
    seq = p.seq;
    if (process.env.PICTURES) writeFileSync(join(process.env.PICTURES, "last.jpg"), p.jpeg);
  } while (performance.now() < until);
  assert.fail(`Expected ${expected}, saw ${words}`);
}
async function desktop(m: Machine) {
  let seq = 0;
  for (let n = 0; n < 100; n++) {
    const p = await m.frame({ after: seq, waitMs: 200 });
    assert.equal(p.jpeg.readUInt16BE(0), 0xffd8);
    assert.deepEqual([p.width, p.height], [1280, 800]);
    if (p.seq !== seq && read(p, "--desktop").trim() === "ready") return p;
    seq = p.seq;
  }
  assert.fail("Xfce did not start.");
}
async function launch(m: Machine, command: string) {
  await m.input([...chord("alt", "f2"), pause(450), text(command), pause(250), ...chord("enter"), pause(450)]);
}
async function open(m: Machine, file = "") {
  await launch(m, "mousepad" + file);
  await see(m, /Mousepad/);
}

test("Mousepad, input, and a file that survives a cold boot", { skip: !!cycles }, async () => {
  const disk = clone("editor");
  await run(disk, async m => {
    const picture = await desktop(m);
    const waiting = m.frame({ after: picture.seq, waitMs: 1000 });
    const fresh = await m.frame();
    assert.ok(fresh.seq >= picture.seq);
    await waiting;
    await open(m);
    await m.input([key("shift", true), text("abc 123"), key("shift", false)]);
    await see(m, /abc 123/);
    await m.input(chord("ctrl", "a"));
    await m.input([text("World! #42 @Home"), ...click(9, 92), text("Hello, ")]);
    await see(m, /Hello, World! #42 @Home/);
    await m.input([...chord("ctrl", "a"), text("Good morning"), ...chord("shift", "home"), text("Good evening")]);
    await see(m, /Good evening/);
    await m.input([key("ctrl", true), key("shift", true), { t: "down", button: "left", x: 150, y: 170 }]);
    const stale = assert.rejects(m.input([pause(1000), text("stale")]));
    await m.release();
    await stale;
    await Promise.all([m.release(), m.release()]);
    await m.input([text(" today.")]);
    const released = await see(m, /Good evening today\./);
    assert.doesNotMatch(read(released), /stale/);
    await m.input([...chord("ctrl", "a"), text("File saved!"), pause(200)]);
    await see(m, /File saved!/);
    await m.input([text("\n".repeat(34) + "Last line")]);
    await see(m, /Last line/);
    await m.input(wheel(-3));
    await see(m, /File saved!/);
    await m.input(wheel(3));
    await see(m, /Last line/);
    await m.input([{ t: "down", x: 275, y: 42, button: "left" }, pause(80), { t: "move", x: 340, y: 80 }, pause(80),
      { t: "move", x: 480, y: 160 }, pause(80), { t: "up", x: 480, y: 160, button: "left" }, pause(200)]);
    const dragged = await m.frame();
    assert.equal(read(dragged, "--moved").trim(), "moved");
    await m.input([...chord("ctrl", "s"), pause(500)]);
    await see(m, /Save As/);
    await m.input([text("sample.txt"), pause(300), ...chord("enter"), pause(800)]);
    await see(m, /sample\.txt .*Mousepad/);
    await m.input(chord("ctrl", "q"));
  });
  await run(disk, async m => {
    await desktop(m);
    await open(m, " /home/user/sample.txt");
    await see(m, /sample\.txt .*Mousepad/);
    await m.input(chord("ctrl", "home"));
    await see(m, /File saved!/);
    await m.input(chord("ctrl", "end"));
    await see(m, /Last line/);
  });
});

// The ready desktop has X11. Record actual pointer positions inside the guest.
const pointer = `from ctypes import *
from time import monotonic, sleep
x11 = CDLL("libX11.so.6")
x11.XOpenDisplay.restype = c_void_p
d = c_void_p(x11.XOpenDisplay(None))
root = c_ulong(x11.XDefaultRootWindow(d))
child = c_ulong()
x, y, dx, dy = c_int(), c_int(), c_int(), c_int()
mask = c_uint()
def point():
    x11.XQueryPointer(d, root, byref(root), byref(child), byref(x), byref(y), byref(dx), byref(dy), byref(mask))
    return x.value, y.value, mask.value
`;

test("the guest changes resolution, and a click from the old picture is refused", { skip: !!cycles }, async () => {
  await run(clone("resize"), async m => {
    await desktop(m);
    await open(m);
    await m.input([text("World")]);
    const original = await see(m, /World/);
    for (const [width, height] of [[1024, 768], [800, 600], [1920, 1080], [1280, 800]]) {
      await launch(m, `xrandr -s ${width}x${height}`);
      const end = performance.now() + 5000;
      let p = await m.frame();
      while (p.width !== width && performance.now() < end) p = await m.frame({ after: p.seq, waitMs: 200 });
      assert.deepEqual([p.width, p.height], [width, height]);
      assert.equal(read(p, "--dimensions").trim(), `${width}x${height}`);
      if (width === 1024) {
        // The helper must check the actual surface even if the click still fits.
        await assert.rejects(m.input(click(9, 92), original), /screen size changed/);
        await assert.rejects(m.input([{ t: "move", x: 9, y: 92 }], original), /screen size changed/);
        await assert.rejects(m.input(wheel(1), original), /screen size changed/);
        await m.input([text("!")]);
        await see(m, /World!/);
        await m.input([...click(9, 92), text("Hello, ")], p);
        await see(m, /Hello, World!/);
      }
      if (width === 1920) { await m.show(true); await m.show(false); }
      await see(m, /Mousepad/);
    }
  });
});

test("a resize during a press releases the button at the same place and reports partial input", { skip: !!cycles }, async () => {
  const path = join(dir, "pointer"), log = join(path, "positions");
  mkdirSync(path, { mode: 0o700 });
  writeFileSync(join(path, "pointer.py"), pointer + `last = None
with open("/home/user/Shared/positions", "w", buffering=1) as out:
    while True:
        p = point()
        if p != last:
            print(*p, file=out)
            last = p
        sleep(.005)
`);
  const positions = () => readFileSync(log, "utf8").trim().split("\n").map(line => line.split(" ").map(Number));
  await run(clone("press"), async m => {
    const before = await desktop(m);
    await launch(m, "xfce4-terminal --maximize -x python3 /home/user/Shared/pointer.py");
    await see(m, /Terminal/);
    await launch(m, "sh -c 'sleep 1; xrandr -s 1024x768'");
    const down = { t: "down", x: 320, y: 400, button: "left" } as const;
    await assert.rejects(m.input([down, pause(1500), { ...down, t: "up" }], before),
      { partial: true, message: /part of the input/ });
    await new Promise(resolve => setTimeout(resolve, 200));
    const trace = positions();
    const press = trace.findIndex(([x, y, mask]) => x === 320 && y === 400 && (mask & 256) !== 0);
    assert.ok(press >= 0);
    const release = trace.slice(press + 1).find(([, , mask]) => (mask & 256) === 0);
    assert.ok(release && Math.abs(release[0] - 256) <= 1 && Math.abs(release[1] - 384) <= 1, JSON.stringify(trace));
    await launch(m, "xrandr -s 1280x800");
    let p = await m.frame();
    while (p.width !== 1280) p = await m.frame({ after: p.seq, waitMs: 200 });
    await m.input([{ t: "move", x: 1250, y: 770 }], p);
    await new Promise(resolve => setTimeout(resolve, 200));
    assert.deepEqual(positions().at(-1)?.slice(0, 2), [1250, 770]);
  }, { folders: [{ name: "", path, write: true }] });
});

test("two clones at once have independent displays and keyboards", { skip: !!cycles }, async () => {
  const results = await Promise.allSettled(["Apple", "Orange"].map((word, i) => run(clone(word), async m => {
    await desktop(m);
    await open(m);
    await m.input([text(word)]);
    const p = await see(m, new RegExp(word));
    assert.doesNotMatch(read(p), i ? /Apple/ : /Orange/);
  })));
  for (const r of results) if (r.status === "rejected") throw r.reason;
});

test("closing descriptor 3 ends the helper itself", { skip: !!cycles }, async () => {
  const child = spawn(join(place.bin, "hangardive-vm"), ["--machine", "--disk", clone("closed"), "--title=Name"],
    { stdio: ["ignore", "ignore", "inherit", "pipe"] });
  const done = once(child, "close"), timer = setTimeout(() => child.kill("SIGKILL"), 5000);
  try {
    await once(child.stdio[3]!, "data");
    child.stdio[3]!.destroy();
    assert.deepEqual(await done, [0, null]);
  } finally { clearTimeout(timer); }
});

test("a machine that keeps its changes shuts down properly if the app is gone", { skip: !!cycles }, async () => {
  const child = spawn(join(place.bin, "hangardive-vm"), ["--machine", "--disk", clone("kept"), "--cpus", "2", "--memory-mb", "4096", "--keep"],
    { stdio: ["ignore", "ignore", "inherit", "pipe"] });
  const done = once(child, "close"), timer = setTimeout(() => child.kill("SIGKILL"), 60000);
  try {
    await once(child.stdio[3]!, "data");
    await new Promise(r => setTimeout(r, 15000));
    const gone = Date.now();
    child.stdio[3]!.destroy();
    assert.deepEqual(await done, [0, null]);               // 1: it had to be turned off
    assert.ok(Date.now() - gone > 400, "the guest was given its time");     // switched off takes 0.2 s
  } finally { clearTimeout(timer); }
});

test("a machine being set up shuts down properly if the app is gone", { skip: !!cycles }, async () => {
  const child = spawn(join(place.bin, "hangardive-vm"), ["--machine", "--disk", clone("orphan"), "--cpus", "2", "--memory-mb", "4096", "--show", "--interactive"],
    { stdio: ["ignore", "ignore", "inherit", "pipe"] });
  const done = once(child, "close"), timer = setTimeout(() => child.kill("SIGKILL"), 60000);
  try {
    await once(child.stdio[3]!, "data");
    await new Promise(r => setTimeout(r, 15000));
    child.stdio[3]!.destroy();
    assert.deepEqual(await done, [0, null]);               // 1: it had to be turned off
  } finally { clearTimeout(timer); }
});

test("bad requests leave the machine running", { skip: !!cycles }, async () => {
  await run(clone("bad"), async m => {
    await assert.rejects(m.frame({ waitMs: 37.5 }), /whole numbers/);
    await assert.rejects(m.frame({ waitMs: -1 }), /Invalid wait/);
    await assert.rejects(m.input([{ t: "move", x: 25.5, y: 1 }]), /whole numbers/);
    await assert.rejects(m.input([key("ctrl", true), key("unknown", true)]), /Unknown key/);
    await assert.rejects(m.input([{ t: "key", key: "a", down: "true" } as unknown as HostInput]), /down.*Bool/);
    await assert.rejects(m.input([{ t: "text", text: 5 } as unknown as HostInput]), /text.*String/);
    await desktop(m);
    await open(m);
    await m.input([text("Still here")]);
    await see(m, /Still here/);
    await Promise.all([m.shutdown(), m.release()]);
    await m.shutdown();
  });
});

test("the helper refuses unknown and repeated options", { skip: !!cycles }, () => {
  for (const args of [["--unknown"], ["--net", "--net"], ["--title=Name", "--title", "Name"], ["--width", "45.5"], ["--provision"]]) {
    const r = spawnSync(join(place.bin, "hangardive-vm"), ["--machine", ...args], { encoding: "utf8", timeout: 5000 });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /option|invalid/i);
  }
});

test("startup and shutdown time out without shutting down a running guest", { skip: !!cycles }, async t => {
  const bin = join(dir, "stand-in"), helper = join(bin, "hangardive-vm");
  mkdirSync(bin);
  const start = () => startMachine({ ...place, bin }, { disk: "unused", cpus: 2, memoryMb: 4096,
    width: 1280, height: 800, net: false, folders: [] });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  writeFileSync(helper, "#!/bin/sh\nexec /bin/cat <&3 >/dev/null\n", { mode: 0o700 });
  const starting = start();
  const pending = assert.rejects(starting.frame(), /did not start within 30 seconds/);
  t.mock.timers.tick(30000);
  await pending;
  await starting.gone;
  // The guest acknowledges shutdown, then ignores the power button.
  writeFileSync(helper, `#!/usr/bin/env node
const fs = require("node:fs");
const reply = msg => {
  const body = Buffer.from("J" + JSON.stringify(msg)), h = Buffer.alloc(4);
  h.writeUInt32BE(body.length);
  fs.writeSync(3, Buffer.concat([h, body]));
};
reply({event:"started"});
fs.createReadStream(null, {fd:3}).on("data", data => reply({id:JSON.parse(data.toString("utf8", 5)).id, ok:true}));
`);
  const running = start();
  try {
    await running.release();
    const stop = assert.rejects(running.shutdown(), /did not shut down within 60 seconds/);
    t.mock.timers.tick(60000);
    await stop;
    await running.release();
  } finally { running.end(); await running.gone; }
});

test("bad options reach the caller and old helper copies are removed", { skip: !!cycles }, async () => {
  const save = process.env.TMPDIR;
  const tmp = join(dir, "tmp"), stale = join(tmp, "hangardive-vm-old123");
  mkdirSync(stale, { recursive: true });
  utimesSync(stale, new Date(0), new Date(0));             // left an hour ago or more, and nothing runs from it
  process.env.TMPDIR = tmp;
  try {
    const m = startMachine(place, { disk: "unused", cpus: 2, memoryMb: 4096, width: 0, height: 800, net: false, folders: [] });
    await assert.rejects(m.frame(), /Invalid --width/);
    await m.gone;
    assert.equal(existsSync(stale), false);
  } finally { if (save === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = save; }
});

test("job size, Set Up keyboard layouts, typing order and Quit", { skip: process.env.HD_WINDOW !== "1" }, async () => {
  const bin = join(dir, "window"), source = "Sources/hangardive-vm", helper = join(bin, "hangardive-vm");
  mkdirSync(bin);
  const main = readFileSync(join(source, "main.swift"), "utf8");
  writeFileSync(join(bin, "main.swift"), main.replace("app.run()", "testWindow(runner)\napp.run()"));
  // In this test copy, simulate a layer losing its surface after the first picture.
  const desktopSource = readFileSync(join(source, "Desktop.swift"), "utf8");
  const entry = "private func surfaceImage() -> CGImage? {";
  assert.ok(desktopSource.includes(entry));
  writeFileSync(join(bin, "Desktop.swift"), desktopSource.replace(entry,
    entry + '\n        if FileManager.default.fileExists(atPath: option("disk")! + ".fallback") { return nil }'));
  execFileSync("swiftc", ["-target", "arm64-apple-macosx15.0", join(bin, "main.swift"), join(source, "Input.swift"), join(source, "Stack.swift"),
    join(bin, "Desktop.swift"), "test/machine-window.swift", "-o", helper]);
  execFileSync("codesign", ["-f", "-s", "-", "--entitlements", "scripts/vm.entitlements", helper]);
  const old = place.bin;
  place.bin = bin;
  try {
    const disk = clone("fixed");
    await run(disk, async m => {
      const before = await see(m, /Applications/);
      writeFileSync(disk + ".fallback", "");
      await m.input([...chord("alt", "f2"), pause(500), text("fresh window")]);
      let changed: Picture;
      try {
        changed = await see(m, /fresh window/);
      } catch (e) {
        // A sleeping display can make ScreenCaptureKit fail. The error must
        // reach the caller, and the next picture must use the restored surface.
        assert.match(execFileSync(probe, ["--session"], { encoding: "utf8" }), /asleep/);
        assert.match(String(e), /-3811|VM window is blank/);
        console.log("ScreenCaptureKit reported the sleeping display. Checking recovery.");
        rmSync(disk + ".fallback");
        changed = await see(m, /fresh window/);
      }
      assert.notEqual(changed.seq, before.seq);
      await m.show(true);
      await new Promise(resolve => setTimeout(resolve, 200));
      assert.equal(readFileSync(disk + ".window", "utf8"), "fixed");
      await m.show(false);
    }, { height: 1600 });
    const path = join(dir, "keys");
    mkdirSync(path, { mode: 0o700 });
    writeFileSync(join(path, "type.sh"), `cd /home/user/Shared
head -n 3 > us
python3 alt.py 2> error
setxkbmap de
head -n 1 > de
`);
    // Read just the guest's pointer and modifier state through X11.
    writeFileSync(join(path, "alt.py"), pointer + `# Mod1 (Alt) and Button1, followed by their releases.
steps = [8, 0, 8 | 256, 0]
start = monotonic()
points = set()
while steps and monotonic() - start < 5:
    point()
    if mask.value & (8 | 256) == (8 | 256):
        points.add(x.value)
    if mask.value & (8 | 256) == steps[0]:
        steps.pop(0)
    sleep(.002)
open("alt", "w").write(str(steps) if len(points) > 1 else "No drag")
`);
    const m = startMachine(place, { disk: clone("setup"), cpus: 2, memoryMb: 4096, width: 1280, height: 800, net: false,
      folders: [{ name: "", path, write: true }], interactive: true });
    const timer = setTimeout(() => m.end(), 40000);
    try {
      assert.equal(await m.gone, "shutdown");
      assert.equal(readFileSync(join(path, "us"), "utf8"), "@{}[]|\\€~^`´é~/^b´s\nasdfghjk\na\n");
      assert.equal(readFileSync(join(path, "error"), "utf8"), "");
      assert.equal(readFileSync(join(path, "alt"), "utf8"), "[]");
      assert.equal(readFileSync(join(path, "de"), "utf8"), "zy-:\n");
    } finally { clearTimeout(timer); m.end(); }
    // An ordinary Quit waits for a decision if the guest ignores the power key.
    // A logout instead lets the Mac continue after the same 20 seconds.
    writeFileSync(join(path, "quit.sh"), `sudo -n systemd-inhibit --what=handle-power-key sh -c 'touch /home/user/Shared/held; sleep 40'`);
    const logout = startMachine(place, { disk: clone("logout"), cpus: 2, memoryMb: 4096, width: 1280, height: 800, net: false,
      folders: [{ name: "", path, write: true }], interactive: true });
    const timeout = setTimeout(() => logout.end(), 40000);
    try {
      assert.equal(await logout.gone, "The machine was turned off.");
      assert.ok(existsSync(join(path, "held")));
    } finally { clearTimeout(timeout); logout.end(); }
  } finally { place.bin = old; }
});

test("fresh pictures and input on a locked Mac", { skip: process.env.HD_LOCK !== "1" && process.env.HD_SLEEP !== "1" }, async () => {
  const session = () => execFileSync(probe, ["--session"], { encoding: "utf8" }).trim();
  assert.match(session(), /^locked /);
  const start = performance.now();
  await run(clone("locked"), async m => {
    await desktop(m);
    console.log(session(), "boot", Math.round(performance.now() - start), "ms");
    await open(m);
    if (process.env.HD_SLEEP === "1") {
      for (let n = 0; n < 30; n++) {
        const checks = execFileSync("pmset", ["-g", "assertions"], { encoding: "utf8" });
        if (/PreventUserIdleDisplaySleep\s+0/.test(checks)) break;
        if (n === 29) assert.fail("Another process is keeping the display awake.");
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
      execFileSync("pmset", ["displaysleepnow"]);
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    const state = session();
    assert.match(state, /^locked /);
    if (process.env.HD_SLEEP === "1") assert.match(state, /asleep/);
    const pictures: number[] = [];
    for (let n = 0; n < 100; n++) {
      const t = performance.now();
      await m.frame();
      pictures.push(performance.now() - t);
    }
    pictures.sort((a, b) => a - b);
    const median = (pictures[49] + pictures[50]) / 2;
    console.log(state, "100 pictures, median", median.toFixed(1), "ms");
    await m.input([text("World")]);
    const before = await see(m, /World/);
    assert.equal(session(), state);
    const t = performance.now();
    await m.input([text("!")]);
    const changed = await m.frame({ after: before.seq, waitMs: 1000 });
    console.log("key to picture", (performance.now() - t).toFixed(1), "ms");
    assert.notEqual(changed.seq, before.seq);
    assert.match(read(changed), /World!/);
    assert.equal(session(), state);
    await m.input([...click(9, 92), text("Hello, ")]);
    await see(m, /Hello, World!/);
    await m.show(true);
    await m.input([text("shown ")]);
    await see(m, /Hello, shown World!/);
    await m.show(false);
    assert.equal(session(), state);
  });
});

test("the shared folder appears on the desktop and honours the write switch", { skip: !!cycles }, async () => {
  const path = join(dir, "share"), file = join(path, "note.txt");
  mkdirSync(path, { mode: 0o700 });
  writeFileSync(file, "Original note", { mode: 0o600 });
  for (const write of [false, true]) {
    await run(clone(write ? "write" : "read"), async m => {
      await desktop(m);
      await see(m, /Shared/);
      await open(m, " /home/user/Desktop/Shared/note.txt");
      await m.input(chord("ctrl", "end"));
      await see(m, /Original note/);
      await m.input([...chord("ctrl", "a"), text("Changed note"), ...chord("ctrl", "s"), pause(600)]);
      if (write) await see(m, /Changed note/);
      else await see(m, /permission denied|read.only|failed|cannot save|could not save/i);
      assert.equal(readFileSync(file, "utf8").trim(), write ? "Changed note" : "Original note");
    }, { folders: [{ name: "", path, write }], title: "--folders" });
  }
});

test("several folders: one is read, one changed, and one only gets new files, which arrive once the machine is gone", { skip: !!cycles }, async () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "hd-shares-")), [into, both, out] = ["In", "Both", "Out"].map((n) => { const d = join(root, n); mkdirSync(d); return d; }) as [string, string, string], data = join(dir, "data"); mkdirSync(data);
  try {
    writeFileSync(join(into, "note.txt"), "in", { mode: 0o640 }); writeFileSync(join(both, "both.txt"), "both"); writeFileSync(join(out, "Mine.txt"), "mine");
    writeFileSync(join(into, "do.sh"), `cd /home/user/Shared; { ls; echo "out: $(ls -A Out)"; echo x > In/no.txt && echo "wrote In"; ln In/note.txt Out/hard.txt && echo "linked"; chmod 777 In/note.txt && echo "changed In"; } > /tmp/log 2>&1
echo new > Out/Mine.txt; mkdir Out/Set; echo a > Out/Set/a.sh; chmod 755 Out/Set/a.sh; ln -s ../../In/note.txt Out/link.txt; mkfifo Out/pipe; echo changed > Both/both.txt; cp /tmp/log Both/log.txt; sync; touch Both/ready\n`);
    const files = fileStore(join(data, "files"), { ready: async () => true, seal: async (t) => Buffer.from(t), open: async (b) => b.toString() }, quarantine), store = new Machines(join(data, "machines"), { trash: async () => {}, deliver: delivery(files, quarantine, data) });
    const m = await store.create("Shares", { image: base }); store.update(m.id, { memoryMb: 4096 }); for (const [path, use] of [[into, "read"], [both, "both"], [out, "write"]] as const) { store.update(m.id, { share: path }); store.update(m.id, { folder: { path, use } }); }
    let told: Delivered | undefined; const vm = (await store.lease(m.id)).start((o) => startMachine(place, { ...o, title: "Shares" }), { hold: files.passing, done: (d) => { told = d; } }), late = setTimeout(() => vm.end(), 60000);
    try { await desktop(vm); await launch(vm, "sh /home/user/Shared/In/do.sh"); for (let n = 0; n < 100 && !existsSync(join(both, "ready")); n++) await new Promise((ok) => setTimeout(ok, 100)); assert.deepEqual(readdirSync(out), ["Mine.txt"], "nothing arrives while it runs"); }
    finally { vm.end(); await vm.gone; clearTimeout(late); }
    const log = readFileSync(join(both, "log.txt"), "utf8"); assert.match(log, /^Both\nIn\nOut\nout: \n/); assert.doesNotMatch(log, /wrote In|changed In/); assert.deepEqual(readdirSync(into).sort(), ["do.sh", "note.txt"]); assert.equal(statSync(join(into, "note.txt")).mode & 0o777, 0o640);
    assert.equal(readFileSync(join(both, "both.txt"), "utf8"), "changed\n"); assert.equal(readFileSync(join(out, "Mine.txt"), "utf8"), "mine"); assert.equal(readFileSync(join(out, "Mine 2.txt"), "utf8"), "new\n"); assert.equal(statSync(join(out, "Set", "a.sh")).mode & 0o777, 0o644);
    assert.match(execFileSync("/usr/bin/xattr", ["-p", "com.apple.quarantine", join(out, "Set", "a.sh")], { encoding: "utf8" }), /HangarDive/); assert.ok(!existsSync(join(out, "link.txt")) && !existsSync(join(out, "pipe"))); assert.equal(told!.left, 0); assert.deepEqual(store.left(), []);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("the guest cannot read or change a file outside the share through a link", { skip: !!cycles }, async () => {
  const path = join(dir, "links"), outside = join(dir, "outside.txt");
  mkdirSync(path, { mode: 0o700 });
  writeFileSync(outside, "Outside marker", { mode: 0o600 });
  await run(clone("links"), async m => {
    await desktop(m);
    await launch(m, "sh -c 'ls /sys/class/net > /home/user/Shared/interfaces'");
    assert.equal(readFileSync(join(path, "interfaces"), "utf8").trim(), "lo");
    await launch(m, "ln -s ../outside.txt /home/user/Shared/link.txt");
    assert.equal(readlinkSync(join(path, "link.txt")), "../outside.txt");
    await open(m, " /home/user/Shared/link.txt");
    const p = await m.frame();
    assert.doesNotMatch(read(p), /Outside marker/);
    await m.input([text("Changed note"), ...chord("ctrl", "s"), pause(600)]);
    assert.equal(readFileSync(outside, "utf8"), "Outside marker");
  }, { folders: [{ name: "", path, write: true }], title: "--net" });
});

test("the ready desktop runs its applications offline", { skip: !!cycles || process.env.HD_APPS !== "1" }, async () => {
  await run(clone("apps"), async m => {
    await desktop(m);
    await m.input([...chord("alt", "f3"), pause(600), text("Synaptic"), pause(500), ...chord("enter"), pause(1000)]);
    await see(m, /Synaptic Package Manager/i);
    await launch(m, "xarchiver");
    await see(m, /Xarchiver/i);
    await launch(m, "firefox-esr about:blank");
    await see(m, /Firefox/i);
  });
});

/** A whole job on the ready desktop: the person opens a program and writes, then the agent does. What arrived is read from files in the shared folder. */
async function writes(name: string, command: string, menu: RegExp, use: (o: { job: DesktopJob; terminal: () => Promise<void>; type: (t: string) => Promise<void>; press: (key: string, mods?: number) => Promise<void>; screen: (t: RegExp) => Promise<void>; agent: (...lines: string[]) => Promise<string[]>; file: (n: string) => Promise<string> }) => Promise<void>, files: Record<string, string> = {}) {
  const share = join(dir, name); mkdirSync(share, { mode: 0o700 }); for (const [f, t] of Object.entries(files)) writeFileSync(join(share, f), t);
  const reader = startReader(place), wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  let m!: Machine, hands: (line: string) => Promise<string>, turn: (end: { how: "asked"; text: string }) => void = () => {}, ran = () => {};
  const job = new DesktopJob("Write", () => (m = startMachine(place, { disk: clone(name), cpus: 2, memoryMb: 4096, width: 1280, height: 800, net: false, folders: [{ name: "", path: share, write: true }] })),
    (h) => { hands = h; return { look() {}, end() {}, halt() {}, run: () => new Promise((ok) => { turn = ok; ran(); }) }; }, 100, 1800000, null, () => reader, { mode: "all" });
  const status = async (s: string) => { for (let n = 0; job.state.status !== s; n++) { assert.ok(n < 900, `${job.state.status}: ${job.state.why}`); await wait(50); } };
  const send = async (key: string, text: string, mods: number) => { job.input([true, false].map((down) => ({ t: "key", down, key, code: "", vk: 0, text: down ? text : "", repeat: false, mods }))); await wait(30); };
  const screen = async (t: RegExp) => { let all = ""; for (const until = performance.now() + 25000; performance.now() < until; await wait(200)) if (t.test(all = (await reader.words((await m.frame()).jpeg)).words.map((w) => w[0]).join(" "))) return; assert.fail(`Expected ${t}, saw ${all}; ${job.state.notice}`); };
  try {
    await status("running"); await desktop(m); turn({ how: "asked", text: "take over" }); await status("waiting"); job.take();
    await launch(m, command); await screen(menu); await wait(1500);
    await use({ job, screen, terminal: () => launch(m, "xfce4-terminal"), type: async (t) => { for (const c of t) await send(c, c, 0); }, press: (key, mods = 0) => send(key, "", mods),
      agent: async (...lines) => { const on = new Promise<void>((r) => (ran = r)); job.give(); await Promise.race([on, wait(5000).then(() => assert.fail(`did not go on: ${job.state.notice}`))]); const said: string[] = []; for (const l of lines) said.push(await hands(l)); turn({ how: "asked", text: "ready" }); await status("waiting"); job.take(); return said; },
      file: async (n) => { for (let i = 0; i < 100 && !existsSync(join(share, n)); i++) await wait(100); await wait(500); return readFileSync(join(share, n), "utf8"); } });
  } finally { job.stop(); await job.finished; }
}
const LETTERS = "äöüß€é", apps = { skip: !!cycles || process.env.HD_APPS !== "1" };
describe("letters a US keyboard does not have", { concurrency: true }, () => {
  test("the text editor, its window for a new name, and a terminal beside it", apps, () => writes("write-editor", "mousepad", /Mousepad/, async ({ job, type, terminal, agent, screen, file }) => {
    await type(`Müller ${LETTERS} 20 €!`); await job.paste("\nu\u0308ber", async () => "keep"); await new Promise((r) => setTimeout(r, 1500));
    assert.deepEqual(await agent(`type "\\nAgent ${LETTERS} 5 €."`, "press ctrl+s", 'expect "Save As"', "press ctrl+a", 'type "Shared/Grüße.txt\\n"'), ["", "", "", "", ""]); assert.equal(job.state.notice, "");
    assert.equal((await file("Grüße.txt")).normalize("NFC").trimEnd(), `Müller ${LETTERS} 20 €!\nüber\nAgent ${LETTERS} 5 €.`);
    await terminal(); await screen(/user@desktop/);
    await type("echo a"); await type("ü"); await new Promise((r) => setTimeout(r, 3000)); assert.match(job.state.notice, /a terminal is open/); await screen(/echo a$|echo a /);
    assert.match((await agent('type "ü"'))[0], /^stale_target: “ü” cannot be typed here: a terminal is open/);
  }));
  test("LibreOffice Writer", apps, () => writes("write-writer", "lowriter", /Tools.*Window/, async ({ job, type, agent, press, file }) => {
    await press("Escape"); await type(`Müller ${LETTERS} 20 €`); await new Promise((r) => setTimeout(r, 3000));
    assert.deepEqual(await agent(`type "\\nAgent ${LETTERS} 5 €"`, "press ctrl+shift+s", 'expect "Name"', "press ctrl+a", 'type "/home/user/Shared/a.fodt\\n"'), ["", "", "", "", ""]); assert.equal(job.state.notice, "");
    const saved = (await file("a.fodt")).replace(/<[^>]+>/g, ""); assert.ok(saved.includes(`Müller ${LETTERS} 20 €`) && saved.includes(`Agent ${LETTERS} 5 €`), saved.slice(-300));
  }));
  test("LibreOffice Calc, right into a cell", apps, () => writes("write-calc", "localc", /Tools.*Window/, async ({ job, type, agent, press, file }) => {
    await press("Escape"); await type(LETTERS); await press("Enter"); await new Promise((r) => setTimeout(r, 3000));
    assert.deepEqual(await agent(`type "Agent ${LETTERS}\\n"`, "press ctrl+shift+s", 'expect "Name"', "press ctrl+a", 'type "/home/user/Shared/a.fods\\n"'), ["", "", "", "", ""]); assert.equal(job.state.notice, "");
    const saved = (await file("a.fods")).replace(/<[^>]+>/g, "|"); assert.ok(saved.includes(`|${LETTERS}|`) && saved.includes(`|Agent ${LETTERS}|`), saved.slice(-300));
  }));
  // Text recognition confuses such letters, so the page shows their numbers.
  const page = (title: string) => `<!doctype html><meta charset=utf-8><title>${title}</title><body style="font:20px monospace"><textarea autofocus id=t rows=3 cols=60></textarea><p id=o><script>t.oninput=()=>o.textContent="length "+t.value.length+" codes "+[...t.value].filter(c=>c>"~").map(c=>c.codePointAt(0)).join(" ")</script>`;
  test("Firefox, also with a title too long for the bar of windows, and a field for a password", apps, () => writes("write-firefox", "firefox-esr file:///home/user/Shared/form.html", /codes|form\.html/, async ({ job, type, agent, press, screen }) => {
    const codes = [...LETTERS].map((c) => c.codePointAt(0)).join(" ");
    await screen(/Mozilla Firefox|Rechnungen/); await new Promise((r) => setTimeout(r, 2000)); await type(LETTERS); await screen(new RegExp(`length 6 codes ${codes}(?! \\d+ )`)); assert.equal(job.state.notice, "");
    assert.deepEqual(await agent(`type "${LETTERS}"`), [""]); await screen(new RegExp(`length 12 codes ${codes} ${codes}`));
    await press("l", 2); await type("file:///home/user/Shared/secret.html"); await press("Enter"); await screen(/Passwort/); await new Promise((r) => setTimeout(r, 800));
    await type("aü"); await new Promise((r) => setTimeout(r, 800)); assert.match(job.state.notice, /password field/); await screen(/length 1(?!\d)/);
  }, { "form.html": page("Rechnungen bearbeiten und freigeben im Kundenportal"), "secret.html": `<!doctype html><meta charset=utf-8><title>Anmelden</title><body style="font:20px monospace"><input type=password autofocus id=t placeholder=Passwort><p id=o><script>t.oninput=()=>o.textContent="length "+t.value.length</script>` }));
});

test("NAT, DNS, a download, apt and a local Debian package", { skip: process.env.HD_NET !== "1" }, async () => {
  const path = join(dir, "network"), result = join(path, "result");
  mkdirSync(path, { mode: 0o700 });
  await run(clone("network"), async m => {
    await desktop(m);
    const commands = [
      "getent ahostsv4 deb.debian.org", "curl -fsSL https://deb.debian.org/debian/README -o /tmp/readme",
      "test -s /tmp/readme", "sudo -n apt-get -y install hello", "cd /tmp", "apt-get download tree",
      "sudo -n dpkg -i tree*.deb", "hello", "tree --version", "echo Installed > /home/user/Shared/result",
    ];
    await launch(m, "xfce4-terminal --hold -x sh -c '" + commands.join(" && ") + "'");
    for (let i = 0; i < 50 && !existsSync(result); i++) await new Promise(resolve => setTimeout(resolve, 500));
    if (!existsSync(result)) assert.fail(read(await m.frame()));
    assert.equal(readFileSync(result, "utf8").trim(), "Installed");
  }, { net: { mode: "internet", only: [] }, folders: [{ name: "", path, write: true }] });
});

test("the installer starts on an empty disk, then the disk starts without the ISO", { skip: !process.env.HD_ISO }, async () => {
  const disk = join(dir, "install.raw");
  writeFileSync(disk, "");
  truncateSync(disk, 64 * 1024 ** 3);
  const m = startMachine(place, { disk, cpus: 2, memoryMb: 4096, width: 1280, height: 800, net: false, folders: [], cdrom: process.env.HD_ISO });
  try {
    await see(m, /Graphical install/i);
    await m.input(chord("enter"));
    await see(m, /Select a language|Choose language/i);
  } finally { m.end(); await m.gone; }
  // Use the installed template as the disk, retaining the EFI variables of the ISO boot.
  rmSync(disk);
  execFileSync("/bin/cp", ["-c", base, disk]);
  await run(disk, async vm => { await desktop(vm); });
});

test("clone, boot, type, shut down", { skip: !cycles }, async () => {
  const boots: number[] = [], pictures: number[] = [], keys: number[] = [];
  for (let i = 1; i <= cycles; i++) {
    const disk = clone("cycle");
    try {
      const start = performance.now();
      await run(disk, async m => {
        await desktop(m);
        boots.push(performance.now() - start);
        await open(m);
        for (let n = 0; n < 10; n++) {
          const t = performance.now();
          await m.frame();
          pictures.push(performance.now() - t);
        }
        await m.input([text("apple tre")]);
        const before = await see(m, /apple tre/);
        const t = performance.now();
        await m.input([text("e")]);
        const changed = await m.frame({ after: before.seq, waitMs: 1000 });
        keys.push(performance.now() - t);
        assert.notEqual(changed.seq, before.seq);
        assert.match(read(changed), /apple tree/);
      });
      console.log(i, "boot", Math.round(boots.at(-1)!), "key", Math.round(keys.at(-1)!), "ms");
    } finally { for (const suffix of ["", ".efi"]) rmSync(disk + suffix, { force: true }); }
  }
  for (const [name, times] of Object.entries({ boots, pictures, keys })) {
    times.sort((a, b) => a - b);
    const median = (times[Math.floor(times.length / 2)] + times[Math.floor((times.length - 1) / 2)]) / 2;
    console.log(name, times.length, "median", median.toFixed(1), "ms, range",
      times[0].toFixed(1), "to", times.at(-1)!.toFixed(1));
  }
});

test("the ready desktop says which controls it shows, and the person is asked if the keyboard is not where the agent clicked", apps, async () => {
  const share = join(dir, "controls"); mkdirSync(share, { mode: 0o700 });
  writeFileSync(join(share, "form.html"), `<!doctype html><meta charset=utf-8><title>Order form</title><body style="margin:0;font:20px monospace"><style>input{position:absolute;left:300px;width:300px}button{position:absolute;left:300px;top:340px}</style>
    <input aria-label=Street style="top:40px"><input aria-label=City style="top:140px" onclick="other.focus()"><input id=other aria-label=Country style="top:240px"><button aria-label=Trash>&#9851;</button><input aria-label=Code type=password style="top:440px">`);
  const reader = startReader(place); let m!: Machine, hands!: (line: string) => Promise<string>, told = "", ran = () => {}; const on = new Promise<void>((r) => (ran = r));
  const job = new DesktopJob("Write", () => (m = startMachine(place, { disk: clone("controls"), cpus: 2, memoryMb: 4096, width: 1280, height: 800, net: false, folders: [{ name: "", path: share, write: false }], controls: true })),
    (h) => { hands = h; return { look: (_, __, c) => { told = c ?? ""; }, end() {}, halt() {}, run: () => new Promise(() => ran()) }; }, 100, 1800000, async () => ({ level: "harmless", covered: true, why: "" }), () => reader);
  try {
    await on; await desktop(m); await launch(m, "firefox-esr file:///home/user/Shared/form.html");
    type Said = { focus: unknown[] | null; controls: [string, string, number, number, number, number][] }; let all: Said = { focus: null, controls: [] };
    const find = (name: string) => all.controls.find((c) => c[1] === name);
    for (const until = performance.now() + 30000; !find("Trash") && performance.now() < until; await new Promise((r) => setTimeout(r, 300))) all = JSON.parse(await m.controls!("look", 1000) ?? '{"controls":[]}');
    assert.ok(find("Trash"), JSON.stringify(all)); assert.equal(all.controls.find((c) => c[0] === "password")![1], "");
    const click = (c: (string | number)[]) => `click ${Number(c[2]) + Number(c[4]) / 2 | 0} ${Number(c[3]) + Number(c[5]) / 2 | 0}`;
    assert.equal(await hands(click(find("Street")!)), ""); assert.equal(await hands('type "Main Street 1"'), ""); assert.equal(await hands("look"), "");
    assert.match(told, /the keyboard goes to: entry "Street"/); assert.match(told, /button "Trash"/); assert.doesNotMatch(told, /Main Street/);
    assert.equal(await hands(click(find("City")!)), ""); const typed = hands('type "Berlin"');
    for (let n = 0; job.state.status !== "waiting"; n++) { assert.ok(n < 100, "nobody was asked"); await new Promise((r) => setTimeout(r, 50)); }
    assert.match(job.state.ask!.reasons.join(), /the agent clicked into “City” \(entry\), and the machine says it is in “Country” \(entry\)/); job.reply(job.state.ask!.id, false); assert.equal(await typed, "refused");
  } finally { job.stop(); await job.finished; }
});
