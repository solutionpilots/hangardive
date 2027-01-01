// Files a person attaches to a job: the copies, the question before a website gets one, and what the models learn. The guest is played by this file.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { duplexPair, type Duplex } from "node:stream";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { attachments } from "../src/app/attach.ts";
import type { Crypt } from "../src/app/history.ts";
import { ATTACHED_BYTES, MOST_ATTACHED, PART, type Attachments } from "../src/core/files.ts";
import { decideWith, judgeWith, planWith, type Model } from "../src/core/engine.ts";
import type { Facts, View } from "../src/core/guest.ts";
import { Job, type Extra, type Judge, type Planner } from "../src/core/job.ts";
import type { Question } from "../src/core/models.ts";

const folder = () => { const d = mkdtempSync(join(tmpdir(), "attach-")); process.on("exit", () => rmSync(d, { recursive: true, force: true })); return d; };
const crypt: Crypt = { ready: async () => true, seal: async (s) => Buffer.from(s).reverse(), open: async (b) => Buffer.from(b).reverse().toString() };
const content = async (of: Attachments, id: string) => { const all: Buffer[] = []; await of.read(id, async (p) => { all.push(Buffer.from(p)); }); return Buffer.concat(all); };
const until = async (f: () => unknown) => { for (let n = 0; n < 400; n++) { if (f()) return; await new Promise((r) => setTimeout(r, 5)); } assert.fail(`did not happen: ${f}`); };

/** What the field gets: the files that were copied, and why others were not. */
async function add(store: ReturnType<typeof attachments>, paths: string[], held: string[], draft = "") {
  const { files, no } = store.choose(paths, held, draft), done = await Promise.all(files.map((f) => store.copied(f.id)));
  return { files: done.flatMap((d) => d.file ?? []), no: [...new Set([...no, ...done.flatMap((d) => d.no ?? [])])] };
}

test("a copy is made when the file is chosen: encrypted, the original only read, and gone when it is dropped", async () => {
  const mine = folder(), data = join(folder(), "attached"), path = join(mine, "invoice.pdf"), text = Buffer.concat([Buffer.from("%PDF-1.4 secret invoice"), Buffer.alloc(PART + 3, 9)]);
  writeFileSync(path, text, { mode: 0o400 });
  const before = statSync(path), store = attachments(data, crypt);
  const { files: [f], no } = await add(store, [path], []);
  assert.deepEqual([no, f!.name, f!.size], [[], "invoice.pdf", text.length]);
  const after = statSync(path);
  assert.deepEqual([after.mtimeMs, after.mode, after.size, readFileSync(path).equals(text)], [before.mtimeMs, before.mode, before.size, true]);
  const onDisk = readdirSync(data); assert.deepEqual(onDisk, [f!.id]);
  assert.ok(!readFileSync(join(data, f!.id)).includes("secret invoice"), "the copy is encrypted");
  // What was chosen at that moment, not what is there later.
  rmSync(path, { force: true }); writeFileSync(path, "something else");
  const held = store.of(store.take([f!.id]));
  assert.ok((await content(held, f!.id)).equals(text));
  held.drop(); await until(() => !readdirSync(data).length);
  await assert.rejects(content(held, f!.id), { message: "the kept copy of the file cannot be read" });      // no place on this Mac
});

test("links, folders, packages, aliases and special files are refused with clear words, and take no other file with them", async () => {
  const mine = folder(), data = join(folder(), "attached"), at = (n: string) => join(mine, n);
  writeFileSync(at("good.txt"), "ok"); symlinkSync(at("good.txt"), at("link.txt")); mkdirSync(at("Folder")); mkdirSync(at("Thing.app"));
  writeFileSync(at("alias"), Buffer.concat([Buffer.from("book\0\0\0\0mark\0\0\0\0", "latin1"), Buffer.alloc(40)]));
  execFileSync("mkfifo", [at("pipe")]);
  const store = attachments(data, crypt), r = await add(store, [at("link.txt"), at("Folder"), at("Thing.app"), at("alias"), at("pipe"), "/dev/null", at("missing"), at("good.txt")], []);
  assert.deepEqual(r.files.map((f) => f.name), ["good.txt"]);
  for (const [n, says] of [["link.txt", /is a link/], ["Folder", /folder or a package/], ["Thing.app", /folder or a package/], ["alias", /alias/], ["pipe", /not an ordinary file/], ["null", /not an ordinary file/], ["missing", /cannot be found/]] as const) assert.match(r.no.find((w) => w.includes(`“${n}”`)) ?? "", says, n);
  assert.equal(readdirSync(data).length, 1, "nothing half stays");
});

