import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createServer, request } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { Blocked, dialPublic, isPublic, Relay } from "../src/core/relay.ts";

const none = () => ({});
test("only public addresses, and never the networks this Mac is in", () => {
  for (const a of ["127.0.0.1", "10.1.2.3", "100.100.1.1", "169.254.169.254", "172.31.0.1", "192.168.10.1", "0.0.0.0", "224.0.0.1", "255.255.255.255", "::1", "::", "fe80::1", "fd7a::1", "::ffff:8.8.8.8", "::ffff:192.168.0.1", "64:ff9b::a00:1", "2002:a00:1::1", "2001:db8::1", "ff02::1", "x", ""]) assert.equal(isPublic(a, none), false, a);
  for (const a of ["93.184.215.14", "8.8.8.8", "2606:4700::1111"]) assert.equal(isPublic(a, none), true, a);
  const nets = () => ({ lo0: [{ address: "::1", family: "IPv6", cidr: "::1/128" }, { address: "127.0.0.1", family: "IPv4", cidr: "127.0.0.1/8" }, { address: "fe80::1", family: "IPv6", cidr: "fe80::1/64" }], en0: [{ address: "2606:4700:1:1::5", family: "IPv6", cidr: "2606:4700:1:1::5/64" }, { address: "93.184.215.9", family: "IPv4", cidr: "93.184.215.9/24" }] }) as any;
  assert.equal(isPublic("2606:4700:1:1::9", nets), false); assert.equal(isPublic("2606:4700:1:2::9", nets), false); assert.equal(isPublic("93.184.215.14", nets), false); assert.equal(isPublic("2606:4800::1", nets), true); assert.equal(isPublic("8.8.8.8", nets), true); assert.equal(isPublic("::1", nets), false); assert.equal(isPublic("8.8.8.8"), true);
});
test("other spellings, mixed answers and other ports are refused before anything is sent", async () => {
  for (const h of ["127.1", "0x7f000001", "2130706433", "localhost", "::1"]) await assert.rejects(dialPublic(h, 80), h);
  await assert.rejects(dialPublic("a.example", 80, undefined, async () => [{ address: "8.8.8.8", family: 4 }, { address: "192.168.0.1", family: 4 }]), Blocked);
  await assert.rejects(dialPublic("a.example", 22, undefined, async () => [{ address: "8.8.8.8", family: 4 }]), Blocked);
});

let relay: Relay, seen: string[] = [], port = 0, got: any;
const site = createServer((q, r) => { let b = ""; q.on("data", (d) => (b += d)); q.on("end", () => { got = { url: q.url, method: q.method, headers: q.headers, body: b }; r.setHeader("x-a", "1"); r.end("hello"); }); });
before(async () => {
  await new Promise<void>((r) => site.listen(0, "127.0.0.1", r)); port = (site.address() as AddressInfo).port;
  relay = new Relay((h, ok) => seen.push(`${h} ${ok}`), async (h, p) => { if (h !== "site.example") throw h === "gone.example" ? new Error("no") : new Blocked("no"); const s = connect(port, "127.0.0.1"); return new Promise((ok) => s.once("connect", () => ok(s))); });
  await relay.ready;
});
after(() => { relay.close(); site.close(); site.closeAllConnections(); });
const ask = (path: string, method = "GET", body = "", headers = {}) => new Promise<{ code: number; text: string; a?: string }>((ok, no) => { const q = request({ socketPath: relay.path, path, method, headers }, (r) => { let t = ""; r.on("data", (d) => (t += d)); r.on("end", () => ok({ code: r.statusCode!, text: t, a: r.headers["x-a"] as string })); }); q.on("error", no); q.end(body); });

