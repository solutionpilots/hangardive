// Temporary. Runs the stand-in as the app does, ends it, and looks at what is there once `gone` has resolved. No window opens.
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { startVm } from "../src/platform/vm-mac.ts";
import { Guest } from "../src/core/guest.ts";

process.env.CHROMIUM = chromium.executablePath();
const root = resolve("."), rounds = Number(process.argv[2] ?? 100), load = process.argv[3] === "load";
const busy = load ? Array.from({ length: availableParallelism() * 2 }, () => spawn("yes", [], { stdio: "ignore" })) : [];
const named = (j: string) => execFileSync("ps", ["-axww", "-o", "command="], { encoding: "utf8" }).split("\n").filter((l) => l.includes(j)).map((l) => /--type=[a-z-]+( +\S*sub-type=\S+)?|executor\.py|crashpad\w*/.exec(l)?.[0] ?? l.slice(0, 80));
let outlived = 0, left = 0; const seen: Record<string, number> = {};
try {
  for (let n = 1; n <= rounds; n++) {
    const work = realpathSync(mkdtempSync(`${tmpdir()}/leftover-`));
    const vm = startVm({ root, work, bin: `${root}/.build/release` }, undefined, 0, `${root}/test/bin/run-vm`), guest = new Guest(vm.line, vm.line, 40000, false);
    for (;;) { const v = await guest.view().catch(() => null); if (v && (v.elements.length || v.text)) break; await new Promise((ok) => setTimeout(ok, 100)); }
    const J = `${work}/${readdirSync(work).find((f) => f.startsWith("job-"))}`;
    vm.end(); await vm.gone;
    const after = named(J), still = readdirSync(work);
    if (after.length) { outlived++; for (const a of after) seen[a] = (seen[a] ?? 0) + 1; }
    if (still.length) { left++; console.log(`round ${n}: the copy is STILL THERE after gone; processes ${after.join(", ") || "none"}`); }
    await new Promise((ok) => setTimeout(ok, 300)); rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
} finally { for (const p of busy) p.kill("SIGKILL"); }
console.log(`${load ? "with load" : "no load"}: ${rounds} rounds, processes outlived gone in ${outlived}, copy left in ${left}; ${JSON.stringify(seen)}`);
