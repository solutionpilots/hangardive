import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { jobList } from "../src/app/history.ts";
import { planWith } from "../src/core/engine.ts";
import { templateList } from "../src/app/templates.ts";
import { CUT, damaged, EXAMPLES, fields, fill, fromJob, jobFor, missing, missingIn, readTemplate } from "../src/core/templates.ts";

const role = { provider: "local", model: "one" }, day = new Date(2026, 11, 31);
const raw = { id: "a1", name: "Invoice", text: "Get the invoice from {provider} for {month}.", place: "", placeName: "Browser", acts: role, checks: role, want: "", columns: [] };

test("fields are words in braces, double braces are real ones, and every field has to be filled in", () => {
  const text = "Get {month} from {provider}, {month} {{json}}";
  assert.deepEqual(fields(text), ["month", "provider"]);
  assert.equal(fill(text, { month: "May", provider: "{month}\nAcme" }), "Get May from {month} Acme, May {json}");      // what was entered is no field
  assert.throws(() => fill(text, { month: "May", provider: "  " }), /Fill in “provider”/);
  assert.throws(() => jobFor({ text: "Buy {x}", want: "", columns: [] }, { x: "y".repeat(4000) }), /At most 4,000/);
});
test("a template keeps only its own parts: no approval, password or raised limit can come with it", () => {
  const t = readTemplate({ ...raw, mode: "all", approvals: ["Pay"], allowed: ["Pay"], password: "secret-1", calls: 99999, money: 500 });
  assert.deepEqual(Object.keys(t).sort(), ["acts", "checks", "columns", "id", "name", "place", "placeName", "text", "want"]);
  for (const [x, why] of [[{ name: "" }, /name/], [{ text: " " }, /Describe/], [{ columns: ["a|b"] }, /columns/], [{ columns: ["Date", "date"] }, /own/]] as const) assert.throws(() => readTemplate({ ...raw, ...x }), why);
  for (const e of EXAMPLES) assert.ok(readTemplate({ ...raw, ...e }) && fields(e.text).length);
});
test("the result that is expected is part of the job, and a job becomes a template again", () => {
  const t = { text: "List the {what} {{x}}", want: "One row each.", columns: ["Date", "Amount"] }, job = jobFor(t, { what: "bills" }, day);
  assert.equal(job, "List the bills {x}\nToday is 2026-12-31.\nThe result should be: One row each.\nGive the result as a table in Markdown with these columns: Date | Amount. Leave a cell empty if you did not find its value.");
  assert.deepEqual(fromJob(job, true), { text: "List the bills {{x}}", want: "One row each.", columns: ["Date", "Amount"] });
  assert.deepEqual(fromJob("Pay {it}", false), { text: "Pay {{it}}", want: "", columns: [] });
  // A line of the person's own about the date stays, in a job by hand and above the one the app added.
  assert.equal(fromJob("Book it.\nToday is 2026-01-01.", false).text, "Book it.\nToday is 2026-01-01.");
  assert.equal(fromJob(jobFor({ text: "Book it.\nToday is 2026-01-01.", want: "", columns: [] }, {}, day), true).text, "Book it.\nToday is 2026-01-01.");
});
test("missing columns and empty cells are marked, and only the form is looked at", () => {
  const job = jobFor({ text: "Bills", want: "", columns: ["Date", "Amount", "Source"] }, {}, day);
  assert.equal(missing(job, "| Date | Amount | Source |\n|---|---|---|\n| 1 May | 3 € | a.example |"), "");
  assert.equal(missing(job, "Here:\n\n| date | **Amount** |\n| :-- | --: |\n| 1 May | |\n| – | 4 € |"), "Missing column: Source. Empty cells: 1 in Date, 1 in Amount.");
  assert.equal(missing(job, "Nothing found."), "Missing: the table with Date, Amount, Source.");
  // Only the first answer is measured: a further question may ask for something else.
  const table = "| Date | Amount | Source |\n|---|---|---|\n| 1 May | 3 € | a.example |";
  assert.equal(missingIn({ title: job, answer: "| Date |\n|---|\n| 1 |", steps: [{ kind: "answer", text: table }] }), "");
  assert.equal(missingIn({ title: job, answer: "Yes, it is.", steps: [{ kind: "answer", text: "Nothing." }] }), "Missing: the table with Date, Amount, Source.");
  assert.equal(missing("Bills", "Nothing found."), "");
});
test("a bar written as \\| stays in its cell, and a row with too many cells is said", () => {
  const job = jobFor({ text: "Bills", want: "", columns: ["Name", "Amount"] }, {}, day), head = "| Name | Amount |\n|---|---|\n";
  assert.equal(missing(job, `${head}| A \\| B | |`), "Empty cells: 1 in Amount.");
  assert.equal(missing(job, `${head}| A | 3 | extra |`), "Rows with more cells than columns: 1.");
});

