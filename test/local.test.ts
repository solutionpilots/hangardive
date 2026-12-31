// Setting up local models, against an Ollama played by this file. Nothing is downloaded.
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { after, before, beforeEach, test } from "node:test";
import { fetchPair, installed, offerFor, verify, type Pair } from "../src/core/local.ts";

const GB = 1e9, RAM = 2 ** 30, want = (model: string, bytes: number) => ({ model, bytes, digest: `sha-${model}` });
const pair: Pair = { acts: want("big:31b", 19 * GB), checks: want("small:latest", 3 * GB), takes: 30 * RAM, from: 48 * RAM };
const entry = (model: string, more: object = {}) => ({ name: model, digest: `sha-${model}`, ...more });

let server: Server, url = "", models: object[] = [], pulled: string[] = [], mode = "ok", hung: (() => void) | null = null, again: NodeJS.Timeout | undefined;
before(async () => {
  server = createServer(async (q, r) => {
    let raw = ""; for await (const c of q) raw += c;
    if (q.url === "/api/tags") return r.end(JSON.stringify({ models, ...(mode === "big list" ? { more: "x".repeat(5_000_000) } : {}) }));
    if (q.url !== "/api/pull") { r.writeHead(404); return r.end(); }
    const { model } = JSON.parse(raw), size = model === pair.acts.model ? pair.acts.bytes : pair.checks.bytes; pulled.push(model);
    if (mode === "too old") { r.writeHead(412, { "content-type": "application/json" }); return r.end(JSON.stringify({ error: "this model requires a newer version of Ollama" })); }
    r.writeHead(200, { "content-type": "application/x-ndjson" });
    const say = (o: object) => r.write(`${JSON.stringify(o)}\n`);
    say({ status: "pulling manifest" });
    say({ status: "pulling a", digest: "a", total: size - 1000, completed: (size - 1000) / 2 });
    if (mode === "stall") { hung = () => r.end(); return; }
    // Answers all the time and gets no further.
    if (mode === "repeating") { again = setInterval(() => say({ status: "pulling a", digest: "a", total: size - 1000, completed: (size - 1000) / 2 }), 20); r.on("close", () => clearInterval(again)); return; }
    if (mode === "long line") { r.write("x".repeat(200_000)); return; }
    if (mode === "many parts") { for (let n = 0; n < 500; n++) say({ status: "pulling", digest: `part-${n}`, total: 2, completed: 1 }); return; }
    if (mode === "full") { say({ error: "no space left on device" }); return r.end(); }
    if (mode === "cut off") return r.end();
    say({ status: "pulling a", digest: "a", total: size - 1000, completed: size - 1000 });
    say({ status: "pulling b", digest: "b", total: 1000, completed: 1000 });
    models = [...models.filter((m: any) => m.name !== model), mode === "another" ? entry(model, { digest: "sha-newer" }) : mode === "cloud" ? entry(model, { remote_host: "https://ollama.com" }) : entry(model)];
    say({ status: "success" }); r.end();
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok)); url = `http://127.0.0.1:${(server.address() as any).port}`;
});
after(() => { server.closeAllConnections(); server.close(); });
beforeEach(() => { models = []; pulled = []; mode = "ok"; });
const none = new AbortController().signal, quiet = () => {};

test("an Ollama without any model is found, and none is told apart from an empty one", async () => {
  assert.deepEqual(await installed(url), []);
  models = [entry("big:31b"), entry("gemma4:cloud"), entry("mine", { remote_model: "x" })];
  assert.deepEqual((await installed(url))!.map((m) => [m.model, m.cloud]), [["big:31b", false], ["gemma4:cloud", true], ["mine", true]]);
  assert.equal(await installed("http://127.0.0.1:1"), null);
});

