// The helper for Windows computers against an RDP server of the test. Needs Rust. Run: node --test test/rdp.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { DesktopJob } from "../src/core/desktop.ts";
import type { StartBrain } from "../src/core/loop.ts";
import type { HostInput } from "../src/core/machine.ts";
import type { Reader } from "../src/core/screen.ts";
import type { Place } from "../src/platform/place.ts";
import { connectTo, type Address, type Guard, type NotConnected } from "../src/platform/remote-mac.ts";
import { between, buildRdp, elsewhere, fakeRdp, kindOf, noRust, other, piece, printOf, shareId } from "./fake-rdp.ts";

const bin = mkdtempSync(join(tmpdir(), "rdp-")), place = { bin } as Place, open: (() => void)[] = [];
const until = async (f: () => unknown, ms = 5000) => { for (const end = Date.now() + ms; !f();) { if (Date.now() > end) throw new Error(`it never came: ${f}`); await new Promise((r) => setTimeout(r, 5)); } };
const connect = (port: number, o: Partial<Address> & { look?: Guard["check"] } = {}) => { const { look, ...to } = o, c = connectTo(place, async () => ({ kind: "rdp", host: "127.0.0.1", port, user: "tester", password: "right", fingerprint: printOf(bin), ...to }), () => ({ check: look ?? (async () => ""), end: () => {} })); open.push(c.end); c.link.checked.catch(() => {}); return c; };
const server = async (o: Parameters<typeof fakeRdp>[1] = {}) => { const s = await fakeRdp(bin, o); open.push(s.close); return s; };
const meet = async (o: Parameters<typeof fakeRdp>[1] = {}, to: Parameters<typeof connect>[1] = {}) => { const s = await server(o); return { s, c: connect(s.port, to) }; };
/** Why it does not connect, with the code for the settings. */
const refused = async (c: ReturnType<typeof connect>) => c.link.checked.then(() => assert.fail("it connected"), (e: NotConnected) => e);
const keys = (heard: Record<string, any>[]) => heard.filter((v) => "key" in v || "unicode" in v).map((v) => `${"unicode" in v ? String.fromCharCode(v.unicode) : `${v.far ? "far " : ""}${v.key}`} ${v.down ? "down" : "up"}`);
const press = (key: string): HostInput[] => [{ t: "key", key, down: true }, { t: "key", key, down: false }];

