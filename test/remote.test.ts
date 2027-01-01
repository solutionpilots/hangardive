// The helper for connected computers against a VNC server played by the test. Needs swift.
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { promisify } from "node:util";
import { constants, deflateRawSync } from "node:zlib";
import { connectTo, type Guard } from "../src/platform/remote-mac.ts";
import type { Place } from "../src/platform/place.ts";
import { asText, look, readQuery } from "../src/app/activity.ts";
import type { Listed } from "../src/app/history.ts";
import { DesktopJob } from "../src/core/desktop.ts";
import type { StartBrain } from "../src/core/loop.ts";
import type { Reader } from "../src/core/screen.ts";
import { fakeVnc, type FakeOptions } from "./fake-vnc.ts";

const bin = mkdtempSync(join(tmpdir(), "remote-")), place = { bin } as Place, open: { close: () => void }[] = [];
const FILES = ["Line", "Here", "Rfb", "Hand", "main"].map((f) => `Sources/remote/${f}.swift`);
before(() => { execFileSync("swiftc", ["-O", "-swift-version", "5", ...FILES, "-lz", "-o", join(bin, "hangardive-remote")]); });
after(() => { for (const s of open) s.close(); rmSync(bin, { recursive: true, force: true }); });
async function meet(o: FakeOptions & { with?: string; look?: Guard["check"]; patience?: number; limit?: number } = {}) {
  const server = await fakeVnc(o); open.push(server); let asked = 0;
  const c = connectTo(place, async () => { asked++; return { host: "127.0.0.1", port: server.port, password: o.with ?? "secret12" }; }, () => ({ check: o.look ?? (async () => ""), end: () => {} }), o.patience, o.limit); open.push({ close: c.end });
  return { server, c, asked: () => asked };
}
const until = async (f: () => boolean, ms = 3000) => { for (const end = Date.now() + ms; !f();) { if (Date.now() > end) throw new Error("it never came"); await new Promise((r) => setTimeout(r, 5)); } };
const fails = async (o: FakeOptions & { with?: string }, why: RegExp) => { const { c } = await meet(o); await assert.rejects(c.frame(), why); assert.match(await c.gone, why); };

