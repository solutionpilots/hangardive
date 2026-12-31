// test/jobs/local.sh may run at night with nobody there. Here it runs with stand-ins for the memory readings, for Ollama and for the jobs.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { CASES } from "./jobs/cases.ts";
import { covered, used, type Result } from "./jobs/run.ts";

const top = mkdtempSync(join(tmpdir(), "hd-guard-")); after(() => rmSync(top, { recursive: true, force: true }));
const STUBS = {
  memory_pressure: `[ -s "$D/free" ] && echo "System-wide memory free percentage: $(cat "$D/free")%"; true`,
  sysctl: `[ -s "$D/swap" ] && echo "total = 9999.00M  used = $(cat "$D/swap").50M  free = 1.00M"; true`,
  ollama: `echo "$OLLAMA_HOST" >> "$D/hosts"
case $1 in
ps) [ -f "$D/psfail" ] && exit 1; echo "NAME ID SIZE"; cat "$D/loaded" 2>/dev/null; true ;;
stop) alive=no; [ -f "$D/pid" ] && kill -0 "$(cat "$D/pid")" 2>/dev/null && alive=yes; lock=free; [ -d "$D/lock" ] && lock=held; echo "$2 jobs=$alive lock=$lock" >> "$D/stops" ;;
esac`,
  // The jobs: "early" ends before a model is called, "stubborn" does not let itself be asked to stop.
  node: `case "$1" in test/jobs/bench.ts) ;; *) exec "$REAL_NODE" "$@" ;; esac
echo "$*" > "$D/args"; echo $$ > "$D/pid"
out=; while [ $# -gt 0 ]; do [ "$1" = --save ] && out=$2; shift; done
mode=$(cat "$D/mode" 2>/dev/null)
[ "$mode" = early ] && { cp "$D/then" "$D/loaded"; exit 2; }
echo '{"commit":"x","results":[]}' > "$out"
cp "$D/then" "$D/loaded"
[ "$mode" = stubborn ] && { trap '' TERM; while :; do sleep 0.1; done; }
sleep "$(cat "$D/takes")"`,
};
type Set = { free?: string; swap?: string; takes?: string; mode?: string; loaded?: string; then?: string; psfail?: boolean; missing?: string; env?: Record<string, string> };
/** One run of the script. `during` changes what it sees while the jobs run. */
async function guard(set: Set = {}, during?: (put: (name: string, text: string) => void) => void) {
  const d = mkdtempSync(join(top, "run-")), at = (n: string) => join(d, n), put = (n: string, t: string) => { writeFileSync(at(`${n}.new`), t); renameSync(at(`${n}.new`), at(n)); }, read = (n: string) => (existsSync(at(n)) ? readFileSync(at(n), "utf8") : "");
  mkdirSync(at("bin"));
  for (const [name, script] of Object.entries(STUBS)) writeFileSync(at(`bin/${name}`), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  for (const f of ["desk.raw", "desk.raw.efi", "bin/hangardive-vm", "bin/hangardive-read"]) if (f !== set.missing) writeFileSync(at(f), "", { mode: 0o755 });
  put("free", set.free ?? "80"); put("swap", set.swap ?? "100"); put("takes", set.takes ?? "1"); put("mode", set.mode ?? ""); put("then", set.then ?? "a:9b id 5GB\nc:latest id 1GB\n");
  if (set.loaded) put("loaded", set.loaded); if (set.psfail) put("psfail", "");
  const p = spawn("test/jobs/local.sh", ["a:9b", "c"], { env: { ...process.env, ...set.env, PATH: `${at("bin")}:${process.env.PATH}`, D: d, REAL_NODE: process.execPath, CHROMIUM: "x", HD_LOCK: at("lock"), HD_OUT: at("out"), HD_EVERY: "0.2", HD_GRACE: "1", HD_DESKTOP: at("desk.raw"), HD_BIN: at("bin") }, stdio: ["ignore", "pipe", "pipe"] });
  let said = ""; for (const s of [p.stdout, p.stderr]) s.setEncoding("utf8").on("data", (t) => (said += t));
  const ended = new Promise<number | null>((ok) => p.once("exit", ok));      // not "close": jobs that were left behind keep the pipes open
  if (during) { while (!existsSync(at("pid")) && p.exitCode === null) await new Promise((r) => setTimeout(r, 50)); await new Promise((r) => setTimeout(r, 500)); during(put); }
  const kill = setTimeout(() => p.kill("SIGKILL"), 20000), code = await ended; clearTimeout(kill);
  const file = existsSync(at("out")) ? readdirSync(at("out"))[0] : undefined, pid = Number(read("pid"));
  await new Promise((r) => setTimeout(r, 100));
  let runs = false; if (pid) try { process.kill(pid, 0); runs = true; process.kill(pid, "SIGKILL"); } catch {}      // the test leaves nothing behind
  p.stdout.destroy(); p.stderr.destroy();
  return { code, said, args: read("args"), hosts: [...new Set(read("hosts").split("\n").filter(Boolean))], stops: read("stops").split("\n").filter(Boolean), locked: existsSync(at("lock")), runs, saved: file ? JSON.parse(readFileSync(join(at("out"), file), "utf8")) : null };
}

test("a whole run: one Ollama, both models unloaded before the lock is given back, the least free memory kept with the results", async () => {
  const r = await guard({ env: { OLLAMA_HOST: "10.0.0.9:999" } });
  assert.equal(r.code, 0, r.said); assert.deepEqual(r.hosts, ["127.0.0.1:11434"]);
  assert.match(r.args, /--pay --times 3 --save \S+ --acts ollama http:\/\/127\.0\.0\.1:11434\/v1 a:9b --checks ollama http:\/\/127\.0\.0\.1:11434\/v1 c decides/);
  assert.deepEqual(r.stops, ["a:9b jobs=no lock=held", "c jobs=no lock=held"]); assert.equal(r.locked, false); assert.equal(r.saved.leastFree, 80);
});

test("nothing starts when it cannot see: a failed ollama ps, no reading, a loaded model or a desktop that is not there", async () => {
  for (const [set, why] of [[{ psfail: true }, /ollama ps/], [{ free: "" }, /Cannot read/], [{ swap: "" }, /Cannot read/], [{ swap: "lots" }, /Cannot read/], [{ loaded: "x:1 id 3GB\n" }, /loaded already/], [{ free: "69" }, /70 %/],
    [{ missing: "desk.raw.efi" }, /desktop/], [{ missing: "bin/hangardive-vm" }, /desktop/], [{ missing: "bin/hangardive-read" }, /desktop/]] as [Set, RegExp][]) {
    const r = await guard(set);
    assert.equal(r.code, 1, JSON.stringify(set) + r.said); assert.match(r.said, why, JSON.stringify(set)); assert.deepEqual([r.args, r.stops, r.locked], ["", [], false], JSON.stringify(set));
  }
});

test("a running measurement stops on a reading that fails, below 25 % free and at 4 GB more swap, not before", async () => {
  for (const [name, text] of [["swap", ""], ["free", ""], ["psfail", ""], ["free", "24"], ["swap", "4196"]]) {
    const r = await guard({ takes: "8" }, (put) => put(name, text));
    assert.equal(r.code, 3, `${name}=${text} ${r.said}`); assert.match(r.said, /Stopped/); assert.deepEqual([r.runs, r.locked, r.stops.length], [false, false, 2], `${name}=${text}`);
  }
  const r = await guard({ takes: "2" }, (put) => { put("swap", "4195"); put("free", "25"); });
  assert.equal(r.code, 0, r.said); assert.equal(r.saved.leastFree, 25);
});

test("jobs that do not let themselves be stopped are killed, and only then the models are unloaded and the lock given back", async () => {
  const r = await guard({ mode: "stubborn" }, (put) => put("free", "20"));
  assert.equal(r.code, 3, r.said); assert.equal(r.runs, false); assert.deepEqual(r.stops, ["a:9b jobs=no lock=held", "c jobs=no lock=held"]); assert.equal(r.locked, false);
});

test("jobs that end before they call a model unload nothing, also not a model of the same name that somebody else loaded meanwhile", async () => {
  const r = await guard({ mode: "early" });
  assert.equal(r.code, 2, r.said); assert.deepEqual([r.stops, r.locked], [[], false]);
});

test("only a run with every job, the desktop too, counts as a whole one", () => {
  const results = (cases: typeof CASES, how = "done") => cases.map((c) => ({ id: c.id, how }) as Result), browser = CASES.filter((c) => c.on === "browser");
  assert.deepEqual(covered(results(CASES), 1, 1), { desktop: true, full: true });
  assert.deepEqual(covered(results(browser), 1, 1), { desktop: false, full: false });
  assert.deepEqual(covered(results(CASES.filter((c) => c.on === "desktop")), 1, 1), { desktop: true, full: false });
  assert.deepEqual(covered(results(CASES), 3, 1), { desktop: false, full: false });
  assert.deepEqual(covered(results(CASES, "broken"), 1, 1), { desktop: false, full: false });
});

test("the results say which versions were measured and the most they took while loaded, also when nothing is loaded any more", async (t) => {
  let loaded: object[] = [];
  const ollama = createServer(async (q, r) => {
    r.setHeader("connection", "close"); for await (const _ of q);
    if (q.url === "/api/tags") return r.end(JSON.stringify({ models: [{ name: "a:9b", digest: "sha-a" }, { name: "c:latest", digest: "sha-c" }] }));
    if (q.url === "/api/ps") return r.end(JSON.stringify({ models: loaded }));
    r.writeHead(500); r.end();
  });
  await new Promise<void>((ok) => ollama.listen(0, "127.0.0.1", ok)); t.after(() => { ollama.closeAllConnections(); ollama.close(); });
  const url = `http://127.0.0.1:${(ollama.address() as any).port}`, model = (name: string) => ({ provider: { id: "bench", name: "x", style: "ollama" as const, url: `${url}/v1`, models: [name] }, model: name, key: "" });
  const both = [model("a:9b"), model("c")];
  let u = await used(both); assert.deepEqual(u, [{ model: "a:9b", digest: "sha-a", bytes: 0 }, { model: "c", digest: "sha-c", bytes: 0 }]);
  loaded = [{ name: "a:9b", size: 21e9 }, { name: "c:latest", size: 3e9 }]; u = await used(both, u); loaded = []; u = await used(both, u);
  assert.deepEqual(u.map((m) => m.bytes), [21e9, 3e9]);

  // The jobs write them down before the first call of a model, and a start that fails empties no older file.
  const out = join(top, "bench.json"), bench = () => new Promise<number>((ok) => { execFile(process.execPath, ["test/jobs/bench.ts", "--pay", "--only", "pages", "--save", out, "--acts", `ollama ${url}/v1 a:9b`, "--checks", `ollama ${url}/v1 c decides`], { env: { ...process.env, CHROMIUM: "x", HD_DESKTOP: join(top, "no-desktop") } }, (e: any) => ok(e?.code ?? 0)); });
  assert.equal(await bench(), 2);
  const saved = JSON.parse(readFileSync(out, "utf8")); assert.deepEqual([saved.models.map((m: any) => m.digest), saved.desktop, saved.full, saved.results], [["sha-a", "sha-c"], false, false, []]);
  writeFileSync(out, "older results"); assert.equal(await bench(), 2); assert.equal(readFileSync(out, "utf8"), "older results");
});