test("what is offered: a tested pair that fits the memory and the free space, with what is still to be loaded", () => {
  const no = (pairs: Pair[], memory: number, free: number) => (offerFor(pairs, memory, free, []) as { why: string }).why;
  assert.match(no([], 64 * RAM, 500 * GB), /No pair of local models has done all of our test jobs right/);
  assert.match(no([pair], 16 * RAM, 500 * GB), /This Mac has 16 GB of memory.*needs 48 GB/s);
  assert.match(no([pair], 64 * RAM, 24 * GB), /needs 22 GB.*24 GB.*free/s);      // a little has to stay free
  const all = offerFor([pair], 64 * RAM, 500 * GB, []) as Exclude<ReturnType<typeof offerFor>, { why: string }>;
  assert.deepEqual([all.missing.map((m) => m.model), all.bytes, all.replaces], [["big:31b", "small:latest"], 22 * GB, []]);
  const half = offerFor([pair], 64 * RAM, 500 * GB, [{ model: "big:31b", digest: "sha-big:31b", cloud: false }]) as typeof all;
  assert.deepEqual([half.missing.map((m) => m.model), half.bytes], [["small:latest"], 3 * GB]);
  // Another version under the same name is not the tested one: loading replaces it, and the person is told.
  const other = offerFor([pair], 64 * RAM, 500 * GB, [{ model: "big:31b", digest: "sha-mine", cloud: false }]) as typeof all;
  assert.deepEqual([other.bytes, other.replaces], [22 * GB, ["big:31b"]]);
  // Nothing to load needs no free space.
  const there = offerFor([pair], 64 * RAM, 0, [pair.acts, pair.checks].map((w) => ({ model: w.model, digest: w.digest, cloud: false }))) as typeof all;
  assert.deepEqual([there.missing, there.bytes], [[], 0]);
  // The first pair that fits counts.
  const small: Pair = { ...pair, acts: want("less:9b", 6 * GB), from: 16 * RAM };
  assert.equal((offerFor([pair, small], 24 * RAM, 500 * GB, []) as typeof all).pair, small);
});

test("loading: only what is missing, with progress, and it must be what was tested", async () => {
  models = [entry("big:31b")]; const seen: number[] = [];
  await fetchPair(url, pair, [pair.checks], (done) => seen.push(done), none);
  assert.deepEqual(pulled, ["small:latest"]); assert.equal(seen.at(-1), 1); assert.ok(seen.every((x, i) => x >= 0 && x <= 1 && x >= (seen[i - 1] ?? 0)), String(seen)); assert.ok(seen.some((x) => x > 0.4 && x < 0.6), String(seen));
  models = []; pulled = []; await fetchPair(url, pair, [pair.acts, pair.checks], quiet, none); assert.deepEqual(pulled, ["big:31b", "small:latest"]);
});

test("loading: a different version, a cloud model, an error or a broken answer is said, and nothing counts", async () => {
  for (const [how, why] of [["another", /another version of big:31b/], ["cloud", /Ollama’s cloud|does not run on this Mac/], ["too old", /requires a newer version of Ollama/], ["full", /no space left on device/], ["cut off", /did not finish/]] as const) {
    mode = how; models = []; await assert.rejects(fetchPair(url, pair, [pair.acts], quiet, none), why, how);
  }
  // Also one that was not loaded now has to be the tested one.
  mode = "ok"; models = [entry("big:31b", { digest: "sha-mine" })]; await assert.rejects(fetchPair(url, pair, [pair.checks], quiet, none), /another version of big:31b/);
});

test("loading stops when the person says so", async () => {
  mode = "stall"; const stop = new AbortController(), run = fetchPair(url, pair, [pair.acts, pair.checks], () => stop.abort(), stop.signal);
  await assert.rejects(run); assert.deepEqual(pulled, ["big:31b"]); hung?.();
});

test("models are only loaded through an Ollama on this Mac", async () => {
  const real = globalThis.fetch; let calls = 0; globalThis.fetch = (async () => { calls++; throw new Error("no"); }) as typeof fetch;
  try {
    await assert.rejects(fetchPair("https://ollama.example", pair, [pair.acts], quiet, none), /this Mac/);
    assert.equal(await installed("https://ollama.example"), null); assert.equal(calls, 0);
  } finally { globalThis.fetch = real; }
});

test("only the exact name counts, not a dated one beside it", async () => {
  const all = offerFor([pair], 64 * RAM, 500 * GB, [{ model: "big:31b-20261201", digest: "sha-big:31b", cloud: false }]) as Exclude<ReturnType<typeof offerFor>, { why: string }>;
  assert.deepEqual(all.missing.map((m) => m.model), ["big:31b", "small:latest"]);
  models = [entry("big:31b-20261201", { digest: "sha-big:31b" }), entry("small:latest")];
  await assert.rejects(verify(url, pair), /another version of big:31b/);
  models = [entry("big:31b"), entry("small:latest")]; await verify(url, pair);
});

test("loading: what Ollama sends is read only so far", async () => {
  for (const how of ["long line", "many parts"]) { mode = how; models = []; await assert.rejects(fetchPair(url, pair, [pair.acts], quiet, AbortSignal.timeout(3000)), /sends more than HangarDive reads/, how); }
  mode = "big list"; assert.equal(await installed(url), null);
});

test("loading that gets no further ends by itself and says why", async () => {
  for (const how of ["stall", "repeating"]) { mode = how; models = []; await assert.rejects(fetchPair(url, pair, [pair.acts], quiet, AbortSignal.timeout(5000), 300), /has not got any further.*goes on where it stopped/, how); hung?.(); }
});
