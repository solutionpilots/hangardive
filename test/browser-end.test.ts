// The app's tests and the fixed jobs run the real guest program with a browser of this computer. Chromium is more processes than the one the guest
// program ends, and they still write into the profile for a moment. Nobody may delete it before they are gone.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { Guest } from "../src/core/guest.ts";
import { startVm } from "../src/platform/vm-mac.ts";
import { CASES } from "./jobs/cases.ts";
import { ownGroup, runCase } from "./jobs/run.ts";
import { follow, paper } from "./jobs/stand-in.ts";

const real = process.env.CHROMIUM, skip = real ? false : "needs CHROMIUM";
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** A browser that leaves a process behind which goes on writing into the profile, also when the browser itself has been ended. It gives up by itself after some seconds. */
function leaving() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "leaving-"))), browser = join(dir, "browser"), note = join(dir, "writer");
  writeFileSync(browser, `#!/bin/sh
for a; do case "$a" in --user-data-dir=*) P=\${a#--user-data-dir=};; esac; done
( n=0; while [ $n -lt 500 ]; do mkdir -p "$P/late"; : >"$P/late/$n"; n=$((n+1)); sleep 0.02; done ) 3>&- 4>&- </dev/null >/dev/null 2>&1 &
echo "$! $P" >'${note}'
exec '${real}' "$@"
`); chmodSync(browser, 0o755);
  const writer = () => { const [pid, ...profile] = readFileSync(note, "utf8").trim().split(" "); return { pid: Number(pid), profile: profile.join(" ") }; };
  // The writer is not ended from here: its number may be another process's by then. If a test failed, this waits until it has run out.
  return { dir, browser, writer, done: async () => { if (existsSync(note)) { const w = writer(); for (let n = 0; alive(w.pid) && n < 600; n++) await sleep(100); rmSync(w.profile, { recursive: true, force: true }); } rmSync(dir, { recursive: true, force: true }); } };
}

test("the stand-in for the VM has ended everything of its browser when it is gone, and its copy is deleted", { skip }, async (t) => {
  const b = leaving(), was = process.env.CHROMIUM; t.after(async () => { process.env.CHROMIUM = was; await b.done(); });
  process.env.CHROMIUM = b.browser;
  const vm = startVm({ root: resolve("."), work: b.dir, bin: "" }, undefined, 0, resolve("test/bin/run-vm")), guest = new Guest(vm.line, vm.line, 40000, false);
  for (let n = 0; ; n++) { const v = await guest.view().catch((e) => { if (n > 100) throw e; return null; }); if (v && (v.elements.length || v.text)) break; await new Promise((ok) => setTimeout(ok, 100)); }
  vm.end(); await vm.gone;
  assert.equal(alive(b.writer().pid), false, "a process of the browser is still there");
  assert.deepEqual(readdirSync(b.dir).filter((f) => f.startsWith("job-")), []);
});

test("a fixed job has ended everything of its browser before it deletes the profile", { skip }, async (t) => {
  const b = leaving(); t.after(b.done);
  const c = CASES.find((c) => c.id === "search")!, r = await runCase(c, follow(c.good), { chromium: b.browser, desk: paper, limitMs: 60000 });
  assert.equal(r.right, true, r.why);
  assert.equal(alive(b.writer().pid), false, "a process of the browser is still there");
  assert.equal(existsSync(dirname(b.writer().profile)), false, "the folder of the job is still there");
});

test("the stand-in for the VM deletes its copy also when it is signalled again while it ends", async (t) => {
  // In place of python3 and the guest program: slow to end, as it is while a browser is still being started.
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "slow-"))), was = process.env.PATH; t.after(() => { process.env.PATH = was; rmSync(dir, { recursive: true, force: true }); });
  writeFileSync(join(dir, "python3"), `#!/bin/sh\ntrap 'sleep 2; exit 0' TERM\n: >'${dir}/started'\nsleep 20 & wait\n`); chmodSync(join(dir, "python3"), 0o755);
  process.env.PATH = `${dir}:${was}`;
  const vm = startVm({ root: resolve("."), work: dir, bin: "" }, undefined, 0, resolve("test/bin/run-vm"));
  for (let n = 0; !existsSync(join(dir, "started")); n++) { assert.ok(n < 500, "the stand-in did not start"); await new Promise((ok) => setTimeout(ok, 20)); }
  // The app ends a VM twice when a job is stopped, and each time sends SIGTERM if the VM is still there 5 s later.
  vm.end(); await new Promise((ok) => setTimeout(ok, 500)); vm.end(); await vm.gone;
  assert.deepEqual(readdirSync(dir).filter((f) => f.startsWith("job-")), []);
});

