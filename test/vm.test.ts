// Tests inside the real VM. Needs scripts/build.sh and scripts/make-image.sh. Run: npm run test:vm
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { readdirSync } from "node:fs";
import type { Duplex } from "node:stream";
import { after, before, test } from "node:test";
import { Guest } from "../src/core/guest.ts";

let vm: ChildProcess, guest: Guest, log = "";
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const find = async (label: RegExp) => {
  const v = await guest.view(), e = v.elements.find((x) => label.test(x.label));
  assert.ok(e, `not on the page: ${label}`);
  return { doc: v.doc, id: e.id, label: e.label };
};
const paid = async () => (await find(/^Paid/)).label;

const boot = () => {
  log = "";
  vm = spawn("scripts/run-vm.sh", ["90", "--channel"], { stdio: ["ignore", "pipe", "inherit", "pipe"] });
  vm.stdout!.on("data", (d) => (log += d));
  const line = vm.stdio[3] as Duplex;
  line.on("error", () => {});
  return line;
};
const ready = async (line: Duplex) => {
  guest = new Guest(line, line, 40000);
  // The browser needs a moment after the executor connects. A closed channel stays closed, so this always ends.
  for (let n = 0; ; n++) {
    try { if ((await guest.view()).elements.some((e) => e.label === "Pay invoice")) return; } catch (e) { if (n > 20) throw e; }
    assert.ok(n < 100, "the test page never showed up"); await wait(200);
  }
};
/** The VM must end by itself, well before its 90 seconds are over, and leave no copy. */
const ends = async (why: RegExp) => {
  const done = vm.exitCode !== null ? vm.exitCode : await Promise.race([new Promise((r) => vm.once("exit", r)), wait(10000).then(() => "still running")]);
  assert.equal(done, 0); assert.match(log, why);
  assert.deepEqual(readdirSync(".work").filter((f) => f.startsWith("job-")), []);
};
before(() => ready(boot()));
after(() => { vm.kill(); });

