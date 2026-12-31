// Files of a job: what the browser downloaded, on its way through the app to a folder of the person. The guest is played by this file.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { duplexPair, type Duplex } from "node:stream";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { risky, safeName, type Keep } from "../src/core/files.ts";
import { Job, type Extra, type Planner } from "../src/core/job.ts";
import { fileStore } from "../src/app/files.ts";
import { quarantine } from "../src/platform/quarantine.ts";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const folder = () => { const d = mkdtempSync(join(tmpdir(), "files-")); process.on("exit", () => rmSync(d, { recursive: true, force: true })); return d; };

test("a name that a website chose is only ever a name, and hides nothing", () => {
  for (const bad of ["../../../etc/passwd", "/etc/passwd", "..\\..\\win.ini", "C:\\a", "a:b", ".zshrc", "..", ".", "", "\u0000", "   ", "a\nb.txt", "x".repeat(500) + ".pdf", "ü".repeat(300) + ".pdf", "😀".repeat(200)]) {
    const name = safeName(bad);
    assert.ok(name && !/[\/\\:\p{Cc}]/u.test(name) && !/^[. ]|[. ]$/.test(name) && Buffer.byteLength(name) <= 200, `${JSON.stringify(bad.slice(0, 40))} became ${JSON.stringify(name)}`);
    assert.equal(name, name.toWellFormed());
  }
  assert.equal(safeName("invoice\u202Efdp.exe"), "invoicefdp.exe");                 // nothing turns the letters around
  assert.equal(safeName("report.pdf                 .command"), "report.pdf .command");      // nor pushes the real ending out of sight
  assert.equal(safeName(".."), "download");
  assert.equal(safeName("Rechnung März.pdf"), "Rechnung März.pdf");
  assert.ok(safeName("x".repeat(500) + ".pdf").endsWith(".pdf"));
  for (const n of ["a.command", "a.PKG", "setup.dmg", "x.sh", "x.scpt", "x.terminal", "x.webloc", "x.html", "x.xlsm", "x.exe", "x.py", "x.mobileconfig", "a.pdf.app"]) assert.ok(risky(n), n);
  for (const n of ["a.pdf", "a.csv", "a.png", "command", "a.docx"]) assert.ok(!risky(n), n);
});

type Ask = { do: string; id?: unknown; at?: number };
/** A job whose guest is played by `guest`. `null`: no answer at all. */
function job(guest: (b: Ask) => object | null, plan: Planner, extra: Extra) {
  const [host, far] = duplexPair() as [Duplex, Duplex];
  const seen: Ask[] = []; let key: Buffer, run = "", gone = () => {};
  far.on("error", () => {}); host.on("error", () => {});
  createInterface({ input: far }).on("line", (l) => {
    const m = JSON.parse(l);
    if (!run) { key = Buffer.from(m.key, "hex"); run = m.run; return; }
    const b = JSON.parse(m.body) as Ask; seen.push(b);
    const own = guest(b); if (own === null) return;
    const plain: Record<string, object> = { view: { title: "", page: "https://shop.example/orders", doc: "d", text: "Orders", elements: [] }, screen: { jpeg: "AAAA", point: null }, files: {} };
    const body = JSON.stringify({ ok: true, ...plain[b.do], ...own });
    far.write(JSON.stringify({ run, seq: m.seq, body, mac: createHmac("sha256", key).update(`guest|${run}|${m.seq}|${body}`).digest("hex") }) + "\n");
  });
  const vm = { line: host, gone: new Promise<void>((r) => (gone = r)), end: () => { host.destroy(); gone(); } };
  return { job: new Job("fetch the invoice", () => vm, plan, 5, undefined, null, false, extra), seen, vm };
}
/** Holds the files in memory. */
function memory(room: (size: number) => string = () => "") {
  const files = new Map<string, Buffer>(), dropped: string[] = [];
  const keep: Keep = {
    room: async (size) => room(size),
    open: async (id) => { const parts: Buffer[] = []; return { write: async (p) => { parts.push(Buffer.from(p)); }, close: async () => { files.set(id, Buffer.concat(parts)); return 123456; }, drop: async () => { dropped.push(id); } }; },
  };
  return { keep, files, dropped };
}
const download = (id: string, name: string, size: number, state = "done", got = size) => ({ id, name, url: "https://files.shop.example/x?secret=1", size, got, state });
const answer: Planner = async () => ({ done: "Here it is." });
/** Answers `fetch` with four bytes at a time of this content. */
const parts = (content: Record<string, Buffer>) => (b: Ask) => ({ data: content[String(b.id)].subarray(b.at, b.at! + 4).toString("base64") });