/** In place of python3 and the guest program: `body` runs, and `started` appears once it does. */
function played(body: string) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "played-"))), was = process.env.PATH;
  writeFileSync(join(dir, "python3"), `#!/bin/sh\n${body}\n`); chmodSync(join(dir, "python3"), 0o755);
  process.env.PATH = `${dir}:${was}`;
  const started = async () => { for (let n = 0; !existsSync(join(dir, "started")); n++) { assert.ok(n < 500, "the stand-in did not start"); await sleep(20); } };
  return { dir, started, copies: () => readdirSync(dir).filter((f) => f.startsWith("job-")), done: () => { process.env.PATH = was; rmSync(dir, { recursive: true, force: true }); } };
}

test("the stand-in for the VM kills a guest program that does not end when it is told to", async (t) => {
  const p = played(`trap '' TERM\n: >"$HD_WORK/started"\nn=0; while [ $n -lt 300 ]; do n=$((n+1)); sleep 0.1; done`); let vm: ReturnType<typeof startVm> | undefined;
  t.after(async () => { await vm?.gone; p.done(); });
  vm = startVm({ root: resolve("."), work: p.dir, bin: "" }, undefined, 0, resolve("test/bin/run-vm")); await p.started();
  vm.end();      // SIGTERM comes 5 s later, and 5 s after that the script gives up on it
  assert.equal(await Promise.race([vm.gone.then(() => "gone"), sleep(20000, "still there", { ref: false })]), "gone");
  assert.deepEqual(p.copies(), []);
});

test("the stand-in for the VM keeps its copy and says so when processes remain after the kill", async (t) => {
  // No process outlives SIGKILL on demand, so the script is told that one did: its question "is the group still there" is answered with yes.
  const p = played(`exit 0`); t.after(p.done);
  const says = join(p.dir, "says"); writeFileSync(says, `#!/bin/bash\nkill() { case "$*" in "-0 -- -"*) return 0;; esac; command kill "$@"; }\nsleep() { [ "$1" = 0.05 ] || command sleep "$@"; }\n. test/bin/run-vm\n`); chmodSync(says, 0o755);
  const vm = startVm({ root: resolve("."), work: p.dir, bin: "" }, undefined, 0, says); await vm.gone;
  assert.equal(p.copies().length, 1, "the copy was deleted");
  assert.match(readFileSync(join(p.dir, "left-behind"), "utf8"), /did not end/);
});

test("a fixed job fails and keeps its folder when processes of its browser remain after the kill", { skip }, async (t) => {
  const kill = process.kill.bind(process); let dir = "";
  t.mock.method(process, "kill", (pid: number, signal?: NodeJS.Signals | 0) => (pid < 0 && signal === 0 ? true : kill(pid, signal)));
  t.after(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });
  const c = CASES.find((c) => c.id === "search")!;
  await assert.rejects(runCase(c, follow(c.good), { chromium: real, desk: paper, limitMs: 60000 }), (e: Error) => { dir = /its folder stays: (.+)/.exec(e.message)?.[1] ?? ""; return /did not end/.test(e.message); });
  assert.ok(dir && existsSync(dir), "the folder of the job was deleted");
});

test("a fixed job's guest program that does not end when it is told to is killed with its group", async () => {
  // It gives up by itself after 10 s, so nothing has to be ended from here if this fails.
  const p = spawn("/bin/sh", ["-c", "trap '' TERM; echo ready; n=0; while [ $n -lt 100 ]; do n=$((n+1)); sleep 0.1; done"], { detached: true, stdio: ["ignore", "pipe", "ignore"] });
  const group = ownGroup(p, 500); await new Promise((ok) => p.stdout!.once("data", ok));
  const from = Date.now(); group.end(); await group.gone;
  assert.equal(p.signalCode, "SIGKILL"); assert.ok(Date.now() - from < 8000); assert.equal(group.left(), "");
});
