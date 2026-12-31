// Files of a job: what the browser downloaded, on its way through the app to a folder of the person. The guest is played by this file.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { duplexPair, type Duplex } from "node:stream";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { FULL, PART, risky, safeName, type Keep } from "../src/core/files.ts";
import { Guest } from "../src/core/guest.ts";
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
  assert.equal(safeName("a\u2800\u2800\u{1D159}.command\u2800"), "a .command");      // signs that look like nothing are none
  for (const n of ["a.cjs", "a.jse", "a.wsf", "a.hta", "a.reg", "a.lnk", "a.desktop", "a.fish", "a.php", "a.pyw"]) assert.ok(risky(n), n);
  assert.equal(safeName("Rechnung März.pdf"), "Rechnung März.pdf");
  assert.ok(safeName("x".repeat(500) + ".pdf").endsWith(".pdf"));
  for (const n of ["a.command", "a.PKG", "setup.dmg", "x.sh", "x.scpt", "x.terminal", "x.webloc", "x.html", "x.xlsm", "x.exe", "x.py", "x.mobileconfig", "a.pdf.app"]) assert.ok(risky(n), n);
  for (const n of ["a.pdf", "a.csv", "a.png", "command", "a.docx"]) assert.ok(!risky(n), n);
});

type Ask = { do: string; id?: unknown; at?: number };
/** A job whose guest is played by `guest`. `null`: no answer at all. */
function job(guest: (b: Ask) => object | null | Promise<object>, plan: Planner, extra: Extra) {
  const [host, far] = duplexPair() as [Duplex, Duplex];
  const seen: Ask[] = []; let key: Buffer, run = "", gone = () => {};
  far.on("error", () => {}); host.on("error", () => {});
  createInterface({ input: far }).on("line", async (l) => {
    const m = JSON.parse(l);
    if (!run) { key = Buffer.from(m.key, "hex"); run = m.run; return; }
    const b = JSON.parse(m.body) as Ask; seen.push(b);
    const own = await guest(b); if (own === null || far.destroyed) return;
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
/** Answers `fetch` with the next part of this content. */
const parts = (content: Record<string, Buffer>) => (b: Ask) => ({ data: content[String(b.id)].subarray(b.at, b.at! + PART).toString("base64") });

test("a finished download comes over the signed channel in parts, under a clean name, and is there when the job is done", async () => {
  const pdf = Buffer.concat([Buffer.from("%PDF-1.4 the invoice"), Buffer.alloc(2 * PART, 7)]), m = memory();
  const t = job((b) => (b.do === "view" ? { downloads: [download("g1", "../invoice\u202E.pdf", pdf.length)] } : b.do === "files" ? { downloads: [download("g1", "../invoice\u202E.pdf", pdf.length)] } : b.do === "fetch" ? parts({ g1: pdf })(b) : {}), answer, { files: m.keep });
  await t.job.finished;
  assert.equal(t.job.state.status, "done"); assert.equal(t.job.state.answer, "Here it is.");
  const [f, ...more] = t.job.state.files!;
  assert.equal(more.length, 0);
  assert.deepEqual({ ...f, id: "" }, { id: "", name: "_invoice.pdf", size: pdf.length, site: "files.shop.example", until: 123456 });
  assert.match(f.id, /^[\w-]{36}$/); assert.notEqual(f.id, "g1");                    // the id of the app, not the one of the VM
  assert.deepEqual(m.files.get(f.id), pdf);
  assert.deepEqual(t.seen.filter((b) => b.do === "fetch").map((b) => b.at), [0, PART, 2 * PART, pdf.length]);      // the last one asks whether it really ends there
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

test("Finish ends the job at once: after the answer nothing more is asked for or fetched", async () => {
  let late = false; const m = memory();
  const t = job((b) => (b.do === "files" && late ? { downloads: [download("g1", "a.bin", 100, "running", 5)] } : {}), answer, { files: m.keep, linger: 60000 });
  while (t.job.state.status !== "open") await wait(5);
  late = true; const before = t.seen.length; t.job.stop();
  await t.job.finished;
  assert.equal(t.job.state.status, "done");
  assert.deepEqual(t.seen.slice(before).filter((b) => b.do === "files" || b.do === "fetch"), []);
});

test("what the VM announced about a download stays, and only what ends where it said is fetched", async () => {
  const long = Buffer.alloc(PART + 5, 1), m = memory();
  const list = (first: boolean) => [
    first ? download("name", "a.pdf", 0, "running", 0) : download("name", "a.command", 3),
    ...(first ? [] : [{ ...download("site", "b.pdf", 3), url: "https://other.example/" }]), ...(first ? [download("site", "b.pdf", 0, "running", 0)] : []),
    ...(first ? [] : [download("twice", "c.bin", 3), download("twice", "c.bin", 4), download("half", "d.bin", 10, "done", 7), download("more", "e.bin", 3), download("short", "f.bin", PART + 5)]),
    download("packed", "g.csv", first ? 1205 : PART + 5, first ? "running" : "done", first ? 0 : PART + 5),            // compressed on the way: the size is known once it is there
  ];
  const t = job((b) => (b.do === "view" ? { downloads: list(true) } : b.do === "files" ? { downloads: list(false) }
    : b.do === "fetch" && b.id === "more" ? { data: Buffer.from(b.at ? "x" : "abc").toString("base64") } : b.do === "fetch" && b.id === "short" ? { data: long.subarray(b.at, b.at! + 4).toString("base64") }
    : b.do === "fetch" ? parts({ packed: long, name: Buffer.from("abc"), site: Buffer.from("abc"), twice: Buffer.from("abc"), half: Buffer.from("abcdefg") })(b) : {}), answer, { files: m.keep });
  await t.job.finished;
  const got = Object.fromEntries(t.job.state.files!.map((f) => [f.name, f.why ?? f.size])), changed = "the VM changed what it said about it", no = "it could not be fetched from the VM";
  assert.deepEqual(got, { "a.pdf": changed, "b.pdf": changed, "c.bin": changed, "d.bin": "it did not arrive whole", "e.bin": no, "f.bin": no, "g.csv": PART + 5 });
  assert.equal(t.job.state.files!.find((f) => f.name === "a.pdf")!.risky, undefined);
  assert.equal(m.files.size, 1);
});

test("what is fetched before an answer has a least speed and one deadline, checked while it runs", async () => {
  const after = (ms: number) => async (b: Ask) => (b.do === "view" || b.do === "files" ? { downloads: ["a", "b", "c"].map((id) => download(id, id, 4)) } : b.do === "fetch" ? (await wait(ms), parts({ a: Buffer.alloc(4), b: Buffer.alloc(4), c: Buffer.alloc(4) })(b)) : {});
  const whys = async (extra: Partial<Extra>, ms: number) => { const m = memory(), t = job(after(ms), answer, { files: m.keep, ...extra }), began = Date.now(); await t.job.finished; assert.equal(t.job.state.status, "done"); return { whys: t.job.state.files!.map((f) => f.why), took: Date.now() - began, asked: t.seen.filter((b) => b.do === "fetch").length }; };
  const slow = await whys({ startMs: 30 }, 300);
  assert.deepEqual(slow.whys, Array(3).fill("it came in too slowly"));
  const late = await whys({ downloadMs: 700 }, 200);
  assert.deepEqual(late.whys, [undefined, "the downloads took too long", "the downloads took too long"]); assert.equal(late.asked, 4, "nothing is asked for after the deadline");
});

test("a download that comes in byte by byte does not hold the job", async () => {
  let got = 0; const t = job((b) => (b.do === "view" || b.do === "files" ? { downloads: [download("g1", "a.bin", 1e6, "running", ++got)] } : {}), answer, { files: memory().keep, stallMs: 100 });
  try {
    await Promise.race([t.job.finished, wait(3000)]);
    assert.equal(t.job.state.status, "done"); assert.deepEqual(t.job.state.files!.map((f) => f.why), ["the download did not finish"]);
  } finally { t.job.stop(); }
});

test("a line, a name, an address or a list from the VM that is longer than it may be breaks the connection", async () => {
  const one = download("g1", "a.txt", 1);
  for (const bad of [{ downloads: [{ ...one, name: "x".repeat(2000) }] }, { downloads: [{ ...one, url: "https://a.example/" + "x".repeat(3000) }] }, { downloads: Array(301).fill(one) }]) {
    const t = job((b) => (b.do === "view" ? bad : {}), answer, { files: memory().keep });
    await t.job.finished;
    assert.equal(t.job.state.status, "failed"); assert.match(t.job.state.why, /more than it may/); assert.equal(t.job.state.files, undefined);
  }
  const t = job((b) => (b.do === "view" || b.do === "files" ? { downloads: [one] } : b.do === "fetch" ? { data: "A".repeat(PART * 2) } : {}), answer, { files: memory().keep });
  await t.job.finished; assert.match(t.job.state.why, /more than it may/);
  // A line that never ends is not collected without end.
  const [host, far] = duplexPair() as [Duplex, Duplex]; far.resume(); far.on("error", () => {}); host.on("error", () => {});
  const guest = new Guest(host, host, 60000);
  for (let n = 0; n < 40; n++) far.write("x".repeat(1 << 20));
  assert.match((await Promise.race([guest.lost, wait(5000).then(() => new Error("still collecting"))])).message, /more than it may/);
  host.destroy(); far.destroy();
});

test("if the VM cannot say what was downloaded, the result says that files may be missing", async () => {
  const t = job((b) => (b.do === "files" ? { ok: false, why: "no" } : {}), answer, { files: memory().keep });
  await t.job.finished;
  assert.equal(t.job.state.status, "done"); assert.equal(t.job.state.filesUnsure, true); assert.equal(t.job.listed().filesUnsure, true);
  assert.ok(t.job.state.steps.some((s) => /files may be missing/.test(s.text)));
});

test("website and type are hidden like the name", async () => {
  const t = job((b) => (b.do === "view" || b.do === "files" ? { downloads: [{ ...download("g1", "report.4111111111111111", 0), url: "https://hunter2secret.example/" }] } : b.do === "fetch" ? { data: "" } : {}), answer, { files: memory().keep, hide: { given: "" } });
  (t.job as any).veil.add("hunter2secret", "password");                             // as after a saved login was filled in
  await t.job.finished;
  for (const where of [t.job.state, t.job.listed()]) assert.doesNotMatch(JSON.stringify([where.files, where.steps]), /hunter2secret/);
  assert.doesNotMatch(JSON.stringify(t.job.filesForPrograms()), /41111111/);
});

test("the models are told what arrived, from which website, and whether it is complete", async () => {
  const told: (string[] | undefined)[] = []; let n = 0;
  const t = job((b) => (b.do === "view" || b.do === "files" ? { downloads: [download("g1", "a.pdf", 0), { ...download("g2", "b.zip", 9, "running", 1), url: "" }] } : b.do === "fetch" ? { data: "" } : {}), async (v) => { told.push(v.files); return n++ ? { done: "ok" } : { wait: true }; }, { files: memory().keep, stallMs: 30 });
  await t.job.finished;
  assert.deepEqual(told[0], ["a.pdf from files.shop.example (complete)", "b.zip from shop.example (not complete yet)"]);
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
const noLinks = { link: async () => { throw Object.assign(new Error("no hard links"), { code: "ENOTSUP" }); } };
const crypt = { ready: async () => true, seal: async (t: string) => Buffer.from(t).reverse(), open: async (b: Buffer) => Buffer.from(b).reverse().toString() };
async function held(store: ReturnType<typeof fileStore>, id: string, content: string) {
  const w = await store.open(id); for (let at = 0; at < content.length; at += 7) await w.write(Buffer.from(content.slice(at, at + 7))); return w.close();
}

test("a held file is encrypted, and saved under its name without ever replacing another", async () => {
  const dir = folder(), mine = folder(), marked: string[] = [];
  const store = fileStore(join(dir, "files"), crypt, async (p) => { marked.push(p); assert.equal(readFileSync(p, "utf8"), "a secret report"); assert.equal(statSync(p).mode & 0o777, 0o600); assert.ok(!existsSync(join(mine, "report 2.pdf"))); });
  writeFileSync(join(mine, "report.pdf"), "mine");
  const id = randomUUID(), until = await held(store, id, "a secret report");
  assert.ok(Math.abs(until - Date.now() - 30 * 24 * 3600000) < 60000);
  assert.doesNotMatch(readFileSync(join(dir, "files", id), "latin1"), /secret|report/);
  assert.equal(await store.save(id, mine, "report.pdf", 15), "report 2.pdf");
  assert.equal(readFileSync(join(mine, "report.pdf"), "utf8"), "mine");
  assert.equal(readFileSync(join(mine, "report 2.pdf"), "utf8"), "a secret report"); assert.equal(statSync(join(mine, "report 2.pdf")).mode & 0o777, 0o644);
  assert.equal(marked.length, 1); assert.equal(join(marked[0]!, ".."), mine);
  assert.deepEqual(readdirSync(mine).sort(), ["report 2.pdf", "report.pdf"]);        // nothing half is left beside them
  assert.ok(store.has(id), "the copy stays until the job says that the file is saved");
  assert.equal(store.drop(id), true); assert.ok(!store.has(id));
  await assert.rejects(store.save(id, mine, "report.pdf", 15), /no longer kept/);
});

test("without the mark nothing appears in the folder, and the copy stays", async () => {
  for (const disk of [undefined, noLinks]) {
    const dir = folder(), mine = folder(), id = randomUUID();
    const store = fileStore(join(dir, "files"), crypt, async (p) => { if (!disk || !basename(p).startsWith(".hangardive-")) throw new Error("no attributes here"); }, undefined, disk);
    await held(store, id, "x");
    await assert.rejects(store.save(id, mine, "a.command", 1), /could not be marked/);
    assert.deepEqual(readdirSync(mine), []); assert.ok(store.has(id));
  }
});

test("on a disk without hard links nothing is replaced either, and the mark is on the file before anything is in it", async () => {
  const dir = folder(), mine = folder(), seen: [string, string, number][] = [], id = randomUUID();
  const store = fileStore(join(dir, "files"), crypt, async (p) => { seen.push([basename(p), readFileSync(p, "utf8"), statSync(p).mode & 0o777]); }, undefined, noLinks);
  symlinkSync(join(dir, "nowhere"), join(mine, "a.txt"));                            // looks free to a look first, is taken for the disk
  await held(store, id, "new"); assert.equal(await store.save(id, mine, "a.txt", 3), "a 2.txt");
  assert.ok(lstatSync(join(mine, "a.txt")).isSymbolicLink());
  assert.deepEqual(seen.at(-1), ["a 2.txt", "", 0o600]);
  assert.equal(readFileSync(join(mine, "a 2.txt"), "utf8"), "new"); assert.equal(statSync(join(mine, "a 2.txt")).mode & 0o777, 0o644);
  assert.deepEqual(readdirSync(mine).sort(), ["a 2.txt", "a.txt"]);
});

test("a copy that was not finished is private and goes at the next start, and nothing else does", async () => {
  for (const disk of [undefined, noLinks]) {
    const dir = folder(), mine = folder(), files = join(dir, "files"), id = randomUUID(); let stuck = false;
    const store = fileStore(files, crypt, async (p) => { if (disk && basename(p).startsWith(".hangardive-")) return; stuck = true; await new Promise(() => {}); }, undefined, disk);
    writeFileSync(join(mine, "keep.txt"), "mine"); writeFileSync(join(mine, ".hangardive-notes"), "also mine");
    await held(store, id, "content"); void store.save(id, mine, "a.txt", 7);
    while (!stuck) await wait(5);
    const half = readdirSync(mine).filter((n) => !["keep.txt", ".hangardive-notes"].includes(n));
    assert.ok(half.length); for (const n of half) assert.equal(statSync(join(mine, n)).mode & 0o777, 0o600, n);
    fileStore(files, crypt, async () => {}).recover();                              // the app was started again
    assert.deepEqual(readdirSync(mine).sort(), [".hangardive-notes", "keep.txt"]);
    assert.ok(existsSync(join(files, id)), "the held copy stays");
  }
});

test("deleting a job ends the export of its file, and a file that cannot be removed goes at the next start", async () => {
  const dir = folder(), mine = folder(), files = join(dir, "files"), id = randomUUID(); let go: (() => void) | undefined;
  const store = fileStore(files, crypt, async () => { await new Promise<void>((r) => (go = r)); });
  await held(store, id, "content"); const saving = store.save(id, mine, "a.txt", 7);
  while (!go) await wait(5);
  assert.equal(store.drop(id), true); go();
  await assert.rejects(saving, /no longer kept/); assert.deepEqual(readdirSync(mine), []);
  const stuck = randomUUID(); mkdirSync(join(files, stuck)); writeFileSync(join(files, stuck, "x"), "");      // cannot be removed like a file
  assert.equal(store.drop(stuck), false);
  rmSync(join(files, stuck), { recursive: true }); writeFileSync(join(files, stuck), "left");
  fileStore(files, crypt, async () => {}).recover();
  assert.ok(!existsSync(join(files, stuck)));
});

test("a name leads nowhere else, a link of that name is not followed, and a copy that was changed is not saved", async () => {
  const dir = folder(), mine = join(folder(), "chosen"), outside = join(dir, "outside"); mkdirSync(mine); writeFileSync(outside, "untouched");
  const store = fileStore(join(dir, "files"), crypt, async () => {}), [one, two, three] = [randomUUID(), randomUUID(), randomUUID()];
  await held(store, one, "new"); assert.equal(await store.save(one, mine, "../../evil", 3), "_.._evil"); assert.deepEqual(readdirSync(join(mine, "..")), ["chosen"]);
  symlinkSync(outside, join(mine, "a.txt"));
  await held(store, two, "new"); assert.equal(await store.save(two, mine, "a.txt", 3), "a 2.txt"); assert.equal(readFileSync(outside, "utf8"), "untouched");
  await held(store, three, "a part that is cut off"); const at = join(dir, "files", three), all = readFileSync(at);
  writeFileSync(at, all.subarray(0, all.length - 5)); await assert.rejects(store.save(three, mine, "c.txt", 22), /damaged/); assert.ok(!existsSync(join(mine, "c.txt")));
  assert.deepEqual(readdirSync(mine).sort(), ["_.._evil", "a 2.txt", "a.txt"]);
  await assert.rejects(store.open("../x"), /not a file/);
});

test("copies go with their job and after 30 days, already at the start; only files of the app's own kind are touched", async () => {
  const dir = folder(), files = join(dir, "files"), store = fileStore(files, crypt, async () => {});
  const [kept, gone, old, fresh] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()], long = new Date(Date.now() - 31 * 24 * 3600000);
  for (const id of [kept, gone, old]) await held(store, id, "x");
  writeFileSync(join(files, "other"), "x"); utimesSync(join(files, "other"), new Date(), long);
  const next = () => fileStore(files, crypt, async () => {});                        // the app was started again
  const there = () => readdirSync(files).filter((n) => n !== "other").sort();
  utimesSync(join(files, old), new Date(), long);
  next().recover(); assert.deepEqual(there(), [gone, kept].sort());                 // before the list of jobs is read
  next().sweep(null); assert.deepEqual(there(), [gone, kept].sort());
  next().sweep(new Set([kept])); assert.deepEqual(there(), [kept]);
  // One that has just been written is not in any job yet.
  const now = next(); await held(now, fresh, "x"); now.sweep(new Set([kept])); assert.deepEqual(there(), [fresh, kept].sort());
  now.sweep(new Set([kept, fresh])); now.sweep(new Set([kept])); assert.deepEqual(there(), [kept]);
  assert.ok(existsSync(join(files, "other")));
  // A file that is older than 30 days is not saved any more, even if no sweep has seen it.
  utimesSync(join(files, kept), new Date(), long);
  await assert.rejects(store.save(kept, folder(), "a", 1), /no longer kept/);
});

test("free space is counted again while writing, for all writers together", async () => {
  const store = fileStore(join(folder(), "files"), crypt, async () => {}, () => 5e9 + 1.5 * PART);
  const a = await store.open(randomUUID()), b = await store.open(randomUUID());
  const both = await Promise.allSettled([a.write(Buffer.alloc(PART)), b.write(Buffer.alloc(PART))]);
  assert.deepEqual(both.map((r) => (r.status === "rejected" ? r.reason.message : "written")), ["written", FULL]);
  await a.drop(); await b.drop();
  const m = memory(), t = job((q) => (q.do === "view" || q.do === "files" ? { downloads: [download("g1", "a.bin", 3)] } : q.do === "fetch" ? parts({ g1: Buffer.from("abc") })(q) : {}), answer,
    { files: { ...m.keep, open: async (id) => ({ ...(await m.keep.open(id)), write: async () => { throw new Error(FULL); } }) } });
  await t.job.finished;
  assert.deepEqual(t.job.state.files!.map((f) => f.why), [FULL]);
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
