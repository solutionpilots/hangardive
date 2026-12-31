import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { templateList } from "../src/app/templates.ts";
import { EXAMPLES, fields, fill, fromJob, jobFor, missing, readTemplate } from "../src/core/templates.ts";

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
  assert.deepEqual(fromJob(job), { text: "List the bills {{x}}", want: "One row each.", columns: ["Date", "Amount"] });
  assert.deepEqual(fromJob("Pay {it}"), { text: "Pay {{it}}", want: "", columns: [] });
});
test("missing columns and empty cells are marked, and only the form is looked at", () => {
  const job = jobFor({ text: "Bills", want: "", columns: ["Date", "Amount", "Source"] }, {}, day);
  assert.equal(missing(job, "| Date | Amount | Source |\n|---|---|---|\n| 1 May | 3 € | a.example |"), "");
  assert.equal(missing(job, "Here:\n\n| date | **Amount** |\n| :-- | --: |\n| 1 May | |\n| – | 4 € |"), "Missing column: Source. Empty cells: 1 in Date, 1 in Amount.");
  assert.equal(missing(job, "Nothing found."), "Missing: the table with Date, Amount, Source.");
  assert.equal(missing(job, "Yes, it is.", true), "");
  assert.equal(missing("Bills", "Nothing found."), "");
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
test("without the Keychain nothing is written, and a file that cannot be read is never written over", async () => {
  const p = place(); try {
    p.key.there = false; await assert.rejects(p.start().save(readTemplate(raw)), /Keychain/); assert.deepEqual(readdirSync(p.dir), []);
    p.key.there = true; await p.start().save(readTemplate(raw)); const before = readFileSync(join(p.dir, "templates"));
    p.key.there = false; const s = p.start(); await assert.rejects(s.all(), /cannot be read/); await assert.rejects(s.save(readTemplate({ ...raw, id: "c3" })), /cannot be read/); assert.deepEqual(readFileSync(join(p.dir, "templates")), before);
    p.key.there = true; assert.equal((await s.all()).length, 1);
    writeFileSync(join(p.dir, "templates"), "damaged"); await assert.rejects(p.start().remove("a1"), /cannot be read/); assert.equal(readFileSync(join(p.dir, "templates"), "utf8"), "damaged");
  } finally { p.end(); }
});
