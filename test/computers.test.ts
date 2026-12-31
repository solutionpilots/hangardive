// The list of connected computers, with stand-ins for the way there, the dialogs and the Keychain. Run: node --test test/computers.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { computerDesk, isHere, NOTICE, readAddress } from "../src/app/computers.ts";
import type { Machine } from "../src/core/machine.ts";
import type { Address } from "../src/platform/remote-mac.ts";

function setup(file = join(mkdtempSync(join(tmpdir(), "computers-")), "computers.json")) {
  const asked: { message: string; detail?: string }[] = [], answers: number[] = [], went: Address[] = [], s = { used: "", fails: "", keychain: true, changed: 0, ended: 0 };
  const desk = computerDesk(file, {
    crypt: { ready: async () => s.keychain, seal: async (t) => Buffer.from(t).reverse().toString("base64"), open: async (t) => Buffer.from(t, "base64").reverse().toString() },
    connect: (to) => { const at = to().then((a) => { went.push(a); if (s.fails) throw new Error(s.fails); }); at.catch(() => {}); return { frame: async () => { await at; return { jpeg: Buffer.from("picture"), width: 320, height: 200 }; }, end: () => { s.ended++; }, gone: Promise.resolve(), link: { checked: at, dropped() {}, async again() {} } } as unknown as Machine; },
    guard: () => ({ check: async () => "", end() {} }), ask: async (q) => { asked.push(q); return { response: answers.length ? answers.shift()! : 0 }; }, used: () => s.used, changed: () => { s.changed++; },
  });
  return { desk, file, asked, answers, went, s };
}
const far = { name: "Office", host: "10.0.0.7", port: "5900", password: "secret12" };