test("a finished download comes over the signed channel in parts, under a clean name, and is there when the job is done", async () => {
  const pdf = Buffer.from("%PDF-1.4 the invoice"), m = memory();
  const t = job((b) => (b.do === "view" ? { downloads: [download("g1", "../invoice\u202E.pdf", pdf.length)] } : b.do === "files" ? { downloads: [download("g1", "../invoice\u202E.pdf", pdf.length)] } : b.do === "fetch" ? parts({ g1: pdf })(b) : {}), answer, { files: m.keep });
  await t.job.finished;
  assert.equal(t.job.state.status, "done"); assert.equal(t.job.state.answer, "Here it is.");
  const [f, ...more] = t.job.state.files!;
  assert.equal(more.length, 0);
  assert.deepEqual({ ...f, id: "" }, { id: "", name: "_invoice.pdf", size: pdf.length, site: "files.shop.example", until: 123456 });
  assert.match(f.id, /^[\w-]{36}$/); assert.notEqual(f.id, "g1");                    // the id of the app, not the one of the VM
  assert.deepEqual(m.files.get(f.id), pdf);
  assert.deepEqual(t.seen.filter((b) => b.do === "fetch").map((b) => b.at), [0, 4, 8, 12, 16]);
  assert.ok(t.job.state.steps.some((s) => s.text === "Downloaded “_invoice.pdf” from files.shop.example"));
  assert.deepEqual(t.job.listed().files, t.job.state.files);                          // and it is in what the app keeps
  t.job.savedFile(f.id);                                                            // also after the job has ended
  assert.deepEqual([t.job.listed().files![0].saved, t.job.state.files![0].saved, t.job.filesForPrograms()[0].saved], [true, true, true]);
});

test("the job waits for a download that still runs, so that it arrives with the answer", async () => {
  let asked = 0; const m = memory();
  const t = job((b) => (b.do === "files" ? { downloads: [++asked < 4 ? download("g1", "a.csv", 3, "running", asked) : download("g1", "a.csv", 3)] } : b.do === "view" ? { downloads: [download("g1", "a.csv", 3, "running", 0)] } : b.do === "fetch" ? parts({ g1: Buffer.from("1;2") })(b) : {}), answer, { files: m.keep });
  await t.job.finished;
  assert.equal(t.job.state.status, "done");
  assert.deepEqual(t.job.state.files!.map((f) => [f.name, f.why]), [["a.csv", undefined]]);
});

test("a download that stands still is not waited for, and says so", async () => {
  const m = memory();
  const t = job((b) => (b.do === "view" || b.do === "files" ? { downloads: [download("g1", "a.bin", 100, "running", 5)] } : {}), answer, { files: m.keep, stallMs: 60 });
  await t.job.finished;
  assert.equal(t.job.state.status, "done");
  assert.deepEqual(t.job.state.files!.map((f) => [f.name, f.why]), [["a.bin", "the download did not finish"]]);
});

test("too many files, too little room, a failed download and a VM that sends less than it said: listed with the reason, nothing kept", async () => {
  const many = Array.from({ length: 203 }, (_, i) => download(`n${i}`, `${i}.txt`, 0));
  const list = [download("big", "big.iso", 200), download("short", "short.txt", 9), download("bad", "bad.txt", 0, "failed"), ...many], m = memory((size) => (size > 100 ? "your Mac would have less than 5 GB free" : ""));
  const t = job((b) => (b.do === "view" || b.do === "files" ? { downloads: list, more: 7 } : b.do === "fetch" ? { data: "" } : {}), answer, { files: m.keep });
  await t.job.finished;
  const files = t.job.state.files!, why = (name: string) => files.find((f) => f.name === name)!.why;
  assert.equal(why("big.iso"), "your Mac would have less than 5 GB free");
  assert.equal(why("short.txt"), "it could not be fetched from the VM");
  assert.equal(why("bad.txt"), "the download failed");
  assert.equal(files.filter((f) => !f.why).length, 197);                              // 200 are looked at, and these three are among them
  assert.equal(files.filter((f) => f.why === "a job fetches at most 200 files").length, 6);
  assert.equal(m.files.size, 197);
  assert.ok(t.job.state.steps.some((s) => /more downloads were not fetched/.test(s.text)));
});

test("Stop cuts a transfer at once: nothing half is kept, and the file is listed as missing", async () => {
  const m = memory();
  const t = job((b) => (b.do === "view" || b.do === "files" ? { downloads: [download("g1", "a.bin", 100)] } : b.do === "fetch" ? null : {}), answer, { files: m.keep });
  while (!t.seen.some((b) => b.do === "fetch")) await wait(5);
  t.job.stop(); await t.job.finished;
  assert.equal(t.job.state.status, "stopped");
  assert.deepEqual(t.job.state.files!.map((f) => [f.name, f.why, f.until]), [["a.bin", "the job ended before it arrived", undefined]]);
  assert.equal(m.files.size, 0); assert.equal(m.dropped.length, 1);
});

