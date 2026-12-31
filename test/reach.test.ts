// What a machine and the browser may reach, as pure logic: made-up networks and name servers, nothing leaves this Mac.
import assert from "node:assert/strict";
import { createServer, type AddressInfo } from "node:net";
import { Duplex } from "node:stream";
import { test } from "node:test";
import { answer, changedList, Gate, HERE, limits, lists, lookTarget, mustBePublic, readReach, readTarget, readTargets, ruleFor, savedReach, widens, type Mode, type Reach, type Target } from "../src/core/reach.ts";
import { Blocked, dialFor, dialPublic } from "../src/core/relay.ts";

const nets = () => ({ lo0: [{ address: "127.0.0.1", family: "IPv4", cidr: "127.0.0.1/8" }, { address: "::1", family: "IPv6", cidr: "::1/128" }], en0: [{ address: "10.1.0.7", family: "IPv4", cidr: "10.1.0.7/24" }, { address: "2606:4700:1:1::5", family: "IPv6", cidr: "2606:4700:1:1::5/64" }], utun3: [{ address: "100.64.0.9", family: "IPv4", cidr: "100.64.0.9/32" }] }) as any;
const WEB: Record<string, string[]> = { "shop.example.com": ["93.184.215.14"], "example.com": ["93.184.215.15"], "a.b.example.com": ["93.184.215.16"], "erp.corp.example": ["10.1.0.20"], "both.example.com": ["93.184.215.17", "10.1.0.21"], "mac.example.com": ["10.1.0.7"], "loop.example.com": ["127.0.0.1"], "zero.example.com": ["0.0.0.0"], "six.example.com": ["2606:4800::1"] };
/** `web` can be changed by a test, as an attacker who owns a name would. */
function setup(mode: Mode, targets: (string | Target)[] = [], web = { ...WEB }) {
  const seen: string[] = [], asked: string[] = [];
  const find = async (h: string) => { asked.push(h); if (!web[h]) throw new Error("ENOTFOUND"); return web[h].map((address) => ({ address, family: address.includes(":") ? 6 : 4 })); };
  const gate = new Gate({ mode, only: targets.map(readTarget) }, (what, ok) => seen.push(`${what} ${ok ? "yes" : "no"}`), find, nets);
  return { gate, seen, asked, web, find, opens: (ip: string, port: number, udp = false) => gate.connect(ip, port, udp).to !== undefined };
}
const inside = (to: string, ports = ""): Target => ({ to, ports, inside: true });

test("targets as a person types them", () => {
  const as = (t: string) => { const { to, ports } = readTarget(t); return ports ? `${to}:${ports}` : to; };
  assert.deepEqual(["Shop.Example.com", "shop.example.com.:443", "*.example.com", "10.1.2.3/16", "10.1.2.3/32", " 10.1.2.3:1433, 3389,8000 - 8100 ", "bücher.example", "intranet", "192.168.255.255/9"].map(as),
    ["shop.example.com", "shop.example.com:443", "*.example.com", "10.1.0.0/16", "10.1.2.3", "10.1.2.3:1433,3389,8000-8100", "xn--bcher-kva.example", "intranet", "192.128.0.0/9"]);
  for (const bad of ["", "*", "*.", "a*.example.com", "https://example.com", "example.com/path", "10.1.2", "10.1.2.300", "10.1.2.3/33", "0.0.0.0/0", "10.0.0.0/7", "10.1.2.3/", "example.com:", "example.com:0", "example.com:70000", "example.com:9-8", "example.com:http", "::1", "[::1]:80", "a b", "0x7f000001/8", "2130706433", "exa\nmple.com", "-a.example"]) assert.throws(() => readTarget(bad), Error, bad);
});
test("a saved list is read like any input, and damage only makes it narrower", () => {
  assert.deepEqual(readTargets([{ to: "a.example", ports: "", inside: "yes" }, { to: "b.example", ports: "x", inside: false }, { to: "c.example" }, { to: "*", ports: "" }, { to: "a.example:80", ports: "" }, 7, null, inside("a.example", "1")]), [{ to: "a.example", ports: "", inside: false }, inside("a.example", "1")]);
  for (const bad of [null, "x", {}, 3]) assert.deepEqual(readTargets(bad), []);
  assert.equal(readTargets(Array.from({ length: 900 }, (_, n) => `h${n}.example`)).length, 200);
});