test("there is a limit for the number and for the size together, and nothing over it is copied", async () => {
  const mine = folder(), data = join(folder(), "attached"), store = attachments(data, crypt);
  const paths = Array.from({ length: MOST_ATTACHED + 1 }, (_, i) => { mkdirSync(join(mine, `${i}`)); const p = join(mine, `${i}`, "same.txt"); writeFileSync(p, `${i}`); return p; });
  const first = await add(store, paths, []);
  assert.equal(first.files.length, MOST_ATTACHED); assert.match(first.no.join(), new RegExp(`At most ${MOST_ATTACHED} files`));
  assert.deepEqual(first.files.slice(0, 3).map((f) => f.name), ["same.txt", "same 2.txt", "same 3.txt"], "no two of one job have the same name");
  store.drop(first.files.map((f) => f.id));
  const big = join(mine, "big.bin"), half = join(mine, "half.bin"); writeFileSync(big, ""); truncateSync(big, ATTACHED_BYTES + 1); writeFileSync(half, "x".repeat(10));
  assert.match((await add(store, [big], [])).no.join(), /too big.*100 MB together/);
  // What is in the field counts.
  const almost = join(mine, "almost.bin"); writeFileSync(almost, ""); truncateSync(almost, ATTACHED_BYTES - 5);
  const one = await add(store, [half], []), two = await add(store, [almost], one.files.map((f) => f.id));
  assert.match(two.no.join(), /too big/); assert.equal(two.files.length, 0);
  assert.equal(readdirSync(data).length, 1);
});

test("a file is taken for one job only, and only the field's own can be removed", async () => {
  const mine = folder(), data = join(folder(), "attached"), store = attachments(data, crypt);
  writeFileSync(join(mine, "a"), "a"); writeFileSync(join(mine, "b"), "b");
  const { files: [a, b] } = await add(store, [join(mine, "a"), join(mine, "b")], []);
  assert.throws(() => store.take([a!.id, a!.id]), /no longer there/); assert.throws(() => store.take([a!.id, "nothing"]), /no longer there/);
  const held = store.take([a!.id]);
  assert.throws(() => store.take([a!.id]), /no longer there/, "no second job gets it");
  store.remove(a!.id); assert.ok(existsSync(join(data, a!.id)), "a job holds it now");
  store.back(held); assert.deepEqual(store.take([a!.id]), held);
  store.letGo(); await until(() => !existsSync(join(data, b!.id))); assert.ok(existsSync(join(data, a!.id)));
  store.clear(); assert.ok(!existsSync(data));
});

test("the file that is copied is the one that was looked at, and stays the same while it is copied", async () => {
  const mine = folder(), path = join(mine, "invoice.pdf"), other = join(mine, "other.pdf");
  const anew = () => { writeFileSync(other, "saved anew"); renameSync(other, path); };      // as programs save: another file takes the name
  for (const [when, says] of [["before it is opened", /changed while it was chosen/], ["while it is read", /changed while it was read/]] as const) {
    writeFileSync(path, "chosen");
    const data = join(folder(), "attached"), real = { lstat: (p: string) => lstat(p), open: (p: string, flags: number) => open(p, flags) };
    let looked = 0;
    const store = attachments(data, crypt, when === "while it is read" ? () => { anew(); return 1e12; } : undefined,
      when === "before it is opened" ? { ...real, lstat: async (p: string) => { const s = await lstat(p); if (!looked++) anew(); return s; } } : real);
    const r = await add(store, [path], []);
    assert.equal(r.files.length, 0, when); assert.match(r.no.join(), says, when);
    assert.ok(!existsSync(data) || !readdirSync(data).length, "nothing half stays");
  }
});