test("addresses are read strictly", () => {
  assert.deepEqual(readAddress({ host: " [fe80::1%en0] ", port: "" }), { host: "fe80::1%en0", port: 5900 }); assert.deepEqual(readAddress({ host: "mini.local", port: "5901" }), { host: "mini.local", port: 5901 });
  for (const host of ["", "vnc://mini", "me@mini", "mini/x", "mini:5901", "-x", "a b"]) assert.throws(() => readAddress({ host }), Error, host);
  for (const port of ["0", "65536", "x", "5900.5"]) assert.throws(() => readAddress({ host: "mini", port }), /65535/, port);
  for (const h of ["localhost", "127.0.0.1", "::1"]) assert.ok(isHere(h), h); for (const h of ["127.0.0.1.example.org", "127.0.0.300", "127.999.1.1", "127.1", "localhost.example.org"]) assert.ok(!isHere(h), h);
});
test("the first connection needs the notice and, outside this Mac, trust in the network", async () => {
  const { desk, asked, answers, went } = setup();
  answers.push(1); await assert.rejects(desk.test(far), /Not connected/); assert.equal(went.length, 0); assert.ok(asked[0].detail!.startsWith(NOTICE));
  answers.push(0, 1); await assert.rejects(desk.test(far), /Not connected/); assert.equal(went.length, 0); assert.match(asked[2].message, /not encrypted/);
  answers.push(0, 0); assert.deepEqual(await desk.test(far), { picture: Buffer.from("picture").toString("base64"), width: 320, height: 200 }); assert.deepEqual(went, [{ host: "10.0.0.7", port: 5900, password: "secret12", local: false }]);
  asked.length = 0; await desk.test(far); assert.equal(asked.length, 0, "confirmed for this address"); await desk.test({ ...far, host: "10.0.0.8" }); assert.equal(asked.length, 2, "another address asks again");
  asked.length = 0; await desk.test({ ...far, host: "localhost", port: "5901" }); assert.equal(asked.length, 1); assert.match(asked[0].detail!, /cannot tell whether an encrypted tunnel/);
});
test("only what was tested is saved, and the password only encrypted", async () => {
  const { desk, file, s } = setup();
  await assert.rejects(desk.save(far), /Test the connection first/); await desk.test(far);
  for (const other of [{ host: "10.0.0.9" }, { port: "5901" }, { password: "other" }]) await assert.rejects(desk.save({ ...far, ...other }), /Test the connection first/);
  s.keychain = false; await assert.rejects(desk.save(far), /Keychain/); assert.ok(!existsSync(file)); s.keychain = true; await desk.save(far);
  const text = readFileSync(file, "utf8"); assert.ok(!text.includes("secret12")); assert.equal(statSync(file).mode & 0o777, 0o600); assert.equal(s.changed, 1);
  assert.ok(!JSON.stringify([desk.view(), desk.places()]).includes("password")); assert.deepEqual(desk.words(), ["Office", "10.0.0.7"]);
  s.fails = "wrong"; await assert.rejects(desk.test({ ...far, host: "10.0.0.8", name: "Two" }), /wrong/); await assert.rejects(desk.save({ ...far, host: "10.0.0.8", name: "Two" }), /Test the connection first/); assert.equal(s.ended, 2, "each test ends its connection");
});
test("changing, using and removing", async () => {
  const { desk, file, asked, answers, went, s } = setup(); await desk.test(far); await desk.save(far); const { id } = desk.view().computers[0], now = { ...far, id, password: "" };
  await desk.save({ ...now, name: "Desk" }); assert.equal(desk.get(id).name, "Desk"); await assert.rejects(desk.test({ ...far, name: "desk" }), /already/);
  asked.length = 0; went.length = 0; await desk.test(now); assert.equal(asked.length, 0); assert.equal(went[0].password, "secret12", "the saved one");
  await assert.rejects(desk.test({ ...now, host: "10.0.0.8" }), /Enter the password again/, "a saved password never goes to another address");
  const was = desk.get(id); await desk.open(was).frame(); assert.deepEqual(went[1], { host: "10.0.0.7", port: 5900, password: "secret12", local: false });
  await desk.save({ ...now, name: "Desk 2" }); assert.throws(() => desk.open(was), /changed just now/); await desk.save({ ...now, name: "Desk" });
  s.used = id; for (const f of [() => desk.save(now), () => desk.test(now), () => desk.remove(id)]) await assert.rejects(f(), /A job is using/); assert.equal(desk.places()[0].used, "job"); s.used = "";
  const again = setup(file).desk; assert.equal(again.view().computers[0].name, "Desk"); assert.equal(again.problem(), "");
  answers.push(1); await desk.remove(id); assert.equal(desk.places().length, 1); answers.push(0); await desk.remove(id); assert.equal(desk.places().length, 0); assert.throws(() => desk.open(was), /removed/); assert.throws(() => desk.address(id), /removed/);
});
test("a file changed by hand is told, and a password never goes to another address than the one it was tested with", async () => {
  const a = setup(); await a.desk.test(far); await a.desk.save(far); const saved = JSON.parse(readFileSync(a.file, "utf8"));
  saved.computers[0].host = "10.9.9.9"; writeFileSync(a.file, JSON.stringify(saved)); const b = setup(a.file), { id } = saved.computers[0]; await assert.rejects(b.desk.open(b.desk.get(id)).frame(), /Enter it again/); await assert.rejects(b.desk.test({ id, name: "Office", host: "10.9.9.9", port: "5900" }), /Enter it again/); assert.equal(b.went.length, 0); assert.ok(b.asked.length, "the notice comes again");
  writeFileSync(a.file, "{"); const c = setup(a.file); assert.match(c.desk.problem(), /could not be read/); assert.equal(c.desk.places().length, 0); assert.ok(existsSync(`${a.file}.broken`));
});
test("two cards saved at the same time do not get the same name, and a test counts once", async () => {
  const { desk } = setup(); await desk.test(far); const both = await Promise.allSettled([desk.save(far), desk.save(far)]); assert.deepEqual(both.map((r) => r.status).sort(), ["fulfilled", "rejected"]); assert.equal(desk.places().length, 1);
  await desk.test({ ...far, host: "10.0.0.8", name: "Two" }); await desk.save({ ...far, host: "10.0.0.8", name: "Two" }); const names = await Promise.allSettled(desk.view().computers.map((c) => desk.save({ ...c, port: String(c.port), name: "Same" }))); assert.deepEqual(names.map((r) => r.status), ["fulfilled", "rejected"]);
});
