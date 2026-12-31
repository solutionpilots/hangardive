// The rules of the queue. That the app keeps to them while a job starts is tried in machines-app.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Queue } from "../src/app/queue.ts";

const job = (what: string) => ({ what, agreed: "a", space: "", on: "" });
const next = (q: Queue) => q.first?.what;
const names = (q: Queue) => q.list.map((w) => w.what);
const filled = (...all: string[]) => { const q = new Queue(); for (const w of all) q.add(job(w)); return q; };
const tester = { name: "Tester", id: "" }, other = { name: "Other", id: "" }, linked = { name: "Tester", id: "k1" };

test("jobs wait in their order, which can be changed one place at a time", () => {
  const q = filled("a", "b", "c"), id = (w: string) => q.list.find((o) => o.what === w)!.id;
  q.move(id("c"), true); assert.deepEqual(names(q), ["a", "c", "b"]); q.move(id("a"), false); assert.deepEqual(names(q), ["c", "a", "b"]);
  q.move(id("c"), true); q.move(id("b"), false); q.move("next 99", true); assert.deepEqual(names(q), ["c", "a", "b"]);
  assert.equal(next(q), "c"); assert.equal(q.take(id("c"))?.what, "c"); assert.equal(q.take("next 99"), null); assert.equal(next(q), "a");
  q.first!.problem = "no key"; assert.equal(next(q), "b"); q.take(id("b")); assert.equal(q.first, null); assert.equal(q.waits, false);
  const full = filled(...Array(30).fill("x")); assert.throws(() => full.add(job("y")), /30 jobs/);
});
test("paused: nothing starts by itself and no other program can start a job, also with an empty list", () => {
  const q = filled("a"); q.paused = true; assert.equal(q.first, null); assert.match(q.refuses(tester), /paused/);
  q.take(q.list[0]!.id); assert.equal(q.stopped, true); assert.match(q.refuses(tester), /paused/);
  q.paused = false; assert.equal(q.refuses(tester), ""); q.add(job("b")); assert.equal(next(q), "b"); assert.match(q.refuses(tester), /more jobs waiting/);
});
test("an unclear outcome stops the queue until each one is checked, and never comes back", () => {
  const q = filled("a"), pay = { id: "j1", title: "Pay", step: "Clicked “Pay”", by: null };
  q.ended(pay); q.ended(pay); q.ended({ ...pay, id: "j2" }); assert.deepEqual(q.unclear.map((u) => u.id), ["j1", "j2"]); assert.equal(q.first, null);
  q.checked("j1"); assert.equal(q.first, null); q.checked("j2"); assert.equal(next(q), "a"); q.ended(pay); assert.equal(next(q), "a"); assert.deepEqual(names(q), ["a"]);
  // Checked is not continued: the person's own pause stays.
  q.paused = true; q.ended({ ...pay, id: "j3" }); q.checked("j3"); assert.equal(q.first, null);
});
test("only the program that started the unclear job has to wait for the check, while no job of the person waits", () => {
  const q = new Queue(); q.ended({ id: "j", title: "Pay", step: "", by: tester });
  assert.match(q.refuses(tester), /has to check it/); assert.equal(q.refuses(other), ""); assert.equal(q.refuses(linked), "", "the connected one is another program");
  q.add(job("a")); assert.match(q.refuses(other), /more jobs waiting/); assert.match(q.refuses(tester), /has to check it/);
  q.checked("j"); q.take(q.list[0]!.id); assert.equal(q.refuses(tester), "");
  q.ended({ id: "k", title: "Pay", step: "", by: linked }); assert.match(q.refuses({ name: "Renamed", id: "k1" }), /has to check it/); assert.equal(q.refuses(tester), "");
});