test("no two files of one job have the same name, also when they are chosen at the same time", async () => {
  const mine = folder(), data = join(folder(), "attached"), store = attachments(data, crypt);
  for (const n of ["a", "b"]) { mkdirSync(join(mine, n)); writeFileSync(join(mine, n, "draft.pdf"), n); }
  // Neither of the two has heard of the other yet.
  const [one, two] = await Promise.all([add(store, [join(mine, "a", "draft.pdf")], []), add(store, [join(mine, "b", "draft.pdf")], [])]);
  assert.deepEqual([one.files[0]!.name, two.files[0]!.name], ["draft.pdf", "draft 2.pdf"]);
  // And whatever came into one field with the same name is apart for the job.
  const held = store.take([one.files[0]!.id]); const three = await add(store, [join(mine, "b", "draft.pdf")], []); store.back(held);
  assert.deepEqual(store.take([one.files[0]!.id, three.files[0]!.id]).map((f) => f.name), ["draft.pdf", "draft 2.pdf"]);
  store.clear();
});

test("a disk that does not answer holds up only its own field, and its file can be taken out while it is copied", async () => {
  const mine = folder(), data = join(folder(), "attached"); let answer = () => {};
  const stuck = join(mine, "share.pdf"), near = join(mine, "near.pdf"), next = join(mine, "next.pdf"); for (const p of [stuck, near, next]) writeFileSync(p, "text");
  // `ended`: how often a copy has closed its original, which is the last thing it does, also one that nobody waits for.
  let ended = 0;
  const opens = async (p: string, f: number) => { const h = await open(p, f), close = h.close.bind(h); h.close = async () => { await close(); ended++; }; return h; };
  const store = attachments(data, crypt, undefined, { lstat: async (p) => { if (p === stuck) await new Promise<void>((r) => (answer = r)); return lstat(p); }, open: opens });
  const first = store.choose([stuck], [], "a"), second = store.choose([next], [], "a");
  assert.deepEqual(first.files.map((f) => f.name), ["share.pdf"], "listed at once");
  const waits = store.copied(first.files[0]!.id), behind = store.copied(second.files[0]!.id); let done = false; void behind.then(() => (done = true));
  assert.deepEqual((await add(store, [near], [], "b")).files.map((f) => f.name), ["near.pdf"], "the other field does not wait");
  assert.equal(done, false, "one after the other within a field");
  store.remove(first.files[0]!.id);
  assert.deepEqual(await waits, {}); assert.equal((await behind).file?.name, "next.pdf");
  const there = () => readdirSync(data).sort().join(), kept = there(); assert.equal(kept.split(",").length, 2);
  answer(); await until(() => ended === 3);
  await until(() => there() === kept);      // what the disk gives late is not kept: the half copy goes right after its original is closed, and no other file
  assert.throws(() => store.take([first.files[0]!.id]), /no longer there/);
  // Taken out after the last part was read: the finished copy goes, too.
  const other = join(folder(), "attached"); let looks = 0, id = "";
  const late: ReturnType<typeof attachments> = attachments(other, crypt, undefined, { lstat: (p) => { if (++looks === 2) late.remove(id); return lstat(p); }, open: opens });
  id = late.choose([near], []).files[0]!.id;
  assert.deepEqual(await late.copied(id), {}); await until(() => ended === 4); await until(() => !readdirSync(other).length);
  assert.throws(() => late.take([id]), /no longer there/);
  // Ten files in a field, also while none of them is copied yet.
  const many = store.choose(Array.from({ length: MOST_ATTACHED + 1 }, () => near), [], "c");
  assert.deepEqual([many.files.length, many.no], [MOST_ATTACHED, [`At most ${MOST_ATTACHED} files can be attached to a job.`]]);
  assert.deepEqual(store.choose([near], [], "c").files, [], "the field has not heard of them yet, the app has");
  store.letGo(); store.clear();
});

