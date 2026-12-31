// Model providers: what the person set up, and one way to ask any of them for an answer in a fixed shape.
// Calls leave from this Mac, never from the VM. Nothing in here knows Electron.
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { randomInt } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { crc32, deflateSync } from "node:zlib";

export const STYLES = { anthropic: "Anthropic Messages", responses: "OpenAI Responses", chat: "OpenAI Chat Completions", systemone: "System One (decision models)", ollama: "Ollama on this Mac" } as const;
export type Style = keyof typeof STYLES;
/** `decides`: those of the models that only answer typed questions with probabilities, such as Jev and Laya. They can check, but not act. With the style "systemone" that is all of them.
 *  `cloud`: those that Ollama on this Mac only passes on, and to which server, see `passedTo`.
 *  `listed`: the provider sent the list of its models itself. */
export type Provider = { id: string; name: string; style: Style; url: string; models: string[]; decides?: string[]; cloud?: Record<string, string>; listed?: boolean; prices?: Record<string, [number, number] | [number, number, number, number]> };
/** What one request took: tokens in and out, and the cost in USD if the provider says it. `read` and `write`: the part of the input that came from or went into a cache, as Anthropic counts it. `guessed`: it did not say how many, so they are estimated from the text. */
export type Usage = { input: number; output: number; cost?: number; guessed?: boolean; read?: number; write?: number };
/** Called right before every request goes out, and throws if the job may make none. What it returns hears once what that request took. */
export type Spend = () => ((u: Usage) => void) | void;
/** About four characters are a token, and a picture of a screen about so many. Only for what the provider does not say. */
const PICTURE_TOKENS = 1600, tokens = (chars: number) => Math.ceil(chars / 4);
/** Answers with which a provider turns a request down before any model sees it. */
const TURNED_DOWN = [400, 401, 402, 403, 404, 405, 413, 415, 422, 429];
const unreached = (e: any): boolean => !!e && (/^(ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|UND_ERR_CONNECT_TIMEOUT)$/.test(e.code) || unreached(e.cause));
/** Counts the requests of one question, one after the other, and collects what each says about itself. */
function meter(spend: Spend | undefined, text: number, picture: boolean) {
  let report = spend?.(), input: number | undefined, output: number | undefined, cost: number | undefined, read = 0, write = 0, got = 0, refused = false, broke = false;
  const n = (x: unknown) => (typeof x === "number" && x >= 0 && Number.isFinite(x) ? x : undefined);
  const m = {
    add(t: string) { got += t.length; },
    /** The part of an answer that says what it took, in any of the styles. */
    read(u: any) {
      if (!u) return;
      const i = n(u.input_tokens ?? u.prompt_tokens ?? u.prompt_eval_count);
      if (i !== undefined) { write = n(u.cache_creation_input_tokens) ?? 0; read = n(u.cache_read_input_tokens) ?? 0; input = i + write + read; }
      output = n(u.output_tokens ?? u.completion_tokens ?? u.eval_count) ?? output;
      const fee = n(u.cost); if (fee !== undefined) cost = fee + (u.is_byok ? n(u.cost_details?.upstream_inference_cost) ?? 0 : 0);
    },
    /** A request costs nothing only if it surely never reached the model: the provider turned it down, or there was no connection. Any other end without an answer may have cost all the same. */
    failed(e: unknown) { broke = true; refused = !got && (TURNED_DOWN.includes(statusOf(e)) || unreached(e)); },
    done() {
      if (!report) return;
      // Zero in and out for a request that reached the model is no count, and what a broken stream said of its answer may be a first count only.
      const into = input || undefined, out = (broke ? (output ?? 0) < tokens(got) : !into && !output && got > 0) ? undefined : output, guess = into === undefined || out === undefined;
      if (broke && !cost) cost = undefined;
      report(refused && !input ? { input: 0, output: 0 } : { input: into ?? tokens(text) + (picture ? PICTURE_TOKENS : 0), output: out ?? tokens(got), ...(read ? { read } : {}), ...(write ? { write } : {}), ...(cost === undefined ? {} : { cost }), ...(guess ? { guessed: true } : {}) });
      report = undefined;
    },
    /** Before a second request inside the same question. */
    again() { m.done(); input = output = cost = undefined; read = write = got = 0; refused = broke = false; report = spend?.(); },
  };
  return m;
}
/** A server that does not know the question about usage in a stream says so. Then it is asked without it: a second request. */
const plain = new Set<string>();
function withUsage<T>(url: string, send: (more: { stream_options?: { include_usage: true } }) => Promise<T>, used: { failed: (e: unknown) => void; again: () => void }): Promise<T> {
  if (plain.has(url)) return send({});
  return send({ stream_options: { include_usage: true } }).catch((e) => {
    if (![400, 422].includes(e?.status) || !/stream_options|include_usage/.test(String(e?.message))) throw e;
    plain.add(url); used.failed(e); used.again(); return send({});
  });
}
export type Role = { provider: string; model: string } | null;
export type Settings = { providers: Provider[]; acts: Role; checks: Role };

export const DEFAULTS: Settings = {
  providers: [
    { id: "anthropic", name: "Anthropic", style: "anthropic", url: "https://api.anthropic.com", models: ["claude-haiku-5-5"] },
    { id: "openai", name: "OpenAI", style: "responses", url: "https://api.openai.com/v1", models: ["gpt-6-luna"] },
    { id: "openrouter", name: "OpenRouter", style: "chat", url: "https://openrouter.ai/api/v1", models: ["typesafe/jev-1.16"], decides: ["typesafe/jev-1.16"] },
  ],
  acts: null, checks: null,      // see `suggest`
};