test("only these: a name opens the addresses found for it, on its ports, and nothing else", async () => {
  const t = setup("only", ["shop.example.com:443", "*.b.example.com"]);
  assert.equal(t.opens("93.184.215.14", 443), false, "not before we looked the name up");
  assert.deepEqual(await t.gate.name("SHOP.example.com."), ["93.184.215.14"]);
  assert.deepEqual([t.opens("93.184.215.14", 443), t.opens("93.184.215.14", 443, true), t.opens("93.184.215.14", 80), t.opens("93.184.215.99", 443)], [true, true, false, false]);
  assert.deepEqual(await t.gate.name("a.b.example.com"), ["93.184.215.16"]); assert.ok(t.opens("93.184.215.16", 5432));
  assert.deepEqual(t.seen, ["93.184.215.14:443 no", "shop.example.com:443 yes", "shop.example.com:443 yes", "shop.example.com:80 no", "93.184.215.99:443 no", "a.b.example.com:5432 yes"]);
});
test("a name that is not permitted is never looked up, so it carries nothing out", async () => {
  const t = setup("only", ["shop.example.com", "*.b.example.com", "10.1.0.0/16"]);
  for (const n of ["secret-data.evil.example", "example.com", "b.example.com", "xshop.example.com", "shop.example.com.evil.example", "xb.example.com", "14.215.184.93.in-addr.arpa", "a..b.example.com", "10.1.0.20", "a b.b.example.com"]) assert.equal(await t.gate.name(n), null, n);
  assert.deepEqual(t.asked, []);
});
test("a wildcard means every name below, not the name itself", async () => {
  const t = setup("only", ["*.example.com"]);
  assert.equal(await t.gate.name("example.com"), null); assert.ok(await t.gate.name("shop.example.com")); assert.ok(await t.gate.name("a.b.example.com"));
});
test("only these: addresses and ranges", () => {
  const t = setup("only", ["10.1.0.0/16:1433,3389", "192.168.5.5", "93.184.215.14:8000-8100"]);
  assert.deepEqual([["10.1.0.20", 1433], ["10.1.255.255", 3389], ["10.1.0.20", 445], ["10.2.0.1", 1433], ["192.168.5.5", 9], ["192.168.5.6", 9], ["93.184.215.14", 8050], ["93.184.215.14", 8101]].map(([ip, p]) => t.opens(ip as string, p as number)), [true, true, false, false, true, false, true, false]);
});
test("a name that starts to lead into the internal network opens nothing there, unless it was said to be internal", async () => {
  const t = setup("only", ["shop.example.com", "both.example.com"]);
  assert.deepEqual(await t.gate.name("shop.example.com"), ["93.184.215.14"]);
  assert.deepEqual(await t.gate.name("both.example.com"), ["93.184.215.17"]); assert.equal(t.opens("10.1.0.21", 80), false);
  const u = setup("only", ["erp.corp.example"]); assert.deepEqual(await u.gate.name("erp.corp.example"), []);
  assert.equal(u.opens("10.1.0.20", 80), false); assert.deepEqual(u.seen, ["erp.corp.example at 10.1.0.20 no", "10.1.0.20:80 no"]);
  const v = setup("only", [inside("erp.corp.example", "1433")]); assert.deepEqual(await v.gate.name("erp.corp.example"), ["10.1.0.20"]);
  assert.deepEqual([v.opens("10.1.0.20", 1433), v.opens("10.1.0.20", 22), v.opens("10.1.0.21", 1433)], [true, false, false]);
});
test("the Mac itself: never by a name, a range or a wide choice, only by its very address", async () => {
  const wide = [inside("*.example.com"), "10.0.0.0/8", "127.0.0.0/8"].map((x) => x);
  for (const [mode, targets] of [["only", wide], ["internet", []], ["all", []]] as [Mode, any[]][]) {
    const t = setup(mode, targets);
    for (const n of ["mac.example.com", "loop.example.com", "zero.example.com"]) assert.deepEqual(await t.gate.name(n), [], `${mode} ${n}`);
    for (const ip of ["10.1.0.7", "127.0.0.1", "127.9.9.9", "0.0.0.0", "100.64.0.9", HERE, "224.0.0.251", "255.255.255.255", "::1", "::ffff:127.0.0.1", "x"]) assert.equal(t.opens(ip, 5432), false, `${mode} ${ip}`);
  }
  const t = setup("only", ["10.1.0.7:5432", "127.0.0.1:3306"]);
  assert.deepEqual([t.opens("10.1.0.7", 5432), t.opens("10.1.0.7", 22)], [true, false]);
  assert.deepEqual(t.gate.connect(HERE, 3306, false), { to: "127.0.0.1" }); assert.deepEqual(t.gate.connect(HERE, 5432, false), {});
  assert.deepEqual(t.seen.slice(2), ["this Mac:3306 yes", "this Mac:5432 no"]);
});
test("internet: public addresses, not the internal network and not the router", async () => {
  const t = setup("internet");
  assert.deepEqual([["93.184.215.14", 25], ["8.8.8.8", 443], ["10.1.0.1", 80], ["192.168.1.1", 80], ["169.254.169.254", 80], ["100.64.0.1", 80], ["10.1.0.20", 53]].map(([ip, p]) => t.opens(ip as string, p as number)), [true, true, false, false, false, false, false]);
  assert.deepEqual(await t.gate.name("erp.corp.example"), []); assert.deepEqual(await t.gate.name("both.example.com"), ["93.184.215.17"]); assert.equal(await t.gate.name("nowhere.example"), null);
});
test("internet and internal network: everything but the Mac; off: nothing", async () => {
  const t = setup("all"); assert.deepEqual([["93.184.215.14", 25], ["10.1.0.20", 445], ["10.1.0.1", 80], ["192.168.1.1", 53]].map(([ip, p]) => t.opens(ip as string, p as number)), [true, true, true, true]);
  assert.deepEqual(await t.gate.name("erp.corp.example"), ["10.1.0.20"]);
  const off = setup("off", ["93.184.215.14"]); assert.equal(off.opens("93.184.215.14", 443), false); assert.equal(await off.gate.name("shop.example.com"), null); assert.deepEqual(off.asked, []);
});
test("other name servers are no way around: we answer for them, unless one is named with its port", () => {
  const t = setup("only", ["10.1.0.0/16", "8.8.8.8"]);
  for (const ip of [HERE, "8.8.8.8", "10.1.0.53", "1.1.1.1"]) { assert.deepEqual(t.gate.connect(ip, 53, true), { dns: true }, ip); assert.deepEqual(t.gate.connect(ip, 53, false), {}, ip); }
  for (const p of [853, 443]) assert.equal(t.opens("1.1.1.1", p), false);
  assert.deepEqual(setup("only", ["10.1.0.53:53"]).gate.connect("10.1.0.53", 53, true), { to: "10.1.0.53" });
  assert.deepEqual(setup("internet").gate.connect("8.8.8.8", 53, true), { to: "8.8.8.8" }); assert.deepEqual(setup("internet").gate.connect(HERE, 53, true), { dns: true });
});
test("names are looked up six at a time for one machine, eight for all together, and not twice at once", async () => {
  let now = 0, most = 0, n = 0; const gate = new Gate({ mode: "internet", only: [] }, undefined, async () => { n++; most = Math.max(most, ++now); await new Promise((r) => setTimeout(r, 5)); now--; return [{ address: "93.184.215.14", family: 4 }]; }, nets);
  await Promise.all(Array.from({ length: 24 }, (_, i) => gate.name(`h${i % 12}.example`))); assert.equal(most, 6); assert.equal(n, 12);
  now = most = n = 0; const find = async () => { n++; most = Math.max(most, ++now); await new Promise((r) => setTimeout(r, 5)); now--; return [{ address: "93.184.215.14", family: 4 }]; }, two = [1, 2].map(() => new Gate({ mode: "internet", only: [] }, undefined, find, nets));
  await Promise.all(Array.from({ length: 24 }, (_, i) => two[i % 2].name(`k${i}.example`))); assert.equal(most, 8); assert.equal(n, 24);
  // A machine whose names hang does not hold up another one.
  const free: (() => void)[] = [], slow = new Gate({ mode: "internet", only: [] }, undefined, () => new Promise((r) => free.push(() => r([]))), nets), stuck = Promise.all(Array.from({ length: 9 }, (_, i) => slow.name(`s${i}.example`)));
  assert.deepEqual(await two[0].name("quick.example"), ["93.184.215.14"]); assert.equal(free.length, 6);
  slow.close(); for (const f of free) f(); assert.deepEqual((await stuck).filter((x) => x === undefined).length, 3); assert.equal(free.length, 6, "nothing is looked up for a machine that has ended"); assert.deepEqual(await two[1].name("after.example"), ["93.184.215.14"]);
});
test("a service of this Mac at an address of its own is the Mac too", async () => {
  for (const [mode, targets] of [["all", []], ["internet", []], ["only", ["100.64.0.0/10"]], ["only", [inside("*.example.com")]]] as [Mode, any[]][]) assert.equal(setup(mode, targets).opens("100.100.100.100", 80), false, mode);
  assert.equal(setup("all").opens("100.64.0.33", 80), true); assert.equal(setup("only", ["100.100.100.100:80"]).opens("100.100.100.100", 80), true);
  await assert.rejects(dialFor({ mode: "all", only: [] }, async () => [{ address: "fd7a:115c:a1e0::53", family: 6 }], nets)("x.example", 80), Blocked);
});
test("a fixed name server in the guest that cannot be reached: we answer in its place", async () => {
  for (const ip of ["192.168.1.1", "10.1.0.53", "10.1.0.7"]) assert.deepEqual(setup("internet").gate.connect(ip, 53, true), { dns: true }, ip);
  assert.deepEqual(setup("all").gate.connect("10.1.0.7", 53, true), { dns: true }); assert.deepEqual(setup("all").gate.connect("10.1.0.53", 53, true), { to: "10.1.0.53" });
  const t = setup("internet"); assert.deepEqual(t.gate.connect("192.168.1.1", 53, false), {}); assert.deepEqual(t.seen, ["192.168.1.1:53 no"]);
});
test("a name that does not exist, and one that nobody can look up just now", async () => {
  const fails = (code: string) => new Gate({ mode: "internet", only: [] }, undefined, async () => { throw Object.assign(new Error("getaddrinfo"), { code }); }, nets).name("x.example");
  assert.equal(await fails("ENOTFOUND"), null); assert.equal(await fails("EAI_AGAIN"), undefined); assert.equal(await fails("EAI_FAIL"), undefined);
});
test("after thousands of names the next one still opens, and one in use is not forgotten", async () => {
  let n = 0; const gate = new Gate({ mode: "only", only: [readTarget("*.example")] }, undefined, async (h) => [{ address: h === "db.example" ? "93.184.215.14" : `93.${++n >> 8}.${n & 255}.9`, family: 4 }], nets), to = (ip: string) => gate.connect(ip, 443, false).to;
  await gate.name("db.example"); const [first] = (await gate.name("h.example"))!;
  for (let i = 0; i < 5100; i++) { assert.equal((await gate.name(`h${i}.example`))!.length, 1); if (i % 1000 === 0) assert.ok(to("93.184.215.14")); }
  assert.ok(to(`93.${n >> 8}.${n & 255}.9`)); assert.ok(to("93.184.215.14")); assert.equal(to(first), undefined); await gate.name("h.example"); assert.ok(to(`93.${n >> 8}.${n & 255}.9`));
});
test("the networks of the Mac are not asked for with every question", () => {
  let n = 0; const count = () => (n++, nets()), gate = new Gate({ mode: "all", only: [] }, undefined, undefined, count);
  for (let i = 0; i < 1000; i++) gate.connect(`93.184.${i % 250}.1`, 443, false); assert.ok(n <= 4, `${n}`);
});
test("the browser's saved choice: damage never makes it wider", () => {
  const web: Reach = { mode: "internet", only: [] }, none: Reach = { mode: "only", only: [] }, db = { to: "10.9.8.7", ports: "443", inside: false };
  assert.deepEqual(savedReach({ more: { words: [] } }), web, "a file from before there was a choice"); assert.deepEqual(savedReach({ more: { browser: { mode: "only", only: [db] }, logins: "broken" } }), { mode: "only", only: [db] });
  for (const file of [null, undefined, 7, "x", [], {}, { more: null }, { more: [] }, { more: "x" }, { more: { browser: null } }, { more: { browser: "all" } }, { more: { browser: {} } }, { more: { browser: { mode: "everything" } } }, { more: { browser: { only: "x" } } }]) assert.deepEqual(savedReach(file), none, JSON.stringify(file));
});
test("what widens a reach, and what does not", () => {
  const only = (...t: (string | Target)[]): Reach => ({ mode: "only", only: t.map(readTarget) }), web = readReach({ mode: "internet" }), all = readReach({ mode: "all" }), wider = (a: Reach, b: Reach) => widens(a, b, true);
  for (const [a, b] of [[web, all], [only("a.example"), web], [web, only("10.1.0.0/16")], [web, only(inside("a.example", "443"))], [web, only("a.example:5432")], [web, only("a.example")], [all, only("127.0.0.1:80")], [only("a.example:80"), only("a.example:80", "b.example:80")], [only("a.example:80"), only("a.example")], [only("a.example:80-90"), only("a.example:80-91")], [only("a.example"), only(inside("a.example"))]]) assert.equal(wider(a, b), true, JSON.stringify([a, b]));
  for (const [a, b] of [[web, web], [all, web], [all, only(inside("erp.example"))], [web, only("a.example:443")], [web, only()], [only("a.example", "b.example"), only("a.example:80")], [only("a.example:80-90,443"), only("a.example:443,85-90")], [only(inside("a.example")), only("a.example")]]) assert.equal(wider(a, b), false, JSON.stringify([a, b]));
  assert.equal(widens(web, only("a.example:5432")), false, "for a machine, internet means every port");
});
test("whoever carries the frames asks line by line; nonsense ends the line", async () => {
  const t = setup("only", ["shop.example.com"]), said: string[] = [], line = new Duplex({ read() {}, write(d, _, done) { said.push(...String(d).trim().split("\n")); done(); } });
  answer(line, t.gate); line.push('{"id":1,"name":"shop.exam'); line.push('ple.com"}\n{"id":2,"name":"x.example"}\n'); await new Promise((r) => setTimeout(r, 20));
  line.push('{"id":3,"ip":"93.184.215.14","port":443}\n{"id":4,"ip":"93.184.215.99","port":443,"udp":true}\n'); await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(new Set(said), new Set(['{"id":2,"ips":null}', '{"id":1,"ips":["93.184.215.14"]}', '{"id":3,"to":"93.184.215.14"}', '{"id":4}']));
  line.push("what\n"); await new Promise((r) => setTimeout(r, 20)); assert.ok(line.destroyed);
});
test("the sentence for the agent", () => {
  assert.match(limits("off", false), /no network/); assert.equal(limits("all", false), ""); assert.match(limits("only", false), /limits what this machine can reach: .*never look for another way/); assert.match(limits("internet", true), /something was refused already/);
});