describe("connected computers", { concurrency: 4 }, () => {
test("signs in with the classic password in every version of the protocol, and shows the screen", async () => {
  for (const version of ["RFB 003.003\n", "RFB 003.007\n", "RFB 003.008\n", "RFB 003.889\n"]) for (const zrle of [false, true]) {
    const { server, c } = await meet({ version, zrle }), p = await c.frame(); await c.link.checked;
    assert.deepEqual([p.width, p.height, p.seq, p.jpeg.subarray(0, 2).toString("hex")], [320, 200, 1, "ffd8"], version);
    server.paint(0xff8800); const q = await c.frame({ after: p.seq, waitMs: 2000 }); assert.ok(q.seq > p.seq);
    c.end(); await c.gone; await until(() => !server.open());
  }
});
test("says what is wrong, and never sends the password to a computer that wants another kind", async () => {
  await fails({ with: "wrong" }, /password is wrong.*8th character/);
  await fails({ version: "RFB 003.003\n", with: "wrong" }, /password is wrong/);
  await fails({ kinds: [1] }, /without a password/);
  await fails({ kinds: [30, 33, 99] }, /classic VNC password.*It offers: a Mac account, one that HangarDive does not know\.$/);
  await fails({ refuse: "Too many \u001b[31mtries\u202e" }, /refused the connection, because there were too many tries/);
  await fails({ with: "wrong", denied: "Too many authentication failures" }, /too many tries. Wait a little/);
  await fails({ greeting: Buffer.from("HTTP/1.1 400 Bad\r\n\r\n") }, /not a VNC server/);
  const s = await fakeVnc({ kinds: [1, 19] }), c = connectTo(place, async () => ({ host: "127.0.0.1", port: s.port, password: "secret12" }), () => ({ check: async () => "", end: () => {} })); await assert.rejects(c.frame()); assert.deepEqual(s.said, ["version 8"]); s.close();
  const { port } = s, d = connectTo(place, async () => ({ host: "127.0.0.1", port, password: "x" }), () => ({ check: async () => "", end: () => {} })); await assert.rejects(d.frame(), /Nothing answers on port/);
  const e = connectTo(place, async () => ({ host: "no-such-computer.invalid", port: 5900, password: "x" }), () => ({ check: async () => "", end: () => {} })); await assert.rejects(e.frame(), /no computer with this name/);
});
test("what a computer writes when it refuses is not passed on: it may hold a password", async () => {
  // The one that was typed, the one the computer expects, and both in the words that are looked for.
  for (const version of ["RFB 003.003\n", "RFB 003.007\n", "RFB 003.008\n"]) for (const o of [{ refuse: "secret12 is not allowed" }, { refuse: "Too many tries with secret12" }, { with: "typed-it", denied: "typed-it is wrong, it is secret12" }, { with: "typed-it", denied: "Too many failures: typed-it, not secret12" }]) {
    const { c } = await meet({ version, ...o }), said = [await c.frame().then(() => "", (e) => e.message), await c.link.checked.then(() => "", (e) => e.message), await c.gone];
    for (const s of said) { assert.match(s, /refused|password is wrong/); assert.doesNotMatch(s, /secret|typed/, version); }
  }
  // A password of digits could stand in any number the computer sends.
  for (const o of [{ version: "RFB 003.003\n", kinds: [19283746] }, { kinds: [192, 83, 74, 30] }, { encoding: 19283746 }, { width: 19283, height: 7465 }]) {
    const { c } = await meet(o); for (const s of [await c.frame().then(() => "", (e) => e.message), await c.gone]) { assert.match(s, /does not know|cannot use/); assert.doesNotMatch(s, /\d/); }
  }
});
test("no password gets into the outcome of a job, its Activity or the saved text, also when the connection is lost and then refused", async () => {
  const reader = { words: async () => ({ words: [], lines: [], width: 320, height: 200 }), changed: async () => ({ columns: 0, all: 0 }), cut: async () => "", end: () => {} } as unknown as Reader, brain = (() => new Proxy({ run: () => new Promise(() => {}) }, { get: (x: any, k) => x[k] ?? (() => new Promise(() => {})) })) as unknown as StartBrain;
  const begin = async (o: FakeOptions & { with?: string }) => { const { c, server } = await meet(o); return { server, job: new DesktopJob("Look at the screen", () => c, brain, undefined, undefined, null, () => reader) }; };
  // Everything that is kept, shown in the window or written into a file.
  const clean = (job: DesktopJob, why: RegExp) => { const j = job.listed() as Listed, all = [JSON.stringify(job.state), JSON.stringify(j), JSON.stringify(look([j], { lines: [], lost: 0, lostAt: 0, unread: false, trouble: "" }, readQuery({}))), asText(j)]; for (const t of all) assert.doesNotMatch(t, /secret12|typed-it|19283746/); assert.match(all[3]!, why); };
  for (const [o, why] of [[{ refuse: "The password secret12 is needed" }, /refused the connection/], [{ with: "typed-it", denied: "typed-it is wrong, it is secret12" }, /password is wrong/], [{ version: "RFB 003.003\n", kinds: [19283746] }, /classic VNC password/]] as [FakeOptions, RegExp][]) {
    const { job } = await begin(o); await job.finished; assert.equal(job.state.status, "failed"); clean(job, why);
  }
  const o: FakeOptions = {}, { server, job } = await begin(o); await until(() => job.state.status === "running");
  o.refuse = "Too many tries with secret12"; server.drop(); await until(() => job.state.status === "paused"); job.resume(); await until(() => /too many tries/.test(job.state.notice)); clean(job, /Paused: .*Continue connects again/);
  job.stop(); await job.finished; clean(job, /Outcome: stopped/);
});
test("the program that listens on this Mac is found by address, port and kind, so that a tunnel is not taken for the Mac's own screen", async () => {
  // As netstat writes them, with a name that has a space in it.
  const row = (kind: string, local: string, state: string, name: string) => `${kind}       0      0  ${local.padEnd(22)} *.*                    ${state.padEnd(11)}            0            0  131072  131072 ${name.padStart(18)}  00100 00000006 000000000b03e715 00000000 00000800      1      0 000000`;
  const table = [row("tcp4", "127.0.0.1.5901", "LISTEN", "ssh:41"), row("tcp4", "*.5900", "LISTEN", "launchd:1"), row("tcp6", "*.5900", "LISTEN", "other:7"), row("tcp4", "127.0.0.1.5902", "LISTEN", "ssh:42"), row("tcp4", "*.5902", "LISTEN", "Vine Server:9"),
    row("tcp46", "*.5903", "LISTEN", "screensharingd:12"), row("tcp6", "fe80::1%lo0.5904", "LISTEN", "ssh:43"), row("tcp4", "127.0.0.1.5905", "ESTABLISHED", "screensharingd:12"), row("tcp4", "127.0.0.1.15900", "LISTEN", "ssh:44")].join("\n");
  const asks: [string, number, string][] = [["127.0.0.1", 5901, "ssh"], ["127.0.0.1", 5900, "launchd"], ["::1", 5900, "other"], ["127.0.0.1", 5902, "ssh"], ["192.168.1.5", 5902, "Vine Server"], ["::1", 5903, "screensharingd"], ["127.0.0.1", 5903, "screensharingd"], ["fe80::1", 5904, "ssh"], ["127.0.0.1", 5905, "nobody"], ["192.168.1.5", 5901, "nobody"]];
  const main = join(bin, "main.swift"), run = promisify(execFile);
  writeFileSync(main, `let table = CommandLine.arguments[1]\nfor a in CommandLine.arguments.dropFirst(2) { let p = a.split(separator: " "); print(Here.listener(String(p[0]), Int(p[1])!, table) ?? "nobody") }\n`);
  await run("swiftc", ["-swift-version", "5", "Sources/remote/Line.swift", "Sources/remote/Here.swift", main, "-lz", "-o", join(bin, "listener")]);
  const { stdout } = await run(join(bin, "listener"), [table, ...asks.map(([a, p]) => `${a} ${p}`)]);
  assert.deepEqual(stdout.trim().split("\n"), asks.map((a) => a[2]));
});
test("a password with more than 8 characters counts as its first 8", async () => { const { c } = await meet({ with: "secret12 and more" }); await c.frame(); c.end(); });
test("a computer that sends nonsense is left, without a crash", async () => {
  await fails({ badRectangle: true }, /outside its screen/);
  await fails({ width: 60000, height: 60000 }, /size that HangarDive cannot use/);
  for (const [bytes, why] of [[[9], /does not know/], [[3, 0, 0, 0, 255, 255, 255, 255], /does not know/], [[0, 0, 0, 1, 0, 0, 0, 0, 0, 10, 0, 10, 0, 0, 0, 16, 0, 0, 0, 4, 1, 2, 3, 4], /cannot be read/], [[0, 0, 0, 1, 0, 0, 0, 0, 0, 10, 0, 10, 0, 0, 0, 7], /way that HangarDive does not know\.$/]] as [number[], RegExp][]) {
    const { server, c } = await meet(); await c.link.checked; let said = ""; c.link.dropped((w) => { said = w; });
    server.write(Buffer.from(bytes)); await until(() => !!said); assert.match(said, why); c.end(); await c.gone;
  }
});
test("keys go out as on a US keyboard, with Shift where it needs it, and the wheel in notches", async () => {
  const { server, c } = await meet(), size = { width: 320, height: 200 }; await c.frame();
  await c.input([{ t: "text", text: "aB@\n" }, { t: "key", down: true, key: "ctrl" }, { t: "key", down: true, key: "s" }, { t: "key", down: false, key: "s" }, { t: "key", down: false, key: "ctrl" }], size);
  await until(() => server.heard.length === 14);
  assert.deepEqual(server.heard.map((h) => ("key" in h ? `${h.down ? "+" : "-"}${h.key.toString(16)}` : "")), ["+61", "-61", "+ffe1", "+42", "-42", "+40", "-40", "-ffe1", "+ff0d", "-ff0d", "+ffe3", "+73", "-73", "-ffe3"]);
});
test("mouse, drag and wheel", async () => {
  const { server, c } = await meet(), size = { width: 320, height: 200 }; await c.frame();
  await c.input([{ t: "down", x: 10, y: 20, button: "right" }, { t: "up", x: 10, y: 20, button: "right" }, { t: "wheel", x: 5, y: 6, dx: 0, dy: 2 }, { t: "wheel", x: 5, y: 6, dx: -1, dy: 0 }], size);
  await until(() => server.heard.length === 10); assert.deepEqual(server.heard.map((h) => ("mask" in h ? h.mask : -1)), [4, 0, 0, 16, 0, 16, 0, 0, 32, 0]);
  await assert.rejects(c.input([{ t: "move", x: 320, y: 0 }], size), /outside the screen/); await assert.rejects(c.input([{ t: "text", text: "ü" }], size), /US keyboard/); await assert.rejects(c.input([{ t: "move", x: 1, y: 1 }], { width: 300, height: 200 }), /screen size changed/);
  assert.equal(server.heard.length, 10);
});
test("a large screen is made smaller, and a click lands on the place it was meant for", async () => {
  const { server, c } = await meet({ width: 3840, height: 2160, zrle: true }), p = await c.frame(); assert.deepEqual([p.width, p.height], [1920, 1080]);
  await c.input([{ t: "move", x: 1919, y: 1079 }], p); await until(() => server.heard.length === 1); assert.deepEqual(server.heard[0], { mask: 0, x: 3839, y: 2159 });
});
test("a new size of the screen comes with a new picture", async () => {
  const { server, c } = await meet(), p = await c.frame(); server.resize(400, 300);
  let q = p; for (let i = 0; i < 20 && q.width !== 400; i++) q = await c.frame({ after: q.seq, waitMs: 500 }); assert.deepEqual([q.width, q.height], [400, 300]);
  await assert.rejects(c.input([{ t: "text", text: "a" }], p), /screen size changed/); assert.equal(server.heard.length, 0, "keys count for a picture, too"); await c.input([{ t: "text", text: "a" }], q);
});
test("a picture says until when it is known to be the screen: not while a newer one or a new size is on its way", async () => {
  const pause = (ms: number) => new Promise((r) => setTimeout(r, ms)), { server, c } = await meet(), p = await c.frame(); await c.link.checked; await pause(50);
  const now = async (o?: object) => { const asked = performance.now(), q = await c.frame(o); return { q, asked, old: asked - q.at! }; };
  const calm = await now({ after: p.seq, waitMs: 100 }); assert.equal(calm.q.seq, p.seq); assert.ok(calm.old <= 0, `nothing is on its way, and yet it is ${calm.old} ms old`);
  for (const [begin, end] of [[() => { server.stuck(true); server.paint(0xff8800); }, () => server.stuck(false)], [() => { server.empty(true); server.resize(400, 300); }, () => server.empty(false)]]) {
    const before = (await now()).q.seq, began = performance.now(); begin(); await pause(300);
    for (let i = 0; i < 3; i++) { const { q } = await now({ after: before, waitMs: 60 }); assert.equal(q.seq, before); assert.ok(q.at! < began + 50, `known up to ${Math.round(q.at! - began)} ms after it began to change`); }
    end(); const { q } = await now({ after: before, waitMs: 2000 }); assert.notEqual(q.seq, before); await pause(50); assert.ok((await now()).old <= 0, "known again");
  }
  c.end(); await c.gone;
});
test("a screen that never rests is still known up to shortly before", async () => {
  const { server, c } = await meet({ width: 1280, height: 800 }), p = await c.frame(); await c.link.checked; let n = 0; const t = setInterval(() => server.paint(++n), 5);
  // For two seconds, and the one in the middle counts: a busy Mac may hold up single pictures, but if nothing were known any more, they would all get older and older. And at the end one has to be fresh again, so that it did not stop on the way.
  const ages: number[] = [], began = performance.now(); let seq = p.seq;
  const age = async () => { const asked = performance.now(), q = await c.frame({ after: seq, waitMs: 100 }); seq = q.seq; assert.ok(Number.isFinite(q.at), "it says until when it is known"); return asked - q.at!; };
  try {
    while (performance.now() - began < 2000 || ages.length < 5) ages.push(await age());
    ages.sort((a, b) => a - b); assert.ok(ages[ages.length >> 1]! < 500, `${ages.map(Math.round)} ms old`);
    await new Promise((r) => setTimeout(r, 600)); let last = Infinity; for (const end = performance.now() + 5000; last >= 500 && performance.now() < end; ) last = await age(); assert.ok(last < 500, `${Math.round(last)} ms old at the end`);
  } finally { clearInterval(t); }
  c.end(); await c.gone;
});
test("nothing goes out for a picture of another layout, also if both look equally large here", async () => {
  const { server, c } = await meet({ width: 3840, height: 2160, zrle: true }), p = await c.frame(); server.resize(2560, 1440); const q = await c.frame({ after: p.seq, waitMs: 3000 });
  assert.deepEqual([p.width, p.height], [q.width, q.height]); assert.ok(q.seq > p.seq); await assert.rejects(c.input([{ t: "move", x: 1919, y: 1079 }], p), /screen size changed/); await c.input([{ t: "move", x: 1919, y: 1079 }], q);
  await until(() => server.heard.length === 1); assert.deepEqual(server.heard, [{ mask: 0, x: 2559, y: 1439 }]);
});
test("a computer that has the screen drawn a thousand times over is left", async () => {
  const { server, c } = await meet(); await c.link.checked; let said = ""; c.link.dropped((w) => { said = w; });
  const one = Buffer.alloc(16); one.writeUInt16BE(320, 4); one.writeUInt16BE(200, 6); one.writeInt32BE(1, 8); server.write(Buffer.concat([Buffer.from([0, 0, 3, 232]), ...Array<Buffer>(1000).fill(one)])); await until(() => !!said); assert.match(said, /far too much/); c.end(); await c.gone;
});
test("what a small part of the picture unpacks to counts as work, also if nothing is drawn from it", async () => {
  const { server, c } = await meet(); await c.link.checked; let said = ""; c.link.dropped((w) => { said = w; });
  const much = deflateRawSync(Buffer.concat([Buffer.from([1, 1, 2, 3]), Buffer.alloc(65000)]), { finishFlush: constants.Z_SYNC_FLUSH }), parts = [Buffer.from([0, 0, 3, 232])];
  for (let i = 0; i < 1000; i++) { const body = i ? much : Buffer.concat([Buffer.from([0x78, 1]), much]), head = Buffer.alloc(16); head.writeUInt16BE(1, 4); head.writeUInt16BE(1, 6); head.writeInt32BE(16, 8); head.writeUInt32BE(body.length, 12); parts.push(head, body); }
  server.write(Buffer.concat(parts)); await until(() => !!said); assert.match(said, /far too much/); c.end(); await c.gone;
});
test("after a new size an answer without a picture in it does not count: nothing goes out until the screen is really there", async () => {
  const { server, c } = await meet(), p = await c.frame(); await c.link.checked; server.empty(true); server.resize(400, 300); await new Promise((r) => setTimeout(r, 300));
  const q = await c.frame({ after: p.seq, waitMs: 200 }); assert.deepEqual([q.seq, q.width], [p.seq, 320]); for (const on of [p, { width: 400, height: 300 }]) await assert.rejects(c.input([{ t: "text", text: "a" }], on), /screen size changed/); assert.equal(server.heard.length, 0);
  server.empty(false); const n = await c.frame({ after: p.seq, waitMs: 3000 }); assert.deepEqual([n.width, n.height], [400, 300]); await c.input([{ t: "text", text: "a" }], n); await until(() => server.heard.length === 2);
});
test("the check for this Mac needs every part of the screen anew, and an end", async () => {
  const a = await meet({ look: async (frame) => { a0.half(); await frame(); return ""; } }), a0 = a.server; await assert.rejects(a.c.link.checked, /does not send a new picture/); await until(() => !a0.open());
  const b = await meet({ look: () => new Promise(() => {}), patience: 200 }); await assert.rejects(b.c.link.checked, /could not check in time/); await until(() => !b.server.open());
});
test("the check for this Mac gets a picture that was asked for anew", async () => {
  let seqs: number[] = []; const { server, c } = await meet({ look: async (frame) => { const before = server.full(); server.quiet(0x123456); const p = await frame(); assert.ok(server.full() >= before + 2); seqs.push(p.seq); return ""; } });
  await c.link.checked; assert.ok(seqs[0] > 1, "what the server had not told by itself is in it"); c.end(); await c.gone;
});
test("Stop lets go of what is pressed and disconnects, also in the middle of a long input", async () => {
  const { server, c } = await meet(), size = { width: 320, height: 200 }; await c.frame();
  const going = c.input([{ t: "key", down: true, key: "shift" }, { t: "down", x: 1, y: 1, button: "left" }, { t: "pause", ms: 20000 }, { t: "text", text: "never" }], size); going.catch(() => {});
  await until(() => server.heard.some((h) => "mask" in h && h.mask === 1)); const t = Date.now(); c.end(); await assert.rejects(going); await c.gone; assert.ok(Date.now() - t < 1500);
  await until(() => !server.open()); assert.deepEqual(server.heard.slice(-2), [{ down: false, key: 0xffe1 }, { mask: 0, x: 1, y: 1 }]);
});
test("a write that is stuck is given up after five seconds, but not after Stop", async () => {
  const main = join(bin, "stuck", "main.swift"), run = promisify(execFile); mkdirSync(join(bin, "stuck"));
  writeFileSync(main, `import Darwin\nimport Foundation\nfunc stuck(_ stop: Bool) -> String {
    var s: [Int32] = [0, 0]; socketpair(AF_UNIX, SOCK_STREAM, 0, &s); var t = timeval(tv_sec: 1, tv_usec: 0); setsockopt(s[0], SOL_SOCKET, SO_SNDTIMEO, &t, socklen_t(MemoryLayout<timeval>.size))
    let other = s[1], all = 1 << 20, line = Line(s[0]); line.ending = { stop }
    Thread.detachNewThread { usleep(6_200_000); var b = [UInt8](repeating: 0, count: all), n = 0; while n < all { let k = Darwin.read(other, &b, all); if k <= 0 { break }; n += k } }
    do { try line.write([UInt8](repeating: 1, count: all)); return "out" } catch { return "lost" }
}\nlet done = DispatchGroup(); var one = "", two = ""\nDispatchQueue.global().async(group: done) { one = stuck(false) }\nDispatchQueue.global().async(group: done) { two = stuck(true) }\ndone.wait(); print(one, two)\n`);
  await run("swiftc", ["-swift-version", "5", "Sources/remote/Line.swift", main, "-o", join(bin, "stuck", "run")]); assert.equal((await run(join(bin, "stuck", "run"))).stdout.trim(), "lost out");
});
test("Stop also lets go while the other side has not taken everything yet", async () => {
  const { server, c } = await meet(), size = { width: 320, height: 200 }; await c.frame(); await c.input([{ t: "key", down: true, key: "shift" }], size); server.deaf(true);
  let done = 0; const many = Array.from({ length: 20000 }, (_, i) => ({ t: "move" as const, x: i % 320, y: 1 })), going: Promise<unknown>[] = []; for (let i = 0; i < 40 && done === i; i++) { going.push(c.input(many, size).then(() => { done++; }, () => {})); await new Promise((r) => setTimeout(r, 150)); }
  assert.ok(done < going.length, "it waits for the other side"); c.end(); await new Promise((r) => setTimeout(r, 200)); server.deaf(false); await c.gone; await until(() => !server.open()); assert.ok(server.heard.some((h) => "key" in h && !h.down && h.key === 0xffe1));
});
test("a wheel that was turning when the connection broke is let go by the next one, and a much larger screen is no reason to leave", async () => {
  const { server, c } = await meet({ width: 800, height: 600 }), p = await c.frame(); await c.link.checked; let lost = false; c.link.dropped(() => { lost = true; });
  const going = c.input([{ t: "wheel", x: 799, y: 599, dx: 0, dy: 900 }], p); going.catch(() => {}); await until(() => server.heard.length > 6); server.drop(); await until(() => lost); await assert.rejects(going); server.heard.length = 0; server.resize(320, 200);
  await c.link.again(); await until(() => server.heard.length === 1); assert.deepEqual(server.heard, [{ mask: 0, x: 319, y: 199 }], "inside the screen as it is now");
  const before = await c.frame(); server.resize(4096, 2160); const q = await c.frame({ after: before.seq, waitMs: 5000 }); assert.deepEqual([q.width, q.height], [1920, 1013]); c.end(); await c.gone;
});
test("a new size in the middle of a long turn of the wheel ends it, with the wheel let go", async () => {
  const { server, c } = await meet(), p = await c.frame(); const going = c.input([{ t: "wheel", x: 300, y: 190, dx: 0, dy: 900 }], p); going.catch(() => {}); await until(() => server.heard.length > 6);
  server.empty(true); server.resize(200, 100); await assert.rejects(going, /size changed/); const n = server.heard.length; await new Promise((r) => setTimeout(r, 100)); assert.ok(server.heard.length <= n + 2); assert.equal((server.heard.at(-1) as { mask: number }).mask, 0); c.end(); await c.gone;
});
test("release stops what is on its way", async () => {
  const { server, c } = await meet(); await c.frame(); const going = c.input([{ t: "down", x: 1, y: 1, button: "left" }, { t: "pause", ms: 20000 }], { width: 320, height: 200 }); going.catch(() => {});
  await until(() => server.heard.length === 1); await c.release(); await assert.rejects(going, /cancelled/); await until(() => server.heard.length === 2); assert.deepEqual(server.heard.at(-1), { mask: 0, x: 1, y: 1 });
});
test("a lost connection is told once, before what is on its way fails; the next one lets go of the keys and counts its pictures on", async () => {
  const { server, c, asked } = await meet(), p = await c.frame(), order: string[] = []; await c.link.checked; c.link.dropped((w) => order.push(w));
  const going = c.input([{ t: "key", down: true, key: "alt" }, { t: "pause", ms: 20000 }], p); going.catch(() => order.push("input"));
  await until(() => server.heard.length === 1); server.drop(); await until(() => order.length === 2); assert.match(order[0], /connection/); assert.equal(order[1], "input");
  await assert.rejects(c.frame(), /connection/); assert.equal(asked(), 1); assert.equal(server.heard.length, 1);
  await c.link.again(); assert.equal(asked(), 2); await until(() => server.heard.length === 2); assert.deepEqual(server.heard[1], { down: false, key: 0xffe9 });
  const q = await c.frame({ after: p.seq }); assert.ok(q.seq > p.seq); c.end(); await c.gone;
});
test("what was pressed is let go also after several lost connections, with the sign it was pressed with", async () => {
  let checks = 0; const { server, c } = await meet({ look: async (frame) => { if (++checks === 2) { server.drop(); await new Promise((r) => setTimeout(r, 100)); } await frame(); return ""; } }), p = await c.frame(); await c.link.checked;
  await c.input([{ t: "key", down: true, key: "shift" }, { t: "key", down: true, key: "b" }], p); await until(() => server.heard.length === 2); server.drop(); await until(() => !server.open()); for (let i = 0, lost = false; i < 500 && !lost; i++) { lost = await c.frame().then(() => false, () => true); await new Promise((r) => setTimeout(r, 5)); }
  await assert.rejects(c.link.again()); assert.equal(server.heard.length, 2); await c.link.again(); await until(() => server.heard.length === 4); assert.deepEqual(server.heard.slice(2), [{ down: false, key: 0x42 }, { down: false, key: 0xffe1 }]); c.end(); await c.gone;
});
test("what was pressed is told even if the app asks for a picture before it has read that the connection is lost", async () => {
  const { server, c } = await meet(), p = await c.frame(); await c.link.checked; await c.input([{ t: "key", down: true, key: "shift" }], p); await until(() => server.heard.length === 1);
  server.drop(); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);      // the app is busy, and the helper is done meanwhile
  await assert.rejects(c.frame()); await c.link.again(); await until(() => server.heard.length === 2); assert.deepEqual(server.heard[1], { down: false, key: 0xffe1 }); c.end(); await c.gone;
});
test("no way back: again says why, and can be tried once more", async () => {
  const { server, c } = await meet(); await c.frame(); await c.link.checked; server.close(); await until(() => !server.open()); let lost = false; c.link.dropped(() => { lost = true; }); await until(() => lost).catch(() => {});
  await assert.rejects(c.link.again(), /Nothing answers/); await assert.rejects(c.link.again(), /Nothing answers/); c.end(); await c.gone;
});
test("a computer that turns out to be this Mac is left before anything goes on", async () => {
  const { server, c } = await meet({ look: async (frame) => { await frame(); return "This is your own Mac."; } }); await assert.rejects(c.link.checked, /own Mac/); assert.equal(await c.gone, "This is your own Mac."); await until(() => !server.open());
});
test("the password is in no argument of the helper", async () => {
  const { c } = await meet({ password: "quite53c", with: "quite53c" }); await c.frame(); const mine = execFileSync("ps", ["-axww", "-o", "args"], { maxBuffer: 1 << 26 }).toString().split("\n").filter((l) => l.startsWith(bin)); assert.ok(mine.length); assert.ok(!mine.some((l) => l.includes("quite53c"))); c.end();
});
});
// By themselves: they stop the helper that came since. Those of earlier tests may still run, and the highest number is not always the newest: they start again at the front.
const helpers = () => execFileSync("ps", ["-axww", "-o", "pid,ppid,args"]).toString().split("\n").map((l) => l.trim().split(/\s+/)).filter((l) => Number(l[1]) === process.pid && l[2].startsWith(bin)).map((l) => Number(l[0]));
test("a press without an answer is let go where it was, whatever should have come after it", async () => {
  const had = helpers(), { server, c } = await meet({ limit: 300 }), p = await c.frame(); await c.link.checked;
  const going = c.input([{ t: "down", x: 50, y: 40, button: "left" }, { t: "pause", ms: 20000 }, { t: "wheel", x: 220, y: 140, dx: 0, dy: 1 }, { t: "up", x: 220, y: 140, button: "left" }], p); going.catch(() => {}); await until(() => server.heard.length === 1); server.heard.length = 0;
  const came = helpers().filter((h) => !had.includes(h)); assert.equal(came.length, 1); process.kill(came[0], "SIGSTOP"); await assert.rejects(c.frame());
  // The line breaks again before the next helper knows that its release has arrived: what is let go of once more is not pressed for that either.
  await c.link.again(); await until(() => server.heard.length > 0); assert.equal(server.heard.length, 1); const wheel = c.input([{ t: "down", x: 50, y: 40, button: "left" }, { t: "wheel", x: 50, y: 40, dx: 0, dy: 900 }], await c.frame()); wheel.catch(() => {}); await until(() => server.heard.length > 6); let lost = false; c.link.dropped(() => { lost = true; }); server.drop(); await until(() => lost); await assert.rejects(wheel); server.heard.length = 0;
  await c.link.again(); await until(() => server.heard.length > 0); assert.equal(server.heard.length, 1); assert.ok(server.heard.every((h) => "x" in h && h.x === 50 && h.y === 40 && !h.mask), JSON.stringify(server.heard)); c.end(); await c.gone;
});
test("a helper that no longer answers counts as a lost connection, and the next one works", async () => {
  const had = helpers(), { server, c } = await meet({ limit: 300 }), p = await c.frame(); await c.link.checked; const said: string[] = []; c.link.dropped((w) => said.push(w));
  await c.input([{ t: "key", down: true, key: "shift" }, { t: "key", down: true, key: "x" }, { t: "key", down: true, key: "alt" }, { t: "down", x: 9, y: 8, button: "left" }], p);
  // What moves with the button down counts for the place. A batch that is refused lets go of nothing, and nobody knows how far one without an answer got.
  await c.input([{ t: "move", x: 130, y: 80 }], p); await assert.rejects(c.input([{ t: "key", down: false, key: "alt" }, { t: "text", text: "ü" }], p), /US keyboard/); const going = c.input([{ t: "pause", ms: 20000 }, { t: "move", x: 220, y: 140 }, { t: "key", down: false, key: "shift" }], p); going.catch(() => {}); await until(() => server.heard.length === 5); server.heard.length = 0;
  const came = helpers().filter((h) => !had.includes(h)); assert.equal(came.length, 1); process.kill(came[0], "SIGSTOP"); await assert.rejects(c.frame({ after: p.seq, waitMs: 100 })); assert.equal(said.length, 1); assert.match(said[0], /no answer/); await until(() => !server.open());
  await c.link.again(); assert.deepEqual([0xffe1, 0xffe9, 0x78, 0x58].map((key) => server.heard.some((h) => "key" in h && !h.down && h.key === key)), [true, true, true, true], "Shift, Alt and the key are let go, with either sign"); assert.deepEqual(server.heard.filter((h) => "mask" in h), [{ mask: 0, x: 130, y: 80 }]); assert.ok(!server.heard.some((h) => "key" in h && h.down));
  assert.ok((await c.frame()).seq > p.seq); c.end(); await c.gone;
});