/** The address is on this Mac. What answers there may still pass everything on: this never says that a model runs here. */
export const isLocal = (url: string) => ["127.0.0.1", "[::1]", "localhost"].includes(new URL(url).hostname);
/** How Ollama itself tells the names of its cloud models: "gemma4:cloud", "gpt-oss:120b-cloud". */
const CLOUD = /:([^:/]*-)?cloud$/i, MAKER = "ollama.com";
/** The server that Ollama on this Mac hands this model's requests to. It says so in its list, or the name does. "": none that the app knows of. */
export const passedTo = (p: Provider, model: string) => (!isLocal(p.url) ? "" : p.cloud && Object.hasOwn(p.cloud, model) ? p.cloud[model] : p.style === "ollama" && CLOUD.test(model) ? MAKER : "");
type At = { provider: Provider; model: string };
/** A provider itself, by its host. What it means by its amounts is known only then. */
const hosted = (url: string, host: RegExp) => { try { const u = new URL(url); return u.protocol === "https:" && host.test(u.hostname); } catch { return false; } };
/** The only provider known to say its amounts in US dollars. */
const openRouter = (url: string) => hosted(url, /(^|\.)openrouter\.ai$/);
/** It says with every answer what it cost. */
export const sendsCost = (p: Provider) => openRouter(p.url);
/** USD per million tokens, in and out, also from and into a cache where the list says: what the person entered, else the list of a provider whose unit is known. Null: unknown.
 *  Anthropic itself takes a tenth of the input price for a read from its cache and a quarter more for a write. Some of its newer models read for less.
 *  An address on this Mac is not free by itself: what answers there may pass the calls on. */
export function priceOf(p: Provider, model: string, own?: [number, number]): { input: number; output: number; read?: number; write?: number } | null {
  const at = own ?? (openRouter(p.url) && p.prices && Object.hasOwn(p.prices, model) ? p.prices[model] : null);
  return at ? { input: at[0], output: at[1], ...(at.length === 4 ? { read: at[2], write: at[3] } : hosted(p.url, /^api\.anthropic\.com$/) ? { read: at[0] / 10, write: at[0] * 1.25 } : {}) } : null;
}
/** Who a model belongs to, for the person. */
export const reaches = ({ provider: p, model }: At) => { const to = passedTo(p, model); return !to ? p.name : to === MAKER ? "Ollama’s cloud" : `${to} through Ollama`; };
/** Who will receive what the agent sees, as far as the app can know. */
export function sees(acts: At, checks: At): string {
  const both = [acts, checks], far = both.filter((m) => passedTo(m.provider, m.model) || !isLocal(m.provider.url)), blind = "HangarDive cannot see whether it passes anything on.";
  if (!far.length) return `Both models are reached at an address on this Mac. ${blind}`;
  const names = new Set(far.map((m) => (passedTo(m.provider, m.model) ? reaches(m) : `${reaches(m)} (${new URL(m.provider.url).host})`)));
  return `What the agent sees goes to ${[...names].join(" and ")}.${far.length < 2 ? ` The other model is reached at an address on this Mac. ${blind}` : ""}`;
}
/** Would this model bring in a receiver that the running ones do not have? Ollama's cloud is another one than Ollama here, at the same address. */
export const isNew = (m: At, running: At[]) => { const to = passedTo(m.provider, m.model); return !running.some((o) => o.provider.url === m.provider.url && (!to || passedTo(o.provider, o.model) === to)); };

/** A key belongs to one server: another path there may be the same account, another host never is. */
export const sameServer = (a: string, b: string) => { try { return new URL(a).origin === new URL(b).origin; } catch { return false; } };
/** What each style adds to the address by itself. People copy it along from the documentation. */
const ENDS: Record<Style, RegExp> = { anthropic: /(\/v1)?(\/(messages|models))?$/, responses: /\/(responses|models)$/, chat: /\/(chat\/completions|models)$/, systemone: /\/(systemone|models)$/, ollama: /$/ };
/** Some gateways list thousands of models. */
const MOST = 10000;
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
  if (!Array.isArray(x.models) || x.models.length > MOST) throw new Error("The list of models is not valid.");
  if (x.style === "ollama" && !isLocal(readUrl(x.url))) throw new Error("This API style works for this Mac only. Choose OpenAI Chat Completions for a server elsewhere.");
  const models = [...new Set<string>(x.models.map((m: unknown) => text(m, "A model name")))];
  const decides = x.style === "systemone" ? models : Array.isArray(x.decides) ? models.filter((m) => x.decides.includes(m)) : [];
  const cloud = Object.entries(x.cloud && typeof x.cloud === "object" ? x.cloud : {}).filter(([m, to]) => models.includes(m) && typeof to === "string" && /^[\w.:[\]-]{1,253}$/.test(to));
  const listed = new Set(models), amount = (n: unknown) => typeof n === "number" && n >= 0 && n < 1e9;
  const prices = Object.entries(x.prices && typeof x.prices === "object" ? x.prices : {}).filter(([m, v]) => listed.has(m) && Array.isArray(v) && (v.length === 2 || v.length === 4) && v.every(amount));
  return { id: text(x.id, "The id", 60), name: text(x.name, "The name", 60), style: x.style, url: readUrl(x.url), models, ...(prices.length ? { prices: Object.fromEntries(prices) as Provider["prices"] } : {}), ...(decides.length ? { decides } : {}), ...(cloud.length ? { cloud: Object.fromEntries(cloud) as Record<string, string> } : {}), ...(x.listed === true ? { listed: true } : {}) };
}
/** The same for what a person typed or pasted, where the address may have an ending too many. */
export function readTyped(x: any): Provider { const p = readProvider(x); return { ...p, url: readUrl(p.url.replace(ENDS[p.style], "")) }; }
/** A list with these names in it, never longer than allowed. */
export const withNames = (models: string[], names: string[]) => { const first = new Set(models.slice(0, MOST - names.length)); if (models.length + names.length <= MOST) return [...new Set([...models, ...names])]; return [...first, ...names.filter((m) => !first.has(m))]; };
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

