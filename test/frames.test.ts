// The way of real frames: a guest played by this file, the network stack of the helper, the real decisions, and servers on this Mac. No virtual machine. Needs swiftc.
import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createSocket } from "node:dgram";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type AddressInfo, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Duplex } from "node:stream";
import { after, before, test } from "node:test";
import { answer, Gate, HERE, readTarget, type Mode } from "../src/core/reach.ts";

const dir = mkdtempSync(join(tmpdir(), "frames-")), tool = join(dir, "frames"), GUEST = "192.0.2.2", MAC = Buffer.from("02aabbccddee", "hex");
const servers: Server[] = [], sockets: ReturnType<typeof createSocket>[] = [], running: ChildProcess[] = [];
before(() => { execFileSync("swiftc", ["-O", "-parse-as-library", "-swift-version", "5", "test/frames.swift", "Sources/hangardive-vm/Stack.swift", "-o", tool]); });
after(() => { for (const p of running) p.kill(); for (const s of [...servers, ...sockets]) try { s.close(); } catch { /* closed already */ } rmSync(dir, { recursive: true, force: true }); });
async function serve(f: (s: Socket) => void, allowHalfOpen = true) { const s = createServer({ allowHalfOpen }, (c) => { c.on("error", () => {}); f(c); }); servers.push(s); await new Promise<void>((r) => s.listen(0, "127.0.0.1", r)); return (s.address() as AddressInfo).port; }