test("the browser: its own choice, by the name it asks for", async () => {
  assert.equal(dialFor({ mode: "internet", only: [] }), dialPublic);
  const here = createServer((c) => c.end("hello")); await new Promise<void>((r) => here.listen(0, "127.0.0.1", r)); const port = (here.address() as AddressInfo).port;
  const web = { "erp.corp.example": ["127.0.0.1"], "shop.example.com": ["10.1.0.20"] };
  const only = (...targets: (string | Target)[]) => { const t = setup("only", targets, web as any); return dialFor({ mode: "only", only: targets.map(readTarget) }, t.find, nets); };
  const s = await only("127.0.0.1", "erp.corp.example")("127.0.0.1", port); assert.equal(String(await new Promise((r) => s.once("data", r))), "hello");
  await assert.rejects(only("erp.corp.example")("erp.corp.example", port), Blocked);       // the Mac is not named by its address
  await assert.rejects(only("erp.corp.example")("shop.example.com", 443), Blocked);
  await assert.rejects(only("shop.example.com")("shop.example.com", 443), Blocked);        // public when it was added, internal now
  await assert.rejects(only("127.0.0.1:1")("127.0.0.1", port), Blocked);
  await assert.rejects(dialFor({ mode: "all", only: [] }, undefined, nets)("127.0.0.1", port), Blocked);
  await assert.rejects(dialFor({ mode: "all", only: [] }, async () => { throw new Error("ENOTFOUND"); }, nets)("gone.example", 80), (e) => !(e instanceof Blocked));
  here.close();
});

