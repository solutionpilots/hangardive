import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { jobList, type Crypt } from "../src/app/history.ts";
import { render, setLanguage, tr, txShow } from "../src/text/index.ts";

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
    const open = { ...job("b"), times: { started: 1 } }, on = p.start(); await on.save([open]); await on.running(open);      // as the app writes an open job: no end yet assert.equal((await p.start().load()).jobs[0]!.status, "failed");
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
test("whatever cannot be read at one start and can at the next, nothing is lost, replaced or brought back", { skip: process.getuid?.() === 0 }, async () => {
  const files = ["jobs", "jobs.unreadable-1", "jobs.running-a", "jobs.running-e", "jobs.running-b", "jobs.deleted-d"];
  const at = (id: string, more: object) => ({ ...job(id), times: { started: 1 }, ...more }), ended = { times: { started: 1, ended: 2 } };
  for (let row = 0; row < 2 << files.length; row++) {      // and once more with the list unreadable at the second start too
    const again = row >= 1 << files.length, shut = files.filter((_, i) => row & (1 << i)), p = place(), path = (n: string) => join(p.dir, n), note = `unreadable at the first start: ${shut.join(", ") || "nothing"}${again ? ", and the list at the second" : ""}`;
    try {
      // a: ended and archived, e: answered and still open. The app ended before the entries of both were removed. b went on after its answer. d is in an older list and deleted.
      const s = p.start(); await s.running(at("a", { answer: "" })); await s.running(at("e", { answer: "" })); const left = ["jobs.running-a", "jobs.running-e"].map((n) => [n, readFileSync(path(n))] as const);
      writeFileSync(path("jobs.unreadable-1"), "sealed" + JSON.stringify([job("d")]));
      await s.save([{ ...job("a"), ...ended, answer: "final", archived: true }, at("e", { answer: "open answer" }), at("b", { answer: "first" }), { ...job("c"), ...ended }] as any, "d");
      for (const [n, bytes] of left) writeFileSync(path(n), bytes);
      await s.running(at("b", { answer: "" }));
      for (const n of shut) chmodSync(path(n), 0);
      const first = p.start(), shown = (await first.load()).jobs, has = shown.some((j) => j.id === "c"), mine = shown.some((j) => j.id === "b");
      // What the person does meanwhile: a new job, b archived and c deleted, as far as they are shown.
      await first.save([{ ...job("n"), ...ended } as any, ...shown.filter((j) => j.id !== "c").map((j) => (j.id === "b" ? { ...j, archived: true } : j))], has ? "c" : false);
      for (const n of readdirSync(p.dir)) chmodSync(path(n), 0o600);
      if (again && existsSync(path("jobs"))) { chmodSync(path("jobs"), 0); await p.start().load(); for (const n of readdirSync(p.dir)) chmodSync(path(n), 0o600); }
      for (const start of ["next", "last"]) {
        const jobs = (await p.start().load()).jobs, get = (id: string) => jobs.find((j) => j.id === id), where = `${start} start, ${note}`;
        assert.deepEqual(jobs.map((j) => j.id).sort(), has ? ["a", "b", "e", "n"] : ["a", "b", "c", "e", "n"], where);
        assert.deepEqual([get("a")!.status, get("a")!.answer, get("a")!.archived], ["done", "final", true], where);
        assert.deepEqual([get("e")!.status, get("e")!.answer], ["done", "open answer"], where);
        assert.deepEqual([get("b")!.status, get("b")!.answer, !!get("b")!.archived], ["failed", "", mine], where);
        assert.deepEqual(p.files(), ["jobs"], where);
      }
    } finally { for (const n of readdirSync(p.dir)) chmodSync(path(n), 0o600); p.end(); }
  }
});
test("a deleted job stays deleted also if what notes that cannot be read for a moment", { skip: process.getuid?.() === 0 }, async () => {
  const p = place(), old = join(p.dir, "jobs.unreadable-1"), noted = () => p.files().filter((n) => n.startsWith("jobs.deleted")).map((n) => join(p.dir, n)); try {
    await p.start().save([job("x"), job("b")]); writeFileSync(old, "nonsense"); const s = p.start(); await s.load(); await s.save([job("b")], "x");
    writeFileSync(old, "sealed" + JSON.stringify([job("x"), job("a")])); for (const f of noted()) chmodSync(f, 0);
    assert.deepEqual(ids(await p.start().load()), ["b", "a"]); assert.deepEqual(p.files(), ["jobs"]);
  } finally { for (const f of noted()) chmodSync(f, 0o600); p.end(); }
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
    const open = { ...job("a"), times: { started: 1 } }; await p.start().save([open, job("b")]); await p.start().running({ ...open, status: "running", answer: "" }, "");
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
test("what was allowed for the rest of a job is not written down, also not for a job that is still open", async () => {
  const p = place(); try {
    await p.start().save([{ ...job("a"), allowed: ["Text to https://shop.example"] }]);
    assert.doesNotMatch(readFileSync(join(p.dir, "jobs"), "utf8"), /shop\.example/);
  } finally { p.end(); }
});
test("a job that could not be deleted is not lost: its entry goes only once the list is written", async () => {
  const p = place(); try {
    const on = p.start(), entry = join(p.dir, "jobs.running-u");
    await on.save([job("a")]); await on.running(job("u"), "Pay invoice");                 // the last save of it failed, so only the entry has it
    p.key.there = false; await assert.rejects(on.save([job("a")], "u")); p.key.there = true;
    assert.deepEqual(ids(await p.start().load()), ["u", "a"]);
    // Deleted for good, also if the app ends before the entry is removed.
    const two = p.start(); await two.running(job("u"), "Pay invoice"); const left = readFileSync(entry);
    await two.save([job("a")], "u"); assert.ok(!existsSync(entry)); writeFileSync(entry, left);
    assert.deepEqual(ids(await p.start().load()), ["a"]);
  } finally { p.end(); }
});
test("a list that could not be written settles no entry: the job that is only there is found again", async () => {
  const p = place(); try {
    let full = false; const crypt: Crypt = { ready: async () => true, seal: async (s) => { if (full) throw new Error("the disk is full"); return Buffer.from(s); }, open: async (b) => b.toString() }, on = jobList(p.dir, crypt);
    await on.running(job("u"), "Pay invoice"); full = true; await assert.rejects(on.save([job("u"), job("a")])); full = false;      // open for a moment, then it goes on
    await on.save([job("a")]); assert.deepEqual(ids(await jobList(p.dir, crypt).load()).sort(), ["a", "u"]);
  } finally { p.end(); }
});
test("an entry that is left over takes its place by its own time, and drops out of the last 30 like any other", async () => {
  const at = (id: string, started: number) => ({ ...job(id), times: { started, ended: started + 1 } });
  const later = Array.from({ length: 30 }, (_, i) => at(`l${i}`, 100 - i));
  for (const [started, place_, size] of [[1, -1, 30], [85.5, 15, 30], [200, 0, 30]] as const) {
    const p = place(); try {
      const on = p.start(); await on.running({ ...job("u"), times: { started } }, "Pay invoice"); await on.save(later);
      const found = ids(await p.start().load());
      assert.deepEqual([found.indexOf("u"), found.length, found.includes("l29")], [place_, size, place_ < 0], `started at ${started}`);
      assert.deepEqual(ids(await p.start().load()), found);
    } finally { p.end(); }
  }
});
test("deleting a job ends with all of it gone, or all of it there as before and the failure said", { skip: process.platform !== "darwin" }, async () => {
  const lock = (p: string, on = true) => execFileSync("chflags", [on ? "uchg" : "nouchg", p]);
  for (const rest of [[], [job("a")]]) {
    const p = place(), entry = join(p.dir, "jobs.running-u"), list = join(p.dir, "jobs"), with_ = ["u", ...ids({ jobs: rest })];
    try {
      const on = p.start(); await on.save([job("u"), ...rest]); await on.running(job("u"), "Pay invoice");
      // The list cannot be changed: it says so, and everything is as before.
      lock(list); await assert.rejects(on.save(rest, "u")); lock(list, false);
      let l = await p.start().load(); assert.deepEqual([ids(l), l.jobs[0]!.status], [with_, "done"]);
      // The running entry cannot be removed: the job is gone all the same, also after a restart.
      const two = p.start(); await two.running(job("u"), "Pay invoice"); lock(entry);
      await two.save(rest, "u");
      for (let start = 0; start < 2; start++) assert.deepEqual(ids(await p.start().load()), ids({ jobs: rest }), `start ${start}`);
      // Tidied up once it can be.
      lock(entry, false); await p.start().load(); assert.deepEqual(p.files(), rest.length ? ["jobs"] : []);
    } finally { for (const f of [entry, list]) if (existsSync(f)) lock(f, false); p.end(); }
  }
});
test("the mark of a deleted job goes only once a list without it is written: it stays away at every later start", async () => {
  for (const rest of [[], [job("a")]]) {
    // As after a deletion that got no further than its mark, while the entry of the job was still there.
    const p = place(), entry = join(p.dir, "jobs.running-u"); try {
      const on = p.start(); await on.running(job("u"), "Pay invoice"); const left = readFileSync(entry);
      await on.save([job("u"), ...rest]); writeFileSync(entry, left); writeFileSync(join(p.dir, "jobs.deleted-u"), "");
      for (let start = 0; start < 2; start++) assert.deepEqual(ids(await p.start().load()), ids({ jobs: rest }), `start ${start}, ${rest.length} left`);
      assert.deepEqual(p.files(), rest.length ? ["jobs"] : []);
    } finally { p.end(); }
  }
});
test("the mark of a deleted job stays while the list that holds the job cannot be changed", { skip: process.platform !== "darwin" }, async () => {
  const lock = (f: string, on = true) => execFileSync("chflags", [on ? "uchg" : "nouchg", f]);
  for (const rest of [[], [job("a")]]) {
    const p = place(), list = join(p.dir, "jobs"); try {
      await p.start().save([job("u"), ...rest]); writeFileSync(join(p.dir, "jobs.deleted-u"), ""); lock(list);
      assert.deepEqual(ids(await p.start().load()), ids({ jobs: rest })); lock(list, false);
      assert.deepEqual(ids(await p.start().load()), ids({ jobs: rest }), `${rest.length} left`);
    } finally { if (existsSync(list)) lock(list, false); p.end(); }
  }
});
test("the mark of a deleted job stays when the list can be neither read nor put aside", { skip: process.platform !== "darwin" }, async () => {
  const lock = (f: string, on = true) => execFileSync("chflags", [on ? "uchg" : "nouchg", f]);
  // The app ended after the mark, before the list was written without the job. The entry was settled already, so the first start takes it away.
  const p = place(), entry = join(p.dir, "jobs.running-u"), list = join(p.dir, "jobs"); try {
    const on = p.start(); await on.running(job("u"), "Pay invoice"); const left = readFileSync(entry);
    await on.save([job("u")]); writeFileSync(entry, left); writeFileSync(join(p.dir, "jobs.deleted-u"), ""); lock(list);
    assert.deepEqual(ids(await p.start().load()), []);
    p.key.there = false; assert.deepEqual(await p.start().load(), { jobs: [], lost: true });
    lock(list, false); p.key.there = true; assert.deepEqual(ids(await p.start().load()), [], "the deleted job is back");
    assert.deepEqual(p.files(), []);
  } finally { if (existsSync(list)) lock(list, false); p.end(); }
});
test("the files of a job stay with it in the list, each part with the type it must have", async () => {
  const p = place(); try {
    const held = { id: "f1", name: "a.pdf", size: 3, site: "shop.example", until: 5 }, saved = { id: "f2", name: "b", size: 0, site: "", saved: true }, gone = { id: "f3", name: "c", size: 9, site: "", why: "the download failed" };
    await p.start().save([{ ...job("a"), files: [{ ...held, path: "/Users/someone/x" }, saved, gone, { id: "../x", name: "d", size: 1 }, { id: "f4", name: 7, size: 1 }, null] }, job("b")]);
    const [a, b] = (await p.start().load()).jobs;
    assert.deepEqual(a!.files, [held, saved, gone]); assert.equal(b!.files, undefined);
    await p.start().save([{ ...job("a"), filesUnsure: true, files: [{ id: "f5", name: "x.command\u2800", size: 1, site: "" }] }]);
    const [c] = (await p.start().load()).jobs; assert.equal(c!.filesUnsure, true); assert.equal(c!.files![0]!.risky, true);
  } finally { p.end(); }
});
test("what a job used is kept while it runs and after, and no pause or limit comes back from the disk", async () => {
  const p = place(), used = { acts: { calls: 5, tokens: 9000, cost: 0.12, unpriced: 0, guessed: 0, most: 1 }, checks: { calls: 0, tokens: 0, cost: 0, unpriced: 0, guessed: 0 } }; try {
    // As a job stands that waits at a raised limit.
    await p.start().running({ ...job("a"), status: "paused", pause: 2, notice: "This job reached its limit of 5 model calls. Continue allows 5 more.", used, times: { started: 1 } });
    for (const again of [false, true]) {                                   // first from its own entry, then from the list it was taken into
      const [j] = (await p.start().load()).jobs;
      assert.deepEqual([j.status, j.used, j.notice, j.pause, again || p.files().join()], ["failed", used, "", undefined, again || "jobs"]);
    }
  } finally { p.end(); }
});

test("the sentences of a job are still said in the chosen language after a new start", async () => {
  const p = place(); try {
    const why = tr("work.pausedWhy", { why: "the page of the first start" });
    await p.start().save([{ ...job("a"), steps: [{ text: why, kind: "step" }] }]);
    const stored = JSON.parse(readFileSync(join(p.dir, "jobs"), "utf8").slice("sealed".length));
    assert.deepEqual(stored[0].texts, [[why, { k: "work.pausedWhy", a: { why: "the page of the first start" } }]]);
    assert.equal(stored[0].steps[0].text, why, "what is kept stays English");
    // A file that another run of the app wrote: this one has never said the sentence.
    const m = { k: "work.pausedWhy", a: { why: "a page this run never saw" } }, said = render("en", m);
    writeFileSync(join(p.dir, "jobs"), "sealed" + JSON.stringify([{ ...job("b"), why: said, texts: [[said, m]] }]));
    const l = await p.start().load(); assert.equal(l.jobs[0]!.why, said); assert.equal((l.jobs[0] as any).texts, undefined);
    setLanguage("de"); try { assert.equal(txShow(said), render("de", m)); assert.notEqual(txShow(said), said); } finally { setLanguage("en"); }
  } finally { p.end(); }
});
