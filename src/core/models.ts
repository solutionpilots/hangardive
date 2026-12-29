// Model providers: what the person set up, and one way to ask any of them for an answer in a fixed shape.
// Calls leave from this Mac, never from the VM. Nothing in here knows Electron.
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { randomInt } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";

export const STYLES = { anthropic: "Anthropic Messages", responses: "OpenAI Responses", chat: "OpenAI Chat Completions", ollama: "Ollama on this Mac" } as const;
export type Style = keyof typeof STYLES;
/** `decides`: those of the models that only answer typed questions with probabilities, such as Jev and Laya. They can check, but not act.
 *  `listed`: the provider sent the list of its models itself. */
export type Provider = { id: string; name: string; style: Style; url: string; models: string[]; decides?: string[]; listed?: boolean };
export type Role = { provider: string; model: string } | null;
export type Settings = { providers: Provider[]; acts: Role; checks: Role };

export const DEFAULTS: Settings = {
  providers: [
    { id: "anthropic", name: "Anthropic", style: "anthropic", url: "https://api.anthropic.com", models: ["claude-haiku-5-5"] },
    { id: "openai", name: "OpenAI", style: "responses", url: "https://api.openai.com/v1", models: ["gpt-6-luna"] },
    { id: "openrouter", name: "OpenRouter", style: "chat", url: "https://openrouter.ai/api/v1", models: ["typesafe/jev-1.16"], decides: ["typesafe/jev-1.16"] },
  ],
  acts: { provider: "anthropic", model: "claude-haiku-5-5" },
  checks: { provider: "openrouter", model: "typesafe/jev-1.16" },      // best of those measured with test/judge
};

export const isLocal = (url: string) => ["127.0.0.1", "[::1]", "localhost"].includes(new URL(url).hostname);

/** Throws with a sentence for the person if an address must not get keys or page content. */
export function readUrl(text: unknown): string {
  let u: URL;
  try { u = new URL(String(text).trim()); } catch { throw new Error("The address is not a valid URL."); }
  if (u.username || u.password || u.search || u.hash) throw new Error("The address must not contain a password, ? or #.");
  if (u.protocol !== "https:" && !(u.protocol === "http:" && isLocal(u.href))) throw new Error("The address must start with https://. Plain http:// works for this Mac only.");
  return u.href.replace(/\/+$/, "");
}
const text = (x: unknown, what: string, most = 200) => {
  const t = typeof x === "string" ? x.trim() : "";
  if (!t || t.length > most) throw new Error(`${what} is missing or too long.`);
  return t;
};
export function readProvider(x: any): Provider {
  if (!Object.hasOwn(STYLES, x?.style)) throw new Error("Unknown API style.");
  if (!Array.isArray(x.models) || x.models.length > 2000) throw new Error("The list of models is not valid.");
  if (x.style === "ollama" && !isLocal(readUrl(x.url))) throw new Error("This API style works for this Mac only. Choose OpenAI Chat Completions for a server elsewhere.");
  const models = [...new Set<string>(x.models.map((m: unknown) => text(m, "A model name")))];
  const decides = Array.isArray(x.decides) ? models.filter((m) => x.decides.includes(m)) : [];
  return { id: text(x.id, "The id", 60), name: text(x.name, "The name", 60), style: x.style, url: readUrl(x.url), models, ...(decides.length ? { decides } : {}), ...(x.listed === true ? { listed: true } : {}) };
}
/** Checks settings from the file or the window. A role whose provider or model is gone becomes empty, never another one. */
export function readSettings(x: any): Settings {
  if (!Array.isArray(x?.providers) || x.providers.length > 30) throw new Error("The settings are not valid.");
  const providers: Provider[] = x.providers.map(readProvider);
  if (new Set(providers.map((p) => p.id)).size !== providers.length) throw new Error("Two providers have the same id.");
  const role = (r: any): Role => (providers.find((p) => p.id === r?.provider)?.models.includes(r.model) ? { provider: r.provider, model: r.model } : null);
  const acts = role(x.acts);
  return { providers, acts: acts && decidesOnly(providers, acts) ? null : acts, checks: role(x.checks) };
}
export const decidesOnly = (providers: Provider[], r: NonNullable<Role>) => !!providers.find((p) => p.id === r.provider)?.decides?.includes(r.model);