test("a name typed by the person: leading into the internal network is meant that way, leading to the Mac is not", async () => {
  const at = (...ips: string[]) => async () => ips.map((address) => ({ address, family: 4 })), nets = () => ({ en0: [{ address: "10.0.0.5", netmask: "255.255.255.0", family: "IPv4", mac: "", internal: false, cidr: "10.0.0.5/24" }] }) as any;
  assert.deepEqual(await lookTarget("db.example.com:1433", at("10.0.0.9"), nets), { to: "db.example.com", ports: "1433", inside: true });
  for (const f of [at("93.184.215.14"), at("10.0.0.5"), at("127.0.0.1"), async () => { throw new Error("ENOTFOUND"); }, at("0.0.0.0"), at("198.18.0.5"), at("93.184.215.14", "0.0.0.0"), at("100.100.100.100")]) assert.equal((await lookTarget("db.example.com", f, nets)).inside, false);
  assert.equal((await lookTarget("*.example.com", async () => assert.fail("nobody is asked"), nets)).inside, false);
  await assert.rejects(lookTarget("https://example.com"), /without https/);
});
test("a refused address becomes a rule for this host on this port, never a wildcard, an internal address or something that is listed", () => {
  const start: Reach = { mode: "only", only: ["shop.example.com:443", "*.cdn.example.com", "93.184.216.0/24:443"].map(readTarget) }, rule = (what: string, at = start) => ruleFor(what, at);
  assert.deepEqual(rule("login.example.com:443"), { to: "login.example.com", ports: "443", inside: false }); assert.deepEqual(rule("login.example.com.:8443"), { to: "login.example.com", ports: "8443", inside: false });
  assert.deepEqual(rule("shop.example.com:80"), { to: "shop.example.com", ports: "80", inside: false }, "another port of a listed name");
  for (const what of ["*.example.com:443", "*:443", "a.*.example.com:443", "login.example.com", "login.example.com:", "login.example.com:443,80", "login.example.com:1-65535", "login.example.com:0", "93.184.0.0/16:443", "x y.example.com:443", "",
    "93.184.215.14:443", "10.1.0.20:443", "192.168.1.1:80", "127.0.0.1:80", "169.254.169.254:80", "100.64.0.9:80", "0.0.0.0:80", "[2606:4700::1111]:443", "2606:4700::1111:443", "[::1]:80",
    "intranet:443", "localhost:80", "printer.local:80", "erp.corp:443", "nas.home.arpa:443", "db.internal:443", "x.localhost:80", "fritz.lan:80",
    "shop.example.com:443", "a.cdn.example.com:443", "93.184.216.9:443"]) assert.equal(rule(what), null, what);
  for (const mode of ["internet", "all", "off"] as Mode[]) assert.equal(rule("login.example.com:443", { ...start, mode }), null, mode);
  assert.deepEqual([lists(start.only, "a.cdn.example.com", 7), lists(start.only, "cdn.example.com", 7), lists(start.only, "93.184.216.9", 443), lists(start.only, "93.184.216.9", 80)], [true, false, true, false]);
});
test("what is added from the refused ones leads to public addresses only, now", async () => {
  const at = (...ips: string[]) => async () => ips.map((address) => ({ address, family: address.includes(":") ? 6 : 4 })), t = readTarget("login.example.com:443");
  await mustBePublic(t, at("93.184.215.14", "2606:4800::1"), nets);
  for (const ips of [["10.1.0.20"], ["93.184.215.14", "10.1.0.20"], ["127.0.0.1"], ["10.1.0.7"], ["0.0.0.0"], ["2606:4700:1:1::9"], ["fd00::1"]]) await assert.rejects(mustBePublic(t, at(...ips), nets), /does not lead only to public addresses/, ips.join());
  await assert.rejects(mustBePublic(t, at(), nets), /could not be found/); await assert.rejects(mustBePublic(t, async () => { throw new Error("ENOTFOUND"); }, nets), /could not be found/);
  // Public when it was added, in the network of this Mac later: the rule opens nothing there.
  await assert.rejects(dialFor({ mode: "only", only: [t] }, at("10.1.0.20"), nets)("login.example.com", 443), Blocked);
});
test("a list changed in a window that did not know the newest one: what was added or taken out elsewhere stays that way", () => {
  const l = (...t: (string | Target)[]) => t.map(readTarget), a = "a.example:443", b = "b.example:443", c = "c.example:443", d = "d.example";
  assert.deepEqual(changedList(l(a, b, c), l(a, b), l(b)), l(b, c), "one taken out, another one came along"); assert.deepEqual(changedList(l(a, c), l(a), l(a, d)), l(a, d, c));
  assert.deepEqual(changedList(l(a), l(a, b), l(a, b, d)), l(a, d), "taken out elsewhere"); assert.deepEqual(changedList(l(a, c), l(a), l(inside("a.example", "443"))), [inside("a.example", "443"), ...l(c)]);
  assert.deepEqual(changedList(l(a, b), undefined, l(c)), l(c)); assert.deepEqual(changedList(l(a, b), l(a, b), []), []); assert.deepEqual(changedList(l(a), l(a), l(a)), l(a));
  // The same row changed here and elsewhere: one that is gone stays gone, also if it was made internal here, and a change made elsewhere is not undone by another row.
  const internal = inside("a.example", "443"); assert.deepEqual(changedList(l(b), l(a, b), l(internal, b)), l(b)); assert.deepEqual(changedList(l(internal), l(a), []), []); assert.deepEqual(changedList(l(internal, b), l(a, b), l(a)), [internal]);
  assert.deepEqual(changedList(l(a), l(internal), l(internal)), l(a), "no wider than now"); assert.deepEqual(changedList(l(a, c), l(b), l(b, internal)), [internal, ...l(c)], "typed here, and there already");
  const many = Array.from({ length: 200 }, (_, n) => `h${n}.example`); assert.throws(() => changedList(l(a, ...many.slice(1)), l(...many.slice(1)), l(...many)), /at most 200/);
});
