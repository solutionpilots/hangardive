// Local models with Ollama: which pair the app may suggest, and how it gets it. Speaks to an Ollama on this Mac only. Nothing in here knows Electron.
import { isLocal, sameModel } from "./models.ts";

/** A model exactly as it was tested: `digest` is what Ollama's list says of it, `bytes` the size of the download. */
export type Want = { model: string; digest: string; bytes: number };
/** `takes`: the memory the two models and a machine took while a job ran. `from`: the least memory a Mac needs for this pair. */
export type Pair = { acts: Want; checks: Want; takes: number; from: number };
/** Only pairs that did every job right in test/jobs, see docs/development/testing.md. The best comes first. */
export const PAIRS: Pair[] = [];

/** `cloud`: Ollama only passes it on. */
export type Found = { model: string; digest: string; cloud: boolean };
const origin = (url: string) => { if (!isLocal(url)) throw new Error("Models are only loaded through an Ollama on this Mac."); return new URL(url).origin; };
/** What Ollama has. An empty list: it runs and has no models yet. Null: nothing that answers like Ollama. */
export async function installed(url: string, timeout = 1500): Promise<Found[] | null> {
  try {
    const r = await fetch(`${origin(url)}/api/tags`, { redirect: "error", signal: AbortSignal.timeout(timeout) }), list = r.ok ? (await r.json() as any)?.models : null;
    if (!Array.isArray(list)) return null;
    return list.filter((m) => typeof m?.name === "string").map((m) => ({ model: m.name, digest: String(m.digest ?? ""), cloud: !!(m.remote_host || m.remote_model) || /[:-]cloud$/i.test(m.name) }));
  } catch { return null; }
}
const named = (found: Found[], w: Want) => found.find((f) => sameModel(w.model, f.model));
const has = (found: Found[], w: Want) => { const f = named(found, w); return !!f && !f.cloud && f.digest === w.digest; };

/** Ollama needs a bit more than the download while it puts it together, and a Mac should not be filled to the last byte. */
const SPARE = 5e9;
export const size = (bytes: number) => `${Math.ceil(bytes / 1e9)} GB`;
/** Memory is counted in the sizes Macs are sold in. */
const memoryOf = (bytes: number) => `${Math.round(bytes / 2 ** 30)} GB`;
export type Offer = { why: string } | { pair: Pair; missing: Want[]; bytes: number; replaces: string[] };
/** The first tested pair that fits this Mac, and what has to be loaded for it. */
export function offerFor(pairs: Pair[], memory: number, free: number, found: Found[]): Offer {
  if (!pairs.length) return { why: "No pair of local models has done all of our test jobs right yet, so HangarDive suggests none." };
  const pair = pairs.find((p) => memory >= p.from);
  if (!pair) return { why: `No local model that is good enough runs on this Mac. This Mac has ${memoryOf(memory)} of memory, the smallest pair we tested needs ${memoryOf(Math.min(...pairs.map((p) => p.from)))}.` };
  const missing = [pair.acts, pair.checks].filter((w) => !has(found, w)), bytes = missing.reduce((n, w) => n + w.bytes, 0);
  if (bytes && free < bytes + SPARE) return { why: `The download needs ${size(bytes)} and this Mac should keep some room, but only ${size(free)} are free. Free some space and try again.` };
  return { pair, missing, bytes, replaces: missing.filter((w) => named(found, w)).map((w) => w.model) };
}

/** Lets Ollama load one model. `add` hears of the bytes that are there, per part of the model. */
async function pull(url: string, model: string, add: (bytes: number) => void, signal: AbortSignal): Promise<void> {
  const r = await fetch(`${origin(url)}/api/pull`, { method: "POST", redirect: "error", signal, headers: { "content-type": "application/json" }, body: JSON.stringify({ model, stream: true }) });
  if (!r.ok) throw new Error(`Ollama: ${String((await r.json().catch(() => null) as any)?.error ?? r.statusText).slice(0, 300)}`);
  const parts = new Map<string, number>(), words = new TextDecoder(); let rest = "", done = false;
  const line = (t: string) => {
    if (!t.trim()) return;
    const e = JSON.parse(t); if (e.error) throw new Error(`Ollama: ${String(e.error).slice(0, 300)}`);
    if (typeof e.digest === "string" && e.completed > 0) { parts.set(e.digest, e.completed); add([...parts.values()].reduce((a, b) => a + b, 0)); }
    done ||= e.status === "success";
  };
  for await (const part of r.body!) { const lines = (rest + words.decode(part, { stream: true })).split("\n"); rest = lines.pop()!; lines.forEach(line); }
  line(rest);
  if (!done) throw new Error("The download did not finish. Try again, Ollama goes on where it stopped.");
}
/** Loads what is missing, one model after the other, and then looks whether both are exactly the tested ones. `tell`: how much of the download is there, 0 to 1. */
export async function fetchPair(url: string, pair: Pair, missing: Want[], tell: (done: number) => void, signal: AbortSignal): Promise<void> {
  const all = missing.reduce((n, w) => n + w.bytes, 0); let before = 0, told = 0;
  for (const w of missing) {
    await pull(url, w.model, (bytes) => { const x = Math.min(1, (before + Math.min(bytes, w.bytes)) / all); if (x > told) tell(told = x); }, signal);
    before += w.bytes; if (before / all > told) tell(told = before / all);
  }
  signal.throwIfAborted();
  const found = await installed(url, 10000); if (!found) throw new Error("Ollama does not answer any more.");
  for (const w of [pair.acts, pair.checks]) {
    if (named(found, w)?.cloud) throw new Error(`${w.model} does not run on this Mac, but in Ollama’s cloud, so HangarDive does not set it.`);
    if (!has(found, w)) throw new Error(`Ollama now has another version of ${w.model} than the one we tested, so HangarDive does not set it. A newer HangarDive may know it, or choose your models yourself.`);
  }
}