const ip4 = (a: string) => Buffer.from(a.split(".").map(Number)), from4 = (b: Buffer) => [...b].join(".");
const u16 = (...n: number[]) => { const b = Buffer.alloc(n.length * 2); n.forEach((x, i) => b.writeUInt16BE(x & 0xffff, i * 2)); return b; }, u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };
const sum = (b: Buffer) => { let s = 0; for (let i = 0; i < b.length; i += 2) s += b[i] * 256 + (b[i + 1] ?? 0); while (s > 65535) s = (s & 65535) + Math.floor(s / 65536); return ~s & 65535; };
const pseudo = (a: Buffer, b: Buffer, kind: number, n: number) => Buffer.concat([a, b, u16(kind, n)]);
type Got = { kind: number; from: string; to: string; body: Buffer; raw: Buffer };
/** One guest with one choice of the person. */
function guest(mode: Mode, targets: string[] = [], web: Record<string, string[]> = {}, small: number[] = []) {
  const p = spawn(tool, small.map(String), { stdio: ["pipe", "pipe", "inherit", "ignore", "pipe"] }), seen: string[] = [], got: Got[] = [], arps: Buffer[] = []; running.push(p);
  let rest = Buffer.alloc(0), wake = () => {}, hear: ((g: Got) => void) | null = null;
  answer(p.stdio[4] as Duplex, new Gate({ mode, only: targets.map(readTarget) }, (w, ok) => seen.push(`${w} ${ok ? "yes" : "no"}`), async (h) => { if (!web[h]) throw new Error(h.startsWith("later") ? "EAI_AGAIN" : "ENOTFOUND"); return web[h].map((address) => ({ address, family: 4 })); }));
  p.stdout!.on("data", (d: Buffer) => {
    rest = Buffer.concat([rest, d]);
    while (rest.length >= 4 && rest.length >= 4 + rest.readUInt32BE(0)) {
      const f = Buffer.from(rest.subarray(4, 4 + rest.readUInt32BE(0))); rest = rest.subarray(4 + f.length);
      if (f.readUInt16BE(12) === 0x806) { arps.push(f); wake(); continue; }
      const b = f.subarray(14, 14 + f.readUInt16BE(16)), kind = b[9], body = b.subarray(20), src = b.subarray(12, 16), dst = b.subarray(16, 20);
      assert.equal(sum(b.subarray(0, 20)), 0, "header checksum");
      if (kind === 1) assert.equal(sum(body), 0); else if (!(b.readUInt16BE(6) & 0x3fff)) assert.equal(sum(Buffer.concat([pseudo(src, dst, kind, body.length), body])), 0, "checksum");
      const g = { kind, from: from4(src), to: from4(dst), body, raw: b }; if (hear) hear(g); else got.push(g); wake();
    }
  });
  const raw = (f: Buffer) => { p.stdin!.write(Buffer.concat([u32(f.length), f])); };
  const ip = (kind: number, to: string, body: Buffer, from = GUEST, flags = 0) => {
    const h = Buffer.concat([Buffer.from([0x45, 0]), u16(20 + body.length, 7, flags), Buffer.from([64, kind, 0, 0]), ip4(from), ip4(to)]); h.writeUInt16BE(sum(h), 10);
    raw(Buffer.concat([Buffer.from("024844000001", "hex"), MAC, u16(0x800), h, body]));
  };
  const next = async (f: (g: Got) => boolean, ms = 3000) => { for (const end = Date.now() + ms; ;) { const i = got.findIndex(f); if (i >= 0) return got.splice(i, 1)[0]; if (Date.now() > end) throw new Error("no such packet"); await Promise.race([new Promise<void>((r) => (wake = r)), new Promise((r) => setTimeout(r, 50))]); } };
  const udp = (to: string, port: number, data: Buffer, from = 5000) => ip(17, to, Buffer.concat([u16(from, port, 8 + data.length, 0), data]));
  const ask = async (name: string, type = 1, server = HERE) => {
    const id = Math.floor(Math.random() * 65536); udp(server, 53, Buffer.concat([u16(id, 0x100, 1, 0, 0, 0), ...name.split(".").map((l) => Buffer.concat([Buffer.from([l.length]), Buffer.from(l)])), Buffer.from([0]), u16(type, 1)]), 6000);
    const a = await next((g) => g.kind === 17 && g.body.readUInt16BE(0) === 53 && g.body.readUInt16BE(8) === id); assert.equal(a.from, server);
    const n = a.body.readUInt16BE(14); return { code: a.body[11] & 15, ips: Array.from({ length: n }, (_, i) => from4(a.body.subarray(a.body.length - 16 * (n - i) + 12).subarray(0, 4))) };
  };
  const tcp = (to: string, port: number, from: number, seq: number, ack: number, flags: number, window = 65535, data = Buffer.alloc(0), options = Buffer.alloc(0)) => {
    const b = Buffer.concat([u16(from, port), u32(seq), u32(ack), Buffer.from([(20 + options.length) << 2, flags]), u16(window, 0, 0), options, data]); b.writeUInt16BE(sum(Buffer.concat([pseudo(ip4(GUEST), ip4(to), 6, b.length), b])), 16); ip(6, to, b);
  };
  /** The handshake alone. Null: reset. Undefined: silence. */
  const open = async (port: number, from: number, to = HERE, ms = 3000) => {
    tcp(to, port, from, 1000, 0, SYN);
    const a = await next((g) => g.kind === 6 && g.body.readUInt16BE(2) === from, ms).catch(() => undefined); if (!a) return undefined; if (a.body[13] & RST) return null;
    const ack = (a.body.readUInt32BE(4) + 1) >>> 0; tcp(to, port, from, 1001, ack, ACK); return ack;
  };
  return { p, seen, got, arps, raw, ip, next, udp, ask, tcp, open, listen: (f: typeof hear) => { hear = f; }, end: () => { p.stdin!.on("error", () => {}); p.kill(); } };
}
const FIN = 1, SYN = 2, RST = 4, ACK = 16;
/** A plain TCP client. `lose` throws a packet away, in one of the directions. */
async function talk(g: ReturnType<typeof guest>, port: number, send: Buffer<ArrayBuffer>, o: { from?: number; to?: string; lose?: (n: number) => boolean; window?: () => number; hurry?: boolean } = {}) {
  const from = o.from ?? 40000, to = o.to ?? HERE, lose = o.lose ?? (() => false); let n = 0, una = 1000, nxt = 1000, exp = 0, open = false, fin = false, finSent = false, done!: (b: Buffer | "reset") => void, moved = Date.now(), wnd = 0, scale = 0;
  const all: Buffer[] = [], over = new Promise<Buffer | "reset">((r) => (done = r));
  const out = (seq: number, flags: number, data?: Buffer<ArrayBuffer>) => { if (!lose(n++)) g.tcp(to, port, from, seq, exp, flags, o.window?.() ?? 65535, data); };
  const push = () => { while (nxt - 1001 < send.length && nxt - una < wnd) { const d = send.subarray(nxt - 1001, nxt - 1001 + Math.min(1460, wnd - (nxt - una))); out(nxt, ACK, d); nxt += d.length; } if (nxt - 1001 === send.length && !finSent && !o.hurry) { finSent = true; out(nxt++, ACK | FIN); } };
  const again = setInterval(() => { if (Date.now() - moved < 60) return; moved = Date.now(); if (!open) g.tcp(to, port, from, 1000, 0, SYN, 65535, undefined, Buffer.from([2, 4, 5, 180, 1, 3, 3, 0])); else if (nxt > una) { nxt = una; finSent = false; push(); } else out(nxt, ACK); }, 20);
  g.listen((p) => {
    if (p.kind !== 6 || p.from !== to || p.body.readUInt16BE(0) !== port || p.body.readUInt16BE(2) !== from || lose(n++)) return;
    const seq = p.body.readUInt32BE(4), ack = p.body.readUInt32BE(8), flags = p.body[13], head = (p.body[12] >> 4) * 4, data = p.body.subarray(head);
    if (flags & RST) return done("reset");
    if (flags & SYN) { if (!open) { open = true; exp = (seq + 1) >>> 0; una = nxt = 1001; scale = p.body.includes(Buffer.from([3, 3, 3]), 20) ? 3 : 0; } wnd = 65535; out(nxt, ACK); return push(); }
    if (ack > una && ack <= 1002 + send.length) { una = ack; nxt = Math.max(nxt, una); moved = Date.now(); } wnd = p.body.readUInt16BE(14) << scale;
    if (seq === exp && (data.length || flags & FIN)) { all.push(Buffer.from(data)); exp = (exp + data.length + (flags & FIN ? 1 : 0)) >>> 0; if (flags & FIN) fin = true; moved = Date.now(); }
    if (data.length || flags & FIN) out(nxt, ACK);
    push(); if (fin && una === 1002 + send.length || fin && o.hurry) done(Buffer.concat(all));
  });
  g.tcp(to, port, from, 1000, 0, SYN, 65535, undefined, Buffer.from([2, 4, 5, 180, 1, 3, 3, 0]));
  const r = await Promise.race([over, new Promise<never>((_, no) => setTimeout(() => no(new Error(`stuck: sent ${una - 1001} of ${send.length}, got ${all.reduce((s, b) => s + b.length, 0)}`)), 8000).unref())]).finally(() => clearInterval(again));
  g.listen(null); return r;
}
const hash = (b: Buffer | "reset") => (b === "reset" ? b : createHash("sha256").update(b).digest("hex"));

