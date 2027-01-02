// The app's tests and the fixed jobs run the real guest program with a browser of this computer. Chromium is more processes than the one the guest
// program ends, and they still write into the profile for a moment. Nobody may delete it before they are gone.
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { Guest } from "../src/core/guest.ts";
import { startVm } from "../src/platform/vm-mac.ts";
import { CASES } from "./jobs/cases.ts";
import { runCase } from "./jobs/run.ts";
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
  return { dir, browser, writer, done: () => { if (existsSync(note)) { const w = writer(); if (alive(w.pid)) process.kill(w.pid, "SIGKILL"); rmSync(w.profile, { recursive: true, force: true }); } rmSync(dir, { recursive: true, force: true }); } };
}

test("the stand-in for the VM has ended everything of its browser when it is gone, and its copy is deleted", { skip }, async (t) => {
  const b = leaving(), was = process.env.CHROMIUM; t.after(() => { process.env.CHROMIUM = was; b.done(); });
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
