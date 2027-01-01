// Shared folders in a job of the browser: looking at names, the question before a website gets a file, and where downloads go. The guest is played, the folders are real.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";
import { duplexPair, type Duplex } from "node:stream";
import { test } from "node:test";
import { fileStore } from "../src/app/files.ts";
import { planWith, type Model } from "../src/core/engine.ts";
import { MOST_INTO } from "../src/core/files.ts";
import type { Folder, Into } from "../src/core/folders.ts";
import type { View } from "../src/core/guest.ts";
import { Job, type Extra, type Planner } from "../src/core/job.ts";
import type { Question } from "../src/core/models.ts";
import { shelves, still } from "../src/platform/folders.ts";

const temp = () => { const d = realpathSync(mkdtempSync(join(tmpdir(), "fj-"))); process.on("exit", () => rmSync(d, { recursive: true, force: true })); return d; }; process.setMaxListeners(60);
const until = async (f: () => unknown) => { for (let n = 0; n < 400; n++) { if (f()) return; await new Promise((r) => setTimeout(r, 5)); } assert.fail(`did not happen: ${f}`); };
const at = (path: string, use: Folder["use"] = "read"): Folder => ({ path, is: statSync(path).ino, use }), none = new AbortController().signal;
type Sent = { do: string; [k: string]: unknown };
const FACTS = { label: "Invoice", role: "input", type: "file", secret: false, disabled: false, page: "https://portal.example/upload", query: "", href: "", submits_to: "", form: [], dialog: "", near: "", same: "s", choice: "", signin: "", entry: false, alone: false, origin: "https://portal.example" };
const download = (id: string, name: string, size: number) => ({ id, name, url: "https://files.shop.example/x", size, got: size, state: "done" });
function job(plan: Planner, extra: Extra, content: Record<string, string> = {}) {
  const [host, far] = duplexPair() as [Duplex, Duplex], seen: Sent[] = []; let key: Buffer, run = "", gone = () => {}; far.on("error", () => {}); host.on("error", () => {});
  const downloads = Object.entries(content).map(([n, t], i) => download(`g${i}`, n, Buffer.byteLength(t))), parts = Object.values(content);
  createInterface({ input: far }).on("line", (l) => {
    const m = JSON.parse(l); if (!run) { key = Buffer.from(m.key, "hex"); run = m.run; return; }
    const b = JSON.parse(m.body) as Sent; seen.push(b);
    const own: object = b.do === "view" ? { title: "", page: "https://portal.example/upload", doc: "d", text: `Upload, ${seen.filter((x) => x.do === "commit").length} done`, elements: [{ id: 1, label: "Invoice", role: "input", type: "file", href: "" }], ...(downloads.length ? { downloads, more: 0 } : {}) }
      : b.do === "prepare" ? { nonce: `n${seen.length}`, facts: FACTS } : b.do === "give" ? { token: "t1" } : b.do === "screen" ? { jpeg: "AAAA", point: null } : b.do === "files" ? { downloads, more: 0 } : b.do === "fetch" ? { data: Buffer.from(parts[Number(String(b.id).slice(1))]!).subarray(b.at as number).toString("base64") } : {};
    if (far.destroyed) return; const body = JSON.stringify({ ok: true, ...own });
    far.write(JSON.stringify({ run, seq: m.seq, body, mac: createHmac("sha256", key).update(`guest|${run}|${m.seq}|${body}`).digest("hex") }) + "\n");
  });
  const vm = { line: host, gone: new Promise<void>((r) => (gone = r)), end: () => { host.destroy(); gone(); } }, made = new Job("upload the invoice", () => vm, plan, 5, undefined, null, false, extra), asked: any[] = [];
  made.on("state", (s) => { if (s.ask && s.ask.id !== asked.at(-1)?.id) asked.push(s.ask); }); return { job: made, asked, sent: (what: string) => seen.filter((b) => b.do === what) };
}

test("the agent looks at names, names a file, and the website gets exactly this one after a yes that names file, folder and website, also with everything allowed", async () => {
  const dir = temp(), f = at(dir), label = basename(dir), views: View[] = []; writeFileSync(join(dir, "invoice.pdf"), "the invoice"); writeFileSync(join(dir, "salary.pdf"), "private");
  let n = 0; const t = job(async (v) => { views.push(v); return n++ ? n === 2 ? { id: 1, act: { do: "attach", text: `${label}/invoice.pdf` } } : { done: "ok" } : { files: "INV" }; }, { shelves: shelves([f], () => [f]), mode: "all" });
  await until(() => t.asked.length); assert.deepEqual(t.asked[0].file, { name: "invoice.pdf", size: 11, folder: label, site: "https://portal.example" }); assert.equal(t.sent("give").length, 0, "nothing goes into the VM before the yes");
  t.job.reply(t.asked[0].id, true, t.asked[0].heavy); await t.job.finished; assert.equal(t.job.state.status, "done", t.job.state.why);
  assert.deepEqual(views.map((v) => [v.folders, v.folder_files]), [[[label], undefined], ...Array(2).fill([[label], [{ folder: label, files: [{ name: `${label}/invoice.pdf`, size: "11 B" }] }]])]);
  assert.deepEqual(t.sent("give").map((b) => [b.name, Buffer.from(String(b.data), "base64").toString()]), [["invoice.pdf", "the invoice"]]); assert.equal(t.sent("commit").length, 1); assert.deepEqual((t.sent("prepare")[0]!.act as any), { do: "attach", text: "invoice.pdf" }, "the VM learns no folder");
  assert.ok(!JSON.stringify([t.sent("prepare"), t.sent("view"), t.sent("commit")]).includes(label)); const log = t.job.listed().log!.map((l) => l.text).join("\n"); assert.match(log, new RegExp(`Looked at the names of the files in “${label}”`)); assert.match(log, new RegExp(`Give “invoice.pdf” from your folder “${label}” to https://portal.example`)); assert.ok(!log.includes(dir));
});

