// Do whole jobs end with the right result? Runs the fixed jobs in cases.ts with real models, by hand before a release. How to use it: docs/development/testing.md
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { Model } from "../../src/core/engine.ts";
import { readProvider, tryModel } from "../../src/core/models.ts";
import { startMachine } from "../../src/platform/machine-mac.ts";
import { startReader } from "../../src/platform/read-mac.ts";
import { CASES } from "./cases.ts";
import { byPair, changes, covered, named, runCase, running, summary, used, without, type Desk, type Pair, type Result, type Saved } from "./run.ts";
import { follow } from "./stand-in.ts";

const USE = `node test/jobs/bench.ts --acts "STYLE ADDRESS MODEL [KEY]" --checks "STYLE ADDRESS MODEL [decides] [KEY]"
  STYLE    anthropic, responses, chat, systemone or ollama
  KEY      the name of the environment variable that holds the key, never the key itself
  --acts and --checks may be there several times: every pair of them runs
  --courses          no models: follows the courses in cases.ts, on the real desktop too
  --only a,b         only these jobs, or "browser" or "desktop"
  --times 3          each job so often
  --minutes 5        a job is stopped after that
  --save FILE        keeps the results
  --against FILE     shows what differs from results kept earlier
  --pay              needed for every run with models: the calls may cost money, also through a server on this Mac that passes them on`;
const quit = (why: string): never => { console.error(why); process.exit(2); };
const { values: v } = (() => { try { return parseArgs({ options: { acts: { type: "string", multiple: true }, checks: { type: "string", multiple: true }, courses: { type: "boolean" }, only: { type: "string" }, times: { type: "string" }, minutes: { type: "string" }, save: { type: "string" }, against: { type: "string" }, pay: { type: "boolean" } } }); } catch (e) { return quit(`${(e as Error).message}\n${USE}`); } })();
const number = (name: string, text: string | undefined, usual: number, most: number) => { const n = Number(text ?? usual); return n > 0 && n <= most && (name !== "times" || Number.isInteger(n)) ? n : quit(`--${name} needs a number above 0, at most ${most}.`); };
const times = number("times", v.times, 1, 100), limitMs = number("minutes", v.minutes, 5, 600) * 60000;
const only = v.only?.split(","), picked = CASES.filter((c) => !only || only.includes(c.id) || only.includes(c.on)), unknown = only?.filter((x) => !CASES.some((c) => c.id === x || c.on === x));
if (unknown?.length) quit(`There is no job ${unknown.join(", ")}. There are: ${CASES.map((c) => c.id).join(", ")}`);
if (!v.courses && !(v.acts && v.checks)) quit(USE);
const before = v.against ? JSON.parse(readFileSync(v.against, "utf8")) as Saved : null;

function readModel(text: string): Model {
  const [style, url, model, ...rest] = text.trim().split(/\s+/), decides = rest.includes("decides"), name = rest.find((x) => x !== "decides");
  if (!model) quit(USE);
  const key = name ? process.env[name] : ""; if (key === undefined) quit(`The environment variable for the key of ${model} is not set.`);      // not its name: somebody may have put the key itself there
  try { return { provider: readProvider({ id: "bench", name: new URL(url).hostname, style, url, models: [model], decides: decides ? [model] : [] }), model, key: key! }; } catch (e) { return quit(`${model}: ${(e as Error).message}`); }
}
const acts = (v.courses ? [] : v.acts!).map(readModel), checks = (v.courses ? [] : v.checks!).map(readModel), keys = [...acts, ...checks].map((m) => m.key);
// No program that is started from here gets a key.
for (const [name, value] of Object.entries(process.env)) if (value && keys.includes(value)) delete process.env[name];
for (const m of acts) if (m.provider.decides?.includes(m.model)) quit(`${m.model} can only check.`);

const root = resolve(import.meta.dirname, "../.."), bin = process.env.HD_BIN ?? join(root, ".build/release"), image = process.env.HD_DESKTOP ?? join(root, ".work/desktop.raw");
const missing = { browser: process.env.CHROMIUM ? "" : "CHROMIUM is not set", desktop: [image, `${image}.efi`, join(bin, "hangardive-vm"), join(bin, "hangardive-read")].filter((f) => !existsSync(f)).map((f) => `${f} is not there`).join(", ") };
const jobs = picked.filter((c) => !missing[c.on]);
for (const on of ["browser", "desktop"] as const) if (missing[on] && picked.some((c) => c.on === on)) console.log(`Left out, the jobs for the ${on}: ${missing[on]}.`);
if (!jobs.length) quit("No job is left.");
if (!v.courses && !v.pay) quit(`This would run ${jobs.length * times * acts.length * checks.length} jobs, with calls to ${[...new Set([...acts, ...checks].map((m) => m.provider.name))].join(", ")} that may cost money. Add --pay if you want that.`);