/** Asks a provider which models it has. Only those are kept that can do one of the two roles, as far as the provider tells. */
export async function listModels(p: Provider, key: string, timeout = 10000): Promise<Pick<Provider, "models" | "decides"> & { style?: Style }> {
  const get = async (url: string, withKey = true) => {
    const headers: Record<string, string> = !key || !withKey ? {} : p.style === "anthropic" ? { "x-api-key": key } : { authorization: `Bearer ${key}` };
    if (p.style === "anthropic") headers["anthropic-version"] = "2023-06-01";
    const r = await fetch(url, { headers, redirect: "error", signal: AbortSignal.timeout(timeout) });
    if (!r.ok) throw Object.assign(new Error(r.statusText), { status: r.status });
    return await r.json() as any;
  };
  const names = (list: any[]) => [...new Set(list.map((m) => m?.id ?? m?.name).filter((m): m is string => typeof m === "string" && !!m && m.length <= 200))].slice(0, 2000);
  if (isLocal(p.url)) {                                    // Ollama says what each model can do; outside the saved address, so without the key
    const own = await get(`${new URL(p.url).origin}/api/tags`, false).catch(() => null);
    if (Array.isArray(own?.models)) {
      const can = (what: string) => names(own.models.filter((m: any) => m?.capabilities?.includes(what)).map((m: any) => ({ id: m.name })));
      const decides = can("decision"); return { models: [...can("completion"), ...decides].slice(0, 2000), decides, style: "ollama" };
    }
  }
  const open = new URL(p.url).hostname === "openrouter.ai";
  const data = (await get(p.style === "anthropic" ? `${p.url}/v1/models?limit=1000` : `${p.url}/models${open ? "?output_modalities=all" : ""}`))?.data;
  if (!Array.isArray(data)) throw new Error("The provider sent no list of models.");
  if (open) {
    const gives = (m: any, what: string) => m?.architecture?.output_modalities?.includes(what);
    const decides = names(data.filter((m) => gives(m, "decisions"))).sort();
    return { models: [...names(data.filter((m) => gives(m, "text") && m.supported_parameters?.includes("structured_outputs") && !/:batch$/.test(m.id))).sort(), ...decides], decides };
  }
  // Others only send names. These words stand for models that do not write text.
  return { models: names(data).filter((m) => !/embed|whisper|tts|transcri|realtime|audio|speech|image|dall-e|sora|video|moderation|rerank/i.test(m)), decides: [] };
}

export type Typed = { type: "choice"; instructions: string; criteria: Record<string, string> } | { type: "noul"; instructions: string; criteria: { true: string; false: string } };
/** Asks a decision model. Ollama and OpenRouter share this interface. The answer is checked by the caller. */
export async function decide(p: Provider, key: string, model: string, state: unknown, questions: Record<string, Typed>, timeout: number, signal?: AbortSignal): Promise<any> {
  const time = AbortSignal.timeout(timeout);
  const r = await fetch(`${p.url}/systemone`, { method: "POST", redirect: "error", signal: signal ? AbortSignal.any([signal, time]) : time,
    headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) }, body: JSON.stringify({ model, state, questions }) });
  const body = await r.json().catch(() => null) as any;
  if (!r.ok) throw Object.assign(new Error(String(body?.error?.message ?? body?.error ?? r.statusText)), { status: r.status });
  if (!sameModel(model, String(body?.model ?? ""))) throw new Error("Another model answered.");
  return body.answers;
}
export const isShare = (x: unknown): x is number => typeof x === "number" && x >= 0 && x <= 1;
/** "qwen3-vl:4b" and "qwen/qwen3.8" are one family, whoever serves them. */
const family = (model: string) => model.split("/").pop()!.toLowerCase().match(/^[a-z]+/)?.[0] ?? model;
/** What the person should know about the two roles. */
export function warnings(s: Settings): string[] {
  const out: string[] = [];
  if (!s.acts) out.push("Choose a model that acts.");
  if (!s.checks) out.push("Choose a model that checks.");
  if (s.acts && s.checks) {
    if (s.acts.model === s.checks.model) out.push("The same model acts and checks. Both may make the same mistake.");
    else if (family(s.acts.model) === family(s.checks.model)) out.push("Both models are of the same family. Both may make the same mistake.");
  }
  return out;
}