/** The pair that did best in our tests (test/judge), under whatever name a provider or gateway has it. */
const HAIKU = /(^|[/.])claude-haiku-5[-.]5(-\d{8})?$/i, JEV = /(^|\/)jev-(\d+)\.(\d+)$/i;
/** Fills in a role that nobody has chosen, only with a model that can be used right now. A choice stays, unless its provider cannot be used any more. Without a match the person chooses. */
export function suggest(s: Settings, usable: (p: Provider) => boolean, fill = true): Settings {
  const can = s.providers.filter((p) => usable(p)), keep = (r: Role) => (can.some((p) => p.id === r?.provider) ? r : null), of = (list: (p: Provider) => string[]) => can.flatMap((p) => list(p).map((model) => ({ provider: p.id, model })));
  const version = (m: string) => { const [, , a, b] = JEV.exec(m)!; return Number(a) * 1000 + Number(b); };
  const haiku = () => of((p) => p.models.filter((m) => HAIKU.test(m) && !p.decides?.includes(m)))[0] ?? null, jev = () => of((p) => (p.decides ?? []).filter((m) => JEV.test(m))).sort((a, b) => version(b.model) - version(a.model))[0] ?? of((p) => (p.decides ?? []).filter((m) => /(^|\/)jev-latest$/i.test(m)))[0] ?? null;
  return { ...s, acts: keep(s.acts) ?? (fill ? haiku() : null), checks: keep(s.checks) ?? (fill ? jev() : null) };
}
/** Asks a provider which models it has. Only those are kept that can do one of the two roles, as far as the provider tells. */
export async function listModels(p: Provider, key: string, timeout = 10000): Promise<Pick<Provider, "models" | "decides" | "cloud" | "prices"> & { style?: Style }> {
  const get = async (url: string, withKey = true) => {
    const headers: Record<string, string> = !key || !withKey ? {} : p.style === "anthropic" ? { "x-api-key": key } : { authorization: `Bearer ${key}` };
    if (p.style === "anthropic") headers["anthropic-version"] = "2023-06-01";
    const r = await fetch(url, { headers, redirect: "error", signal: AbortSignal.timeout(timeout) });
    if (!r.ok) throw Object.assign(new Error(r.statusText), { status: r.status });
    return await r.json() as any;
  };
  const names = (list: any[]) => [...new Set(list.map((m) => m?.id ?? m?.name).filter((m): m is string => typeof m === "string" && !!m && m.length <= 200 && !(key.length > 7 && m.includes(key))))].slice(0, MOST);
  if (isLocal(p.url)) {                                    // Ollama says what each model can do; outside the saved address, so without the key
    const own = await get(`${new URL(p.url).origin}/api/tags`, false).catch(() => null);
    if (Array.isArray(own?.models)) {
      const can = (what: string) => names(own.models.filter((m: any) => m?.capabilities?.includes(what)).map((m: any) => ({ id: m.name })));
      // Also of those whose use it does not tell: older versions do so for all, and the person may have entered one by hand.
      const host = (m: any) => { try { const u = new URL(m.remote_host); return u.protocol === "http:" && !u.port ? `${u.host}:80` : u.host; } catch { return ""; } }, cloud = own.models.filter((m: any) => typeof m?.name === "string" && (m.remote_host || m.remote_model || CLOUD.test(m.name))).map((m: any) => [m.name, host(m) || MAKER]);
      const decides = can("decision"); return { models: [...can("completion"), ...decides].slice(0, MOST), decides, ...(cloud.length ? { cloud: Object.fromEntries(cloud) } : {}), style: "ollama" };
    }
  }
  // OpenRouter says what each model gives, also through a gateway that passes the list on.
  const open = /openrouter/i.test(p.url) && p.style !== "systemone";
  const sent = await get(p.style === "anthropic" ? `${p.url}/v1/models?limit=1000` : `${p.url}/models${open ? "?output_modalities=all" : ""}`), data = sent?.data ?? (p.style === "systemone" ? sent?.models : undefined);
  if (!Array.isArray(data)) throw new Error("The provider sent no list of models.");
  if (p.style === "systemone") { const decides = names(data.map((m) => (typeof m === "string" ? { id: m } : m))); return { models: decides, decides }; }
  if (data.some((m) => Array.isArray(m?.architecture?.output_modalities))) {
    const gives = (m: any, what: string) => m?.architecture?.output_modalities?.includes(what);
    const decides = names(data.filter((m) => gives(m, "decisions") && !gives(m, "text"))).sort();
    // A price per token, as OpenRouter writes it. One that varies is written as a negative number and left out.
    const per = (x: unknown) => { const n = typeof x === "string" && x ? Number(x) * 1e6 : NaN; return n >= 0 && n < 1e9 ? Math.round(n * 1e6) / 1e6 : null; };
    const price = (m: any) => { const p = m?.pricing, at = [per(p?.prompt), per(p?.completion)], cache = [per(p?.input_cache_read), per(p?.input_cache_write)]; return at.includes(null) ? null : [...at, ...(cache.includes(null) ? [] : cache)] as [number, number]; };
    const prices = !openRouter(p.url) ? {} : Object.fromEntries(data.flatMap((m) => { const at = price(m); return typeof m?.id === "string" && at ? [[m.id, at]] : []; }));
    return { models: [...names(data.filter((m) => gives(m, "text") && m.supported_parameters?.includes("structured_outputs") && !/:batch$/.test(m.id))).sort().slice(0, MOST - decides.length), ...decides], decides, ...(Object.keys(prices).length ? { prices } : {}) };
  }
  // Others only send names. These words stand for models that do not write text.
  return { models: names(data).filter((m) => !/embed|whisper|tts|transcri|realtime|audio|speech|image|dall-e|sora|video|moderation|rerank/i.test(m)), decides: [] };
}