function place() {
  const dir = mkdtempSync(join(tmpdir(), "h-")), key = { there: true };
  const need = () => { if (!key.there) throw new Error("no key"); };
  const hidden = (t: string) => Buffer.from(Buffer.from(t).map((b) => b ^ 90));
  const crypt = { ready: async () => key.there, seal: async (t: string) => { need(); return hidden(t); }, open: async (b: Buffer) => { need(); return Buffer.from(b.map((x) => x ^ 90)).toString(); } };
  return { dir, key, start: () => templateList(dir, crypt), end: () => rmSync(dir, { recursive: true, force: true }) };
}
test("templates are kept encrypted, changed and deleted", async () => {
  const p = place(); try {
    const s = p.start(); await Promise.all([s.save(readTemplate(raw)), s.save(readTemplate({ ...raw, id: "b2", name: "Other" }))]);
    assert.doesNotMatch(readFileSync(join(p.dir, "templates"), "utf8"), /invoice|Other/i);
    await s.save(readTemplate({ ...raw, name: "Changed" })); await s.remove("b2");
    assert.deepEqual((await p.start().all()).map((t) => t.name), ["Changed"]); assert.deepEqual(readdirSync(p.dir), ["templates"]);
  } finally { p.end(); }
});
test("a slow first read does not bring back the old list, and an entry that cannot be used stays in the file", async () => {
  const p = place(); try {
    const odd = { id: "z9", name: "From a newer version", text: "" }, plain = (b: Buffer) => Buffer.from(b.map((x) => x ^ 90)).toString();
    writeFileSync(join(p.dir, "templates"), Buffer.from(Buffer.from(JSON.stringify([odd])).map((b) => b ^ 90)));
    let reads = 0;
    const s = templateList(p.dir, { ready: async () => true, seal: async (t) => Buffer.from(Buffer.from(t).map((b) => b ^ 90)), open: async (b) => { await new Promise((ok) => setTimeout(ok, reads++ ? 80 : 5)); return plain(b); } });
    const first = s.all(), slow = s.all(); await first; await s.save(readTemplate(raw)); await slow;
    assert.deepEqual((await s.all()).map((t) => t.name), ["Invoice"]);
    assert.deepEqual(JSON.parse(plain(readFileSync(join(p.dir, "templates")))).at(-1), odd);
  } finally { p.end(); }
});
test("a job keeps where it ran and its models by their ids, and an old one has neither", async () => {
  const p = place(); try {
    const origin = { place: "space:1", acts: role, checks: role, templated: true }, job = { id: "j1", status: "done", title: "x", steps: [] };
    const list = jobList(p.dir, { ready: async () => true, seal: async (t) => Buffer.from(t), open: async (b) => b.toString() });
    await list.save([{ ...job, origin }, { ...job, id: "j2" }] as never);
    const { jobs } = await list.load(); assert.deepEqual(jobs.map((j) => j.origin), [origin, undefined]);
  } finally { p.end(); }
});
test("without the Keychain nothing is written, and a file that cannot be read is never written over", async () => {
  const p = place(); try {
    p.key.there = false; await assert.rejects(p.start().save(readTemplate(raw)), /Keychain/); assert.deepEqual(readdirSync(p.dir), []);
    p.key.there = true; await p.start().save(readTemplate(raw)); const before = readFileSync(join(p.dir, "templates"));
    p.key.there = false; const s = p.start(); await assert.rejects(s.all(), /cannot be read/); await assert.rejects(s.save(readTemplate({ ...raw, id: "c3" })), /cannot be read/); assert.deepEqual(readFileSync(join(p.dir, "templates")), before);
    p.key.there = true; assert.equal((await s.all()).length, 1);
    writeFileSync(join(p.dir, "templates"), "damaged"); await assert.rejects(p.start().remove("a1"), /cannot be read/); assert.equal(readFileSync(join(p.dir, "templates"), "utf8"), "damaged");
  } finally { p.end(); }
});
test("an answer that was cut off, or ends in the middle of a row, is said", async () => {
  const job = jobFor({ text: "Bills", want: "", columns: ["Name", "Amount"] }, {}, day), head = "| Name | Amount |\n|---|---|\n| A | 1 |\n";
  const plan = planWith({ provider: { id: "p", name: "P", style: "chat", url: "https://a.example", models: ["m"] }, model: "m", key: "k" } as never, "x", [], async () => ({ step: "done", id: 0, text: "", note: `${head}${"| B | 2 |\n".repeat(2000)}` }));
  const { done } = await plan({ title: "", page: "https://a.example/", doc: "d", elements: [] } as never, null, new AbortController().signal) as { done: string };
  assert.ok(done.endsWith(CUT)); assert.match(missing(job, done), /^The answer was cut off\./);
  for (const end of ["Acme", "| Acme", "| Acme | 1"]) assert.match(missing(job, head + end), /^The answer was cut off: the last row/, end);
  for (const end of ["| B | 2 |", "\nThat is all", "All of them are paid."]) assert.equal(missing(job, head + end), "", end);
});
test("a damaged place never becomes the browser, and stays in the file as it was", async () => {
  const p = place(); try {
    const odd = { ...raw, id: "d4", place: 7, placeName: "Accounting" }, hidden = (t: string) => Buffer.from(Buffer.from(t).map((b) => b ^ 90));
    const torn = { ...raw, id: "e5", columns: ["Date", 7, "Amount"] }; writeFileSync(join(p.dir, "templates"), hidden(JSON.stringify([odd, torn])));
    const s = p.start(), [t, u] = await s.all(); assert.match(damaged(u!), /damaged/); assert.notEqual(t!.place, ""); assert.match(damaged(t!), /damaged/); assert.equal(damaged(readTemplate(raw)), "");
    await s.save(readTemplate(raw)); assert.deepEqual(JSON.parse(Buffer.from(readFileSync(join(p.dir, "templates")).map((b) => b ^ 90)).toString()).slice(0, 2), [odd, torn]);
  } finally { p.end(); }
});