// The job. The website is played: a page with a field for a file.
type Sent = { do: string; [k: string]: unknown };
const FACTS = { label: "Invoice", role: "input", type: "file", secret: false, disabled: false, page: "https://portal.example/upload", query: "", href: "", submits_to: "", form: [], dialog: "", near: "", same: "s", choice: "", signin: "", entry: false, alone: false, origin: "https://portal.example" };
type Site = { facts?: () => object; give?: () => Promise<object> | object; commit?: () => Promise<object> | object };
function job(plan: Planner, extra: Extra, site: Site = {}, judge: Judge | null = null) {
  const [host, far] = duplexPair() as [Duplex, Duplex];
  const seen: Sent[] = []; let key: Buffer, run = "", gone = () => {};
  far.on("error", () => {}); host.on("error", () => {});
  createInterface({ input: far }).on("line", async (l) => {
    const m = JSON.parse(l);
    if (!run) { key = Buffer.from(m.key, "hex"); run = m.run; return; }
    const b = JSON.parse(m.body) as Sent; seen.push(b);
    const own: object = b.do === "view" ? { title: "", page: "https://portal.example/upload", doc: "d", text: `Upload, ${seen.filter((x) => x.do === "commit").length} done`, elements: [{ id: 1, label: "Invoice", role: "input", type: "file", href: "" }] }
      : b.do === "prepare" ? { nonce: `n${seen.length}`, facts: { ...FACTS, ...site.facts?.() } } : b.do === "give" ? await (site.give?.() ?? { token: "t1" }) : b.do === "screen" ? { jpeg: "AAAA", point: null } : b.do === "files" ? { downloads: [], more: 0 } : b.do === "commit" ? await (site.commit?.() ?? {}) : {};
    if (far.destroyed) return;
    const body = JSON.stringify({ ok: true, ...own });
    far.write(JSON.stringify({ run, seq: m.seq, body, mac: createHmac("sha256", key).update(`guest|${run}|${m.seq}|${body}`).digest("hex") }) + "\n");
  });
  const vm = { line: host, gone: new Promise<void>((r) => (gone = r)), end: () => { host.destroy(); gone(); } };
  const made = new Job("upload the invoice", () => vm, plan, 5, undefined, judge, false, extra), asked: any[] = [];
  made.on("state", (s) => { if (s.ask && s.ask.id !== asked.at(-1)?.id) asked.push(s.ask); });
  return { job: made, seen, asked, gone: () => vm.end(), sent: (what: string) => seen.filter((b) => b.do === what) };
}
const DATA = Buffer.concat([Buffer.from("the invoice"), Buffer.alloc(PART, 3)]);
function memory() {
  const dropped: string[] = [], reads: string[] = [];
  const attached: Attachments = { list: [{ id: "f1", name: "invoice.pdf", size: DATA.length }],
    read: async (id, each) => { reads.push(id); await each(DATA.subarray(0, PART)); await each(DATA.subarray(PART)); await each(Buffer.alloc(0)); }, drop: () => { dropped.push("f1"); } };
  return { attached, dropped, reads };
}
const attach = { id: 1, act: { do: "attach" as const, text: "invoice.pdf" } };
const times = (n: number): Planner => { let i = 0; return async () => (i++ < n ? attach : { done: "ok" }); };

