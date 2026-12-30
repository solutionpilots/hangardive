// The way out of the real VM: through the relay or not at all. The site is played by this file.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { Guest } from "../src/core/guest.ts";
import { dialPublic, Relay } from "../src/core/relay.ts";
import type { Vm } from "../src/core/job.ts";
import { startVm } from "../src/platform/vm-mac.ts";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms)), yes = async () => true;
const hosts: string[] = [], hits: string[] = [], dialled: string[] = []; let vm: Vm, guest: Guest, relay: Relay;
const site = createServer((q, r) => { hits.push(q.url!); r.setHeader("content-type", "text/html"); r.end(`<title>Shop</title><a href="/two">Next</a> <a href="#here">Here</a> <a href="http://192.168.10.1/">Router</a><p>${q.url}</p>`); });
const until = async (f: (v: Awaited<ReturnType<Guest["view"]>>) => boolean) => { for (let n = 0; n < 80; n++) { try { const v = await guest.view(); if (f(v)) return v; } catch (e) { if (/reachable|not answer/.test((e as Error).message)) throw e; } await wait(200); } throw new Error("the page never came"); };
before(async () => {
  await new Promise<void>((r) => site.listen(0, "127.0.0.1", r));
  relay = new Relay((h, ok) => hosts.push(`${h} ${ok}`), async (h, p) => { dialled.push(`${h}:${p}`); if (h !== "shop.example" || p !== 80) return dialPublic(h, p); const s = connect((site.address() as AddressInfo).port, "127.0.0.1"); return new Promise((ok, no) => { s.once("connect", () => ok(s)); s.once("error", no); }); });
  await relay.ready; vm = startVm({ root: ".", bin: ".build/release", work: ".work" }, relay, 90); guest = new Guest(vm.line, vm.line, 40000, true);
  await until((v) => /No page is open/.test(v.text));
});
after(async () => { vm.end(); await vm.gone; site.close(); site.closeAllConnections(); });

test("without a step the browser reaches for nothing", async () => { await wait(3000); assert.deepEqual(hosts, []); });
test("an approved address opens, a refused one does not, and links go on from there", async () => {
  const v = await guest.view();
  assert.deepEqual(await guest.act(v.doc, 0, { do: "open", text: "http://shop.example/no" }, async () => false), { result: "refused" });
  assert.deepEqual(await guest.act(v.doc, 0, { do: "open", text: "http://shop.example/one" }, yes), { result: "done" });
  const w = await until((x) => x.title === "Shop"); assert.match(w.text, /\/one/);
  await guest.click(w.doc, w.elements.find((e) => e.label === "Next")!.id, yes); await until((x) => /\/two/.test(x.text));
  assert.deepEqual(hits.filter((h) => !/favicon/.test(h)), ["/one", "/two"]);
  assert.match((await guest.act(w.doc, 0, { do: "open", text: "http://shop.example/late" }, yes)).why!, /another page/);
});
test("an address approved on one page does not open after that page changed its own address", async () => {
  const v = await guest.view(), n = hits.length;
  const r = await guest.act(v.doc, 0, { do: "open", text: "http://shop.example/other" }, async () => { await guest.click(v.doc, v.elements.find((e) => e.label === "Here")!.id, yes); return true; });
  assert.equal(r.result, "changed"); assert.match(r.why!, /another address/); await wait(300); assert.equal(hits.slice(n).includes("/other"), false); assert.equal((await guest.view()).query, "#here");
});
test("the local network, the Mac and files stay out of reach", async () => {
  const v = await guest.view();
  for (const a of ["file:///etc/passwd", "javascript:alert(1)", "http://a:b@shop.example/", "shop"]) assert.equal((await guest.act(v.doc, 0, { do: "open", text: a }, yes)).result, "changed", a);
  await guest.click(v.doc, v.elements.find((e) => e.label === "Router")!.id, yes);
  for (let n = 0; n < 40 && !hosts.includes("192.168.10.1 false"); n++) await wait(100);
  assert.ok(hosts.includes("192.168.10.1 false")); assert.ok(!hosts.includes("192.168.10.1 true"));
});
test("a port of its own is for the relay to decide: a refused one opens nothing", async () => {
  await guest.act((await guest.view()).doc, 0, { do: "open", text: "http://shop.example/one" }, yes);
  const v = await until((x) => x.title === "Shop"), n = hits.length, before = hosts.filter((h) => h === "shop.example false").length;
  const r = await guest.act(v.doc, 0, { do: "open", text: "http://shop.example:8080/" }, yes);
  assert.equal(r.result, "changed"); assert.ok(dialled.includes("shop.example:8080"));
  assert.equal(hosts.filter((h) => h === "shop.example false").length, before + 1); assert.deepEqual(hits.slice(n).filter((h) => !/favicon/.test(h)), []);
});