test("Finish while a download still comes in: the job shows that it runs, takes the file or lets Stop end it", async () => {
  for (const how of ["arrives", "stop", "lost"]) {
    let late = false, got = 0; const m = memory();
    const t = job((b) => (b.do === "files" && late ? (how === "lost" ? null : { downloads: [how === "arrives" && got > 20 ? download("g1", "a.bin", 0) : download("g1", "a.bin", 100, "running", ++got)] }) : {}), answer, { files: m.keep, linger: 60000 });
    while (t.job.state.status !== "open") await wait(5);
    late = true; t.job.stop();                                                      // Finish
    if (how === "lost") { while (!t.seen.some((b, i) => b.do === "files" && i > 2)) await wait(5); await wait(20); t.vm.end(); await t.job.finished; assert.equal(t.job.state.status, "done", how); continue; }
    while ((t.job.state.status as string) !== "running") await wait(5);
    if (how === "stop") t.job.stop();
    await t.job.finished;
    assert.equal(t.job.state.status, how === "stop" ? "stopped" : "done", how); assert.equal(t.job.state.answer, "Here it is.");
    assert.deepEqual(t.job.state.files!.map((f) => f.why), [how === "stop" ? "the download did not finish" : undefined]);
  }
});

test("without a place to hold files nothing is fetched", async () => {
  const t = job((b) => (b.do === "view" ? { downloads: [download("g1", "a.txt", 1)] } : {}), answer, {});
  await t.job.finished;
  assert.equal(t.job.state.status, "done"); assert.equal(t.job.state.files, undefined);
  assert.ok(!t.seen.some((b) => b.do === "fetch" || b.do === "files"));
});

test("a program or a script is marked as one, so that the window can warn", async () => {
  const t = job((b) => (b.do === "view" || b.do === "files" ? { downloads: [download("g1", "a.command", 0), download("g2", "a.pdf", 0)] } : {}), answer, { files: memory().keep });
  await t.job.finished;
  assert.deepEqual(t.job.state.files!.map((f) => f.risky), [true, undefined]);
});

test("what the VM says about downloads counts only in exactly the expected form", async () => {
  const m = memory(), ok = download("g1", "a.txt", 0);
  const bad = [{ ...ok, id: "../x" }, { ...ok, id: "g2", size: -1 }, { ...ok, id: "g3", size: 1.5 }, { ...ok, id: "g4", name: 7 }, { ...ok, id: "g5", state: "maybe" }, null, "x"];
  const t = job((b) => (b.do === "view" || b.do === "files" ? { downloads: [...bad, ok] } : {}), answer, { files: m.keep });
  await t.job.finished;
  assert.deepEqual(t.job.state.files!.map((f) => f.name), ["a.txt"]);
});

// The store of the app: what is held is unreadable on disk, and what is saved carries the mark of macOS before it has its name.
const crypt = { ready: async () => true, seal: async (t: string) => Buffer.from(t).reverse(), open: async (b: Buffer) => Buffer.from(b).reverse().toString() };
async function held(store: ReturnType<typeof fileStore>, id: string, content: string) {
  const w = await store.open(id); for (let at = 0; at < content.length; at += 7) await w.write(Buffer.from(content.slice(at, at + 7))); return w.close();
}

test("a held file is encrypted, and saved under its name without ever replacing another", async () => {
  const dir = folder(), mine = folder(), marked: string[] = [];
  const store = fileStore(join(dir, "files"), crypt, async (p) => { marked.push(p); assert.equal(readFileSync(p, "utf8"), "a secret report"); assert.ok(!existsSync(join(mine, "report 2.pdf"))); });
  writeFileSync(join(mine, "report.pdf"), "mine");
  const until = await held(store, "f1", "a secret report");
  assert.ok(Math.abs(until - Date.now() - 30 * 24 * 3600000) < 60000);
  assert.doesNotMatch(readFileSync(join(dir, "files", "f1"), "latin1"), /secret|report/);
  assert.equal(await store.save("f1", mine, "report.pdf", 15), "report 2.pdf");
  assert.equal(readFileSync(join(mine, "report.pdf"), "utf8"), "mine");
  assert.equal(readFileSync(join(mine, "report 2.pdf"), "utf8"), "a secret report");
  assert.equal(marked.length, 1); assert.equal(join(marked[0], ".."), mine);
  assert.deepEqual(readdirSync(mine).sort(), ["report 2.pdf", "report.pdf"]);        // nothing half is left beside them
  assert.deepEqual(readdirSync(join(dir, "files")), []);                             // the copy of the app is gone
  await assert.rejects(store.save("f1", mine, "report.pdf", 15), /no longer kept/);
});