test("plain web pages pass, with body and headers, but nothing meant for the relay", async () => {
  assert.deepEqual(await ask("http://site.example/a?b=1", "POST", "data", { "Proxy-Authorization": "x", "X-B": "2", Host: "other.example" }), { code: 200, text: "hello", a: "1" });
  assert.equal(got.url, "/a?b=1"); assert.equal(got.body, "data"); assert.equal(got.headers["x-b"], "2"); assert.equal(got.headers.host, "site.example"); assert.equal(got.headers["proxy-authorization"], undefined);
  assert.equal((await ask("http://router.example/")).code, 403); assert.equal((await ask("http://gone.example/")).code, 502); assert.equal((await ask("/local")).code, 403);
  assert.equal((await ask("http://update.googleapis.com/x")).code, 403);
  assert.deepEqual(seen, ["site.example true", "router.example false", "gone.example true"]);
});
test("the port belongs to what was refused, the usual one too", async () => {
  const told: string[] = [], r = new Relay((h, ok, port) => told.push(`${h} ${port} ${ok}`), async () => { throw new Blocked("no"); }); await r.ready;
  for (const to of ["login.example.com:443", "login.example.com:8443", "[2606:4700::1111]:443"]) { const c = connect(r.path); c.write(`CONNECT ${to} HTTP/1.1\r\nHost: x\r\n\r\n`); await new Promise((ok) => c.once("data", ok)); c.destroy(); }
  for (const path of ["http://login.example.com/", "http://login.example.com:8080/"]) await new Promise((ok, no) => request({ socketPath: r.path, path }, (a) => { a.resume(); a.on("end", ok); }).on("error", no).end());
  assert.deepEqual(told, ["login.example.com 443 false", "login.example.com 8443 false", "2606:4700::1111 443 false", "login.example.com 80 false", "login.example.com 8080 false"]); r.close();
});
test("a tunnel passes bytes both ways; closing the relay cuts it and removes the socket", async () => {
  const no = connect(relay.path); no.write("CONNECT router.example:443 HTTP/1.1\r\nHost: x\r\n\r\n"); assert.match(String(await new Promise((r) => no.once("data", r))), /^HTTP\/1.1 403/);
  const c = connect(relay.path); c.on("error", () => {}); c.write("CONNECT site.example:443 HTTP/1.1\r\nHost: x\r\n\r\n"); assert.match(String(await new Promise((r) => c.once("data", r))), /^HTTP\/1.1 200/);
  c.write("GET /t HTTP/1.1\r\nHost: s\r\n\r\n"); assert.match(String(await new Promise((r) => c.once("data", r))), /200 OK/); assert.equal(got.url, "/t");
  const gone = new Promise((r) => c.once("close", r)); relay.close(); await gone; assert.equal(existsSync(relay.folder), false);
});

test("a lookup that ends after the job connects to nothing", async () => {
  let go!: (a: any) => void; const end = new AbortController(), p = dialPublic("a.example", 443, end.signal, () => new Promise((r) => (go = r)), none);
  end.abort(new Error("closed")); go([{ address: "192.0.0.0", family: 4 }]); await assert.rejects(p);
  const q = dialPublic("a.example", 443, end.signal, async () => [{ address: "8.8.8.8", family: 4 }], none); await assert.rejects(q, /closed/);
});
test("the relay tells a waiting connection that it is over", async () => {
  let told = false; const r = new Relay(() => {}, (_, __, end) => new Promise((_, no) => end!.addEventListener("abort", () => { told = true; no(new Error("x")); }))); await r.ready;
  const c = connect(r.path); c.on("error", () => {}); c.write("CONNECT a.example:443 HTTP/1.1\r\nHost: x\r\n\r\n"); await new Promise((ok) => setTimeout(ok, 50)); r.close(); assert.equal(told, true);
});
test("a broken answer ends one connection and nothing else; waiting connections are limited and end with the relay", async () => {
  const bad = (await import("node:net")).createServer((c) => { c.on("error", () => {}); c.once("data", () => c.end("HTTP/1.1 200 O\u0001K\r\nX: a\u0001b\r\n\r\nx")); });
  await new Promise<void>((r) => bad.listen(0, "127.0.0.1", r)); let now = 0, most = 0, asked = 0;
  const r = new Relay(() => {}, async (h) => { if (h === "slow.example") { asked++; most = Math.max(most, ++now); await new Promise(() => {}); } const s = connect((bad.address() as AddressInfo).port, "127.0.0.1"); return new Promise((ok) => s.once("connect", () => ok(s))); });
  await r.ready;
  const get = (h: string) => new Promise<string>((ok) => { const q = request({ socketPath: r.path, path: `http://${h}/` }, (a) => { a.resume(); a.on("close", () => ok(String(a.statusCode))); }); q.on("error", () => ok("cut")); q.end(); });
  assert.match(await get("bad.example"), /cut|502|200/); assert.equal(await get("x".repeat(300)), "403");
  const many = Array.from({ length: 60 }, () => get("slow.example")); await new Promise((ok) => setTimeout(ok, 300)); assert.equal(most, 24); assert.equal(asked, 24);
  r.close(); assert.deepEqual(new Set(await Promise.all(many)), new Set(["cut"])); bad.close();
});