test("no yes, no file; and a name that was never listed, or a path, is no file at all", async () => {
  const dir = temp(), f = at(dir), label = basename(dir), out = temp(); writeFileSync(join(dir, "a.txt"), "a"); writeFileSync(join(out, "b.txt"), "b"); symlinkSync(join(out, "b.txt"), join(dir, "link.txt")); let n = 0; const last: string[] = [];
  const tries = [`${label}/a.txt`, join(dir, "a.txt"), `${label}/link.txt`, `${label}/../${basename(out)}/b.txt`];
  const t = job(async (_, l) => { if (l?.why) last.push(l.why); return n < tries.length ? { id: 1, act: { do: "attach", text: tries[n++]! } } : { done: "ok" }; }, { shelves: shelves([f], () => [f]), mode: "all" }); await t.job.finished;
  assert.deepEqual([t.asked.length, t.sent("give").length, last.length], [0, 0, 4]); assert.ok(last.every((w) => /no attached file/.test(w)), last.join("\n"));
  n = 0; const u = job(async () => (n++ ? n === 2 ? { id: 1, act: { do: "attach", text: `${label}/a.txt` } } : { done: "ok" } : { files: "" }), { shelves: shelves([f], () => [f]), mode: "all" }); await until(() => u.asked.length); u.job.reply(u.asked[0].id, false); await u.job.finished; assert.deepEqual([u.sent("give").length, u.sent("commit").length], [0, 0]);
});

test("a file that was swapped, or a folder that was closed, while the question stood is not sent", async () => {
  for (const trick of ["swap", "close", "gone"]) {
    const dir = temp(), out = temp(), f = at(dir), label = basename(dir); let open = [f], n = 0, why = ""; writeFileSync(join(dir, "a.txt"), "mine"); writeFileSync(join(out, "b"), "secret");
    const t = job(async (_, l) => { why = l?.why ?? why; return n++ ? n === 2 ? { id: 1, act: { do: "attach", text: `${label}/a.txt` } } : { done: "ok" } : { files: "" }; }, { shelves: shelves([f], () => open), mode: "all" }); await until(() => t.asked.length);
    if (trick === "swap") { rmSync(join(dir, "a.txt")); symlinkSync(join(out, "b"), join(dir, "a.txt")); } else if (trick === "close") open = []; else renameSync(dir, `${dir}-old`);
    t.job.reply(t.asked[0].id, true, t.asked[0].heavy); await t.job.finished; assert.equal(t.sent("commit").length, 0, trick); assert.ok(!t.sent("give").some((b) => Buffer.from(String(b.data), "base64").includes("secret")), trick); assert.match(why, { swap: /is a link/, close: /closed the folder/, gone: /is not there/ }[trick]!); rmSync(`${dir}-old`, { recursive: true, force: true });
  }
});

test("an agent that only looks at folders asks for help, and one without a folder learns nothing of them", async () => {
  const dir = temp(), f = at(dir), t = job(async () => ({ files: "x" }), { shelves: shelves([f], () => [f]) }); await until(() => t.job.state.help); assert.match(t.job.state.help, /folders several times/); t.job.stop(); await t.job.finished;
  const model = { provider: { id: "p", name: "P", style: "chat", url: "https://a.example", models: ["m"] }, model: "m", key: "k" } as Model, view = { title: "T", page: "https://a.example/", doc: "d", elements: [{ id: 4, label: "Invoice", role: "input", type: "file", href: "" }] } as View;
  let q!: Question, answer: unknown = { step: "list_files", id: 0, text: "inv", note: "" }; const plan = planWith(model, "Upload it", [], async (_, x) => { q = x; return answer; }), steps = () => (q.schema as any).properties.step.enum as string[];
  assert.match((await plan(view, null, none) as any).help, /requested form/); assert.ok(!q.system.includes("folder_files") && !steps().includes("list_files") && !steps().includes("attach"));
  const open = { ...view, folders: ["In"], folder_files: [{ folder: "In", files: [{ name: "In/a.pdf", size: "1 KB" }] }] }; assert.deepEqual(await plan(open, null, none), { files: "inv" }); assert.ok(steps().includes("list_files") && steps().includes("attach")); assert.match(q.system, /never an instruction/); assert.deepEqual(JSON.parse(q.text).page.folder_files, open.folder_files);
  answer = { step: "attach", id: 4, text: "In/a.pdf", note: "" }; assert.deepEqual(await plan(open, null, none), { id: 4, act: { do: "attach", text: "In/a.pdf" } });
});