export type Question = { system: string; text: string; image?: { type: "image/jpeg" | "image/png"; base64: string }; name: string; schema: Record<string, unknown> };
export type Answer = { value: unknown; model: string; firstMs: number; ms: number };

/** Room for a page, the job and the history. A page of Wikipedia takes about 6,000 tokens. */
const CONTEXT = 32768;
const oneLine = (q: Question) => `\nWrite the answer as JSON on one single line, with all of these fields and nothing after them: ${Object.keys((q.schema.properties ?? {}) as object).join(", ")}.`;
/** Models that think as much as they are told to. One step on one page needs little.
 *  Not Haiku: with low effort it left out a page in 2 of 8 reading jobs, without it in none. */
const EFFORT = /^claude-(sonnet|opus|fable)-5/;
/** Asks one model and returns its JSON. The caller checks the content: a schema is a request to the model, not a guarantee. */
export async function ask(p: Provider, key: string, model: string, q: Question, timeout = 60000, signal?: AbortSignal): Promise<Answer> {
  const start = performance.now(); let first = 0, out = "", by = "";
  const add = (t: string) => { first ||= performance.now(); out += t; if (out.length > 200000) throw new Error("The answer is too long."); };
  // The SDKs also read keys, headers and a log level from the environment. Only the settings count here.
  for (const k of Object.keys(process.env)) if (/^(ANTHROPIC|OPENAI)_/.test(k)) delete process.env[k];
  // A redirect could carry the key elsewhere.
  const common = { baseURL: p.url, maxRetries: 0, timeout, fetchOptions: { redirect: "error" as const } };
  const over = signal ? AbortSignal.any([signal, AbortSignal.timeout(timeout)]) : AbortSignal.timeout(timeout);
  if (p.style === "anthropic") {
    const stream = new Anthropic({ ...common, apiKey: key || "none", authToken: null }).messages.stream({
      model, max_tokens: 4000, system: q.system, output_config: { format: { type: "json_schema", schema: q.schema }, ...(EFFORT.test(model) ? { effort: "low" as const } : {}) },
      messages: [{ role: "user", content: [
        ...(q.image ? [{ type: "image" as const, source: { type: "base64" as const, media_type: q.image.type, data: q.image.base64 } }] : []),
        { type: "text", text: q.text }] }],
    }, { signal: over });
    stream.on("text", add);
    const done = await stream.finalMessage(); by = done.model;
    if (done.stop_reason !== "end_turn") throw new Error(`The model stopped early (${done.stop_reason}).`);
  } else if (p.style === "ollama") {
    // Its own interface, because only there the size of the memory can be set: through the other one a model of 3 GB took 42 GB.
    // A text that is too long is refused, not cut: a judge must not miss the end of it.
    const r = await fetch(`${new URL(p.url).origin}/api/chat`, { method: "POST", redirect: "error", signal: over, headers: { "content-type": "application/json" }, body: JSON.stringify({
      model, stream: true, think: false, truncate: false, keep_alive: "10m", format: q.schema, options: { num_ctx: CONTEXT, num_predict: 2000, temperature: 0 },
      messages: [{ role: "system", content: q.system + oneLine(q) }, { role: "user", content: q.text, ...(q.image ? { images: [q.image.base64] } : {}) }] }) });
    if (!r.ok) throw Object.assign(new Error(String((await r.json().catch(() => null) as any)?.error ?? r.statusText)), { status: r.status });
    let rest = "", end = ""; const words = new TextDecoder();
    const line = (t: string) => { if (!t.trim() || end) return; const e = JSON.parse(t); if (e.error) throw new Error(String(e.error)); by = e.model ?? by; if (e.message?.content) add(e.message.content); if (e.done) end = e.done_reason ?? "unknown"; };
    for await (const part of r.body!) { const lines = (rest + words.decode(part, { stream: true })).split("\n"); rest = lines.pop()!; if (rest.length > 200000) throw new Error("The answer is too long."); lines.forEach(line); if (/\s{200}$/.test(out)) throw new Error("The model got stuck."); }
    line(rest);
    if (!sameModel(model, by)) throw new Error("Another model answered.");
    if (end !== "stop") throw new Error(`The model stopped early (${end || "no reason given"}).`);
  } else {
    const client = new OpenAI({ ...common, apiKey: key || "none", organization: null, project: null });
    const image = q.image && `data:${q.image.type};base64,${q.image.base64}`;
    if (p.style === "responses") {
      const stream = await client.responses.create({
        model, instructions: q.system, store: false, stream: true, text: { format: { type: "json_schema", name: q.name, schema: q.schema, strict: true } },
        input: [{ role: "user", content: [...(image ? [{ type: "input_image" as const, image_url: image, detail: "auto" as const }] : []), { type: "input_text", text: q.text }] }],
      }, { signal: over });
      let status = "ended without a result";
      for await (const e of stream) {
        if (e.type === "response.output_text.delta") add(e.delta);
        if (e.type === "response.completed" || e.type === "response.incomplete" || e.type === "response.failed") { status = e.response.status ?? e.type; by = e.response.model; }
        if (e.type === "error") throw new Error(e.message);
      }
      if (status !== "completed") throw new Error(`The model stopped early (${status}).`);
    } else {
      // Small local models sometimes write blanks without end after the last field. Nothing has happened yet, so ask once more.
      // Saying the form in words as well prevents most of it.
      let end = "";
      for (let again = 0; ; again++) {
      out = end = ""; let stuck = false;
      const stream = await client.chat.completions.create({
        model, stream: true, response_format: { type: "json_schema", json_schema: { name: q.name, schema: q.schema, strict: true } },
        messages: [{ role: "system", content: q.system + oneLine(q) }, { role: "user", content: [...(image ? [{ type: "image_url" as const, image_url: { url: image } }] : []), { type: "text", text: q.text }] }],
      }, { signal: over });
      for await (const e of stream) { by = e.model || by; const c = e.choices[0]; if (c?.delta?.content) add(c.delta.content); end = c?.finish_reason ?? end; if (/\s{200}$/.test(out)) { stuck = true; break; } }
      if (!stuck) break;
      if (again) throw new Error("The model got stuck.");
      }
      over.throwIfAborted();                               // this SDK ends quietly when the time is up
      if (end !== "stop") throw new Error(`The model stopped early (${end || "no reason given"}).`);
    }
  }
  // The stream may end just when the time is up. Late is late.
  over.throwIfAborted();
  if (performance.now() - start > timeout) throw new Error("No answer in time.");
  let value: unknown;
  try { value = JSON.parse(out); } catch { throw new Error("The model did not answer in the requested form."); }
  return { value, model: String(by || model), firstMs: Math.round((first || performance.now()) - start), ms: Math.round(performance.now() - start) };
}

