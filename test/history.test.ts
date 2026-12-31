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
/** As version 0.4.0 writes them: without times and models, alone or with the names of older lists. */
const V040 = '[{"id":"a1","title":"Pay the bill","status":"done","page":"","ask":null,"help":"","notice":"","why":"","allowed":[],"hosts":[],"answer":"Paid","client":"","added":[],"mode":"usual","steps":[{"text":"Clicked “Pay”","kind":"step"}],"space":"Home","proof":{"quotes":[{"text":"Thank you","at":"a.example/done"}],"deeds":[],"more":0}},{"id":"b2","title":"Sort","status":"unclear","page":"","ask":null,"help":"","notice":"","why":"it is unclear whether the last step happened","allowed":[],"hosts":[],"answer":"","unclear":"Pressed Enter","client":"Claude Code","added":[],"mode":"all","steps":[],"space":"","machine":{"name":"Desk","keep":true,"trouble":""}}]';
test("a list of version 0.4.0 is read as it was written", async () => {
  for (const file of [V040, `{"jobs":${V040},"holds":["jobs.unreadable-1"]}`]) {
    const p = place(); try {
      writeFileSync(join(p.dir, "jobs"), "sealed" + file); const s = p.start(), { jobs, lost } = await s.load(); assert.equal(lost, false); assert.deepEqual(jobs, JSON.parse(V040));
      await s.save(jobs); assert.deepEqual((await p.start().load()).jobs, JSON.parse(V040));
    } finally { p.end(); }
  }
});
test("an entry left over because the app ended right after the list was written does not replace the end of its job", async () => {
  const p = place(), entry = () => join(p.dir, "jobs.running-a"); try {
    const s = p.start(); await s.running({ ...job("a"), answer: "" }); const left = readFileSync(entry());
    await s.save([{ ...job("a"), answer: "the answer", archived: true }]); writeFileSync(entry(), left);      // as if it had not been removed
    const [a] = (await p.start().load()).jobs; assert.deepEqual([a!.status, a!.answer, a!.archived], ["done", "the answer", true]); assert.deepEqual(p.files(), ["jobs"]);
    // One written after the list counts: the job went on after its answer.
    const on = p.start(); await on.save([job("b")]); await on.running(job("b")); assert.equal((await p.start().load()).jobs[0]!.status, "failed");
    // Also one that was read at a start whose list was written and then not cleaned up.
    const q = p.start(); await q.running(job("c")); const c = readFileSync(join(p.dir, "jobs.running-c")); await p.start().load(); writeFileSync(join(p.dir, "jobs.running-c"), c);
    await p.start().load(); assert.deepEqual(p.files(), ["jobs"]);
  } finally { p.end(); }
});
test("a job deleted while an older list cannot be read does not come back with it", async () => {
  const p = place(), file = () => join(p.dir, "jobs"); try {
    await p.start().save([job("x"), job("a")]); await p.start().running(job("x"));      // x went on after its answer, and the app ended
    const good = readFileSync(file()); writeFileSync(file(), "damaged");
    const s = p.start(); assert.deepEqual(ids(await s.load()), ["x"]); const aside = p.files().find((n) => n.startsWith("jobs.unreadable-"))!;
    await s.save([], "x"); writeFileSync(join(p.dir, aside), good);      // the Keychain answers again
    assert.deepEqual(ids(await p.start().load()), ["a"]); assert.deepEqual(p.files(), ["jobs"]);      // and then nothing has to be remembered
  } finally { p.end(); }
});
test("a job whose deletion could not be saved stays, also beside a list that cannot be read", async () => {
  const p = place(); try {
    await p.start().save([job("x")]); writeFileSync(join(p.dir, "jobs.unreadable-1"), "damaged");
    const s = p.start(); await s.load(); mkdirSync(join(p.dir, "jobs.new"));      // nothing can be written
    await assert.rejects(s.save([job("b")], "x")); rmSync(join(p.dir, "jobs.new"), { recursive: true }); assert.deepEqual(ids(await p.start().load()), ["x"]);
  } finally { p.end(); }
});
test("an open question about a website and what was allowed for the job never come back from the disk", async () => {
  const p = place(), asks = { ...job("a"), newSites: true, ask: { id: "q", to: ["https://shop.example"], act: { do: "type", text: "hi" }, repeat: true }, allowed: ["Text to https://shop.example"] }; try {
    const s = p.start(); await s.running(asks); let [a] = (await p.start().load()).jobs; assert.deepEqual([a!.ask, a!.allowed, "newSites" in a!], [null, [], false]);
    // Also from a list that has all of it, however it got there.
    writeFileSync(join(p.dir, "jobs"), "sealed" + JSON.stringify([asks])); [a] = (await p.start().load()).jobs; assert.deepEqual([a!.ask, a!.allowed, "newSites" in a!], [null, [], false]);
  } finally { p.end(); }
});
test("archived jobs stay beside the last 30, however old", async () => {
  const p = place(); try {
    await p.start().save([...Array.from({ length: 31 }, (_, i) => job(`x${i}`)), { ...job("kept"), archived: true }, { ...job("y"), archived: "yes" } as any]);
    const { jobs } = await p.start().load(); assert.equal(jobs.length, 31); assert.deepEqual(jobs.filter((j) => j.archived).map((j) => j.id), ["kept"]); assert.equal(jobs.at(-1)!.id, "kept"); assert.ok(!jobs.some((j) => j.id === "x30"));
  } finally { p.end(); }
});
test("times and models come back, and only those that have the right form", async () => {
  const p = place(), times = { started: 1000, answered: 2000, ended: 3000 }, models = { acts: "P: a", checks: "Q: b" }; try {
    await p.start().save([{ ...job("a"), times, models }, { ...job("b"), times: { started: "now" }, models: { acts: 1 } }]);
    const [a, b] = (await p.start().load()).jobs; assert.deepEqual([a.times, a.models], [times, models]); assert.ok(!("times" in b) && !("models" in b));
  } finally { p.end(); }
});
test("keys and tokens are not written to disk", async () => {
  const p = place(), keys = [`sk-ant-api03-${"a1".repeat(20)}`, `ghp_${"b".repeat(36)}`, "AKIAABCDEFGHIJKLMNOP", `eyJ${"h".repeat(10)}.eyJ${"p".repeat(10)}.${"s".repeat(10)}`, "-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----"], plain = "the task-force and a risk-adjusted-return-of-the-portfolio, Bearer of bad news"; try {
    await p.start().save([{ ...job("a"), title: plain, answer: keys.join(" and "), steps: [{ text: `Typed “${keys[0]}”`, kind: "step" }] }]); await p.start().running({ ...job("b"), answer: keys[1] }, `Typed “${keys[2]}”`);
    for (const f of p.files()) for (const k of keys) assert.ok(!readFileSync(join(p.dir, f), "utf8").includes(JSON.stringify(k).slice(1, -1)), `${f}: ${k}`);
    const { jobs } = await p.start().load(), a = jobs.find((j) => j.id === "a")!; assert.equal(a.title, plain); assert.equal(a.answer, Array(keys.length).fill("<key>").join(" and ")); assert.equal(a.steps[0].text, "Typed “<key>”");
  } finally { p.end(); }
});
test("a job that ran when the app ended is in the list, with the step that was on its way", async () => {
  const p = place(), running = (id: string): any => ({ ...job(id), status: "running", answer: "", times: { started: 1 }, steps: [{ text: "Opened shop.example", kind: "step" }] }); try {
    await p.start().save([job("old")]); await p.start().running(running("a")); await p.start().running(running("b"), "Clicked “Pay now” on shop.example"); assert.match(p.files().join(), /^jobs,jobs\.running-a,jobs\.running-b$/);
    const { jobs, lost } = await p.start().load(); assert.equal(lost, false); assert.deepEqual(jobs.map((j) => [j.id, j.status, j.unclear]), [["b", "unclear", "Clicked “Pay now” on shop.example"], ["a", "failed", undefined], ["old", "done", undefined]]);
    assert.match(jobs[1].why, /closed before it could keep the end.*Check/); assert.deepEqual(jobs[1].steps.map((s) => s.text), ["Opened shop.example", "HangarDive was closed before it could keep the end of this job."]); assert.ok(!jobs[1].times!.ended);
    assert.deepEqual(p.files(), ["jobs"]); assert.deepEqual(ids(await p.start().load()), ["b", "a", "old"]);
  } finally { p.end(); }
});
test("a job that went on after its answer is not shown with that answer as its end", async () => {
  const p = place(); try {
    await p.start().save([job("a"), job("b")]); await p.start().running({ ...job("a"), status: "running", answer: "" }, "");
    const { jobs } = await p.start().load(); assert.deepEqual(jobs.map((j) => [j.id, j.status, j.answer]), [["a", "failed", ""], ["b", "done", "a"]]);
  } finally { p.end(); }
});
test("the entry of a running job goes once the list has its end, or the job is deleted", async () => {
  const p = place(); try {
    const s = p.start(); await s.running({ ...job("a"), status: "running" }); await s.save([job("other")]); assert.equal(p.files().length, 2);      // the list does not have it yet
    await s.save([job("a"), job("other")]); assert.deepEqual(p.files(), ["jobs"]);
    await s.running({ ...job("a"), status: "running" }); await s.save([job("other")], "a"); assert.deepEqual(p.files(), ["jobs"]); assert.deepEqual(ids(await p.start().load()), ["other"]);
    await s.running({ ...job("../x"), status: "running" }); assert.deepEqual(p.files(), ["jobs"]);
  } finally { p.end(); }
});
test("the entry of a job that cannot be read today stays, and comes back", async () => {
  const p = place(); try {
    await p.start().running({ ...job("a"), status: "running" }); p.key.there = false; let s = p.start(); assert.deepEqual(await s.load(), { jobs: [], lost: true }); await assert.rejects(s.running({ ...job("b"), status: "running" }), /Keychain/);
    p.key.there = true; await s.save([job("c")]); assert.equal(p.files().length, 2); assert.deepEqual(ids(await p.start().load()), ["a", "c"]); assert.deepEqual(p.files(), ["jobs"]);
  } finally { p.end(); }
});