describe("Windows computers", { concurrency: 4, skip: elsewhere || noRust }, () => {
  before(() => buildRdp(bin)); after(() => { for (const f of open) f(); rmSync(bin, { recursive: true, force: true }); });

  test("without a confirmed certificate, or with another one, nobody signs in, and the one it showed comes back", async () => {
    for (const [fingerprint, cert, says] of [["", "first", /not confirmed yet/], [printOf(bin), "second", /another certificate.*Nothing was sent/]] as const) {
      const { s, c } = await meet({ cert }, { fingerprint }), e = await refused(c); assert.equal(e.code, "certificate"); assert.match(e.message, says); assert.equal(e.fingerprint, printOf(bin, cert)); await c.gone; assert.deepEqual(s.heard.filter((v) => !v.gone), []);
    }
  });
  test("what goes out before the encryption names nobody", async () => {
    let first = Buffer.alloc(0); const plain = createServer((s) => { s.on("error", () => {}); s.on("data", (d) => { first = Buffer.concat([first, d as Buffer]); s.end(); }); }); await new Promise<void>((r) => plain.listen(0, "127.0.0.1", r)); open.push(() => plain.close());
    await refused(connect((plain.address() as AddressInfo).port, { user: "anna.muster" })); assert.ok(first.length > 10); for (const word of ["anna", "right", "tester"]) for (const code of ["latin1", "utf16le"] as const) assert.ok(!first.includes(Buffer.from(word, code)), word);
  });
  test("says what is wrong, and takes nothing weaker instead", async () => {
    for (const [o, to, code, says] of [
      [{}, { password: "wrong" }, "password", /did not accept this user name and password/], [{ nla: false }, {}, "security", /Network Level Authentication/], [{ refuse: "0xc0000234" }, {}, "password", /locked/],
      [{ refuse: "0xc0000072" }, {}, "password", /disabled|switched off/], [{ refuse: "0xc0000224" }, {}, "password", /has expired/],
    ] as const) { const { s, c } = await meet(o, to), e = await refused(c); assert.equal(e.code, code, e.message); assert.match(e.message, says); assert.ok(!s.heard.some((v) => "client" in v), "no session"); }
    const other = createServer((s) => { s.on("error", () => {}); s.end("HTTP/1.1 400 Bad\r\n\r\n"); }); await new Promise<void>((r) => other.listen(0, "127.0.0.1", r)); open.push(() => other.close()); const { port } = other.address() as AddressInfo;
    assert.match((await refused(connect(port))).message, /RDP|Remote Desktop/); other.close(); assert.match((await refused(connect(port))).message, /Nothing answers on port/);
  });
  test("shows the screen, and asks for no sound, clipboard, drives or printers", async () => {
    const { s, c } = await meet(), p = await c.frame(); await c.link.checked; assert.deepEqual([p.width, p.height, p.jpeg.subarray(0, 2).toString("hex"), c.link.writes!()], [1280, 800, "ffd8", true]);
    const hello = s.heard.find((v) => "client" in v)!; assert.match(hello.flags, /NO_AUDIO_PLAYBACK/); assert.equal(hello.token, null); assert.deepEqual(s.heard.find((v) => "asks" in v)!.asks, [1280, 800]);
    s.tell({ paint: [100, 100, 200, 100, 0xff0000] }); const q = await c.frame({ after: p.seq, waitMs: 2000 }); assert.ok(q.seq > p.seq); c.end(); await c.gone; await until(() => s.heard.some((v) => v.gone));
  });
  test("text arrives as it is, keys by their place, and a click where it was meant", async () => {
    const { s, c } = await meet(), { width, height } = await c.frame(), size = { width, height }; s.heard.length = 0;
    await c.input([{ t: "text", text: "Aü€\n" }, ...press("left"), { t: "key", key: "ctrl", down: true }, ...press("c"), { t: "key", key: "ctrl", down: false }, { t: "move", x: 7, y: 8 }, { t: "down", x: 7, y: 8, button: "right" }, { t: "up", x: 7, y: 8, button: "right" }, { t: "wheel", x: 7, y: 8, dx: 0, dy: 1 }], size);
    await until(() => s.heard.filter((v) => v.mouse).length >= 4); assert.deepEqual(keys(s.heard), ["A", "ü", "€"].flatMap((k) => [`${k} down`, `${k} up`]).concat("28 down", "28 up", "far 75 down", "far 75 up", "29 down", "46 down", "46 up", "29 up")); assert.match(s.heard.filter((v) => v.mouse).map((v) => v.mouse).join(), /Move.*7.*8.*Right, pressed: true.*Right, pressed: false.*Scroll/);
    s.heard.length = 0; await c.input([{ t: "key", key: "shift", down: true }], size); await c.release(); await until(() => keys(s.heard).length === 2); assert.deepEqual(keys(s.heard), ["42 down", "42 up"]);
  });
  test("a new size is told, and nothing meant for the old one goes out", async () => {
    const { s, c } = await meet(), p = await c.frame(); s.tell({ size: [1024, 768] }); let q = p; await until(async () => q.width === 1024 || (q = await c.frame())); while (q.width !== 1024) q = await c.frame({ after: q.seq, waitMs: 500 });
    s.heard.length = 0; await assert.rejects(c.input(press("a"), { width: 1280, height: 800 }), /screen size changed/); await c.input(press("b"), { width: 1024, height: 768 }); await until(() => keys(s.heard).length === 2); assert.deepEqual(keys(s.heard), ["b down", "b up"].map((k) => (s.heard.some((v) => "unicode" in v) ? k : `48 ${k.split(" ")[1]}`)));
  });
  test("somebody who signs in there takes the screen over, and the next connection lets go of what was pressed", async () => {
    const { s, c } = await meet(), { width, height } = await c.frame(); await c.link.checked; const lost = new Promise<string>((r) => c.link.dropped(r));
    await c.input([{ t: "key", key: "shift", down: true }], { width, height }); s.tell({ end: "taken" }); assert.match(await lost, /Somebody else has signed in.*Continue takes it back/); await assert.rejects(c.frame()); s.heard.length = 0;
    await c.link.again(); assert.equal((await c.frame()).width, 1280); await until(() => keys(s.heard).includes("42 up")); assert.ok(!keys(s.heard).some((k) => k.endsWith("down")));
  });
  test("without a new picture of the whole screen nobody can tell that it is not this Mac, so it is not used", async () => {
    const s = await server(); s.tell({ quiet: true }); const c = connect(s.port, { look: async (frame) => { await frame(); return ""; } }); assert.equal((await c.frame()).width, 1280);
    const clock = setInterval(() => s.tell({ paint: [1200, 780, 40, 10, Date.now() % 0xffffff] }), 200); assert.match((await refused(c)).message, /does not send a new picture/); clearInterval(clock);
  });
  test("a computer that breaks off, or never comes to an end, pauses the job", async () => {
    const big = Buffer.alloc(30000), broken: [RegExp, (b: Awaited<ReturnType<typeof between>>, s: Awaited<ReturnType<typeof server>>) => void][] = [
      [/stopped in the middle/, (b) => b.send(Buffer.from([0, 0x90, 0, 1]))], [/stopped in the middle/, (b) => b.send(piece(2, big))], [/closed the connection/, (b) => b.bye()], [/closed the connection/, (b) => { b.send(piece(2, big)); b.bye(); }],
      [/could not be read/, (b) => { b.send(piece(2, big)); for (let n = 0; n < 500; n++) b.send(piece(3, big)); }], [/does not send a picture/, (b, s) => { blind = true; s.tell({ size: [1024, 768] }); }],
    ]; let blind = false;
    await Promise.all(broken.map(async ([says, cut], i) => {
      const s = await server(), b = await between(bin, s.port, (m, from) => (blind && i === broken.length - 1 && from === "server" && m[0] === 0 ? null : m)), c = connect(b.port); open.push(b.close); await c.link.checked; const p = await c.frame(); assert.equal(p.width, 1280);
      const lost = new Promise<string>((r) => c.link.dropped(r)); cut(b, s); assert.match(await lost, says); await assert.rejects(c.frame());
    }));
  });
  test("an answer to the sign-in that never ends is given up at once", async () => {
    const s = await server(), b = await between(bin, s.port, undefined, Buffer.concat([Buffer.from([0x30, 0x84, 0x3f, 0xff, 0xff, 0xff]), Buffer.alloc(1 << 20)])), t = performance.now(); open.push(b.close); assert.match((await refused(connect(b.port))).message, /no Remote Desktop/); assert.ok(performance.now() - t < 5000);
  });
  test("a new picture is whole and of one screen, also when the size changes while it is asked for", async () => {
    // Two messages ask for one picture. One that comes while the server sets its screen up is lost, as the server of the test cannot take it then.
    const s = await server(); let n = 0, done = 0, busy = false; const b = await between(bin, s.port, (m, from) => {
      const what = kindOf(m); if (what === "data 40") busy = false; if (from === "client" && what === "data 35") { n++; if (busy) return null; }
      if (m[0] === 0 && from === "server" && n % 6 === 0 && n > done && n < 60) { done = n; busy = true; s.tell({ size: n % 12 ? [1024, 768] : [1280, 800] }); } return m;
    }); open.push(b.close);
    const c = connect(b.port), looks = new Map<number, string>(), all: [number, string][] = []; await c.link.checked; 
    // Meanwhile somebody else looks as well. No picture is older than the one before it.
    let last = 0, over = false; const keep = (p: Awaited<ReturnType<typeof c.frame>>) => { assert.ok(p.seq >= last, `${p.seq} after ${last}`); last = p.seq; all.push([p.width, p.jpeg.toString("latin1")]); }, others = Promise.all([0, 1, 2].map(async () => { while (!over) { keep(await c.frame()); await new Promise((r) => setImmediate(r)); } }));
    for (let i = 0; i < 12; i++) keep(await c.frame({ fresh: true } as object)); over = true; await others;
    assert.ok(n >= 48); assert.equal(new Set(all.map(([w]) => w)).size, 2); n = 60; for (const size of [[1280, 800], [1024, 768]]) { s.tell({ size }); let p = await c.frame(); while (p.width !== size[0]) p = await c.frame({ after: p.seq, waitMs: 500 }); looks.set(p.width, p.jpeg.toString("latin1")); }
    for (const [w, jpeg] of all) assert.ok(jpeg === looks.get(w), `a picture of ${w} is not what the screen shows`);
  });
  test("until the first picture of a new size is there, the last one counts, not an empty one", async () => {
    const s = await server(), plain = connect(s.port), { jpeg } = await plain.frame(); plain.end(); await plain.gone; let blind = false, ready = false;
    const b = await between(bin, s.port, (m, from) => { if (blind && kindOf(m) === "data 40") ready = true; return blind && from === "server" && m[0] === 0 ? null : m; }), c = connect(b.port); open.push(b.close); await c.link.checked;
    blind = true; s.tell({ size: [1024, 768] }); await until(() => ready); await new Promise((r) => setTimeout(r, 100)); const p = await c.frame(); assert.deepEqual([p.width, p.height], [1280, 800]); assert.ok(p.jpeg.equals(jpeg));
  });
  test("what the computer says about itself with a new size counts from then on", async () => {
    let anew = false; const asked: number[] = [], s = await server(), b = await between(bin, s.port, (m, from) => { if (from === "client" && kindOf(m) === "data 35") asked.push(shareId(m)); return anew && from === "server" && kindOf(m) === "demand" ? other(m, 0x5a5b5c5d, false) : m; });
    const c = connect(b.port, { look: async (frame) => { await frame(); return ""; } }); open.push(b.close); await c.link.checked; let p = await c.frame(); assert.equal(c.link.writes!(), true); const before = asked.length; assert.ok(before > 0);
    anew = true; s.tell({ size: [1024, 768] }); await until(async () => p.width === 1024 || (p = await c.frame())); while (p.width !== 1024) p = await c.frame({ after: p.seq, waitMs: 500 }); assert.equal(c.link.writes!(), false);
    await c.frame({ fresh: true } as object); assert.ok(asked.length > before); assert.ok(asked.slice(before).every((id) => id === 0x5a5b5c5d)); await assert.rejects(c.input([{ t: "text", text: "ü" }], p), /US keyboard/);
    s.heard.length = 0; await c.input([{ t: "text", text: "a" }], p); await until(() => keys(s.heard).length === 2); assert.deepEqual(keys(s.heard), ["30 down", "30 up"]);
  });
  test("it is not used if it turns out to be this Mac", async () => {
    const { s, c } = await meet({}, { look: async () => "This is the screen of this Mac." }); assert.match((await refused(c)).message, /this Mac/); await until(() => s.heard.some((v) => v.gone));
  });
  test("a job types letters no US keyboard has, pauses when the computer is gone, and never connects to one with another certificate", async () => {
    const reader = { words: async () => ({ words: [], lines: [], width: 1280, height: 800 }), changed: async () => ({ columns: 0, all: 0 }), cut: async () => "", end: () => {} } as unknown as Reader; let hands!: Parameters<StartBrain>[0];
    const brain = ((h: typeof hands) => { hands = h; return new Proxy({}, { get: (_, k) => (k === "run" ? () => new Promise(() => {}) : () => {}) }); }) as unknown as StartBrain;
    const s = await server(); let { port } = s; const c = connectTo(place, async () => ({ kind: "rdp", host: "127.0.0.1", port, user: "tester", password: "right", fingerprint: printOf(bin) }), () => ({ check: async () => "", end: () => {} })); open.push(c.end);
    const job = new DesktopJob("Write a greeting", () => c, brain, undefined, undefined, null, () => reader), yes = async () => { await until(() => job.state.ask); job.reply(job.state.ask!.id, true, true); }; await until(() => job.state.status === "running"); s.heard.length = 0;
    const typed = hands('type "Grüße"'); await yes(); assert.equal(await typed, ""); await until(() => keys(s.heard).length === 10); assert.equal(keys(s.heard).filter((k) => k.endsWith("down")).map((k) => k[0]).join(""), "Grüße");
    const t = await server({ cert: "second" }); s.close(); await until(() => job.state.status === "paused"); assert.match(job.state.notice, /keeps running. Continue connects again/);
    port = t.port; job.resume(); await until(() => /another certificate/.test(job.state.notice)); assert.equal(job.state.status, "paused"); assert.ok(!t.heard.some((v) => "client" in v)); job.stop(); await job.finished;
  });
});