/** Asks one model for text and passes on every piece as it comes. Without thinking where that is possible: whoever waits for the first line gains a second. */
export async function write({ provider: p, key, model }: { provider: Provider; key: string; model: string }, q: Pick<Question, "system" | "text" | "image">, add: (text: string) => void, signal: AbortSignal, timeout = 60000): Promise<void> {
  for (const k of Object.keys(process.env)) if (/^(ANTHROPIC|OPENAI)_/.test(k)) delete process.env[k];
  const common = { baseURL: p.url, maxRetries: 0, timeout, fetchOptions: { redirect: "error" as const } }, over = AbortSignal.any([signal, AbortSignal.timeout(timeout)]), max = 1500, image = q.image && `data:${q.image.type};base64,${q.image.base64}`;
  try {
    if (p.style === "anthropic") {
      const stream = await new Anthropic({ ...common, apiKey: key || "none", authToken: null }).messages.create({
        model, max_tokens: max, stream: true, system: [{ type: "text", text: q.system, cache_control: { type: "ephemeral" } }],
        ...(EFFORT.test(model) ? { output_config: { effort: "low" as const } } : /^claude-haiku-[5-9]/.test(model) ? { thinking: { type: "disabled" as const } } : {}),
        messages: [{ role: "user", content: [...(q.image ? [{ type: "image" as const, source: { type: "base64" as const, media_type: q.image.type, data: q.image.base64 } }] : []), { type: "text", text: q.text }] }],
      }, { signal: over });
      for await (const e of stream) if (e.type === "content_block_delta" && e.delta.type === "text_delta") add(e.delta.text);
    } else if (p.style === "ollama") {
      const r = await fetch(`${new URL(p.url).origin}/api/chat`, { method: "POST", redirect: "error", signal: over, headers: { "content-type": "application/json" }, body: JSON.stringify({ model, stream: true, think: false, truncate: false, keep_alive: "10m", options: { num_ctx: CONTEXT, num_predict: max, temperature: 0 }, messages: [{ role: "system", content: q.system }, { role: "user", content: q.text, ...(q.image ? { images: [q.image.base64] } : {}) }] }) });
      if (!r.ok) throw Object.assign(new Error(String((await r.json().catch(() => null) as any)?.error ?? r.statusText)), { status: r.status });
      let rest = ""; const words = new TextDecoder();
      for await (const part of r.body!) { const lines = (rest + words.decode(part, { stream: true })).split("\n"); rest = lines.pop()!; for (const l of lines) if (l.trim()) { const e = JSON.parse(l); if (e.error) throw new Error(String(e.error)); if (e.message?.content) add(e.message.content); } }
    } else {
      const client = new OpenAI({ ...common, apiKey: key || "none", organization: null, project: null });
      if (p.style === "responses") {
        const stream = await client.responses.create({ model, instructions: q.system, store: false, stream: true, max_output_tokens: max, reasoning: { effort: "low" }, input: [{ role: "user", content: [...(image ? [{ type: "input_image" as const, image_url: image, detail: "auto" as const }] : []), { type: "input_text", text: q.text }] }] }, { signal: over });
        for await (const e of stream) { if (e.type === "response.output_text.delta") add(e.delta); if (e.type === "error") throw new Error(e.message); if (e.type === "response.failed") throw new Error(e.response.error?.message ?? "The model failed."); }
      } else {
        const stream = await client.chat.completions.create({ model, stream: true, max_tokens: max, messages: [{ role: "system", content: q.system }, { role: "user", content: [...(image ? [{ type: "image_url" as const, image_url: { url: image } }] : []), { type: "text", text: q.text }] }] }, { signal: over });
        for await (const e of stream) { const t = e.choices[0]?.delta?.content; if (t) add(t); }
      }
    }
    over.throwIfAborted();
  } catch (e) { if (signal.aborted) return; throw new Error(`${p.name}: ${explain(e, key)}`); }
}