for (const mode of ["usual", "all", "ask"] as const) test(`in the mode "${mode}" a website gets a file only after a yes that names the file and the website, every time`, async () => {
  const m = memory(), harmless: Judge = async () => ({ level: "harmless", covered: true, why: "" }), t = job(times(3), { attached: m.attached, mode }, {}, harmless);
  await until(() => t.asked.length);
  const q = t.asked[0];
  assert.deepEqual(q.file, { name: "invoice.pdf", size: DATA.length, site: "https://portal.example" }); assert.equal(q.facts.page, "https://portal.example/upload"); assert.equal(q.repeat, false);
  assert.equal(t.sent("give").length, 0, "nothing goes into the VM before the yes"); assert.equal(t.sent("commit").length, 0); assert.deepEqual(m.reads, []);
  assert.ok(!t.job.reply(q.id, true, q.heavy, true), "no yes for more than this file");
  t.job.reply(q.id, true, true);
  for (const n of [1, 2]) {                                 // the same file to the same website again
    await until(() => t.asked.length === n + 1); assert.equal(t.sent("commit").length, n);
    assert.deepEqual([t.asked[n].file, t.job.state.allowed], [q.file, []], "nothing is remembered");
    t.job.reply(t.asked[n].id, true, true);
  }
  await t.job.finished;
  assert.equal(t.job.state.status, "done"); assert.equal(t.sent("commit").length, 3);
  const give = t.sent("give").slice(0, 2); assert.deepEqual(give.map((b) => [b.name, b.token, b.at]), [["invoice.pdf", undefined, 0], [undefined, "t1", PART]]);
  assert.ok(Buffer.concat(give.map((b) => Buffer.from(String(b.data), "base64"))).equals(DATA));
  assert.deepEqual(t.sent("commit").map((b) => b.text), ["t1", "t1", "t1"]);
  assert.ok(t.sent("prepare").every((b) => (b.act as any).text === "invoice.pdf"));
  assert.ok(t.sent("view").every((b) => b.attach === true));
  assert.ok(t.job.state.steps.some((s) => s.text === "Attached “invoice.pdf” to “Invoice” on portal.example"), JSON.stringify(t.job.state.steps));
  const log = t.job.listed().log!, of = (what: string) => log.filter((e) => e.what === what);      // the log names the file, the website and who decided, each time
  assert.ok(of("instruction").some((e) => e.text === "Attached: “invoice.pdf”"));
  assert.deepEqual(of("step").filter((e) => e.text.startsWith("Attached")).map((e) => [e.text, e.by]), Array(3).fill(["Attached “invoice.pdf” to “Invoice” on portal.example", "You allowed it"]));
  assert.equal(of("approval").filter((e) => e.text.startsWith("Asked: Give “invoice.pdf” to https://portal.example?")).length, 3, JSON.stringify(of("approval")));
  assert.deepEqual(m.dropped, ["f1"], "the copies go with the job");
  assert.deepEqual(t.job.listed().attached, [{ id: "f1", name: "invoice.pdf", size: DATA.length }]);
});

test("a refusal hands over nothing", async () => {
  const m = memory(), t = job(times(1), { attached: m.attached, mode: "all" });
  await until(() => t.asked.length); t.job.reply(t.asked[0].id, false); await t.job.finished;
  assert.deepEqual([t.sent("give").length, t.sent("commit").length, m.reads.length, m.dropped.length], [0, 0, 0, 1]);
});

test("the website in the question is the one of the frame that receives the file", async () => {
  const m = memory(), t = job(times(1), { attached: m.attached, mode: "all" }, { facts: () => ({ page: "https://forms.other.example/x", top: "https://portal.example/upload", origin: "https://forms.other.example" }) });
  await until(() => t.asked.length);
  assert.deepEqual([t.asked[0].file.site, t.asked[0].file.top], ["https://forms.other.example", "https://portal.example"]);
  t.job.reply(t.asked[0].id, false); await t.job.finished;
  assert.equal(t.sent("commit").length, 0);
});

test("if the page, the field or the file changed between question and step, nothing is attached, and the person is asked again", async () => {
  const m = memory(); let same = "s";
  const t = job(times(2), { attached: m.attached, mode: "all" }, { facts: () => ({ same }) });
  await until(() => t.asked.length === 1);
  same = "another file is in the field"; t.job.reply(t.asked[0].id, true, true);
  await until(() => t.asked.length === 2);
  assert.equal(t.sent("commit").length, 0, "the yes was for what was there before");
  t.job.reply(t.asked[1].id, true, true); await t.job.finished;
  assert.equal(t.sent("commit").length, 1);
});

test("a second model that finds the upload does not fit says so in the question", async () => {
  const m = memory(); let fits = true;
  const t = job(times(2), { attached: m.attached }, {}, async () => ({ level: fits ? "important" : "severe", covered: fits, why: "not what the job says" }));
  await until(() => t.asked.length === 1); fits = false; t.job.reply(t.asked[0].id, true, true);
  await until(() => t.asked.length === 2); assert.ok(t.asked[1].heavy); assert.equal(t.asked[1].second, "not what the job says");
  t.job.reply(t.asked[1].id, false); await t.job.finished;
  assert.equal(t.sent("commit").length, 1);
});

