import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { jobList } from "../src/app/history.ts";

const job = (id: string): any => ({ id, title: `Job ${id}`, status: "done", steps: [{ text: "x", kind: "step" }], answer: "a" });
function place() {
  const dir = mkdtempSync(join(tmpdir(), "h-")), key = { there: true };
  const need = () => { if (!key.there) throw new Error("no key"); };
  const crypt = { ready: async () => key.there, seal: async (t: string) => { need(); return Buffer.from(`sealed${t}`); }, open: async (b: Buffer) => { need(); const t = b.toString(); if (!t.startsWith("sealed")) throw new Error("damaged"); return t.slice(6); } };
  return { dir, key, start: () => jobList(dir, crypt, 1), files: () => readdirSync(dir).sort(), end: () => rmSync(dir, { recursive: true, force: true }) };
}
const ids = (l: { jobs: { id: string }[] }) => l.jobs.map((j) => j.id);
test("a list the Keychain does not open today comes back, with what was added meanwhile", async () => {
  const p = place(); try {
    await p.start().save([job("a"), job("b")]);
    p.key.there = false; let s = p.start(); assert.deepEqual(await s.load(), { jobs: [], lost: true }); assert.match(p.files().join(), /^jobs\.unreadable-\d+$/);
    await assert.rejects(s.save([job("c")]), /Keychain/);
    p.key.there = true; await s.save([job("c")]); await s.save([], true); await s.save([job("d")], true); assert.equal(p.files().length, 2);      // deleting does not touch what nobody saw
    s = p.start(); const l = await s.load(); assert.deepEqual(ids(l), ["d", "a", "b"]); assert.equal(l.lost, false); assert.deepEqual(p.files(), ["jobs"]);
    await s.save([job("d"), job("b")], true); assert.deepEqual(ids(await p.start().load()), ["d", "b"]);
  } finally { p.end(); }
});
test("a Keychain that answers at the second try loses nothing and says nothing", async () => {
  const p = place(); try {
    await p.start().save([job("a")]); p.key.there = false; const l = p.start().load(); p.key.there = true; assert.deepEqual([ids(await l), p.files()], [["a"], ["jobs"]]);
  } finally { p.end(); }
});
test("a damaged list stays beside the new one, also from the version before", async () => {
  const p = place(); try {
    writeFileSync(join(p.dir, "jobs"), "nonsense"); writeFileSync(join(p.dir, "jobs.unreadable"), "sealed" + JSON.stringify([job("old"), { id: 5 }]));
    const s = p.start(), l = await s.load(); assert.deepEqual([ids(l), l.lost], [["old"], true]); await s.save([job("n"), job("old")]);
    assert.equal(p.files().length, 2); assert.equal(readFileSync(join(p.dir, p.files()[1]!), "utf8"), "nonsense"); assert.ok(!existsSync(join(p.dir, "jobs.unreadable")));
  } finally { p.end(); }
});
test("a list that cannot be written leaves the old one whole and says so, and a deleted job stays nowhere", async () => {
  const p = place(); try {
    const s = p.start(); await s.save([job("a"), job("b")]); mkdirSync(join(p.dir, "jobs.new")); await assert.rejects(s.save([job("a")])); await assert.rejects(s.save([job("a")], true)); assert.deepEqual(ids(await p.start().load()), ["a", "b"]);
    rmSync(join(p.dir, "jobs.new"), { recursive: true }); writeFileSync(join(p.dir, "jobs.new"), "half"); await s.save([], true); assert.deepEqual(p.files(), []);
  } finally { p.end(); }
});
test("the app ends before it could clean up: a job deleted afterwards does not come back", async () => {
  const p = place(), old = join(p.dir, "jobs.unreadable-1"); try {
    writeFileSync(join(p.dir, "jobs"), "sealed" + JSON.stringify({ jobs: [job("b"), job("a")], holds: ["jobs.unreadable-1", "../settings.json"] })); writeFileSync(old, "nonsense");
    const s = p.start(), l = await s.load(); assert.deepEqual([ids(l), l.lost], [["b", "a"], false]); assert.ok(!existsSync(old)); await s.save([job("b")], true); assert.deepEqual(ids(await p.start().load()), ["b"]); assert.deepEqual(p.files(), ["jobs"]);
  } finally { p.end(); }
});
test("a folder that cannot be listed costs nothing", { skip: process.getuid?.() === 0 }, async () => {
  const p = place(); try {
    await p.start().save([job("a")]); chmodSync(p.dir, 0o300); const l = await p.start().load(); chmodSync(p.dir, 0o700); assert.deepEqual([ids(l), l.lost], [["a"], true]);
  } finally { chmodSync(p.dir, 0o700); p.end(); }
});
test("what a list holds already is known also if the folder cannot be listed, or if that list was put aside itself", async () => {
  const sealed = (x: unknown) => "sealed" + JSON.stringify(x), both = { jobs: [job("b"), job("a")], holds: ["jobs.unreadable-1"] };
  let p = place(); try {
    writeFileSync(join(p.dir, "jobs"), sealed(both)); writeFileSync(join(p.dir, "jobs.unreadable-1"), sealed([job("a")]));
    chmodSync(p.dir, 0o300); const s = p.start(); assert.deepEqual(ids(await s.load()), ["b", "a"]); chmodSync(p.dir, 0o700); await s.save([job("b")], true); assert.deepEqual(p.files(), ["jobs"]); assert.deepEqual(ids(await p.start().load()), ["b"]);
  } finally { chmodSync(p.dir, 0o700); p.end(); }
  p = place(); try {
    writeFileSync(join(p.dir, "jobs.unreadable-2"), sealed({ ...both, jobs: [job("b")] })); writeFileSync(join(p.dir, "jobs.unreadable-1"), sealed([job("a")]));
    assert.deepEqual(ids(await p.start().load()), ["b"]); assert.deepEqual(p.files(), ["jobs"]);
  } finally { p.end(); }
});
test("no more than 30 jobs, and none twice", async () => {
  const p = place(); try {
    await p.start().save(Array.from({ length: 20 }, (_, i) => job(`x${i}`))); writeFileSync(join(p.dir, "jobs.unreadable-1"), "sealed" + JSON.stringify([job("x3"), ...Array.from({ length: 25 }, (_, i) => job(`y${i}`))]));
    const l = await p.start().load(); assert.equal(l.jobs.length, 30); assert.equal(new Set(ids(l)).size, 30); assert.deepEqual(p.files(), ["jobs"]);
  } finally { p.end(); }
});
test("the quotes of an answer come back with it", async () => {
  const p = place(), proof = { quotes: [{ text: "Open on Sunday", at: "a.example/hours" }], deeds: [{ step: "Clicked “Send”", sure: true, confirmed: null }], more: 0 }; try {
    await p.start().save([{ ...job("a"), proof, steps: [{ text: "x", kind: "step", proof }, { text: "before", kind: "answer", proof }] }, job("b"), { ...job("c"), proof: { quotes: 1 } }]);
    const { jobs } = await p.start().load(); assert.deepEqual(jobs[0].proof, proof); assert.deepEqual(jobs[0].steps, [{ text: "x", kind: "step" }, { text: "before", kind: "answer", proof }]); assert.ok(!("proof" in jobs[1]) && !("proof" in jobs[2]));
  } finally { p.end(); }
});
test("a job keeps its unclear step and the quotes of its answers together", async () => {
  const p = place(), step = "Clicked “Pay now” on shop.example", proof = { quotes: [{ text: "Open on Sunday", at: "a.example/hours" }], deeds: [{ step: "Opened a.example/delete, but the page did not open", sure: false, confirmed: null }], more: 0 }; try {
    await p.start().save([{ ...job("a"), status: "unclear", unclear: step, proof, steps: [{ text: "before", kind: "answer", proof }] }]);
    const [j] = (await p.start().load()).jobs; assert.equal(j.status, "unclear"); assert.equal(j.unclear, step); assert.deepEqual(j.proof, proof); assert.deepEqual(j.steps[0].proof, proof);
  } finally { p.end(); }
});
test("a job with an unclear outcome is still there after a restart, with the step to check; one that never ended is not", async () => {
  const p = place(), step = "Clicked “Pay now” on shop.example"; try {
    await p.start().save([{ ...job("a"), status: "unclear", unclear: step }, { ...job("b"), status: "failed", unclear: step }, { ...job("c"), status: "running" }]);
    assert.deepEqual((await p.start().load()).jobs.map((j) => [j.id, j.status, j.unclear]), [["a", "unclear", step], ["b", "failed", undefined]]);
  } finally { p.end(); }
});
test("how many calls a job made, and what they took, comes back with it", async () => {
  const p = place(), used = { acts: { calls: 7, tokens: 9000, cost: 0.12, unpriced: 1, guessed: 0 }, checks: { calls: 2, tokens: 0, cost: 0, unpriced: 0, guessed: 2 } }; try {
    await p.start().save([{ ...job("a"), used }, job("b"), { ...job("c"), used: { acts: { ...used.acts, cost: -1 }, checks: used.checks } }]);
    const { jobs } = await p.start().load(); assert.deepEqual(jobs[0].used, used); assert.ok(!("used" in jobs[1]) && !("used" in jobs[2]));
  } finally { p.end(); }
});
