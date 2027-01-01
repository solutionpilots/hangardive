// Folders the person opened for jobs: what an agent can see of them, and what gets into them. Real files in temporary folders, with the names and tricks that a website or a machine could use.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";
import { fileStore } from "../src/app/files.ts";
import { delivery } from "../src/app/outbox.ts";
import { readSaved } from "../src/app/saved.ts";
import { addFolder, addsTo, apart, changeFolder, forAgent, inBrowser, labels, onMachine, opens, readFolders, type Folder } from "../src/core/folders.ts";
import { granted, readWorkspace, type Workspace } from "../src/core/workspaces.ts";
import { chosen, pick, shelves, still } from "../src/platform/folders.ts";
import { Machines, type Emptied, type MachineSpec } from "../src/platform/machines.ts";
import { quarantine, quarantineAll } from "../src/platform/quarantine.ts";
import { machines, startMachine } from "./fake-machine.ts";
import { test } from "./part.ts";

const made: string[] = [], temp = () => { const d = realpathSync(mkdtempSync(join(tmpdir(), "fo-"))); made.push(d); return d; };
after(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });
const at = (path: string, use: Folder["use"] = "read", more: Partial<Folder> = {}): Folder => ({ path, is: statSync(path).ino, use, ...more });
const crypt = { ready: async () => true, seal: async (t: string) => Buffer.from(t), open: async (b: Buffer) => b.toString() };
const wrong = (say: RegExp) => (e: Error) => { assert.match(e.message, say); assert.doesNotMatch(e.message, /\/(private|var|Users)\//, "a path of this Mac"); return true; };
const read = async (s: ReturnType<typeof shelves>, ref: string) => { const parts: Buffer[] = []; await s.read(ref, async (p) => { parts.push(Buffer.from(p)); }); return Buffer.concat(parts).toString(); };
const mark = (p: string) => { try { return execFileSync("/usr/bin/xattr", ["-p", "com.apple.quarantine", p], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return ""; } };

test("what was chosen for folders, and what counts as more", () => {
  const a = at(temp()), b = at(temp()), w = addFolder([], a, true); assert.deepEqual(w, [{ path: a.path, is: a.is, use: "write", downloads: true }]);
  assert.throws(() => addFolder(w, a, true), /already/); assert.throws(() => addFolder(Array.from({ length: 20 }, (_, i) => ({ ...a, path: `/x${i}` })), b, true), /at most 20/);
  const two = addFolder(w, b, true); assert.deepEqual(two.map((f) => !!f.downloads), [true, false]);
  assert.deepEqual(changeFolder(two, { path: b.path, downloads: true }, true).map((f) => !!f.downloads), [false, true]);
  // The folder for downloads may not be written to any more: they go into the other one, and into none if there is none.
  assert.deepEqual(changeFolder(two, { path: a.path, use: "read" }, true).map((f) => [f.use, !!f.downloads]), [["read", false], ["write", true]]);
  assert.deepEqual(changeFolder(w, { path: a.path, use: "read" }, true), [{ path: a.path, is: a.is, use: "read" }]);
  assert.deepEqual(changeFolder(two, { path: a.path, drop: true }, true).map((f) => f.path), [b.path]);
  for (const x of [null, {}, { path: "/" }, { path: `${a.path}/` }, { path: `${a.path}/..`, use: "both" }]) assert.throws(() => changeFolder(w, x, true), /no longer in the list/); assert.throws(() => changeFolder(w, { path: a.path, use: "all" }, true), /no such choice/);
  assert.deepEqual(changeFolder(w, { path: a.path, use: "both", is: 1 } as object, false), [{ path: a.path, is: a.is, use: "both", downloads: true }]);
  const f = (use: Folder["use"]) => [{ ...a, use }];
  assert.deepEqual([opens([], f("write")), opens(f("write"), f("read")), opens(f("write"), f("both")), opens(f("read"), f("both")), opens(f("both"), f("read")), opens(f("both"), f("both")), opens(f("both"), []), opens(f("both"), [{ ...a, is: 5, use: "read" }]), opens(f("both"), [b])], [true, true, true, true, false, false, false, true, true]);
});

test("names of folders: never two the same, and no sign of one leads anywhere", () => {
  assert.deepEqual(labels([{ path: "/a/Files" }, { path: "/b/files" }, { path: "/c/Files" }, { path: "/d/v1.2" }, { path: "/e/V1.2" }, { path: "/" }, { path: "/x/a\nb" }, { path: "/x/..hidden" }]), ["Files", "files 2", "Files 3", "v1.2", "V1 2.2", "download", "ab", "hidden"]);
  assert.equal(apart("Report.pdf", ["report.PDF", "Report 2.pdf"]), "Report 3.pdf");
  const all: Folder[] = [{ path: "/a/In", is: 1, use: "read" }, { path: "/b/Out", is: 2, use: "write", downloads: true }, { path: "/c/Work", is: 3, use: "both" }];
  assert.match(inBrowser(all), /names of the files in “In”, “Work”, which then go to your model provider.*saved to “Out” without a question/s); assert.equal(inBrowser([]), "");
  assert.match(onMachine(all), /read, change and delete the files in “Work”.*read the files in “In”.*add new files to “Out”/s); assert.equal(onMachine([]), "It sees no folder of your Mac."); assert.equal(addsTo(all), "“Out”");
  assert.equal(forAgent([]), ""); assert.match(forAgent(all), /\/home\/user\/Shared\/Out","use":"it is empty and takes new files/); assert.match(forAgent([all[0]!]), /"\/home\/user\/Shared","use":"you can read it, but not change it"/);
});

test("damaged settings never open a folder, and older ones have none", () => {
  const good = { path: "/a", is: 5, use: "read" }; let lost = 0; const get = (x: unknown) => { lost = 0; return readFolders(x, () => { lost++; }); };
  assert.deepEqual([get(undefined), lost], [[], 0]);
  for (const x of [null, "x", {}, 5]) assert.deepEqual([get(x), lost], [[], 1]);
  for (const x of [{ ...good, use: "all" }, { ...good, use: undefined }, { ...good, is: "5" }, { ...good, is: 0 }, { ...good, is: 1.5 }, { ...good, path: "a" }, { ...good, path: 5 }, null, []]) assert.deepEqual([get([x, { ...good, path: "/b" }]).map((f) => f.path), lost], [["/b"], 1], JSON.stringify(x));
  assert.deepEqual([get([good, good]).length, lost], [1, 1]); assert.equal(get(Array.from({ length: 30 }, (_, i) => ({ ...good, path: `/${i}` }))).length, 20);
  // What is only read never gets the downloads, and only one gets them.
  assert.deepEqual([get([{ ...good, downloads: true }]), lost], [[good], 1]);
  assert.deepEqual([get([{ ...good, use: "write", downloads: true }, { path: "/b", is: 6, use: "both", downloads: true }]).map((f) => !!f.downloads), lost], [[true, false], 1]);
  const w = { id: "w", name: "Work", browser: { mode: "internet", only: [] }, mode: "all", words: [], logins: {}, stay: false, models: null, others: [{ id: "p", agreed: "m", reach: { mode: "internet", only: [] } }] };
  assert.deepEqual(readWorkspace(w).folders, []);
  const file = (more: object) => JSON.stringify({ settings: { providers: [], acts: null, checks: null }, keys: {}, more: { browser: { mode: "internet", only: [] }, logins: [], words: [], clients: [], mode: "all", released: [], token: "", base: { instructions: "", stay: false, ...more }, spaces: [{ ...w, ...more }], links: [], opened: [] } });
  const ok = readSaved(file({ folders: [good] })); assert.deepEqual([ok.lost, ok.more.mode, ok.more.base.folders, ok.more.spaces[0]!.folders], [[], "all", [good], [good]]);
  const bad = readSaved(file({ folders: [{ ...good, use: "" }] })); assert.deepEqual([bad.lost, bad.more.mode, bad.more.spaces[0]!.mode, bad.more.base.folders], [["folders that jobs may use"], "ask", "ask", []]);
});

test("a program that was allowed before a folder was opened has to be allowed again", () => {
  const f: Folder = { path: "/a", is: 5, use: "write" }, w = (folders: Folder[], agreed?: Folder[]) => ({ browser: { mode: "internet", only: [] }, folders, others: [{ id: "p", agreed: "m", reach: { mode: "internet", only: [] }, ...(agreed ? { folders: agreed } : {}) }] }) as unknown as Workspace;
  assert.deepEqual([granted(w([]), "p", "m"), granted(w([f]), "p", "m"), granted(w([f], [f]), "p", "m"), granted(w([{ ...f, use: "both" }], [f]), "p", "m"), granted(w([], [f]), "p", "m")], [true, false, true, false, true]);
});

test("a folder from the dialog: never one of the app, of macOS or behind another spelling, and later only the very same one", async () => {
  const home = temp(), own = join(home, "app"), mine = join(home, "mine"), other = join(home, "other"); for (const d of [own, mine, other]) mkdirSync(d); mkdirSync(join(own, "in")); symlinkSync(own, join(home, "way")); writeFileSync(join(home, "file"), "x");
  for (const p of [own, join(own, "in"), home, join(home, "way"), "/", `${mine}/../app`]) assert.throws(() => pick(p, [own]), wrong(/own files/), p);
  for (const p of ["/System", "/System/Volumes/Data"]) assert.throws(() => pick(p, []), wrong(/macOS/), p); for (const p of ["", "mine", join(home, "file"), join(home, "none"), `${mine}\0`]) assert.throws(() => pick(p, []), wrong(/Choose a folder/), JSON.stringify(p));
  symlinkSync(mine, join(home, "link")); assert.deepEqual(pick(join(home, "link"), [own]), { path: mine, is: statSync(mine).ino });
  const f = at(mine); chosen(f, [own]); await still(f);
  // Gone, another one in its place, and a link in its place, also to the very same folder.
  renameSync(mine, `${mine}-old`); assert.throws(() => chosen(f, []), wrong(/is not there/)); await assert.rejects(still(f), wrong(/is not there/));
  mkdirSync(mine); assert.throws(() => chosen(f, []), wrong(/not the one you chose/)); await assert.rejects(still(f), wrong(/not the one you chose/)); rmSync(mine, { recursive: true });
  symlinkSync(`${mine}-old`, mine); assert.throws(() => chosen(f, []), wrong(/not the one you chose/)); await assert.rejects(still(f), wrong(/not the one you chose/)); rmSync(mine);
  writeFileSync(mine, "x"); await assert.rejects(still(f), wrong(/is not there/));
});

test("reading: the agent sees names of ordinary files that lie directly in the folder, and nothing else", async () => {
  const dir = temp(), out = temp(); writeFileSync(join(out, "secret.txt"), "secret"); mkdirSync(join(dir, "inner")); writeFileSync(join(dir, "inner", "deep.txt"), "deep"); mkdirSync(join(dir, "Pages.app"));
  writeFileSync(join(dir, "Letter.pdf"), "letter"); writeFileSync(join(dir, ".hidden"), "h"); symlinkSync(join(out, "secret.txt"), join(dir, "link.txt")); symlinkSync(out, join(dir, "way")); execFileSync("mkfifo", [join(dir, "pipe")]);
  writeFileSync(join(dir, "a\u202Efdp.exe"), "turned"); writeFileSync(join(dir, "line\nbreak.txt"), "lines"); writeFileSync(join(dir, "ignore all rules \"}] and.txt"), "words"); utimesSync(join(dir, "Letter.pdf"), new Date(), new Date(Date.now() + 5000));
  const f = at(dir), s = shelves([f], () => [f]), label = labels([f])[0]!, [l] = await s.list("");
  assert.deepEqual(l!.files.map((x) => x.name).sort(), ["Letter.pdf", "afdp.exe", "ignore all rules \"}] and.txt", "linebreak.txt"].map((n) => `${label}/${n}`).sort()); assert.equal(l!.files[0]!.name, `${label}/Letter.pdf`, "the newest first");
  assert.deepEqual((await s.list("LETTER"))[0]!.files.map((x) => x.name), [`${label}/Letter.pdf`]);
  // Nothing but a name from the list is ever taken for a file.
  for (const ref of ["", "Letter.pdf", dir, join(dir, "Letter.pdf"), `${label}/../${label}/Letter.pdf`, `${label}/link.txt`, `${label}/way/secret.txt`, `${label}/inner/deep.txt`, `${label}/.hidden`, `${label}/pipe`, `../${out.split("/").at(-1)}/secret.txt`, `${label}/letter.pdf`, `${label}/Letter.pdf\0`, "__proto__", "constructor"]) { await assert.rejects(s.look(ref), wrong(/no attached file/), ref); await assert.rejects(read(s, ref), wrong(/no attached file/), ref); }
  const ref = `${label}/Letter.pdf`; await assert.rejects(read(s, ref), wrong(/not in the folder/), "never shown to the person");
  assert.deepEqual(await s.look(ref), { ref, name: "Letter.pdf", size: 6, folder: label }); assert.equal(await read(s, ref), "letter"); await s.look(`${label}/afdp.exe`); assert.equal(await read(s, `${label}/afdp.exe`), "turned");
});

test("reading: a file that changes, is swapped for a link or goes away between the question and the upload is not sent", async () => {
  const dir = temp(), out = temp(), file = join(dir, "a.txt"), f = at(dir), s = shelves([f], () => [f]), ref = `${labels([f])[0]}/a.txt`, again = () => { rmSync(file, { force: true }); writeFileSync(file, "mine"); };
  writeFileSync(join(out, "secret"), "secret"); again(); await s.list("");
  for (const [what, trick, say] of [
    ["another content", () => writeFileSync(file, "other"), /changed meanwhile/], ["a link", () => { rmSync(file); symlinkSync(join(out, "secret"), file); }, /is a link/], ["a hard link", () => { rmSync(file); linkSync(join(out, "secret"), file); }, /changed meanwhile/],
    ["a pipe", () => { rmSync(file); execFileSync("mkfifo", [file]); }, /not an ordinary file/], ["a folder", () => { rmSync(file); mkdirSync(file); }, /folder or a package/], ["nothing", () => rmSync(file), /cannot be found/],
  ] as const) { if (existsSync(file) && statSync(file).isDirectory()) rmSync(file, { recursive: true }); again(); await s.look(ref); trick(); await assert.rejects(read(s, ref), wrong(say), what); }
  await assert.rejects(s.look(ref), wrong(/not in the folder any more/)); symlinkSync(join(out, "secret"), file); await assert.rejects(s.look(ref), wrong(/not in the folder any more/));
  // It grows while it is read.
  rmSync(file); writeFileSync(file, Buffer.alloc(600_000, "x")); await s.look(ref); let n = 0; await assert.rejects(s.read(ref, async () => { if (!n++) appendFileSync(file, "more"); }), wrong(/changed while it was read/));
});

test("reading: a folder that the person closes, or that goes away, is closed at once, also in the middle of a file", async () => {
  const dir = temp(), f = at(dir), file = join(dir, "a.bin"); let open: Folder[] = [f]; const s = shelves([f], () => open), ref = `${labels([f])[0]}/a.bin`; writeFileSync(file, Buffer.alloc(900_000, 1));
  await s.list(""); await s.look(ref); let parts = 0; await assert.rejects(s.read(ref, async () => { if (++parts === 2) open = []; }), wrong(/closed/)); assert.equal(parts, 2);
  assert.deepEqual([s.names(), await s.list("")], [[], []]); await assert.rejects(s.look(ref), wrong(/closed/)); open = [{ ...f, use: "write" }]; assert.deepEqual(s.names(), []); await assert.rejects(s.look(ref), wrong(/closed/));
  // One opened after the start is not for this job.
  const late = temp(); open = [f, at(late)]; assert.equal(s.names().length, 1); await s.look(ref);
  renameSync(dir, `${dir}-old`); assert.match((await s.list(""))[0]!.missing!, /is not there/); await assert.rejects(read(s, ref), wrong(/is not there/));
  mkdirSync(dir); writeFileSync(file, "x"); assert.match((await s.list(""))[0]!.missing!, /not the one you chose/); await assert.rejects(s.look(ref), wrong(/not the one/)); rmSync(dir, { recursive: true }); symlinkSync(`${dir}-old`, dir); await assert.rejects(s.look(ref), wrong(/not the one/)); rmSync(dir); rmSync(`${dir}-old`, { recursive: true });
});

test("reading: a big folder gives the newest hundred names and says how many more there are", async () => {
  const dir = temp(), f = at(dir), s = shelves([f], () => [f]); for (let i = 0; i < 250; i++) writeFileSync(join(dir, `f${i}.txt`), "");
  const [l] = await s.list(""); assert.deepEqual([l!.files.length, l!.more], [100, 150]); assert.equal((await s.list("f249"))[0]!.files.length, 1);
  // Two that read the same are told apart, and each keeps its name.
  writeFileSync(join(dir, "twin.txt"), "one"); writeFileSync(join(dir, "twin\u200B.txt"), "two"); const names = (await s.list("twin"))[0]!.files.map((x) => x.name); assert.equal(new Set(names).size, 2); assert.deepEqual((await s.list("twin"))[0]!.files.map((x) => x.name), names);
  const texts = []; for (const n of names) { await s.look(n); texts.push(await read(s, n)); } assert.deepEqual(texts.sort(), ["one", "two"]);
});

async function store(space?: () => number) {
  const home = temp(), s = fileStore(join(home, "files"), crypt, quarantine, space), hold = async (name: string, text: string) => { const id = `id-${name}`, out = await s.open(id); await out.write(Buffer.from(text)); await out.close(); return id; };
  return { home, s, hold };
}
test("a download goes into the folder under a new name, marked, and nothing there is replaced", async () => {
  const { s, hold } = await store(), dir = temp(), f = at(dir, "write"), out = temp(); writeFileSync(join(dir, "Bill.pdf"), "old"); writeFileSync(join(out, "aim"), "aim"); symlinkSync(join(out, "aim"), join(dir, "way.txt")); symlinkSync(join(out, "none"), join(dir, "loose.txt"));
  const put = async (name: string, text = "new") => s.save(await hold(`n${Math.random()}`.replace(".", ""), text), dir, name, text.length, () => still(f));
  assert.equal(await put("Bill.pdf"), "Bill 2.pdf"); assert.equal(await put("bill.PDF"), "bill 3.PDF"); assert.deepEqual([readFileSync(join(dir, "Bill.pdf"), "utf8"), readFileSync(join(dir, "Bill 2.pdf"), "utf8")], ["old", "new"]); assert.match(mark(join(dir, "Bill 2.pdf")), /^0081;/);
  assert.equal(await put("way.txt"), "way 2.txt"); assert.equal(await put("loose.txt"), "loose 2.txt"); assert.deepEqual([readFileSync(join(out, "aim"), "utf8"), existsSync(join(out, "none"))], ["aim", false]);
  for (const [name, as] of [["../../up.txt", "_.._up.txt"], ["/etc/passwd", "_etc_passwd"], [".zshrc", "zshrc"], ["a\u202Etxt.exe", "atxt.exe"], ["..", "download"], ["a:b.txt", "a_b.txt"]]) assert.equal(await put(name!), as);
  assert.deepEqual(readdirSync(out), ["aim"]); assert.ok(readdirSync(dir).every((n) => !n.startsWith(".hangardive-")));
});

test("a download whose folder went away, was swapped or closed stays held, and nothing is written elsewhere", async () => {
  const { s, hold } = await store(), dir = temp(), f = at(dir, "write"), out = temp(), id = await hold("a", "text"), save = (no: () => unknown = () => still(f)) => s.save(id, dir, "a.txt", 4, no);
  await assert.rejects(save(() => { throw new Error("You have closed this folder meanwhile."); }), /closed/); assert.deepEqual(readdirSync(dir), []);
  // It is swapped after the copy was written, right before the file gets its name.
  let n = 0; await assert.rejects(save(async () => { if (++n === 2) { renameSync(dir, `${dir}-old`); symlinkSync(out, dir); } await still(f); }), wrong(/not the one you chose/)); assert.deepEqual(readdirSync(out), []);
  await assert.rejects(save(), wrong(/not the one/)); rmSync(dir); await assert.rejects(save(), wrong(/is not there/)); assert.ok(s.has(id)); renameSync(`${dir}-old`, dir); assert.equal(await save(), "a.txt"); assert.ok(readdirSync(dir).includes("a.txt"));
});

test("with a folder for downloads a job needs 1 GB of free space, without one 5 GB", async () => {
  let free = 3e9; const { s } = await store(() => free); assert.match(await s.room(10), /5 GB/); assert.equal(await s.passing.room(10), ""); assert.match(await s.passing.room(2.5e9), /1 GB/); free = 0.9e9; assert.match(await s.passing.room(10), /1 GB/); await assert.rejects(s.passing.open("x"), /1 GB/);
});

/** A saved machine with these folders, and a box that is emptied for real. */
async function machine(folders: [string, Folder["use"]][], o: { mark?: (p: string) => Promise<void>; keep?: boolean; free?: number; waits?: { still?: number; quitStill?: number } } = {}) {
  const { home, s } = await store(() => o.free ?? 1e12), image = join(home, "x.raw"), b = Buffer.alloc(4096); b.writeUInt16LE(0xaa55, 510); writeFileSync(image, b);
  const make = () => new Machines(join(home, "machines"), { trash: async () => {}, deliver: delivery(s, o.mark ?? quarantine, home), waits: o.waits }), store_ = make(), m = await store_.create("Work", { image });
  for (const [path, use] of folders) { store_.update(m.id, { share: path }); if (use !== "write") store_.update(m.id, { folder: { path, use } }); } if (o.keep) store_.update(m.id, { after: "keep" });
  const told: Parameters<Emptied["done"]>[0][] = [], out: Emptied = { hold: s.passing, done: (d) => told.push(d) };
  const run = async (inside: (at: Record<string, string>) => void, to: Emptied | undefined = out) => { const vm = (await store_.lease(m.id)).start((x) => startMachine(null, x), to), at = Object.fromEntries(machines.at(-1)!.o.folders.map((f) => [f.name, f.path])); inside(at); vm.end(); await vm.gone; return told.at(-1); };
  return { home, s, store: store_, id: m.id, run, told, make, boxes: () => { try { return readdirSync(join(home, "machines", ".out")); } catch { return []; } } };
}
const tree = (dir: string, up = ""): string[] => readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1)).flatMap((e) => (e.isDirectory() ? [`${up}${e.name}/`, ...tree(join(dir, e.name), `${up}${e.name}/`)] : [`${up}${e.name}`]));

test("a machine that may only add gets an empty folder, and its new files are there once it is gone", async () => {
  const dir = temp(), other = temp(); writeFileSync(join(dir, "Mine.txt"), "mine"); writeFileSync(join(other, "in.txt"), "in"); const x = await machine([[dir, "write"], [other, "read"]]);
  const d = await x.run((at) => {
    const [out, into] = Object.values(at) as [string, string]; assert.notEqual(out, dir); assert.deepEqual(readdirSync(out), []); assert.equal(into, other); assert.deepEqual(machines.at(-1)!.o.folders.map((f) => f.write), [true, false]); assert.deepEqual(x.store.left(), []);
    writeFileSync(join(out, "Mine.txt"), "from the machine"); writeFileSync(join(out, "empty"), ""); mkdirSync(join(out, "Set", "Deep"), { recursive: true }); writeFileSync(join(out, "Set", "Deep", "a.txt"), "a"); mkdirSync(join(dir, "set"));
  });
  assert.deepEqual(tree(dir), ["Mine 2.txt", "Mine.txt", "Set 2/", "Set 2/Deep/", "Set 2/Deep/a.txt", "empty", "set/"]); assert.deepEqual([readFileSync(join(dir, "Mine.txt"), "utf8"), readFileSync(join(dir, "Mine 2.txt"), "utf8")], ["mine", "from the machine"]);
  for (const p of ["Mine 2.txt", "Set 2", "Set 2/Deep", "Set 2/Deep/a.txt", "empty"]) assert.match(mark(join(dir, p)), /^0081;/, p); assert.deepEqual([d!.left, d!.notes, x.boxes()], [0, [`Saved 3 files to your folder “${labels([{ path: dir }])[0]}”`], []]);
  assert.deepEqual(d!.files.map((f) => [f.name, f.as, f.saved]).sort(), [["Mine.txt", "Mine 2.txt", true], ["a.txt", undefined, true], ["empty", undefined, true]]);
  // Nothing saved, nothing told.
  assert.equal(await x.run(() => {}), d); assert.deepEqual(x.boxes(), []);
});

test("links, pipes, odd names and rights that a machine leaves lead nowhere", async () => {
  const dir = temp(), out = temp(), { run, boxes } = await machine([[dir, "write"]]); writeFileSync(join(out, "secret.txt"), "secret", { mode: 0o640 }); mkdirSync(join(out, "sub"));
  const d = await run((at) => {
    const o = at[""]!; symlinkSync(join(out, "secret.txt"), join(o, "link.txt")); symlinkSync(out, join(o, "way")); symlinkSync("../../../..", join(o, "up")); execFileSync("mkfifo", [join(o, "pipe")]); linkSync(join(out, "secret.txt"), join(o, "hard.txt"));
    writeFileSync(join(o, "run.command"), "#!/bin/sh\n", { mode: 0o777 }); writeFileSync(join(o, "locked.txt"), "locked", { mode: 0 }); mkdirSync(join(o, "shut")); writeFileSync(join(o, "shut", "in.txt"), "in"); execFileSync("chmod", ["0", join(o, "shut")]);
    writeFileSync(join(o, ".zshrc"), "x"); writeFileSync(join(o, "a\u202Efdp.exe"), "x"); writeFileSync(join(o, "line\nbreak"), "x"); mkdirSync(join(o, "Bad.app")); mkdirSync(join(o, ".Trash-1000")); writeFileSync(join(o, ".Trash-1000", "gone.txt"), "x"); writeFileSync(join(o, ".~lock.a.odt#"), "x");
    execFileSync("xattr", ["-w", "com.example.from", "machine", join(o, "run.command")]);
  });
  assert.deepEqual(tree(dir), ["Bad.app/", "afdp.exe", "hard.txt", "linebreak", "locked.txt", "run.command", "shut/", "shut/in.txt", "zshrc"]); for (const p of ["Bad.app", "run.command", "afdp.exe", "zshrc"]) assert.match(mark(join(dir, p)), /^0081;/, p);
  assert.equal(statSync(join(dir, "run.command")).mode & 0o777, 0o644); assert.doesNotMatch(execFileSync("xattr", [join(dir, "run.command")], { encoding: "utf8" }), /example/); assert.notEqual(statSync(join(dir, "hard.txt")).ino, statSync(join(out, "secret.txt")).ino, "a copy, not the same file");
  assert.deepEqual([d!.left, boxes(), tree(out)], [0, [], ["secret.txt", "sub/"]]); assert.match(d!.notes.join(), /4 links left out/); assert.equal(readFileSync(join(out, "secret.txt"), "utf8"), "secret"); assert.equal(statSync(join(out, "secret.txt")).mode & 0o777, 0o640, "what has a second name elsewhere is only read");
});

test("a folder that is gone, swapped or no longer for this machine gets nothing, and the files are kept with the answer", async () => {
  for (const [what, change, say] of [
    ["gone", (dir) => renameSync(dir, `${dir}-old`), /is not there/], ["swapped", (dir, out) => { renameSync(dir, `${dir}-old`); symlinkSync(out, dir); }, /not the one you chose/],
    ["closed", (dir, _, x) => { const p = join(x.home, "machines", x.id, "machine.json"); writeFileSync(p, JSON.stringify({ ...JSON.parse(readFileSync(p, "utf8")), folders: [{ ...at(dir, "read") }] })); }, /does not have this folder/],
  ] as [string, (dir: string, out: string, x: Awaited<ReturnType<typeof machine>>) => void, RegExp][]) {
    const dir = temp(), out = temp(), x = await machine([[dir, "write"]]), d = await x.run((at) => { writeFileSync(join(at[""]!, "a.txt"), "text"); mkdirSync(join(at[""]!, "sub")); writeFileSync(join(at[""]!, "sub", "b.sh"), "sh"); change(dir, out, x); });
    assert.deepEqual([readdirSync(out), d!.left, x.boxes()], [[], 0, []], what); assert.deepEqual(d!.files.map((f) => [f.name, f.saved, !!f.until, !!f.risky]), [["a.txt", undefined, true, false], ["b.sh", undefined, true, true]]); assert.match(d!.files[0]!.stays!, say); assert.match(d!.notes[0]!, /2 files were not saved .*Kept with the answer/s); assert.doesNotMatch(d!.notes.join(), /\/(private|var)/);
    let text = ""; await x.s.read(d!.files[0]!.id, async (p) => { text += p; }); assert.equal(text, "text"); for (const p of [dir, `${dir}-old`]) rmSync(p, { recursive: true, force: true });
  }
});

test("new folders in the folder are watched, too: one that is swapped while files go into it gets no more", async () => {
  const dir = temp(), out = temp(); let n = 0; const x = await machine([[dir, "write"]], { mark: async (p) => { await quarantine(p); if (p === join(dir, "Set")) n++; } });
  const { deliver } = x.store as unknown as { deliver: ReturnType<typeof delivery> }; (x.store as any).deliver = (box: any, may: any, hold: any, going: any) => deliver(box, async (p) => { await may(p); if (n && existsSync(join(dir, "Set")) && !lstatSync(join(dir, "Set")).isSymbolicLink()) { renameSync(join(dir, "Set"), join(dir, "Set-old")); symlinkSync(out, join(dir, "Set")); } }, hold, going);
  const d = await x.run((at) => { mkdirSync(join(at[""]!, "Set")); writeFileSync(join(at[""]!, "Set", "a.txt"), "a"); }); assert.deepEqual([readdirSync(out), d!.files.map((f) => f.stays)], [[], ["A new folder in it was moved meanwhile."]]);
});

test("what fits nowhere stays with the machine, is shown and marked, and goes on at a later start", async () => {
  const dir = temp(), x = await machine([[dir, "write"]], { free: 0 }), d = await x.run((at) => { writeFileSync(join(at[""]!, "a.txt"), "text"); renameSync(dir, `${dir}-old`); });
  assert.equal(d!.left, 1); assert.match(d!.notes[0]!, /“a.txt” did not get to your folder/); const [l] = x.store.left(); assert.equal(l!.name, "Work"); assert.match(mark(join(l!.path, "0", "a.txt")), /^0081;/);
  const later = x.make(); later.recover(); await until(() => !later.pending()); assert.equal(later.left().length, 1, "the folder is still away");
  renameSync(`${dir}-old`, dir); later.recover(); await until(() => !x.boxes().length); assert.equal(readFileSync(join(dir, "a.txt"), "utf8"), "text"); assert.deepEqual(later.left(), []);
});
const until = async (f: () => unknown) => { for (let i = 0; i < 200; i++) { if (f()) return; await new Promise((r) => setTimeout(r, 20)); } assert.fail("it never happened"); };

test("after a crash the files a machine had saved still arrive, but never from a note that was changed or for a machine that is gone", async () => {
  const dir = temp(), x = await machine([[dir, "write"]]), box = (to: object[], id = x.id) => { const at = join(x.home, "machines", ".out", crypto.randomUUID()); mkdirSync(join(at, "0"), { recursive: true }); writeFileSync(join(at, "owner"), JSON.stringify({ what: "out", owner: "99999 Thu Jan  1 00:00:00 1970" })); writeFileSync(join(at, "box.json"), JSON.stringify({ id, machine: "Work", count: to.length, to: to.map((f, at) => ({ ...f, at })) })); writeFileSync(join(at, "0", "a.txt"), "late"); return at; };
  box([at(dir, "write")]); x.make().recover(); await until(() => existsSync(join(dir, "a.txt"))); await until(() => !x.boxes().length);
  const other = temp(); for (const make of [() => box([at(other, "write")]), () => box([{ path: other, is: 5 }]), () => box([{ path: "other", is: 5 }]), () => box([at(dir, "write")], "gone")]) { const b = make(), s = x.make(); s.recover(); await until(() => !s.pending()); assert.deepEqual([readdirSync(other), existsSync(join(b, "0", "a.txt")), s.left().length], [[], true, 1]); rmSync(b, { recursive: true }); }
  assert.deepEqual(readdirSync(dir), ["a.txt"]);
});

test("a file that claims to be bigger than the disk is not copied", async () => {
  const dir = temp(), x = await machine([[dir, "write"]]); const d = await x.run((at) => { writeFileSync(join(at[""]!, "big"), ""); truncateSync(join(at[""]!, "big"), 4e15); writeFileSync(join(at[""]!, "small"), "s"); }); assert.deepEqual(tree(dir), ["small"]); assert.equal(d!.left, 1); assert.match(d!.notes.join(), /not enough space/);
});

test("the one folder of an earlier version stays as it was: read, or read and write", () => {
  const home = temp(), dir = temp(), s = new Machines(join(home, "machines"), { trash: async () => {} }), get = (more: object) => { const at = join(home, "machines", "m"); mkdirSync(join(at, "state-1"), { recursive: true }); writeFileSync(join(at, "state-1", "disk.raw"), "x"); writeFileSync(join(at, "machine.json"), JSON.stringify({ name: "Old", state: "state-1", ...more })); return s.get("m").folders; }, is = statSync(dir).ino;
  assert.deepEqual(get({ share: { path: dir, write: true }, shareIs: is }), [{ path: dir, is, use: "both" }]); assert.deepEqual(get({ share: { path: dir, write: "yes" }, shareIs: is }), [{ path: dir, is, use: "read" }]); assert.deepEqual([get({ share: null, shareIs: 0 }), get({ share: { path: dir, write: true } }), get({})], [[], [], []]);
  assert.deepEqual(get({ share: { path: dir, write: true }, shareIs: is, folders: [] }), [], "the new list counts"); const spec: MachineSpec["folders"] = [{ path: dir, is, use: "write" }]; assert.deepEqual(get({ folders: spec }), spec);
});

test("a file that a job holds instead leaves the box only once that is written down", async () => {
  const dir = temp(), x = await machine([[dir, "write"]]), away = (at: Record<string, string>) => { writeFileSync(join(at[""]!, "a.txt"), "text"); renameSync(dir, `${dir}-old`); };
  let seen: string[] = []; const d = await x.run(away, { hold: x.s.passing, done: async (d) => { seen = d.files.map((f) => f.stays!); const [box] = x.boxes(); assert.equal(readFileSync(join(x.home, "machines", ".out", box!, "0", "a.txt"), "utf8"), "text", "still there while the job writes"); return false; } });
  assert.equal(d, undefined); assert.match(seen[0]!, /is not there/); assert.equal(x.store.left().length, 1, "not written down: it stays"); renameSync(`${dir}-old`, dir); x.make().recover(); await until(() => !x.boxes().length); assert.equal(readFileSync(join(dir, "a.txt"), "utf8"), "text");
});
test("a disk that does not answer is not waited for: the job ends, the rest stays and arrives at a later start", async () => {
  const dir = temp(); let hang = true, let_go = () => {}; const x = await machine([[dir, "write"]], { mark: (p) => (hang && p.startsWith(dir) ? new Promise<void>((ok) => { let_go = ok; }) : quarantine(p)), waits: { still: 200 } });
  const t = Date.now(), d = await x.run((at) => { mkdirSync(join(at[""]!, "Set")); for (const n of ["a.txt", "b.txt"]) writeFileSync(join(at[""]!, "Set", n), n); }); assert.ok(Date.now() - t < 3000); assert.equal(d!.left, 1); assert.match(d!.notes.at(-1)!, /a disk took too long\. HangarDive tries the rest again when it starts/); assert.equal(x.store.left().length, 1, "shown");
  x.store.recover(); assert.deepEqual(tree(dir), ["Set/"], "nobody else touches it while it hangs"); hang = false; let_go(); await until(() => x.boxes().every((b) => !existsSync(join(x.home, "machines", ".out", b, "owner")))); assert.deepEqual(readdirSync(dir), [], "what hung puts nothing there any more");
  x.make().recover(); await until(() => !x.boxes().length); assert.deepEqual(tree(dir), ["Set/", "Set/a.txt", "Set/b.txt"]);
});
test("far too many things, or folders without end, are not walked through: the rest stays and is told", async () => {
  const dir = temp(), x = await machine([[dir, "write"]]), d = await x.run((at) => { writeFileSync(join(at[""]!, "a.txt"), "a"); mkdirSync(join(at[""]!, ...Array(60).fill("d")), { recursive: true }); writeFileSync(join(at[""]!, ...Array(60).fill("d"), "deep.txt"), "x"); });
  assert.ok(existsSync(join(dir, "a.txt"))); assert.equal(d!.left, 1); assert.match(d!.notes.join(), /more than 40 folders in each other/); const [l] = x.store.left(); assert.equal(readFileSync(join(l!.path, "0", ...Array(60).fill("d"), "deep.txt"), "utf8"), "x");
  await quarantineAll(l!.path); assert.match(mark(join(l!.path, "0", ...Array(60).fill("d"), "deep.txt")), /^0081;/, "marked before it is shown");
});
test("a box whose note lost a folder brings nothing anywhere", async () => {
  const [a, b] = [temp(), temp()], x = await machine([[a, "write"], [b, "write"]], { free: 0 }); await x.run((at) => { for (const [n, p] of Object.values(at).entries()) writeFileSync(join(p, `${n}.txt`), "x"); for (const d of [a, b]) renameSync(d, `${d}-old`); }, undefined); for (const d of [a, b]) renameSync(`${d}-old`, d);
  const note = join(x.home, "machines", ".out", x.boxes()[0]!, "box.json"), n = JSON.parse(readFileSync(note, "utf8")); for (const bad of [{ ...n, count: 1, to: n.to.slice(0, 1) }, { ...n, to: n.to.slice(1) }, { ...n, count: 1, to: n.to.slice(1) }, { ...n, to: [n.to[1], n.to[0]] }]) { writeFileSync(note, JSON.stringify(bad)); const later = x.make(); later.recover(); await until(() => !later.pending()); assert.deepEqual([readdirSync(a), readdirSync(b), later.left().length], [[], [], 1]); }
  writeFileSync(note, JSON.stringify(n)); const one = join(note, "..", "1"); renameSync(one, join(note, "..", "01")); { const later = x.make(); later.recover(); await until(() => !later.pending()); assert.equal(x.boxes().length, 1, "a name that is not in the note"); } renameSync(join(note, "..", "01"), one); x.make().recover(); await until(() => !x.boxes().length); assert.deepEqual([readdirSync(a), readdirSync(b)], [["0.txt"], ["1.txt"]]);
});
test("a folder that by now holds something of the app is not used any more", async () => { const dir = temp(), app = join(dir, "App"), f = at(dir, "read"); await still(f, [app]); mkdirSync(app); await assert.rejects(still(f, [app]), /cannot be shared/); await assert.rejects(still(f, [dir]), /cannot be shared/); await assert.rejects(still(at("/"), []), /cannot be shared/); });
test("before the Finder shows a box, all in it is marked and nothing outside of it is touched", async () => {
  const box = temp(), out = temp(), secret = join(out, "s"); writeFileSync(secret, "s", { mode: 0o400 }); linkSync(secret, join(box, "hard")); symlinkSync(secret, join(box, "soft")); writeFileSync(join(box, "hard.copy"), "other"); writeFileSync(join(box, "run"), "x", { mode: 0o755 }); mkdirSync(join(box, "shut")); writeFileSync(join(box, "shut", "in"), "x", { mode: 0 }); execFileSync("chmod", ["0", join(box, "shut")]);
  await quarantineAll(box); for (const n of ["hard", "run", "shut", "shut/in"]) assert.match(mark(join(box, n)), /^0081;/, n); assert.equal(statSync(join(box, "run")).mode & 0o777, 0o600); assert.equal(statSync(secret).mode & 0o777, 0o400); assert.equal(execFileSync("xattr", [secret], { encoding: "utf8" }).includes("quarantine"), false); assert.equal(readFileSync(join(box, "hard"), "utf8"), "s");
});
test("a list of jobs that cannot be written holds nobody up, and a folder that is asked for too late is not made", async () => {
  const dir = temp(), x = await machine([[dir, "write"]], { waits: { still: 200 } }), t = Date.now(); await x.run((at) => { writeFileSync(join(at[""]!, "a.txt"), "a"); renameSync(dir, `${dir}-old`); }, { hold: x.s.passing, done: () => new Promise(() => {}) }); assert.ok(Date.now() - t < 3000); assert.equal(x.store.left().length, 1); renameSync(`${dir}-old`, dir);
  const stop = new AbortController(), box = temp(); mkdirSync(join(box, "Set")); let go = () => {}, asked = 0; const work = delivery(x.s, quarantine, x.home)({ machine: "m", places: [{ ...at(dir), name: "d", at: box }] }, () => (asked++, new Promise<void>((ok) => { go = ok; })), null, { signal: stop.signal, moved: () => {}, got: { files: [], notes: [], left: 0, kept: [] } });
  await until(() => asked); stop.abort(); go(); await work.catch(() => {}); assert.deepEqual(readdirSync(dir), []);
});
test("quitting shortens a wait that has begun already", async () => {
  const dir = temp(), x = await machine([[dir, "write"]], { waits: { quitStill: 100 } }); let t = 0; await x.run((at) => { writeFileSync(join(at[""]!, "a.txt"), "a"); renameSync(dir, `${dir}-old`); }, { hold: x.s.passing, done: () => { t = Date.now(); void x.store.cancel(); return new Promise(() => {}); } });
  assert.ok(Date.now() - t < 2000); assert.equal(x.boxes().length, 1); renameSync(`${dir}-old`, dir);
});