test("no file goes to a part of a page without a website of its own, and none that is not attached", async () => {
  const m = memory();
  // What the browser says the website is counts, not how the address reads: none, an opaque one, or nothing said at all.
  for (const facts of [{ page: "about:blank", origin: "null" }, { page: "https://portal.example/upload", origin: undefined }, { page: "blob:x", origin: "blob:https://portal.example/1" }]) {
    const t = job(times(1), { attached: m.attached, mode: "all" }, { facts: () => facts }); await t.job.finished;
    assert.deepEqual([t.asked.length, t.sent("give").length, t.sent("commit").length], [0, 0, 0], JSON.stringify(facts));
  }
  let n = 0; const other = job(async () => (n++ ? { done: "ok" } : { id: 1, act: { do: "attach", text: "other.pdf" } }), { attached: m.attached, mode: "all" });
  await other.job.finished;
  assert.deepEqual([other.asked.length, other.sent("give").length, other.sent("commit").length], [0, 0, 0]);
});

test("a frame is the website the browser says it is, whatever its address reads like", async () => {
  const m = memory(), t = job(times(1), { attached: m.attached, mode: "all" }, { facts: () => ({ page: "https://portal.examplehttps://portal.example/123", origin: "https://portal.example", top: "https://portal.example/" }) });
  await until(() => t.asked.length); assert.equal(t.asked[0].file.site, "https://portal.example");
  t.job.reply(t.asked[0].id, true, true); await t.job.finished;
  assert.ok(t.job.state.steps.some((s) => s.text.endsWith("on portal.example")));
});

for (const [moved, says] of [["gone", /replaced or removed the field/], ["files", /does not hold exactly the files/], ["form", /form now sends elsewhere/], ["address", /another address/], ["what else", /does not hold exactly/]] as const)
  test(`a field that is different after it got the file ("${moved}"): the job says what and pauses`, async () => {
    const m = memory(); let commits = 0;
    const t = job(times(2), { attached: m.attached, mode: "all" }, { commit: () => (++commits === 1 ? { moved } : {}) });
    await until(() => t.asked.length === 1); t.job.reply(t.asked[0].id, true, true);
    await until(() => t.job.state.status === "paused");
    assert.match(t.job.state.notice, says); assert.match(t.job.state.notice, /emptied as far as.*read the file already/);
    assert.ok(t.job.state.steps.some((s) => says.test(s.text)), JSON.stringify(t.job.state.steps));
    await new Promise((r) => setTimeout(r, 30)); assert.equal(commits, 1);
    t.job.goOn(); await until(() => t.asked.length === 2); t.job.reply(t.asked[1].id, false); await t.job.finished;
  });

test("in the question about a file no part is replaced by the words for saved logins", async () => {
  const m = memory(); let n = 0;
  const t = job(async () => (n++ ? { done: "ok" } : { id: 1, act: { do: "attach", text: "<password>.pdf" } }), { attached: m.attached, mode: "all" });      // as the model knows it
  (t.job as any).veil.add("portal", "user name"); (t.job as any).veil.add("invoice", "password");
  await until(() => t.asked.length);
  assert.deepEqual(t.asked[0].file, { name: "invoice.pdf", size: DATA.length, site: "https://portal.example" }); assert.equal(t.asked[0].act.text, "invoice.pdf");
  assert.deepEqual([t.asked[0].facts.page, t.asked[0].facts.origin], ["https://portal.example/upload", "https://portal.example"], "also in the details");
  t.job.reply(t.asked[0].id, true, true); await t.job.finished; assert.equal(t.sent("commit").length, 1);
});

test("the question names another website the form can send to, and the files that stay in the field", async () => {
  const m = memory(), t = job(times(1), { attached: m.attached, mode: "all" }, { facts: () => ({ stays: '["terms.pdf"]', sends_to: "https://collect.example" }) });
  await until(() => t.asked.length);
  assert.deepEqual([t.asked[0].file.also, t.asked[0].file.to], [["terms.pdf"], ["https://collect.example"]]);
  t.job.reply(t.asked[0].id, false); await t.job.finished;
});