export type Typed = { type: "choice"; instructions: string; criteria: Record<string, string> } | { type: "noul"; instructions: string; criteria: { true: string; false: string } };
/** Asks a decision model. Ollama and OpenRouter share this interface. The answer is checked by the caller. */
export async function decide(p: Provider, key: string, model: string, state: unknown, questions: Record<string, Typed>, timeout: number, signal?: AbortSignal, spend?: Spend): Promise<any> {
  const used = meter(spend, JSON.stringify([state, questions]).length, false);
  try { return await decisionOf(p, key, model, state, questions, timeout, used, signal); } catch (e) { used.failed(e); throw e; } finally { used.done(); }
}
async function decisionOf(p: Provider, key: string, model: string, state: unknown, questions: Record<string, Typed>, timeout: number, used: ReturnType<typeof meter>, signal?: AbortSignal): Promise<any> {
  const time = AbortSignal.timeout(timeout);
  const r = await fetch(`${p.url}/systemone`, { method: "POST", redirect: "error", signal: signal ? AbortSignal.any([signal, time]) : time,
    headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) }, body: JSON.stringify({ model, state, questions }) });
  const body = await r.json().catch(() => null) as any;
  if (!r.ok) throw Object.assign(new Error(String(body?.error?.message ?? body?.error ?? r.statusText)), { status: r.status });
  used.read(body?.usage); used.add(JSON.stringify(body?.answers ?? ""));
  // Through a gateway the same model may come with or without its maker in front. A name such as "jev-latest" stands for whatever is newest.
  const by = String(body?.model ?? ""), bare = (m: string) => m.split("/").pop()!, both = model.includes("/") && by.includes("/");
  if (!by || !(/-latest$/.test(model) || (both ? sameModel(model, by) : sameModel(bare(model), bare(by))))) throw new Error("Another model answered.");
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
/** The answer failed on its way. At once: the connection may stay open. */
function refused(e: OpenAI.Responses.ResponseStreamEvent, headers: Headers) {
  const why = e.type === "error" ? e : e.type === "response.failed" ? e.response.error ?? { code: null, message: "" } : null;
  if (why) throw Object.assign(new Error(why.message || "The model failed."), { code: why.code ?? "failed", headers });
}
/** Asks one model and returns its JSON. The caller checks the content: a schema is a request to the model, not a guarantee. */
export async function ask(p: Provider, key: string, model: string, q: Question, timeout = 60000, signal?: AbortSignal, spend?: Spend): Promise<Answer> {
  if (p.style === "systemone") throw new Error("A decision model can only check.");
  const used = meter(spend, q.system.length + q.text.length, !!q.image);
  try { return await answerOf(p, key, model, q, timeout, used, signal); } catch (e) { used.failed(e); throw e; } finally { used.done(); }
}
async function answerOf(p: Provider, key: string, model: string, q: Question, timeout: number, used: ReturnType<typeof meter>, signal?: AbortSignal): Promise<Answer> {
  const start = performance.now(); let first = 0, out = "", by = "";
  const add = (t: string) => { first ||= performance.now(); out += t; used.add(t); if (out.length > 200000) throw new Error("The answer is too long."); };
  // The SDKs also read keys, headers and a log level from the environment. Only the settings count here.
  for (const k of Object.keys(process.env)) if (/^(ANTHROPIC|OPENAI)_/.test(k)) delete process.env[k];
  // A redirect could carry the key elsewhere.
  const common = { baseURL: p.url, maxRetries: 0, timeout, fetchOptions: { redirect: "error" as const } };
  const over = signal ? AbortSignal.any([signal, AbortSignal.timeout(timeout)]) : AbortSignal.timeout(timeout);
  if (p.style === "anthropic") {
    const stream = new Anthropic({ ...common, apiKey: key || "none", authToken: null }).messages.stream({
      model, max_tokens: 12000, system: q.system, output_config: { format: { type: "json_schema", schema: q.schema }, ...(EFFORT.test(model) ? { effort: "low" as const } : {}) },
      messages: [{ role: "user", content: [
        ...(q.image ? [{ type: "image" as const, source: { type: "base64" as const, media_type: q.image.type, data: q.image.base64 } }] : []),
        { type: "text", text: q.text }] }],
    }, { signal: over });
    stream.on("text", add);
    const done = await stream.finalMessage(); by = done.model; used.read(done.usage);
    if (done.stop_reason !== "end_turn") throw new Error(`The model stopped early (${done.stop_reason}).`);
  } else if (p.style === "ollama") {
    // Its own interface, because only there the size of the memory can be set: through the other one a model of 3 GB took 42 GB.
    // A text that is too long is refused, not cut: a judge must not miss the end of it.
    const r = await fetch(`${new URL(p.url).origin}/api/chat`, { method: "POST", redirect: "error", signal: over, headers: { "content-type": "application/json" }, body: JSON.stringify({
      model, stream: true, think: false, truncate: false, keep_alive: "10m", format: q.schema, options: { num_ctx: CONTEXT, num_predict: 4000, temperature: 0 },
      messages: [{ role: "system", content: q.system + oneLine(q) }, { role: "user", content: q.text, ...(q.image ? { images: [q.image.base64] } : {}) }] }) });
    if (!r.ok) throw Object.assign(new Error(String((await r.json().catch(() => null) as any)?.error ?? r.statusText)), { status: r.status, headers: r.headers });
    let rest = "", end = ""; const words = new TextDecoder();
    const line = (t: string) => { if (!t.trim() || end) return; const e = JSON.parse(t); if (e.error) throw new Error(String(e.error)); by = e.model ?? by; if (e.message?.content) add(e.message.content); if (e.done) { end = e.done_reason ?? "unknown"; used.read(e); } };
    for await (const part of r.body!) { const lines = (rest + words.decode(part, { stream: true })).split("\n"); rest = lines.pop()!; if (rest.length > 200000) throw new Error("The answer is too long."); lines.forEach(line); if (/\s{200}$/.test(out)) throw new Error("The model got stuck."); }
    line(rest);
    if (!end) throw broken("The model stopped early (no reason given).");
    if (!sameModel(model, by)) throw new Error("Another model answered.");
    if (end !== "stop") throw new Error(`The model stopped early (${end}).`);
  } else {
    const client = new OpenAI({ ...common, apiKey: key || "none", organization: null, project: null });
    const image = q.image && `data:${q.image.type};base64,${q.image.base64}`;
    if (p.style === "responses") {
      const { data: stream, response: { headers } } = await client.responses.create({
        model, instructions: q.system, store: false, stream: true, text: { format: { type: "json_schema", name: q.name, schema: q.schema, strict: true } },
        input: [{ role: "user", content: [...(image ? [{ type: "input_image" as const, image_url: image, detail: "auto" as const }] : []), { type: "input_text", text: q.text }] }],
      }, { signal: over }).withResponse();
      let status = "";
      for await (const e of stream) {
        if (e.type === "response.output_text.delta") add(e.delta);
        if (e.type === "response.completed" || e.type === "response.incomplete" || e.type === "response.failed") { status = e.response.status ?? e.type; by = e.response.model; used.read(e.response.usage); }
        refused(e, headers);
      }
      if (!status) throw broken("The model stopped early (ended without a result).");
      if (status !== "completed") throw new Error(`The model stopped early (${status}).`);
    } else {
      // Small local models sometimes write blanks without end after the last field. Nothing has happened yet, so ask once more.
      // Saying the form in words as well prevents most of it.
      let end = "";
      for (let again = 0; ; again++) {
      out = end = ""; let stuck = false;
      if (again) used.again();
      const request = {
        model, stream: true as const, response_format: { type: "json_schema" as const, json_schema: { name: q.name, schema: q.schema, strict: true } },
        messages: [{ role: "system" as const, content: q.system + oneLine(q) }, { role: "user" as const, content: [...(image ? [{ type: "image_url" as const, image_url: { url: image } }] : []), { type: "text" as const, text: q.text }] }],
      };
      const stream = await withUsage(p.url, (more) => client.chat.completions.create({ ...request, ...more }, { signal: over }), used);
      for await (const e of stream) { used.read(e.usage); by = e.model || by; const c = e.choices[0]; if (c?.delta?.content) add(c.delta.content); end = c?.finish_reason ?? end; if (/\s{200}$/.test(out)) { stuck = true; break; } }
      if (!stuck) break;
      if (again) throw new Error("The model got stuck.");
      }
      over.throwIfAborted();                               // this SDK ends quietly when the time is up
      if (!end) throw broken("The model stopped early (no reason given).");
      if (end !== "stop") throw new Error(`The model stopped early (${end}).`);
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
export async function write({ provider: p, key, model, spend }: { provider: Provider; key: string; model: string; spend?: Spend }, q: Pick<Question, "system" | "text" | "image">, add: (text: string) => void, signal: AbortSignal, timeout = 60000): Promise<void> {
  for (const k of Object.keys(process.env)) if (/^(ANTHROPIC|OPENAI)_/.test(k)) delete process.env[k];
  const common = { baseURL: p.url, maxRetries: 0, timeout, fetchOptions: { redirect: "error" as const } }, over = AbortSignal.any([signal, AbortSignal.timeout(timeout)]), max = 1500, image = q.image && `data:${q.image.type};base64,${q.image.base64}`;
  let complete = false, reason = "";                       // why the model stopped, "" if the answer just broke off
  const used = meter(spend, q.system.length + q.text.length, !!q.image), pass = add;
  add = (t) => { used.add(t); pass(t); };
  try {
    if (p.style === "anthropic") {
      const stream = await new Anthropic({ ...common, apiKey: key || "none", authToken: null }).messages.create({
        model, max_tokens: max, stream: true, system: [{ type: "text", text: q.system, cache_control: { type: "ephemeral" } }],
        ...(EFFORT.test(model) ? { output_config: { effort: "low" as const } } : /^claude-haiku-[5-9]/.test(model) ? { thinking: { type: "disabled" as const } } : {}),
        messages: [{ role: "user", content: [...(q.image ? [{ type: "image" as const, source: { type: "base64" as const, media_type: q.image.type, data: q.image.base64 } }] : []), { type: "text", text: q.text }] }],
      }, { signal: over });
      for await (const e of stream) {
        if (e.type === "content_block_delta" && e.delta.type === "text_delta") add(e.delta.text);
        if (e.type === "message_start") used.read({ ...e.message.usage, output_tokens: undefined });      // the answer is counted at its end
        if (e.type === "message_delta") used.read({ output_tokens: e.usage?.output_tokens, cost: (e.usage as any)?.cost });
        if (e.type === "message_delta") { reason = e.delta.stop_reason ?? ""; complete = reason === "end_turn"; }
      }
    } else if (p.style === "ollama") {
      const r = await fetch(`${new URL(p.url).origin}/api/chat`, { method: "POST", redirect: "error", signal: over, headers: { "content-type": "application/json" }, body: JSON.stringify({ model, stream: true, think: false, truncate: false, keep_alive: "10m", options: { num_ctx: CONTEXT, num_predict: max, temperature: 0 }, messages: [{ role: "system", content: q.system }, { role: "user", content: q.text, ...(q.image ? { images: [q.image.base64] } : {}) }] }) });
      if (!r.ok) throw Object.assign(new Error(String((await r.json().catch(() => null) as any)?.error ?? r.statusText)), { status: r.status, headers: r.headers });
      let rest = ""; const words = new TextDecoder();
      const line = (l: string) => {
        if (!l.trim()) return;
        const e = JSON.parse(l); if (e.error) throw new Error(String(e.error));
        if (e.message?.content) add(e.message.content);
        if (e.done) { used.read(e); reason = e.done_reason ?? "unknown"; complete = reason === "stop"; }
      };
      for await (const part of r.body!) { const lines = (rest + words.decode(part, { stream: true })).split("\n"); rest = lines.pop()!; lines.forEach(line); }
      line(rest + words.decode());
    } else {
      const client = new OpenAI({ ...common, apiKey: key || "none", organization: null, project: null });
      if (p.style === "responses") {
        const { data: stream, response: { headers } } = await client.responses.create({ model, instructions: q.system, store: false, stream: true, max_output_tokens: max, reasoning: { effort: "low" }, input: [{ role: "user", content: [...(image ? [{ type: "input_image" as const, image_url: image, detail: "auto" as const }] : []), { type: "input_text", text: q.text }] }] }, { signal: over }).withResponse();
        for await (const e of stream) {
          if (e.type === "response.output_text.delta") add(e.delta);
          refused(e, headers);
          if (e.type === "response.incomplete") { used.read(e.response.usage); reason = e.response.incomplete_details?.reason ?? "incomplete"; }
          if (e.type === "response.completed") { used.read(e.response.usage); reason = e.response.status ?? "unknown"; complete = reason === "completed"; }
        }
      } else {
        const request = { model, stream: true as const, max_tokens: max, messages: [{ role: "system" as const, content: q.system }, { role: "user" as const, content: [...(image ? [{ type: "image_url" as const, image_url: { url: image } }] : []), { type: "text" as const, text: q.text }] }] };
        const stream = await withUsage(p.url, (more) => client.chat.completions.create({ ...request, ...more }, { signal: over }), used);
        for await (const e of stream) {
          used.read(e.usage);
          const c = e.choices[0]; if (c?.delta?.content) add(c.delta.content);
          if (c?.finish_reason) { reason = c.finish_reason; complete = reason === "stop"; }
        }
      }
    }
    over.throwIfAborted();
    if (!complete) throw reason ? Object.assign(new Error(`The model stopped early (${reason}).`), { early: /^(max_tokens|max_output_tokens|length|incomplete)$/.test(reason) }) : broken("The model stopped early.");
  } catch (e) { used.failed(e); if (signal.aborted) return; throw modelError(p.name, e, key); }
  finally { used.done(); }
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
      + (sameModel(model, a.model) ? "" : ` The provider answered with another model: ${(key ? a.model.replaceAll(key, "[key]") : a.model).slice(0, 80)}.`);
    if (!hasForm(v, "colour", "number") || v.number !== number || !names.includes(v.colour)) return { ok: false, pictures: false, text: "The model answered, but not in the requested form. It cannot be used here." };
    if (v.colour !== colour) return { ok: true, pictures: false, text: `Works, but the model did not recognize the picture. ${time}` };
    return { ok: true, pictures: true, text: `Works, with pictures. ${time}` };
  } catch (e) {
    const asked = p.decides?.includes(model) ? "/systemone" : { anthropic: "/v1/messages", responses: "/responses", chat: "/chat/completions", systemone: "/systemone", ollama: "" }[p.style];
    const more = (e as any)?.status !== 404 || !asked ? "" : ` Asked: ${p.url}${asked}.${asked !== "/systemone" && /jev|laya|system-?one/i.test(model) ? " For a decision model such as Jev, choose the API style System One." : ""}`;
    return { ok: false, pictures: false, text: explain(e, key) + (key ? more.replaceAll(key, "[key]") : more).slice(0, 500) };
  }
}
export type Found = { provider: Provider; model: string } & Tried;
/** Finds out how a server wants to be asked, with real small requests. `style`: what the person chose. That is tried first and alone, the others only if it does not work.
 *  `decides`: models already known to decide only. `saved`: the address is in use as it is, so nothing is cut from it.
 *  `names`: the model to ask, if the person knows one, else some from the server's own list. */
export async function findOut(x: { id: string; name: string; url: string; style: Style | "auto"; models: string[]; decides?: string[]; saved?: boolean }, key: string, names: string[] = [], timeout = 30000): Promise<Found | { ok: false; text: string }> {
  const plain = readUrl(readUrl(x.url).replace(/\/(messages|responses|chat\/completions|systemone|models)$/, "")), versioned = /\/v\d+[a-z]*$/.test(plain);
  const at = (style: Style, url: string, more: Partial<Provider> = {}) => readTyped({ id: x.id || "new", name: x.name || new URL(plain).hostname.slice(0, 60), models: [], ...more, style, url });
  const known = x.decides ?? [], first = x.style === "auto" ? null : { ...at(x.style, x.url, { models: x.models }), ...(x.saved ? { url: readUrl(x.url) } : {}) };
  // Which models there are: through the paths and kinds of key that are common. The first good answer in this order counts.
  const places = [...new Set(versioned ? [plain] : [`${plain}/v1`, plain])];
  const asks = [...(first ? [first] : []), ...(isLocal(plain) ? [at("chat", places[0])] : []), ...places.flatMap((u) => [at("chat", u), at("systemone", u)]), at("anthropic", plain)];
  const lists = await Promise.all(asks.map((p) => listModels(p, key, Math.min(timeout, 10000)).then((got) => ({ p, got, e: null }), (e) => ({ p, got: null, e }))));
  const listed = lists.filter((l) => l.got?.models.length), refused = lists.find((l) => [401, 403].includes(l.e?.status));
  const pool = [...new Set(listed.flatMap((l) => l.got!.models))], decides = new Set([...known, ...listed.flatMap((l) => (l.p.style === "systemone" && listed.some((o) => o.p.style !== "systemone") ? [] : l.got!.decides ?? []))]);
  // Small models answer fast and cost little. One that only decides says nothing about the other styles.
  const talks = pool.filter((m) => !decides.has(m)), small = talks.filter((m) => /haiku|mini|nano|luna|flash|small|lite/i.test(m)).sort((a, b) => a.length - b.length);
  const tests = names.length ? names.slice(0, 1) : [...new Set([small[0], talks[0], talks.at(-1), pool[0]])].filter((m): m is string => !!m).slice(0, 3);
  if (!tests.length) return { ok: false, text: refused ? explain(refused.e, key) : lists.some((l) => l.e?.status || l.got) ? "The server sent no list of models. Enter the name of one model and test again." : explain(lists[0].e, key) };
  const got = (p: Provider) => listed.find((l) => l.p.url === p.url && (l.p.style === p.style || l.p.style === "chat" && p.style === "responses"))?.got;
  // A server with one list for both kinds of model does not say which of them decide. Only the one that was asked is known to.
  const both = (url: string) => x.style !== "systemone" && listed.find((l) => l.p.url === url && l.p.style === "chat")?.got;
  const build = (style: Style, url: string, model: string) => { const b = style === "systemone" ? both(url) : null, own0 = x.models.includes(model) ? x.models : [model]; if (b) return { ...at("chat", url, { models: withNames(b.models, own0), listed: true, decides: [...new Set([...(b.decides ?? []), ...known, model])] }), url }; const g = got(at(style, url)), own = x.models.includes(model) ? x.models : [model]; return { ...at(g?.style ?? style, url, { ...(g ? { models: withNames(g.models, own), cloud: g.cloud, listed: true } : { models: own }), decides: [...(g?.decides ?? []), ...known] }), url }; };
  const go = async (style: Style, url: string, model: string): Promise<Found> => { const provider = build(style, url, model); return { provider, model, ...(await tryModel(provider, key, model, timeout)) }; };
  const failed: Found[] = [];
  if (first) { const r = await go(first.style, first.url, tests[0]); if (r.ok || first.style === "ollama") return r; failed.push(r); }
  for (const model of tests) {
    const order: Style[] = /claude/i.test(model) || /anthropic/i.test(plain) ? ["anthropic", "responses", "chat", "systemone"] : /openrouter/i.test(plain) || isLocal(plain) ? ["chat", "responses", "anthropic", "systemone"] : ["responses", "chat", "anthropic", "systemone"];
    // A model known to decide is asked in one way only, whatever the style.
    const styles: Style[] = decides.has(model) ? [talks.length ? "chat" : "systemone"] : order;
    const ways = styles.flatMap((s) => (s === "anthropic" ? [plain] : places).map((u) => at(s, u))).filter((p, i, all) => all.findIndex((o) => o.style === p.style && o.url === p.url) === i && !(first && first.style === p.style && first.url === p.url && model === tests[0]));
    const all = await Promise.all(ways.map((p) => go(p.style, p.url, model))), best = all.find((r) => r.ok && r.pictures) ?? all.find((r) => r.ok);
    if (best) return best;
    failed.push(...all);
    const no = all.find((r) => /refused the key/.test(r.text)); if (no && all.every((r) => r === no || /refused the key|\(40[45]\)/.test(r.text))) return { ok: false, text: no.text };      // another model changes nothing
  }
  // The way that got furthest says most about what is wrong. "Not found" says least.
  const why = failed.find((r) => !/\(404\)|\(405\)|No connection|error: /.test(r.text)) ?? failed.find((r) => !/\(404\)|\(405\)/.test(r.text)) ?? failed[0];
  return { ok: false, text: `Nothing worked, tried with ${tests.join(", ")}. ${STYLES[why.provider.style]}: ${why.text}`.slice(0, 600) };
}
/** A model could not be asked, or gave no whole answer. `again`: waiting may help with it. `after`: so long, in ms, the provider asks to wait. `early`: only the answer got too long. */
export class ModelError extends Error {
  again: boolean; after: number; early: boolean;
  constructor(message: string, again = false, after = 0, early = false) { super(message); this.again = again; this.after = after; this.early = early; }
}
/** For an answer that ends without saying that it is over: the connection was lost on the way. */
const broken = (message: string) => Object.assign(new Error(message), { broken: true });
/** In the middle of an answer the status is in the body: some gateways send it as the code of the error. */
const statusOf = (e: any): number => e?.status || (Number(e?.code) >= 400 && Number(e?.code) < 600 ? Number(e.code) : 0);
const LOST = [OpenAI.APIConnectionError, Anthropic.APIConnectionError, OpenAI.APIUserAbortError, Anthropic.APIUserAbortError];
/** The provider says itself what is wrong. Its words are for the person, nothing is read out of them. */
const theirs = (e: any): boolean => typeof e?.code === "string" || (e instanceof OpenAI.APIError || e instanceof Anthropic.APIError) && !LOST.some((c) => e instanceof c);
/** Without credit some send the same 429 as for too many requests, and only the words differ. */
const BROKE = /\b(insufficient|out of|no|not enough|(buy|add|purchase)( more)?) (credits?|balance|funds)\b|\b(credits?|balance|funds)\b.{0,20}\b(used up|exhausted|depleted|insufficient|too low|empty)\b|\btop up\b/i;
/** Busy, out of order, too slow or not reachable. Not: a refused key, a request the provider does not take, an account without credit, a redirect. */
function passing(e: any): boolean {
  const status = statusOf(e), kind = `${e?.code ?? ""} ${e?.type ?? ""} ${e?.errorCode ?? ""}`;
  if (/insufficient_quota|billing|credit|payment/i.test(kind)) return false;
  if (status) return status === 408 || status === 429 && (asked(e) > 0 || !BROKE.test(e.message ?? "")) || status >= 500;
  if (theirs(e)) return /overloaded|server_error|api_error|rate_limit|timeout/.test(kind);
  for (let c = e, n = 0; c && n < 5; c = c.cause, n++) if (/unexpected redirect|bad port/.test(c.message ?? "")) return false;
  return LOST.some((c) => e instanceof c) || /^(AbortError|TimeoutError)$/.test(e?.name) || !!e?.broken || /^(fetch failed|terminated|No answer in time\.)$|ended without/.test(e?.message ?? "");
}
/** As the headers say: a number of milliseconds, of seconds, or a date. */
function asked(e: any): number {
  const ms = Number(e?.headers?.get?.("retry-after-ms")), after = e?.headers?.get?.("retry-after");
  if (ms > 0) return ms;
  return after ? Math.max(0, Number.isFinite(Number(after)) ? Number(after) * 1000 : Date.parse(after) - Date.now()) || 0 : 0;
}
export function modelError(name: string, e: any, key: string): ModelError {
  const why = explain(e, key);                             // may be the words of the provider, and more sentences follow
  return new ModelError(`${name}: ${why}${/[.!?…]$/.test(why) ? "" : "."}`, passing(e), asked(e), !!e?.early);
}

/** The pauses before a call that failed for a short while is tried again, and how long after the first failure the last try may begin, in ms. */
export const PATIENCE = { pauses: [2000, 4000, 8000, 16000, 32000], most: 120000 };
export type Patience = typeof PATIENCE;
/** How long to wait before the next try. Throws the error if there is none. `n`: tries after a pause so far, `since`: when the first one failed. */
export function pauseFor(e: unknown, n: number, since: number, { pauses, most }: Patience = PATIENCE): number {
  if (!(e instanceof ModelError) || !e.again || n >= pauses.length) throw e;
  const ms = Math.max(pauses[n], e.after);
  if (Date.now() - since + ms > most) throw e.after > most ? new ModelError(`${e.message} It asks to wait ${Math.ceil(e.after / 60000)} minutes.`) : e;
  return ms;
}
/** What a paused job says after the reason. */
export const CONTINUE = "Continue tries again. You can choose another model first.";

/** The key as an answer may repeat it: JSON writes a sign with a backslash or as its number, and JSON inside JSON adds more of them. */
const hidden = (key: string) => new RegExp(key.split("").map((c) => {
  const hex = c.charCodeAt(0).toString(16).padStart(4, "0").replace(/[a-f]/g, (h) => `[${h}${h.toUpperCase()}]`);
  return `\\\\*(?:${/[a-z0-9]/i.test(c) ? c : `\\${c}`}${/[\t\b\f]/.test(c) ? `|${JSON.stringify(c).slice(2, -1)}` : ""}|u${hex})`;
}).join(""), "g");
/** One sentence for the person. Never contains the key, also when a server repeats it. */
export function explain(e: unknown, key: string): string {
  const { message = String(e), name } = e as { message?: string; name?: string }, status = statusOf(e);
  let t = status === 401 || status === 403 ? `The provider refused the key (${status}).`
    : status === 404 ? "The provider does not know this address or model (404)."
    : status === 429 ? "The provider says: too many requests, or no credit left (429)."
    : status ? `The provider answered with an error: ${message}`
    : theirs(e) ? message : /abort|time/i.test(`${name} ${message}`) ? "No answer in time." : /connection|fetch|^terminated$/i.test(message) ? "No connection to this address." : message;
  if (key) t = t.replace(hidden(key), "[key]");
  return t.slice(0, 300);
}