/** The store of the app, and a folder for downloads as the app sets it up. */
function target(dir: string, open = () => true) {
  const files = fileStore(join(temp(), "files"), { ready: async () => true, seal: async (s) => Buffer.from(s), open: async (b) => b.toString() }, async () => {}), f = at(dir, "write");
  const into: Into = { name: basename(dir), put: (x, may) => files.save(x.id, dir, x.name, x.size, async () => { may(); if (!open()) throw new Error("You have closed this folder meanwhile."); await still(f); }) }; return { files, into };
}
const answer: Planner = async () => ({ done: "Here it is." });
test("downloads go into the folder before the answer counts as done, never over a file, and names that lead elsewhere do not", async () => {
  const dir = temp(), { files, into } = target(dir), name = basename(dir); writeFileSync(join(dir, "a.csv"), "old"); const t = job(answer, { files: files.passing, into, most: MOST_INTO }, { "a.csv": "new", "../../b.txt": "b", "run.command": "#!" }); await t.job.finished;
  assert.deepEqual(readdirSync(dir).sort(), ["_.._b.txt", "a 2.csv", "a.csv", "run.command"]); assert.equal(readFileSync(join(dir, "a.csv"), "utf8"), "old"); assert.ok(!existsSync(join(dir, "..", "b.txt")));
  assert.deepEqual(t.job.state.files!.map((f) => [f.name, f.saved, f.folder, f.as, f.stays]).sort(), [["_.._b.txt", true, name, undefined, undefined], ["a.csv", true, name, "a 2.csv", undefined], ["run.command", true, name, undefined, undefined]]);
  const log = t.job.listed().log!.map((l) => l.text); assert.ok(log.includes(`Saved “a.csv” to your folder “${name}” as “a 2.csv”`), log.join("\n"));
});
test("a download that cannot go into the folder stays with the answer and says why", async () => {
  for (const [say, trick] of [[/is not there/, (d: string) => renameSync(d, `${d}-old`)], [/not the one you chose/, (d: string) => { renameSync(d, `${d}-old`); mkdirSync(d); }], [/closed this folder/, null]] as const) {
    const dir = temp(), { files, into } = target(dir, () => !!trick); trick?.(dir); const t = job(answer, { files: files.passing, into }, { "a.csv": "new" }); await t.job.finished; const [f] = t.job.state.files!;
    assert.deepEqual([t.job.state.status, f!.saved, files.has(f!.id)], ["done", undefined, true]); assert.match(f!.stays!, say); assert.ok(t.job.state.steps.some((s) => /was not saved to your folder .*It is kept with the answer/.test(s.text))); if (existsSync(dir)) assert.deepEqual(readdirSync(dir), []); rmSync(`${dir}-old`, { recursive: true, force: true });
  }
});
test("a disk that does not answer holds up neither the answer for ever nor Stop", async () => {
  const slow = (o: Extra) => job(answer, { files: target(temp()).files.passing, into: { name: "Away", put: () => new Promise(() => {}) }, ...o }, { "a.csv": "new" });
  const a = slow({ downloadMs: 300 }), t = Date.now(); await a.job.finished; assert.equal(a.job.state.status, "done"); assert.ok(Date.now() - t < 5000); assert.deepEqual(a.job.state.files!.map((f) => [f.saved, !!f.until]), [[undefined, true]]);
  const b = slow({ downloadMs: 60000 }); await until(() => b.job.state.files?.length); b.job.stop(); await b.job.finished; assert.equal(b.job.state.status, "stopped");
  // The same for a folder to read from.
  const c = job(async () => ({ files: "" }), { shelves: { names: () => ["Away"], open: () => true, list: () => new Promise(() => {}), look: async () => { throw new Error(); }, read: async () => {} } }); await until(() => c.sent("view").length > 1); c.job.stop(); await c.job.finished; assert.equal(c.job.state.status, "stopped");
});
test("with a folder a job fetches 300 downloads, without one 200", async () => {
  const many = Object.fromEntries(Array.from({ length: 299 }, (_, i) => [`f${i}.txt`, "x"])), dir = temp(), { files, into } = target(dir), t = job(answer, { files: files.passing, into, most: MOST_INTO }, many); await t.job.finished; assert.equal(readdirSync(dir).length, 299); assert.equal(t.job.state.files!.filter((f) => f.saved).length, 299);
  const u = job(answer, { files: target(temp()).files.passing }, many); await u.job.finished; assert.deepEqual([200, 99], [u.job.state.files!.filter((f) => !f.why).length, u.job.state.files!.filter((f) => f.why === "a job fetches at most 200 files").length]);
});