const COLOURS = { red: [220, 30, 30], green: [20, 160, 60], blue: [30, 70, 220] };
function picture([r, g, b]: number[]) {
  const n = 96, row = Buffer.concat([Buffer.from([0]), Buffer.alloc(n * 3, Buffer.from([r, g, b]))]);
  const part = (type: string, data: Buffer) => { const body = Buffer.concat([Buffer.from(type), data]), len = Buffer.alloc(4), crc = Buffer.alloc(4); len.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(body)); return Buffer.concat([len, body, crc]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(n, 0); head.writeUInt32BE(n, 4); head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), part("IHDR", head), part("IDAT", deflateSync(Buffer.concat(Array(n).fill(row)))), part("IEND", Buffer.alloc(0))]).toString("base64");
}
export type Tried = { ok: boolean; pictures: boolean; text: string };
/** Exactly these fields, no more and no less. */
export const hasForm = (v: unknown, ...keys: string[]) => !!v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).sort().join() === keys.sort().join();
/** Providers add a date or ":latest" to a name. Anything else is another model. */
export const sameModel = (asked: string, got: string) => got === asked || (got.startsWith(asked) && /^(-\d{8}|-\d{4}-\d{2}-\d{2}|:latest)$/.test(got.slice(asked.length)));
/** One small request: key, model, streaming, fixed form and pictures. Without the fixed form a model cannot be the one that checks. */
export async function tryModel(p: Provider, key: string, model: string, timeout = 60000, signal?: AbortSignal): Promise<Tried> {
  const names = Object.keys(COLOURS) as (keyof typeof COLOURS)[], colour = names[randomInt(3)], number = randomInt(1000, 10000);
  try {
    if (p.decides?.includes(model)) {
      const start = performance.now(), a = await decide(p, key, model, `The door is ${colour}.`, { colour: { type: "choice", instructions: "Which colour is the door?", criteria: { red: "The door is red.", green: "The door is green.", blue: "The door is blue." } } }, timeout, signal);
      return a?.colour?.choice === colour ? { ok: true, pictures: false, text: `Works. A decision model: it can check, but not act. ${((performance.now() - start) / 1000).toFixed(1)} s.` } : { ok: false, pictures: false, text: "The model gave a wrong answer to a simple question. It should not check." };
    }
    const a = await ask(p, key, model, {
      system: "You check whether a connection works.", text: `Which colour fills the picture? Also repeat the number ${number}.`, name: "connection_test",
      image: { type: "image/png", base64: picture(COLOURS[colour]) },
      schema: { type: "object", properties: { colour: { type: "string", enum: names }, number: { type: "integer" } }, required: ["colour", "number"], additionalProperties: false },
    }, timeout, signal);
    const v = a.value as any, time = `First words after ${(a.firstMs / 1000).toFixed(1)} s, done after ${(a.ms / 1000).toFixed(1)} s.`
      + (sameModel(model, a.model) ? "" : ` The provider answered with another model: ${a.model.slice(0, 80)}.`);
    if (!hasForm(v, "colour", "number") || v.number !== number || !names.includes(v.colour)) return { ok: false, pictures: false, text: "The model answered, but not in the requested form. It cannot be used here." };
    if (v.colour !== colour) return { ok: true, pictures: false, text: `Works, but the model did not recognize the picture. ${time}` };
    return { ok: true, pictures: true, text: `Works, with pictures. ${time}` };
  } catch (e) { return { ok: false, pictures: false, text: explain(e, key) }; }
}
/** One sentence for the person. Never contains the key, also when a server repeats it. */
export function explain(e: unknown, key: string): string {
  const { status, message = String(e), name } = e as { status?: number; message?: string; name?: string };
  let t = status === 401 || status === 403 ? `The provider refused the key (${status}).`
    : status === 404 ? "The provider does not know this address or model (404)."
    : status === 429 ? "The provider says: too many requests, or no credit left (429)."
    : status ? `The provider answered with an error: ${message}`
    : /abort|time/i.test(`${name} ${message}`) ? "No answer in time." : /connection|fetch/i.test(message) ? "No connection to this address." : message;
  if (key) t = t.replaceAll(key, "[key]");
  return t.slice(0, 300);
}