test("without the mark nothing appears in the folder, and the copy stays", async () => {
  const dir = folder(), mine = folder(), store = fileStore(join(dir, "files"), crypt, async () => { throw new Error("no attributes here"); });
  await held(store, "f1", "x");
  await assert.rejects(store.save("f1", mine, "a.command", 1), /could not be marked/);
  assert.deepEqual(readdirSync(mine), []); assert.deepEqual(readdirSync(join(dir, "files")), ["f1"]);
});

test("a name leads nowhere else, a link of that name is not followed, and a copy that was changed is not saved", async () => {
  const dir = folder(), mine = join(folder(), "chosen"), outside = join(dir, "outside"); mkdirSync(mine); writeFileSync(outside, "untouched");
  const store = fileStore(join(dir, "files"), crypt, async () => {});
  await held(store, "f1", "new"); assert.equal(await store.save("f1", mine, "../../evil", 3), "_.._evil"); assert.deepEqual(readdirSync(join(mine, "..")), ["chosen"]);
  symlinkSync(outside, join(mine, "a.txt"));
  await held(store, "f2", "new"); assert.equal(await store.save("f2", mine, "a.txt", 3), "a 2.txt"); assert.equal(readFileSync(outside, "utf8"), "untouched");
  await held(store, "f3", "a part that is cut off"); const at = join(dir, "files", "f3"), all = readFileSync(at);
  writeFileSync(at, all.subarray(0, all.length - 5)); await assert.rejects(store.save("f3", mine, "c.txt", 22), /damaged/); assert.ok(!existsSync(join(mine, "c.txt")));
  assert.deepEqual(readdirSync(mine).sort(), ["_.._evil", "a 2.txt", "a.txt"]);
  await assert.rejects(store.open("../x"), /not a file/);
});

test("copies go with their job and after 30 days; while the list of jobs cannot be read only the age counts", async () => {
  const dir = folder(), files = join(dir, "files"), store = fileStore(files, crypt, async () => {});
  for (const id of ["kept", "gone", "old"]) await held(store, id, "x");
  const next = () => fileStore(files, crypt, async () => {});                        // the app was started again
  await store.drop("nothing");
  utimesSync(join(files, "old"), new Date(), new Date(Date.now() - 31 * 24 * 3600000));
  next().sweep(null); assert.deepEqual(readdirSync(files).sort(), ["gone", "kept"]);
  next().sweep(new Set(["kept"])); assert.deepEqual(readdirSync(files), ["kept"]);
  // One that has just been written is not in any job yet.
  const now = next(); await held(now, "fresh", "x"); now.sweep(new Set(["kept"])); assert.deepEqual(readdirSync(files).sort(), ["fresh", "kept"]);
  now.sweep(new Set(["kept", "fresh"])); now.sweep(new Set(["kept"])); assert.deepEqual(readdirSync(files), ["kept"]);
  // A file that is older than 30 days is not saved any more, even if no sweep has seen it.
  utimesSync(join(files, "kept"), new Date(), new Date(Date.now() - 31 * 24 * 3600000));
  await assert.rejects(store.save("kept", folder(), "a", 1), /no longer kept/);
});

test("no file comes in without the Keychain, or if less than 5 GB would stay free", async () => {
  const dir = join(folder(), "files");
  assert.equal(await fileStore(dir, { ...crypt, ready: async () => false }, async () => {}).room(1), "the Keychain is not available");
  const store = fileStore(dir, crypt, async () => {}, () => 6e9);
  assert.equal(await store.room(1e9), ""); assert.equal(await store.room(1e9 + 1), "your Mac would have less than 5 GB free");
});

test("the mark is the quarantine of macOS", { skip: process.platform !== "darwin" }, async () => {
  const file = join(folder(), "a.txt"); writeFileSync(file, "x");
  await quarantine(file);
  assert.match(execFileSync("/usr/bin/xattr", ["-p", "com.apple.quarantine", file], { encoding: "utf8" }), /^0081;[0-9a-f]+;HangarDive;/);
});

test("what another program is told of the files: name, type, size and whether it was saved, without bank numbers", async () => {
  const m = memory(), name = "DE89370400440532013000.PDF";
  const t = job((b) => (b.do === "view" || b.do === "files" ? { downloads: [download("g1", name, 3), download("g2", "gone", 1, "failed")] } : b.do === "fetch" ? parts({ g1: Buffer.from("abc") })(b) : {}), answer, { files: m.keep, hide: { given: "" } });
  await t.job.finished;
  assert.equal(t.job.state.files![0].name, name);                                    // the person sees it whole
  const [seen, ...more] = t.job.filesForPrograms();
  assert.equal(more.length, 0); assert.deepEqual(Object.keys(seen), ["name", "type", "bytes", "saved"]);
  assert.doesNotMatch(seen.name, /3704/); assert.deepEqual([seen.type, seen.bytes, seen.saved], ["pdf", 3, false]);
});