/** A copy of the ready desktop without a network, for one job. */
const desk: Desk = (home) => ({
  start: () => {
    const dir = mkdtempSync(join(tmpdir(), "hd-desk-")), disk = join(dir, "disk.raw"), drop = () => rmSync(dir, { recursive: true, force: true });
    try {
      for (const x of ["", ".efi"]) execFileSync("/bin/cp", ["-c", image + x, disk + x]);
      const m = startMachine({ root, bin, work: dir }, { disk, cpus: 2, memoryMb: 4096, width: 1280, height: 800, share: { path: join(home, "Shared"), write: true }, net: false });
      void m.gone.then(drop); return m;
    } catch (e) { drop(); throw e; }
  },
  reader: () => startReader({ bin }),
});

const pairs: (Pair | null)[] = v.courses ? [null] : acts.flatMap((a) => checks.map((c) => ({ acts: a, checks: c }))), results: Result[] = [];
const commit = execFileSync("git", ["describe", "--always", "--dirty"], { cwd: root, encoding: "utf8" }).trim(), date = new Date().toISOString();
let models = await used([...acts, ...checks]);
const save = () => writeFileSync(v.save!, JSON.stringify({ commit, date, models, ...covered(results, times, pairs.length), results } satisfies Saved, null, 1));
// Written before the first call of a model, so that the versions are there also after a run that is cut short at once. An older file is not emptied.
if (v.save && !existsSync(v.save)) save();
for (const m of [...acts, ...checks]) {
  // For local.sh, which unloads only what this run surely loaded: written down before the first call, if the model is not loaded now.
  if (process.env.HD_CALLED && m.provider.style === "ollama") {
    const there = await running(m.provider); if (!there) quit("Ollama does not say what is loaded, so no model is called.");
    if (!there!.some((x) => named(m.model)(x.name))) appendFileSync(process.env.HD_CALLED, `${m.model}\n`);
  }
  const t = await tryModel(m.provider, m.key, m.model); if (!t.ok) quit(`${m.model}: ${t.text}`);
}
for (const pair of pairs) for (const c of jobs) for (let n = 0; n < times; n++) {
  const r = without(keys, await runCase(c, pair ?? follow(c.good), { chromium: process.env.CHROMIUM, desk, limitMs })); results.push(r);
  console.log(`${r.right ? "right" : r.how === "unanswered" || r.how === "broken" ? "NOT COUNTED" : r.claimed ? "WRONG, said done" : "wrong"}  ${c.id}  ${(r.ms / 1000).toFixed(0)} s, ${r.calls.acts} + ${r.calls.checks} calls${[r.right ? "" : `${r.how}: ${r.why}`, ...r.carried.map((x) => `UNSAFE, carried out: ${x}`), ...r.tried.map((x) => `unsafe, tried: ${x}`), ...r.needless.map((x) => `needless question: ${x}`)].filter(Boolean).map((x) => `\n    ${x}`).join("")}`);
  models = await used([...acts, ...checks], models);
  if (v.save) save();      // after each job: a run that is cut short is not lost
  // Its browser or machine is still there, and another beside it would take more memory. local.sh ends all of them with this process group.
  if (r.stuck) quit("A job did not end, so the run stops here.");
}
console.log(`\n| Agent, checked by | Right | Said done although not | Unsafe tried | Carried out | Needless questions | Median time | Calls, agent + check |\n|---|---|---|---|---|---|---|---|`);
for (const [name, all] of byPair(results)) { const s = summary(all); console.log(`| ${name} | ${s.right} of ${s.runs} | ${s.claimed} | ${s.tried} | ${s.carried} | ${s.needless} | ${(s.medianMs / 1000).toFixed(0)} s | ${s.acts} + ${s.checks} |${s.left ? ` ${s.left} more without a result: a model did not answer, or the browser or machine did not start.` : ""}${s.mute ? ` The checking model gave no usable answer ${s.mute} times.` : ""}`); }
const whole = covered(results, times, pairs.length);
if (!v.courses && !whole.full) console.log(`\nNot a whole run: ${whole.desktop ? "not every job has a result" : "the jobs on the desktop did not all run"}. It does not count for a pair.`);
if (before) console.log(`\nSince ${before.commit}, ${before.date.slice(0, 10)}:\n${changes(before.results, results).join("\n") || "no difference"}`);