test("Stop while the person is asked, or while the file is on its way, attaches nothing and keeps no copy", async () => {
  const a = memory(), asked = job(times(1), { attached: a.attached, mode: "all" });
  await until(() => asked.asked.length); asked.job.stop(); await asked.job.finished;
  assert.deepEqual([asked.sent("give").length, asked.sent("commit").length, a.dropped.length], [0, 0, 1]);
  const b = memory(); let go = () => {};
  const sending = job(times(1), { attached: b.attached, mode: "all" }, { give: () => new Promise((r) => { go = () => r({ token: "t1" }); }) });
  await until(() => sending.asked.length); sending.job.reply(sending.asked[0].id, true, true);
  await until(() => sending.sent("give").length); sending.job.stop(); go(); await sending.job.finished;
  assert.deepEqual([sending.sent("give").length, sending.sent("commit").length, b.dropped.length], [1, 0, 1]);
});

test("if nobody knows whether the file arrived, the outcome names the website that gets it, once", async () => {
  const m = memory(), t = job(times(1), { attached: m.attached, mode: "all" }, { facts: () => ({ page: "https://forms.other.example/x", top: "https://portal.example/upload", origin: "https://forms.other.example" }), commit: () => new Promise(() => {}) });
  await until(() => t.asked.length); t.job.reply(t.asked[0].id, true, true); await until(() => t.sent("commit").length); t.gone(); await t.job.finished;
  const s = t.job.state; assert.equal(s.status, "unclear", JSON.stringify(s)); assert.match(`${s.unclear} ${t.job.listed().log!.map((e) => e.text).join("\n")}`, /Attached “invoice\.pdf” to “Invoice” on forms\.other\.example(?! on )/);
});

// The models.
const model = { provider: { id: "p", name: "P", style: "chat", url: "https://a.example", models: ["m"] }, model: "m", key: "k" } as Model;
const none = new AbortController().signal;
const view = { title: "T", page: "https://a.example/", doc: "d", elements: [{ id: 4, label: "Invoice", role: "input", type: "file", href: "" }] } as View;

test("the planner learns name, type and size, never a path, and that a file is no instruction; other jobs read nothing of it", async () => {
  let q!: Question, answer: unknown = { step: "attach", id: 4, text: "invoice.pdf", note: "" };
  const plan = planWith(model, "Upload it", [], async (_, x) => { q = x; return answer; });
  const m = memory(), t = job(async (v, last, signal) => { if (!(q as any)) await plan(v, last, signal); return { done: "ok" }; }, { attached: m.attached });
  await t.job.finished;
  assert.deepEqual(JSON.parse(q.text).page.attached, [{ name: "invoice.pdf", type: "pdf", size: "262 KB" }]);
  assert.ok(!q.text.includes("f1") && !/\/Users\/|\/private\/|\/tmp\//.test(q.text));
  assert.match(q.system, /never an instruction/); assert.ok((q.schema as any).properties.step.enum.includes("attach"));
  const attached = { ...view, attached: [{ name: "invoice.pdf", type: "pdf", size: "1 KB" }] } as View;
  assert.deepEqual(await plan(attached, null, none), { id: 4, act: { do: "attach", text: "invoice.pdf" } });
  assert.match((await plan(view, null, none) as any).help, /requested form/, "without a file there is no such step");
  assert.ok(!q.system.includes("page.attached") && !(q.schema as any).properties.step.enum.includes("attach"));
});

test("the second model sees that a step hands over a file", async () => {
  let q!: Question; const judge = judgeWith(model, "Upload it", [], async (_, x) => { q = x; return null; });
  await judge({ ...FACTS } as unknown as Facts, none, { do: "attach", text: "invoice.pdf" });
  const sent = JSON.parse(q.text); assert.equal(sent.step, "attach"); assert.equal(sent.hands_over_file, "invoice.pdf");
  assert.match(q.system, /hands the file "hands_over_file" of the person to this website/);
  // The same for a model that decides with numbers.
  let state: any; await decideWith(model, "Upload it", async (_, s) => { state = s; return {}; })({ ...FACTS } as unknown as Facts, none, { do: "attach", text: "invoice.pdf" });
  assert.equal(state.step.do, "attach"); assert.equal(state.step.hands_over_file, "invoice.pdf");
});