test("the guest gets one address, and every other one is behind us", async () => {
  const g = guest("internet"), dhcp = (kind: number, wanted = "") => { const b = Buffer.alloc(240); b[0] = b[1] = 1; b[2] = 6; b.writeUInt32BE(77, 4); MAC.copy(b, 28); b.writeUInt32BE(0x63825363, 236); const d = Buffer.concat([b, Buffer.from([53, 1, kind]), ...(wanted ? [Buffer.from([50, 4]), ip4(wanted)] : []), Buffer.from([255])]); g.ip(17, "255.255.255.255", Buffer.concat([u16(68, 67, 8 + d.length, 0), d]), "0.0.0.0"); return g.next((p) => p.kind === 17 && p.body.readUInt16BE(2) === 68); };
  const offer = await dhcp(1); assert.equal(from4(offer.body.subarray(24, 28)), GUEST); assert.equal(offer.body[250], 2); assert.ok(offer.body.includes(Buffer.from([3, 4, 192, 0, 2, 1]))); assert.ok(offer.body.includes(Buffer.from([6, 4, 192, 0, 2, 1])));
  assert.equal((await dhcp(3, GUEST)).body[250], 5); assert.equal((await dhcp(3, "192.168.64.9")).body[250], 6);
  const arp = (sender: string, target: string) => g.raw(Buffer.concat([Buffer.alloc(6, 255), MAC, u16(0x806, 1, 0x800, 0x604, 1), MAC, ip4(sender), Buffer.alloc(6), ip4(target)]));
  arp("0.0.0.0", GUEST); arp(GUEST, GUEST); arp("10.1.2.50", "10.1.2.9"); while (!g.arps.length) await new Promise((r) => setTimeout(r, 5));
  await new Promise((r) => setTimeout(r, 50)); assert.equal(g.arps.length, 1); assert.equal(from4(g.arps[0].subarray(28, 32)), "10.1.2.9"); assert.equal(from4(g.arps[0].subarray(38, 42)), "10.1.2.50");
  g.ip(1, HERE, Buffer.concat([Buffer.from([8, 0]), u16(0, 1, 1), Buffer.from("hello")])); assert.equal((await g.next((p) => p.kind === 1)).body[0], 0);
  g.ip(1, "8.8.8.8", Buffer.concat([Buffer.from([8, 0]), u16(0, 1, 1)])); const no = await g.next((p) => p.kind === 1); assert.deepEqual([...no.body.subarray(0, 2)], [3, 13]); g.end();
});
test("names: only permitted ones, from us whomever the guest asks, and only addresses", async () => {
  const g = guest("only", ["shop.example.com"], { "shop.example.com": ["93.184.215.14", "93.184.215.15"], "x.evil.example": ["93.184.215.16"] });
  assert.deepEqual(await g.ask("Shop.example.com"), { code: 0, ips: ["93.184.215.14", "93.184.215.15"] });
  assert.deepEqual(await g.ask("x.evil.example"), { code: 3, ips: [] }); assert.deepEqual(await g.ask("shop.example.com", 28), { code: 0, ips: [] }); assert.deepEqual(await g.ask("secret.evil.example", 16, "8.8.8.8"), { code: 3, ips: [] });
  assert.deepEqual(await g.ask("shop.example.com", 1, "8.8.8.8"), { code: 0, ips: ["93.184.215.14", "93.184.215.15"] });
  assert.deepEqual(g.seen, ["x.evil.example no", "secret.evil.example no"]); g.end();
  const h = guest("internet", [], { "a.example": ["93.184.215.14"] }); assert.equal((await h.ask("later.example")).code, 2); assert.equal((await h.ask("nowhere.example")).code, 3); assert.equal((await h.ask("a.example", 1, "192.168.1.1")).code, 0, "a name server the machine cannot reach"); h.end();
});
test("a connection carries bytes both ways, also when frames get lost, and ends one side at a time", async () => {
  const port = await serve((c) => { const all: Buffer[] = []; c.on("data", (d: Buffer) => all.push(d)); c.on("end", () => c.end(Buffer.concat([Buffer.from("all of it: "), ...all]))); });
  const g = guest("only", [`127.0.0.1:${port}`]), data = randomBytes(700000);
  assert.equal(hash(await talk(g, port, data)), hash(Buffer.concat([Buffer.from("all of it: "), data])));
  const rare = randomBytes(150000); assert.equal(hash(await talk(g, port, rare, { from: 40001, lose: (n) => n % 41 === 7 })), hash(Buffer.concat([Buffer.from("all of it: "), rare])));
  assert.deepEqual([...new Set(g.seen)], [`this Mac:${port} yes`]); g.end();
});
test("a guest that stops reading is waited for", async () => {
  const data = randomBytes(600000), port = await serve((c) => c.end(data)); let w = 0; const since = Date.now();
  const g = guest("only", ["127.0.0.1"]); assert.equal(hash(await talk(g, port, Buffer.alloc(0), { window: () => (Date.now() - since < 1500 ? (w++ < 2 ? 3000 : 0) : 60000) })), hash(data)); g.end();
});
test("what is refused is told at once, and nothing arrives", async () => {
  let hits = 0; const port = await serve(() => hits++), other = await serve(() => hits++), dead = await serve(() => {}); servers.pop()!.close();
  const g = guest("only", [`127.0.0.1:${port}`, `127.0.0.1:${dead}`]);
  for (const [to, p] of [[HERE, other], ["10.99.0.1", 80], ["93.184.215.14", 443], ["127.0.0.1", other], ["192.168.1.1", 80]] as [string, number][]) assert.equal(await talk(g, p, Buffer.from("x"), { to, from: 41000 + Math.floor(Math.random() * 9000) }), "reset", `${to}:${p}`);
  assert.equal(await talk(g, dead, Buffer.from("x"), { from: 40500 }), "reset");
  g.udp("93.184.215.14", 443, Buffer.from("quic")); const no = await g.next((p) => p.kind === 1); assert.deepEqual([...no.body.subarray(0, 2)], [3, 13]); assert.equal(no.from, "93.184.215.14");
  assert.equal(hits, 0); assert.ok(g.seen.includes("10.99.0.1:80 no") && g.seen.includes("93.184.215.14:443 no") && g.seen.includes(`this Mac:${dead} yes`)); g.end();
});
/** A server for datagrams, closed at the end also if a test fails. */
async function datagrams() { const s = createSocket("udp4"); s.bind(0, "127.0.0.1"); sockets.push(s); await once(s, "listening"); return s; }
test("datagrams, also ones longer than a frame", async () => {
  const s = await datagrams(); s.on("message", (m, r) => s.send(Buffer.concat([m, m]), r.port, r.address)); const port = s.address().port;
  const g = guest("only", [`127.0.0.1:${port}`]); g.udp(HERE, port, Buffer.from("ab")); assert.equal(String((await g.next((p) => p.kind === 17)).body.subarray(8)), "abab");
  const long = randomBytes(1400); g.udp(HERE, port, long); const a = await g.next((p) => p.kind === 17 && (p.raw.readUInt16BE(6) & 0x3fff) === 0x2000), b = await g.next((p) => p.kind === 17 && (p.raw.readUInt16BE(6) & 0x1fff) > 0);
  assert.deepEqual(Buffer.concat([a.body, b.body]).subarray(8), Buffer.concat([long, long])); assert.equal((b.raw.readUInt16BE(6) & 0x1fff) * 8, a.body.length); assert.equal(a.raw.readUInt16BE(4), b.raw.readUInt16BE(4));
  s.close(); g.end();
});
test("datagrams of the machine that come in pieces, in any order; overlapping, endless and forgotten ones are thrown away", async () => {
  const s = await datagrams(), got: Buffer[] = []; s.on("message", (m) => got.push(m)); const port = s.address().port, g = guest("only", [`127.0.0.1:${port}`], {}, [1024, 600, 10, 0.3]);
  let id = 100; const cut = (d: Buffer, size = 1480) => { const whole = Buffer.concat([u16(5000, port, 8 + d.length, 0), d]), all: [number, Buffer, boolean][] = []; for (let at = 0; at < whole.length; at += size) all.push([at, whole.subarray(at, at + size), at + size < whole.length]); return all; };
  const put = (n: number, [at, d, more]: [number, Buffer, boolean], from = GUEST) => { const h = Buffer.concat([Buffer.from([0x45, 0]), u16(20 + d.length, n, at / 8 | (more ? 0x2000 : 0)), Buffer.from([64, 17, 0, 0]), ip4(from), ip4(HERE)]); h.writeUInt16BE(sum(h), 10); g.raw(Buffer.concat([Buffer.from("024844000001", "hex"), MAC, u16(0x800), h, d])); };
  const arrives = async (n: number) => { for (let i = 0; i < 100 && got.length < n; i++) await new Promise((r) => setTimeout(r, 10)); await new Promise((r) => setTimeout(r, 30)); return got.length; };
  const a = randomBytes(4000), b = randomBytes(60000), c = randomBytes(1473);
  for (const p of cut(a).reverse()) put(id, p); id++; const [x, y] = [cut(b), cut(c)]; for (let i = 0; i < x.length; i++) { put(id, x[i]); if (y[i]) put(id + 1, y[i]); } id += 2;      // two at once
  assert.equal(await arrives(3), 3); assert.deepEqual(new Set(got.map(hash)), new Set([a, b, c].map(hash))); got.length = 0;
  const o = cut(a); put(id, o[0]); put(id, [8, o[0][1], true]); put(id, o[2]); put(id, o[1]); id++;                                // overlaps, and as long as the whole although a part is missing
  put(id, o[0]); put(id, [65528, randomBytes(400), false]); put(id, o[1]); id++;                                                  // longer than a packet can be
  put(id, o[0]); put(id, o[1]); await new Promise((r) => setTimeout(r, 1500)); put(id, o[2]); id++;                               // too late
  for (let i = 0; i < 40; i++) put(id++, o[0]);                                                                                    // never ends
  for (const p of o) put(id, p); assert.equal(await arrives(1), 1); assert.deepEqual(got[0], a); s.close(); g.end();
});
test("a burst of 800 connections: all are opened, none is refused by us", async () => {
  // macOS lets at most 128 wait at one server and refuses the rest itself, so eight servers share them.
  const ports: number[] = []; for (let n = 0; n < 8; n++) { const s = createServer(() => {}); servers.push(s); await new Promise<void>((r) => s.listen({ port: 0, host: "127.0.0.1", backlog: 128 }, r)); ports.push((s.address() as AddressInfo).port); }
  const g = guest("only", ["127.0.0.1"]), ok = new Set<number>(), no = new Set<number>(); await g.ask("x.example");
  g.listen((p) => { if (p.kind === 6) (p.body[13] & RST ? no : ok).add(p.body.readUInt16BE(2)); });
  for (let i = 0; i < 800; i++) g.tcp(HERE, ports[i % 8], 20000 + i, 1000, 0, SYN);
  for (let i = 0; i < 300 && ok.size + no.size < 800; i++) await new Promise((r) => setTimeout(r, 10)); assert.deepEqual([ok.size, no.size], [800, 0]); g.end();
});
test("an idle connection stays: it is kept alive, half-closed ones expire, and only those make room", async () => {
  const halves: Socket[] = [], port = await serve((c) => { halves.push(c); c.resume(); }), g = guest("only", ["127.0.0.1"], {}, [4, 2.5, 0.3, 5]), wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const db = (await g.open(port, 41000))!; assert.ok(db);
  // What macOS says about the socket: the option is on.
  const flags = execFileSync("/usr/sbin/lsof", ["-nP", "-a", "-p", String(g.p.pid), "-iTCP", "-Tf"], { encoding: "utf8" }); assert.match(flags, /KEEPALIVE/);
  const half = async (from: number) => { const ack = (await g.open(port, from))!; assert.ok(ack, `${from}`); g.tcp(HERE, port, from, 1001, ack, ACK | FIN); return ack; }, gone = (from: number, ms: number) => g.next((p) => p.kind === 6 && p.body.readUInt16BE(2) === from && !!(p.body[13] & RST), ms).then(() => true, () => false);
  await half(41001); await wait(50); await half(41002); assert.ok(await g.open(port, 41003)); await wait(400);
  assert.ok(await g.open(port, 41004)); assert.ok(await gone(41001, 500), "the half-closed one that was idle longest makes room"); assert.equal(await gone(41002, 100), false);
  assert.ok(await gone(41002, 4500), "the other one expires");
  assert.ok(await g.open(port, 41005)); await wait(400); assert.equal(await g.open(port, 41006, HERE, 600), undefined, "full of connections in use: the new one waits");
  g.tcp(HERE, port, 41000, 1000, db, ACK); const alive = await g.next((p) => p.kind === 6 && p.body.readUInt16BE(2) === 41000); assert.equal(alive.body[13] & RST, 0); g.end();
});
test("a refusal is remembered for a moment, and forgotten when a name opens the address", async () => {
  const g = guest("only", ["a.example:9"], { "a.example": ["93.184.215.14"] }); let n = 0; const say = g.p.stdio[4] as Duplex; say.on("data", (d) => (n += String(d).split("\n").length - 1));
  for (let i = 0; i < 50; i++) assert.equal(await g.open(80, 42000 + i, "93.184.215.14"), null); assert.equal(n, 1);
  await g.ask("a.example"); assert.equal(await g.open(80, 42100, "93.184.215.14"), null); assert.equal(n, 3, "the name, and the address asked again: a name may have opened it"); g.end();
});
test("in a flood of ever new places, names and permitted servers still answer", async () => {
  const port = await serve((c) => c.resume()), g = guest("only", ["127.0.0.1", "a.example"], { "a.example": ["93.184.215.14"] }); assert.ok(await g.open(port, 43000));
  const ok = new Set<number>(), named = new Set<number>(); g.listen((p) => { if (p.kind === 6 && p.from === HERE && !(p.body[13] & RST)) ok.add(p.body.readUInt16BE(2)); if (p.kind === 17) named.add(p.body.readUInt16BE(2)); });
  const question = Buffer.concat([u16(1, 0x100, 1, 0, 0, 0), Buffer.from("\x01a\x07example\0"), u16(1, 1)]); let tries = 0, k = 0;
  for (const end = Date.now() + 3000; Date.now() < end; await new Promise((r) => setTimeout(r, 1))) {
    for (let i = 0; i < 100; i++, k++) { const to = `10.${(k >> 16) & 255}.${(k >> 8) & 255}.${k & 255}`; g.udp(to, 1000 + (k % 5000), Buffer.from("x"), 7000 + (k % 9000)); g.tcp(to, 81, 1024 + (k % 40000), 1000, 0, SYN); }
    if (k > 10000 && k % 1000 === 0 && tries < 50) { g.tcp(HERE, port, 43001 + tries, 1000, 0, SYN); g.udp(HERE, 53, question, 50000 + tries++); }
  }
  await new Promise((r) => setTimeout(r, 500)); assert.ok(tries > 10, `${tries}`); assert.deepEqual([ok.size, named.size], [tries, tries]); g.end();
});
test("a full table is said once, and a guest that starts again begins with an empty one", async () => {
  const ends: Socket[] = [], port = await serve((c) => { ends.push(c); c.resume(); }), g = guest("only", ["127.0.0.1"], {}, [3, 600, 10, 5]), full = "1024 connections at once, new ones wait yes";
  for (let i = 0; i < 3; i++) assert.ok(await g.open(port, 44000 + i)); assert.ok(!g.seen.includes(full));
  for (let i = 0; i < 3; i++) assert.equal(await g.open(port, 44010 + i, HERE, 150), undefined); assert.equal(g.seen.filter((x) => x === full).length, 1);
  const b = Buffer.alloc(240); b[0] = b[1] = 1; b[2] = 6; MAC.copy(b, 28); b.writeUInt32BE(0x63825363, 236);
  const ask = (kind: number) => g.ip(17, "255.255.255.255", Buffer.concat([u16(68, 67, 252, 0), b, Buffer.from([53, 1, kind, 255])]), "0.0.0.0");
  const over = () => ends.filter((s) => s.readableEnded || s.destroyed).length;
  ask(3); await new Promise((r) => setTimeout(r, 100)); assert.equal(await g.open(port, 44020, HERE, 150), undefined, "asking for the address again, as every few hours, ends nothing"); assert.equal(over(), 0);
  ask(1); for (let i = 0; i < 3; i++) assert.ok(await g.open(port, 44030 + i)); for (let i = 0; i < 50 && over() < 3; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(over(), 3, "the servers hear of it"); g.end();
});
test("a datagram exchange in use is not thrown out by a thousand that are refused", async () => {
  const s = await datagrams(), from = new Set<number>(); s.on("message", (_, r) => from.add(r.port)); const port = s.address().port, g = guest("only", [`127.0.0.1:${port}`]);
  const arrives = async () => { const n = from.size; g.udp(HERE, port, Buffer.from("x"), 5000); await new Promise((r) => setTimeout(r, 200)); return from.size - n; };
  assert.equal(await arrives(), 1); for (let i = 0; i < 1500; i++) g.udp(`10.7.${i >> 8}.${i & 255}`, 9, Buffer.from("x"), 10000 + i); assert.equal(await arrives(), 0, "the server sees the same sender"); g.end();
});
test("a flood of questions leaves no memory behind and is slowed down", async () => {
  const g = guest("only", ["a.example", "b.example"], { "a.example": ["93.184.215.14"], "b.example": ["93.184.215.15"] }), size = () => Number(execFileSync("/bin/ps", ["-o", "rss=", "-p", String(g.p.pid)], { encoding: "utf8" })) / 1024; await g.ask("a.example"); const before = size(); let n = 0;
  (g.p.stdio[4] as Duplex).on("data", (d) => (n += String(d).split("\n").length - 1)); const since = Date.now();
  for (let i = 0; Date.now() - since < 5000; i++) { g.udp(`10.${i & 127}.${(i >> 7) & 255}.1`, 1000 + (i % 500), Buffer.from("x"), 7000); g.udp(HERE, 53, Buffer.concat([u16(i & 65535, 0x100, 1, 0, 0, 0), Buffer.from("\x01a\x07example\0"), u16(1, 1)]), 6000); if (g.p.stdin!.writableNeedDrain) await once(g.p.stdin!, "drain"); if (i % 50 === 0) await new Promise((r) => setTimeout(r, 1)); }
  const after = size(); assert.ok(n > 5000 && n < 2 * (2000 + 5500), `${n} questions`); assert.ok(after - before < 20, `${before} -> ${after} MB`); 
  // A question may still be refused right after the flood, and the answers to the flood come first. So it asks again, as every program does, and for a name that the flood did not ask for.
  let last = ""; for (let i = 0; last !== "93.184.215.15" && i < 10; i++) last = await g.ask("b.example").then((a) => a.ips[0], () => ""); assert.equal(last, "93.184.215.15"); g.end();
});
test("nonsense does no harm", async () => {
  const port = await serve((c) => c.end("still here")), g = guest("only", [`127.0.0.1:${port}`]);
  for (let i = 0; i < 20000; i++) {
    const f = randomBytes(1 + Math.floor(Math.random() * 120)); if (f.length > 40) { MAC.copy(f, 6); f.writeUInt16BE(i % 9 ? 0x800 : 0x806, 12); f[14] = i % 5 ? 0x45 : f[14]; f[23] = [6, 17, 1, 2][i % 4]; if (i % 3) f.writeUInt16BE(f.length - 14, 16); if (i % 7) f.writeUInt16BE(0, 20); if (i % 2) ip4(HERE).copy(f, 30); if (i % 4 === 1 && i % 8 > 3) f.writeUInt16BE(i % 16 > 7 ? 67 : 53, 36); }
    g.raw(f);
  }
  // One of them can have the very port that is used next. What it gets back is not for that connection.
  g.tcp(HERE, 9, 40009, 77, 0, 16); g.tcp(HERE, port ^ 1, 40009, 78, 0, 2);
  assert.equal(String(await talk(g, port, Buffer.alloc(0), { from: 40009 })), "still here"); g.end();
});
test("without the app nothing opens any more", async () => {
  const g = guest("all"), gone = once(g.p, "exit"); (g.p.stdio[4] as Duplex).destroy(); await gone;
});