test("the VM has no network card", () => assert.match(log, /started network_cards=0/));
test("a refusal clicks nothing", async () => {
  const t = await find(/^Pay invoice/);
  assert.equal((await guest.click(t.doc, t.id, async () => false)).result, "refused");
  assert.equal(await paid(), "Paid 0");
});
test("an approved click fires exactly once", async () => {
  const t = await find(/^Pay invoice/);
  assert.deepEqual(await guest.click(t.doc, t.id, async (f) => f.label === "Pay invoice"), { result: "done" });
  await wait(500); assert.equal(await paid(), "Paid 1");
});
test("a button that changes while the person decides is not clicked", async () => {
  const t = await find(/^Total/);
  assert.equal((await guest.click(t.doc, t.id, async () => { await wait(300); return true; })).result, "changed");
});
test("a repeated and a late permission do nothing", async () => {
  const ask = (b: object) => (guest as any).ask(b);
  const t = await find(/^Pay invoice/);
  const a = await ask({ do: "prepare", doc: t.doc, id: t.id });
  assert.equal((await ask({ do: "commit", nonce: a.nonce, action: "one" })).ok, true);
  assert.equal((await ask({ do: "commit", nonce: a.nonce, action: "one" })).ok, false);
  const b = await ask({ do: "prepare", doc: t.doc, id: t.id }); await wait(1200);
  assert.match((await ask({ do: "commit", nonce: b.nonce, action: "two" })).why, /expired/);
  assert.equal(await paid(), "Paid 2");
});
test("the person's mouse and keys arrive, special characters too", async () => {
  const v = await guest.view(), id = v.elements.find((e) => e.label === "Note")!.id;
  const [x, y] = (await guest.screen({ doc: v.doc, id })).point!, m = { x, y, button: 0, clicks: 1, mods: 0 };
  const key = (key: string, code: string, vk: number, text: string, mods = 0) => [true, false].map((down) => ({ t: "key", down, key, code, vk, text, repeat: false, mods }) as const);
  await guest.input([{ t: "down", ...m, buttons: 1 }, { t: "up", ...m, buttons: 0 }, ...key("ß", "Minus", 219, "ß"), ...key("€", "KeyE", 69, "€")]);
  assert.equal((await find(/^Note:/)).label, "Note: ß€");
  await guest.input([...key("a", "KeyA", 65, "", 2), ...key("x", "KeyX", 88, "x")]);         // Control-A replaces everything
  assert.equal((await find(/^Note:/)).label, "Note: x");
});
test("a file goes into the field the yes was for, over the channel into the VM", async (t_) => {
  const began = Date.now(); let token = ""; for (let n = 0; n < 40; n++) token = await guest.give(token, "big.bin", n * 262144, Buffer.alloc(262144, 1));
  t_.diagnostic(`10 MB into the VM in ${Date.now() - began} ms`);
  guest.fileFields = true;                                  // the field is hidden, as on most websites
  const t = await find(/^Bill file$/);
  const out = await guest.act(t.doc, t.id, { do: "attach", text: "bill.txt" }, async (f) => f.type === "file", undefined, async () => guest.give("", "bill.txt", 0, Buffer.from("42 euro")));
  guest.fileFields = false;
  assert.deepEqual(out, { result: "done" });
  await wait(500); assert.equal((await find(/^File:/)).label, "File: bill.txt 42 euro");
});
test("typing, choosing and scrolling work in the VM", async () => {
  const n = await find(/^Note$/), k = await find(/^Kind$/);
  assert.deepEqual(await guest.act(n.doc, n.id, { do: "type", text: "Grüße 😀" }, async () => true), { result: "done" }); await find(/^Note: Grüße 😀$/);
  assert.deepEqual(await guest.act(k.doc, k.id, { do: "choose", text: "Office" }, async () => true), { result: "done" }); await find(/^Kind: Office$/);
  const v = await guest.view(); assert.equal((await guest.scroll(v.doc, true)).result, v.below ? "done" : "changed");
});
test("a download in the VM comes over the channel in parts, whole", async () => {
  const t = await find(/^Download report$/);
  assert.deepEqual(await guest.click(t.doc, t.id, async () => true), { result: "done" });
  let got = (await guest.files())!.downloads;
  for (let n = 0; n < 100 && got[0]?.state !== "done"; n++) { await wait(100); got = (await guest.files())!.downloads; }
  assert.deepEqual([got[0]?.name, got[0]?.state, got[0]?.size], ["test-report.csv", "done", 3000000]);
  const parts: Buffer[] = [], began = Date.now();
  for (let at = 0; at < 3000000; at += parts.at(-1)!.length) parts.push((await guest.fetch(got[0]!.id, at))!);
  console.log(`fetched 3 MB from the VM in ${Date.now() - began} ms`);
  assert.equal(Buffer.concat(parts).toString(), "a;b\n".repeat(750000));
});
test("a PDF that is offered as a download becomes a file", async () => {
  const t = await find(/^Download PDF$/), before = (await guest.files())!.downloads.length;
  assert.deepEqual(await guest.click(t.doc, t.id, async () => true), { result: "done" });
  let got = (await guest.files())!.downloads;
  for (let n = 0; n < 100 && got[before]?.state !== "done"; n++) { await wait(100); got = (await guest.files())!.downloads; }
  assert.deepEqual([got[before]?.name, got[before]?.state, got[before]?.size], ["slip.pdf", "done", 15]);
});
test("a PDF that a page opens in a new tab is shown, as without downloads", async () => {
  const t = await find(/^Open PDF$/), before = (await guest.files())!.downloads.length;
  assert.deepEqual(await guest.click(t.doc, t.id, async () => true), { result: "done" });
  let page = (await guest.view()).page;
  for (let n = 0; n < 50 && !page.startsWith("blob:"); n++) { await wait(100); page = (await guest.view()).page; }
  assert.match(page, /^blob:/);
  await wait(1000);
  assert.equal((await guest.files())!.downloads.length, before);
});
test("when the host closes the channel, the VM ends and its copy is gone", async () => {
  (vm.stdio[3] as Duplex).end();
  await ends(/host closed the channel/);
});
test("the same when the host goes away before the guest is up", async () => {
  const line = boot(); line.write("{}\n"); await wait(1000);
  assert.doesNotMatch(log, /executor connected/);
  line.end();
  await ends(/host closed the channel/);
});
test("when the executor ends, the VM ends too, and an open question is not answered with a click", async () => {
  const line = boot(); await ready(line);
  const t = await find(/^Pay invoice/);
  // An unsigned line makes the executor quit while the person is still deciding.
  const r = guest.click(t.doc, t.id, async () => { line.write("not signed\n"); await wait(1000); return true; });
  await assert.rejects(r);
  await ends(/executor gone/);
});
