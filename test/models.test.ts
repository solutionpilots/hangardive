// Providers against a server in this file. No real provider is called.
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { after, before, test } from "node:test";
import { DEFAULTS, readSettings, readUrl, tryModel, warnings, type Provider, type Style, sameModel, listModels, decide, decidesOnly, ask, readProvider, sameServer, findOut, readTyped, withNames, suggest, write, modelError, pauseFor, PATIENCE, ModelError, passedTo, isNew, reaches, sees, priceOf, sendsCost } from "../src/core/models.ts";
import { loopWith } from "../src/core/loop.ts";
import { judgeWith, real } from "../src/core/engine.ts";

let server: Server, base = "", mode = "ok", seen: { url: string; headers: IncomingMessage["headers"]; body: any }[] = [];
// Reads the colour from the picture the way a model would: the first pixel after unpacking.
import { inflateSync } from "node:zlib";
function look(b64: string) { const b = Buffer.from(b64, "base64"), at = b.indexOf("IDAT"), px = inflateSync(b.subarray(at + 4, at + 4 + b.readUInt32BE(at - 4))).subarray(1, 4); return ["red", "green", "blue"][px.indexOf(Math.max(...px))]; }
before(async () => {
  server = createServer(async (q, r) => {
    let raw = ""; for await (const c of q) raw += c;
    const body = JSON.parse(raw), flat = JSON.stringify(body); seen.push({ url: q.url!, headers: q.headers, body });
    if (mode === "401") { r.writeHead(401, { "content-type": "application/json" }); return r.end(JSON.stringify({ error: { message: `bad key ${q.headers["x-api-key"] ?? q.headers.authorization}` } })); }
    if (mode === "500") { r.writeHead(500, { "content-type": "application/json" }); return r.end(JSON.stringify({ error: { message: "broken, key was sk-secret" } })); }
    if (mode === "redirect") { r.writeHead(307, { location: `${base}/elsewhere` }); return r.end(); }
    if (mode === "silent") return;
    const no = (status: number, error: object, headers: Record<string, string> = {}) => { r.writeHead(status, { "content-type": "application/json", ...headers }); return r.end(JSON.stringify({ error })); };
    if (mode === "429") return no(429, { message: "slow down" }, { "retry-after": "7" });
    if (mode === "529") return no(529, { message: "overloaded" }, { "retry-after-ms": "1500" });
    if (mode === "503") return no(503, { message: "away" }, { "retry-after": new Date(Date.now() + 30000).toUTCString() });
    if (mode === "quota") return no(429, { message: "You exceeded your current quota", type: "insufficient_quota", code: "insufficient_quota" });
    if (mode === "400") return no(400, { message: "the request is not valid" });
    if (mode === "drop") return q.socket.destroy();
    if (mode === "cut off") { r.writeHead(200, { "content-type": "text/event-stream" }); r.write("\n"); setTimeout(() => r.socket?.destroy(), 20); return; }
    const says = (data: object, headers: Record<string, string> = {}) => { r.writeHead(200, { "content-type": "text/event-stream", ...headers }); return r.end(`data: ${JSON.stringify(data)}\n\n`); };
    if (mode === "failed") return says({ type: "response.failed", response: { status: "failed", model: "m", error: { code: "rate_limit_exceeded", message: "Slow down, please" } } }, { "retry-after": "19" });
    if (mode === "failed open") { r.writeHead(200, { "content-type": "text/event-stream" }); r.write(`data: ${JSON.stringify({ type: "response.failed", response: { status: "failed", model: "m", error: { code: "invalid_prompt", message: "Not this, not even if you try again in a short time" } } })}\n\n`); return; }
    if (mode === "refused words") return says({ id: "c", error: { code: "invalid_api_key", type: "authentication_error", message: "Authentication ended without a valid API key" } });
    if (mode === "broke") return no(429, { type: "rate_limit_error", message: "You have run out of credits. Please buy more." });
    if (mode === "refresh") return no(429, { type: "rate_limit_error", message: "request credits refresh in one minute" });
    if (mode.startsWith("finish ")) return says({ id: "c", choices: [{ index: 0, delta: { content: "press tab\n" }, finish_reason: mode.slice(7) }] });
    if (mode === "busy inside") return says({ id: "c", error: { code: 429, message: "Provider returned error" } }, { "retry-after": "3" });
    if (mode === "refused inside") return says({ id: "c", error: { code: "invalid_api_key", type: "authentication_error", message: "No connection fetch failed terminated" } });
    if (mode === "stalled") { r.writeHead(503, { "content-type": "application/json" }); r.write("{"); return; }
    if (mode === "no credit") return no(429, { message: "Your credits are used up" });
    if (mode === "billing") { r.writeHead(429, { "content-type": "application/json" }); return r.end(JSON.stringify({ type: "error", error: { type: "rate_limit_error", message: "Not now", details: { error_code: "linked_organization_billing_unavailable" } } })); }
    if (mode === "nothing") { r.writeHead(200, { "content-type": "text/event-stream" }); return r.end(); }
    if (mode === "overloaded") { r.writeHead(200, { "content-type": "text/event-stream" }); return r.end(`event: error\ndata: ${JSON.stringify({ type: "error", error: { type: "overloaded_error", message: "Overloaded" } })}\n\n`); }
    if (mode === "stuck" || (mode === "stuck once" && seen.length === 1)) { r.writeHead(200, { "content-type": "text/event-stream" }); r.write(`data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", choices: [{ index: 0, delta: { content: '{"colour":"red"' + " ".repeat(300) }, finish_reason: null }] })}\n\n`); return; }
    if (q.url === "/api/chat") {
      r.writeHead(200, { "content-type": "application/x-ndjson" });
      r.write(JSON.stringify({ message: { content: "press tab\nclick 300 4" } }) + "\n");
      return r.end(JSON.stringify({ done: true, done_reason: mode === "cut" ? "length" : "stop" }));
    }
    const image = flat.match(/iVBOR[A-Za-z0-9+/=]+/)?.[0], number = Number(flat.match(/number (\d+)/)?.[1]);
    const half = ["press tab\nclick 300 ", "4"];
    if (image) {
      const colour = mode === "blind" ? { red: "blue", green: "red", blue: "green" }[look(image)] : look(image);
      const out = mode === "prose" ? "The colour is red." : mode === "other" ? '{"colour":"red"}' : mode === "more" ? JSON.stringify({ colour, number, extra: 1 }) : JSON.stringify({ colour, number });
      half.splice(0, 2, out.slice(0, 8), out.slice(8));
    }
    r.writeHead(200, { "content-type": "text/event-stream" });
    const say = (o: any, named = true) => r.write(`${named ? `event: ${o.type}\n` : ""}data: ${JSON.stringify(o)}\n\n`);
    if (q.url!.endsWith("/v1/messages")) {
      say({ type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "x", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
      say({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
      for (const t of half) say({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: t } });
      say({ type: "content_block_stop", index: 0 });
      say({ type: "message_delta", delta: { stop_reason: mode === "cut" ? "max_tokens" : "end_turn", stop_sequence: null }, usage: { output_tokens: 5 } }); say({ type: "message_stop" });
    } else if (q.url!.endsWith("/responses")) {
      for (const t of half) say({ type: "response.output_text.delta", delta: t, item_id: "i", output_index: 0, content_index: 0, sequence_number: 1 });
      const s = mode === "cut" ? "incomplete" : "completed"; say({ type: `response.${s}`, response: { id: "r", model: "y", status: s, output: [] }, sequence_number: 2 });
    } else {
      for (const t of half) say({ id: "c", object: "chat.completion.chunk", choices: [{ index: 0, delta: { content: t }, finish_reason: null }] }, false);
      say({ id: "c", object: "chat.completion.chunk", choices: [{ index: 0, delta: {}, finish_reason: mode === "cut" ? "length" : "stop" }] }, false); r.write("data: [DONE]\n\n");
    }
    r.end();
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok)); base = `http://127.0.0.1:${(server.address() as any).port}`;
});
after(() => { server.closeAllConnections(); server.close(); });

for (const style of ["anthropic", "responses", "chat"] as Style[]) test(`${style}: works, reports what does not, and keeps the key to itself`, async () => {
  const p: Provider = { id: "p", name: "P", style, url: style === "anthropic" ? base : `${base}/v1`, models: ["m"] };
  const go = async (m: string) => { mode = m; seen = []; return tryModel(p, "sk-secret", "m", 1500); };
  process.env.ANTHROPIC_CUSTOM_HEADERS = process.env.OPENAI_CUSTOM_HEADERS = "x-extra: from-the-environment"; process.env.ANTHROPIC_AUTH_TOKEN = process.env.OPENAI_ORG_ID = "from-the-environment";
  const good = await go("ok"); assert.equal(good.ok && good.pictures, true, good.text);
  assert.equal(seen[0].headers.authorization, "Bearer sk-secret");
  assert.ok(!JSON.stringify(seen[0].headers).includes("from-the-environment")); assert.equal(seen[0].body.stream, true); assert.equal(seen[0].body.model, "m");
  assert.match(JSON.stringify(seen[0].body), /json_schema/);
  assert.match(good.text, style === "chat" ? /s\.$/ : /another model: (x|y)/);
  const blind = await go("blind"); assert.deepEqual([blind.ok, blind.pictures], [true, false]);
  for (const [m, words] of [["prose", /requested form/], ["other", /requested form/], ["more", /requested form/], ["cut", /stopped early/], ["401", /refused the key/], ["500", /error/], ["redirect", /./], ["silent", /in time/]] as const) {
    const r = await go(m); assert.equal(r.ok, false, m); assert.match(r.text, words, m); assert.ok(!r.text.includes("sk-secret"), m); assert.equal(seen.length, 1, `${m}: asked once, not redirected`);
  }
});
for (const style of ["anthropic", "responses", "chat", "ollama"] as Style[]) test(`${style}: a broken answer sends only complete lines`, async () => {
  const provider: Provider = { id: "p", name: "P", style, url: style === "anthropic" ? base : `${base}/v1`, models: ["m"] };
  for (mode of ["cut", "ok"]) {
    const sent: string[] = [];
    const brain = loopWith(() => ({ provider, key: "", model: "m" }))(async (line) => { sent.push(line); return line === "look" ? "end" : ""; });
    brain.look({ jpeg: Buffer.from("1"), seq: 1, width: 800, height: 600 });
    await brain.run("test");
    assert.deepEqual(sent, mode === "cut" ? ["press tab", "look"] : ["press tab", "click 300 4", "look"]);
  }
});
test("a model that writes blanks without end is stopped and asked once more", async () => {
  const p: Provider = { id: "p", name: "P", style: "chat", url: `${base}/v1`, models: ["m"] };
  mode = "stuck once"; seen = []; const a = await tryModel(p, "", "m", 3000); assert.equal(a.ok, true, a.text); assert.equal(seen.length, 2);
  mode = "stuck"; seen = []; const b = await tryModel(p, "", "m", 3000); assert.equal(b.ok, false); assert.equal(seen.length, 2);
});
test("no connection", async () => { const r = await tryModel({ id: "p", name: "P", style: "chat", url: "http://127.0.0.1:9", models: ["m"] }, "", "m", 1500); assert.equal(r.ok, false); assert.match(r.text, /No connection/); });
test("addresses: https anywhere, http on this Mac only, nothing hidden inside", () => {
  assert.equal(readUrl(" https://gw.example/v1/ "), "https://gw.example/v1"); assert.equal(readUrl("http://localhost:11434/v1"), "http://localhost:11434/v1"); assert.equal(readUrl("http://[::1]:1/v1"), "http://[::1]:1/v1");
  for (const u of ["http://gw.example/v1", "http://localhost.example", "http://127.0.0.1.example", "http://192.168.1.4/v1", "file:///etc", "https://me:pw@gw.example", "https://gw.example/?a=1", "gw.example", ""]) assert.throws(() => readUrl(u), Error, u);
});
test("settings: a role never moves to another model by itself, the same mind twice is pointed out", () => {
  const CHOSEN = { ...DEFAULTS, acts: { provider: "anthropic", model: "claude-haiku-5-5" }, checks: { provider: "openrouter", model: "typesafe/jev-1.16" } };
  assert.deepEqual([DEFAULTS.acts, DEFAULTS.checks], [null, null]);
  assert.deepEqual(readSettings(structuredClone(CHOSEN)), CHOSEN); assert.deepEqual(warnings(CHOSEN), []);
  const s = readSettings({ ...CHOSEN, providers: [DEFAULTS.providers[0]] }); assert.equal(s.checks, null); assert.match(warnings(s).join(), /checks/);
  assert.match(warnings({ ...CHOSEN, checks: CHOSEN.acts }).join(), /same model/);
  const both = (a: string, b: string) => warnings({ ...DEFAULTS, acts: { provider: "x", model: a }, checks: { provider: "y", model: b } }).join();
  assert.match(both("qwen3-vl:4b-instruct", "qwen/qwen3.8"), /same family/); assert.equal(both("qwen3-vl:4b-instruct", "typesafe/jev-1.16"), "");
  const o = DEFAULTS.providers[2], jev = { provider: o.id, model: o.models[0] }; assert.ok(decidesOnly(DEFAULTS.providers, jev)); assert.equal(readSettings({ ...DEFAULTS, acts: jev }).acts, null);
  assert.throws(() => readSettings({ providers: [DEFAULTS.providers[0], DEFAULTS.providers[0]] })); assert.throws(() => readSettings({})); assert.throws(() => readSettings({ providers: [{ ...DEFAULTS.providers[0], style: "toString" }] }));
});
test("another model under a similar name is noticed", () => {
  for (const g of ["a-1", "a-1-20261201", "a-1-2026-12-01", "a-1:latest"]) assert.ok(sameModel("a-1", g), g);
  for (const g of ["a-1-mini", "a-10", "a-1:7b", "b", ""]) assert.ok(!sameModel("a-1", g), g);
});
test("the list of models: Ollama says what each can do, others only send names; a redirect gets no key", async () => {
  let own: unknown = { models: [{ name: "q:4b", capabilities: ["completion"] }, { name: "laya:latest", capabilities: ["decision"] }, { name: "e", capabilities: ["embedding"] }, { name: 7, capabilities: ["completion"] }] }, got: any[] = [], move = false, by = "m-20261216";
  const s = createServer((q, r) => { got.push([q.url, q.headers["x-api-key"] ?? q.headers.authorization]);
    if (q.url === "/v1/systemone") return r.end(JSON.stringify({ model: by, answers: { x: 1 } }));
    if (move) { r.writeHead(302, { location: "/elsewhere" }); return r.end(); }
    if (q.url === "/api/tags" && !own) { r.writeHead(404); return r.end(); }
    r.end(JSON.stringify(q.url === "/api/tags" ? own : { data: [{ id: "a" }, { id: "text-embedding-3" }, { id: "a" }, {}] })); });
  await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok)); const root = `http://127.0.0.1:${(s.address() as any).port}`;
  const p = (style: Style, url: string): Provider => ({ id: "p", name: "P", style, url, models: [] });
  assert.deepEqual(await listModels(p("chat", `${root}/v1`), ""), { models: ["q:4b", "laya:latest"], decides: ["laya:latest"], style: "ollama" });
  got = []; await listModels(p("chat", `${root}/v1`), "k"); assert.deepEqual(got, [["/api/tags", undefined]]);      // the key stays at the saved address
  assert.deepEqual(await decide(p("chat", `${root}/v1`), "", "m", {}, {}, 1000), { x: 1 }); by = "other"; await assert.rejects(decide(p("chat", `${root}/v1`), "", "m", {}, {}, 1000), /Another model/);
  own = null; got = []; assert.deepEqual((await listModels(p("chat", `${root}/v1`), "k")).models, ["a"]); assert.deepEqual(got.at(-1), ["/v1/models", "Bearer k"]);
  await listModels(p("anthropic", root), "k"); assert.deepEqual(got.at(-1), ["/v1/models?limit=1000", "k"]);
  move = true; got = []; await assert.rejects(listModels(p("chat", `${root}/v1`), "k")); assert.ok(!got.some(([u]) => u === "/elsewhere"));
  s.closeAllConnections(); s.close();
});
test("Ollama's cloud models are told apart, by its list or by their name", async (c) => {
  const s = createServer((_, r) => r.end(JSON.stringify({ models: [{ name: "here:4b", capabilities: ["completion"] }, { name: "gemma4:cloud", capabilities: ["completion"] }, { name: "mine:latest", remote_host: "https://ollama.com:443", remote_model: "gpt-oss:120b", capabilities: ["completion"] }, { name: "jev:cloud", remote_host: "https://ollama.com", capabilities: ["decision"] }, { name: "big:latest", remote_host: "http://gpu.example:11434", capabilities: ["completion"] }, { name: "old", remote_model: "x" }, { name: "plain", remote_host: "http://gpu.example" }, { name: "safe", remote_host: "https://gpu.example" }] })));
  await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok)); c.after(() => { s.closeAllConnections(); s.close(); }); const url = `http://127.0.0.1:${(s.address() as any).port}/v1`;
  const got = await listModels({ id: "o", name: "O", style: "chat", url, models: [] }, ""); assert.deepEqual(got.cloud, { "gemma4:cloud": "ollama.com", "mine:latest": "ollama.com", "jev:cloud": "ollama.com", "big:latest": "gpu.example:11434", old: "ollama.com", plain: "gpu.example:80", safe: "gpu.example" });
  const p = readProvider({ id: "o", name: "O", url, ...got, models: [...got.models, "old", "plain", "safe"] }); assert.deepEqual(p.cloud, got.cloud);      // it is still known after a restart
  assert.equal(readProvider({ ...p, models: ["here:4b"] }).cloud, undefined); for (const bad of [["old"], "old", { old: 1 }, { old: "a b" }]) assert.equal(readProvider({ ...p, cloud: bad }).cloud, undefined);
  assert.deepEqual(got.models.map((m) => passedTo(p, m)), ["", "ollama.com", "ollama.com", "gpu.example:11434", "ollama.com"]);
  // Without the list the name says it, but only as Ollama itself reads names, and only at Ollama.
  const bare = { ...p, cloud: undefined }; for (const [m, is] of [["gpt-oss:120b-cloud", true], ["x/gemma4:Cloud", true], ["gemma-cloud", false], ["cloud", false], ["cloud:7b", false], ["mine:latest", false]] as const) assert.equal(!!passedTo(bare, m), is, m);
  assert.equal(passedTo({ ...bare, style: "chat" }, "a:cloud"), ""); assert.equal(passedTo({ ...bare, style: "chat", url: "https://far.example/v1" }, "a:cloud"), "");
});
test("who gets what the agent sees: nothing is promised about an address on this Mac, and a new one is new", () => {
  const at = (name: string, url: string, model = "m", style: Style = "chat", cloud?: Record<string, string>) => ({ provider: { id: name, name, style, url, models: [model], ...(cloud ? { cloud } : {}) }, model });
  const far = at("Far", "https://far.example/v1"), other = at("Other", "https://other.example/v1"), gate = at("Gate", "http://localhost:4000/v1"), here = at("Ollama on this Mac", "http://127.0.0.1:11434/v1", "q:4b", "ollama"), cloud = at("Ollama on this Mac", "http://127.0.0.1:11434/v1", "mine", "ollama", { mine: "ollama.com" }), gpu = at("Ollama on this Mac", "http://127.0.0.1:11434/v1", "big", "ollama", { big: "gpu.example" });
  const blind = "HangarDive cannot see whether it passes anything on.";
  for (const [a, b] of [[here, here], [gate, here]]) assert.equal(sees(a, b), `Both models are reached at an address on this Mac. ${blind}`);
  assert.equal(sees(far, other), "What the agent sees goes to Far (far.example) and Other (other.example)."); assert.equal(sees(far, far), "What the agent sees goes to Far (far.example).");
  for (const [a, b] of [[far, gate], [gate, far]]) assert.equal(sees(a, b), `What the agent sees goes to Far (far.example). The other model is reached at an address on this Mac. ${blind}`);
  assert.equal(sees(cloud, cloud), "What the agent sees goes to Ollama’s cloud."); assert.equal(sees(cloud, far), "What the agent sees goes to Ollama’s cloud and Far (far.example)."); assert.match(sees(here, cloud), /goes to Ollama’s cloud\. The other model/);
  assert.equal(sees(gpu, far), "What the agent sees goes to gpu.example through Ollama and Far (far.example)."); assert.deepEqual([here, cloud, gpu].map(reaches), ["Ollama on this Mac", "Ollama’s cloud", "gpu.example through Ollama"]);
  assert.equal(isNew(gate, [far, here]), true); assert.equal(isNew(far, [here, gate]), true); assert.equal(isNew(gate, [far, gate]), false); assert.equal(isNew(far, [far, gate]), false);
  assert.equal(isNew(cloud, [here, far]), true); assert.equal(isNew(cloud, [here, cloud]), false); assert.equal(isNew(gpu, [cloud, here]), true); assert.equal(isNew(gpu, [{ ...gpu, provider: { ...gpu.provider, cloud: { big: "gpu.example:8080" } } }]), true); assert.equal(isNew(here, [cloud, far]), false);      // this Ollama saw everything already
});
test("Ollama itself: small memory, nothing cut, no key; a broken, endless or refused answer is an error", async () => {
  let sent: any, head: any, lines: unknown[] = [], status = 200;
  const s = createServer(async (r, w) => { let raw = ""; for await (const c of r) raw += c; sent = { url: r.url, ...JSON.parse(raw) }; head = r.headers.authorization; w.writeHead(status); for (const l of lines) w.write(`${JSON.stringify(l)}\n`); w.end(); });
  await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok)); const url = `http://127.0.0.1:${(s.address() as any).port}/v1`;
  const p: Provider = { id: "o", name: "O", style: "ollama", url, models: ["m"] }, say = (content: string) => ({ model: "m", message: { content } }), done = { model: "m", done: true, done_reason: "stop" };
  const go = () => ask(p, "k", "m", { system: "S", text: "T", image: { type: "image/png", base64: "AA" }, name: "n", schema: { type: "object", properties: { a: {} } } }, 2000);
  lines = [say('{"a":'), say('"ü"}'), done]; assert.deepEqual((await go()).value, { a: "ü" });
  assert.equal(sent.url, "/api/chat"); assert.equal(sent.options.num_ctx, 32768); assert.equal(sent.truncate, false); assert.equal(sent.think, false); assert.deepEqual(sent.messages[1].images, ["AA"]); assert.equal(head, undefined);
  for (lines of [[say('{"a":1}')], [say('{"a":1}'), { ...done, done_reason: "length" }], [{ error: "x" }], [say(" ".repeat(300)), done], [say("no"), done]]) await assert.rejects(go());
  status = 400; lines = [{ error: "exceeds the available context size" }]; await assert.rejects(go(), /context size/);
  assert.throws(() => readProvider({ ...p, url: "https://far.example" }), /this Mac only/);
  s.closeAllConnections(); s.close();
});
test("decision models through any address: the list, the name that answers, and what the address ends with", async (c) => {
  let list: unknown = { models: [{ name: "jev-latest" }, { name: "jev-1.16" }] }, by = "jev-1.16", got: string[] = [], status = 200;
  const s = createServer(async (q, r) => { got.push(q.url!); if (q.url === "/api/tags") { r.writeHead(404); return r.end(); } let raw = ""; for await (const b of q) raw += b; r.writeHead(status); const words = String(JSON.parse(raw || "{}").state); r.end(JSON.stringify(q.method === "GET" ? list : { model: by, answers: { colour: { choice: ["red", "green", "blue"].find((c) => words.includes(c)) } } })); });
  await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok)); c.after(() => { s.closeAllConnections(); s.close(); }); const root = `http://127.0.0.1:${(s.address() as any).port}`;
  const p = (style: Style, path: string, models: string[] = []) => readTyped({ id: "p", name: "P", style, url: root + path, models });
  assert.deepEqual(await listModels(p("systemone", "/gate/v1/systemone"), "k"), { models: ["jev-latest", "jev-1.16"], decides: ["jev-latest", "jev-1.16"] }); assert.equal(got.at(-1), "/gate/v1/models");
  const jev = (m: string) => tryModel(p("systemone", "/v1", [m]), "k", m, 2000);
  for (const [m, answers] of [["jev-latest", "jev-1.16"], ["jev-1.16", "typesafe/jev-1.16-20261216"], ["typesafe/jev-1.16", "jev-1.16"]]) { by = answers; const r = await jev(m); assert.equal(r.ok, true, r.text); assert.match(r.text, /can check, but not act/); }
  for (const [m, answers] of [["jev-1.16", "jev-1.15"], ["a/jev-1.16", "b/jev-1.16"], ["jev-latest", ""]]) { by = answers; assert.match((await jev(m)).text, /Another model/, `${m} ${answers}`); }
  // A gateway that passes OpenRouter's list on
  const m = (id: string, kind: string) => ({ id, architecture: { output_modalities: [kind] }, supported_parameters: ["structured_outputs"] }); list = { data: [m("x/talks", "text"), m("typesafe/jev-1.16", "decisions"), m("x/paints", "image")] };
  assert.deepEqual(await listModels(p("chat", "/openrouter/api/v1"), "k"), { models: ["x/talks", "typesafe/jev-1.16"], decides: ["typesafe/jev-1.16"] }); assert.match(got.at(-1)!, /output_modalities=all/);
  status = 404; const no = await tryModel(p("responses", "/v1/responses", ["jev-latest"]), "sk-1", "jev-latest", 2000); assert.ok(no.text.includes(`Asked: ${root}/v1/responses.`), no.text); assert.match(no.text, /style System One/);
  const at = (style: Style, url: string) => readTyped({ id: "p", name: "P", style, url, models: [] }).url;
  assert.equal(at("chat", "https://g.example/v1/chat/completions/"), "https://g.example/v1"); assert.equal(at("anthropic", "https://g.example/a/v1/messages"), "https://g.example/a"); assert.equal(at("anthropic", "https://g.example/v1"), "https://g.example"); assert.equal(at("responses", "https://g.example/v1"), "https://g.example/v1");
  assert.ok(sameServer("https://g.example/a", "https://g.example/b/v1")); for (const o of ["https://h.example/a", "http://g.example/a", "https://g.example:8443/a", "https://g.example.evil/a", ""]) assert.ok(!sameServer("https://g.example/a", o), o);
  assert.equal(readProvider({ id: "p", name: "P", style: "chat", url: "https://g.example/models", models: [] }).url, "https://g.example/models");      // a saved address stays as it is
  const full = Array.from({ length: 10000 }, (_, i) => `m${i}`); assert.ok(withNames(full, ["mine", "m1"]).length <= 10000); assert.ok(withNames(full, ["mine"]).includes("mine")); assert.ok(withNames(full, ["mine", "m9999"]).includes("m9999"));
  const systemone = p("systemone", "/v1", ["jev-1.16"]), role = { provider: "p", model: "jev-1.16" }; assert.equal(readSettings({ providers: [systemone], acts: role, checks: role }).acts, null); assert.deepEqual(readSettings({ providers: [systemone], acts: null, checks: role }).checks, role);
});
test("finding out how a server wants to be asked", async (c) => {
  // `way`: the one path that answers. `list`: where the list is and what it says.
  let way = "", list: Record<string, unknown> = {}, seen: string[] = [], good = "k";
  const s = createServer(async (q, r) => { let raw = ""; for await (const b of q) raw += b; const url = q.url!.split("?")[0]; seen.push(`${q.method} ${url}`); r.setHeader("connection", "close");
    const no = (n: number) => { r.writeHead(n, { "content-type": "application/json" }); r.end("{}"); };
    if ((q.headers["x-api-key"] ?? String(q.headers.authorization).slice(7)) !== good) return no(401);
    if (q.method === "GET") return list[url] ? r.end(JSON.stringify(list[url])) : no(404);
    if (url !== way) return no(404);
    const x = JSON.parse(raw), text = JSON.stringify({ colour: "red", number: Number(/number (\d+)/.exec(raw)?.[1]) }), say = (...e: any[]) => { r.setHeader("content-type", "text/event-stream"); r.end(e.map((o) => `${o.type ? `event: ${o.type}\n` : ""}data: ${JSON.stringify(o)}\n\n`).join("")); };
    if (url.endsWith("/systemone")) return r.end(JSON.stringify({ model: x.model, answers: { colour: { choice: /is (red|green|blue)/.exec(x.state)![1] } } }));
    if (url.endsWith("/chat/completions")) return say({ id: "1", model: x.model, choices: [{ index: 0, delta: { content: text }, finish_reason: "stop" }] });
    if (url.endsWith("/responses")) return say({ type: "response.output_text.delta", delta: text }, { type: "response.completed", response: { status: "completed", model: x.model } });
    say({ type: "message_start", message: { id: "1", type: "message", role: "assistant", model: x.model, content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } }, { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }, { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } }, { type: "content_block_stop", index: 0 }, { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 1 } }, { type: "message_stop" }); });
  await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok)); c.after(() => { s.closeAllConnections(); s.close(); }); const root = `http://127.0.0.1:${(s.address() as any).port}`;
  const go = (path: string, style: Style | "auto" = "auto", names: string[] = [], key = "k") => { seen = []; return findOut({ id: "n", name: "N", url: root + path, style, models: names }, key, names, 3000) as Promise<any>; };
  const data = { data: [{ id: "big" }, { id: "x-mini" }] };
  for (const [typed, right, at, style] of [["/g/v1", "/g/v1/responses", "/g/v1", "responses"], ["/g", "/g/v1/chat/completions", "/g/v1", "chat"], ["/g/v1/chat/completions", "/g/v1/responses", "/g/v1", "responses"], ["/g/v1", "/g/v1/messages", "/g", "anthropic"], ["/g/api", "/g/api/chat/completions", "/g/api", "chat"]] as const) {
    way = right; list = { [`${at}${style === "anthropic" ? "/v1" : ""}/models`]: data }; const r = await go(typed); assert.equal(r.ok, true, `${typed} ${r.text}`); assert.deepEqual([r.provider.style, r.provider.url, r.model, r.provider.listed, r.provider.models.length], [style, root + at, "x-mini", true, 2], typed);
  }
  // A decision server with its own form of list, and one without any list
  way = "/t/v1/systemone"; list = { "/t/v1/models": { models: [{ name: "jev-latest" }] } }; let r = await go("/t/v1/responses"); assert.deepEqual([r.ok, r.provider?.style, r.provider?.decides, r.provider?.url], [true, "systemone", ["jev-latest"], `${root}/t/v1`], r.text);
  assert.equal(seen.filter((x) => x.startsWith("POST")).length, 1);
  // A server that sends the key back as the name of a model
  list = { "/t/v1/models": { models: [{ name: "jev-latest" }, { name: "my sk-echo-1" }] } }; good = "sk-echo-1"; r = await go("/t/v1", "auto", [], "sk-echo-1"); assert.equal(r.ok, true, r.text); assert.ok(!JSON.stringify(r).includes("sk-echo-1")); good = "k";
  list = {}; r = await go("/t/v1", "responses", ["jev-1.16"]); assert.deepEqual([r.ok, r.provider?.style], [true, "systemone"], r.text); r = await go("/t/v1"); assert.match(r.text, /Enter the name of one model/);
  // A saved provider of both kinds whose list only names them stays what it is, and so does a saved address with an unusual end.
  way = "/g/v1/systemone"; list = { "/g/v1/models": { data: [{ id: "talks" }, { id: "judge" }] } }; r = await go("/g/v1", "auto", ["judge"]); assert.deepEqual([r.ok, r.provider?.style, r.provider?.models, r.provider?.decides], [true, "chat", ["talks", "judge"], ["judge"]], r.text);
  way = "/g/v1/systemone"; list = { "/g/v1/models": { data: [{ id: "talks" }, { id: "judge" }] } }; r = await findOut({ id: "n", name: "N", url: `${root}/g/v1`, style: "chat", models: [], decides: ["judge"], saved: true }, "k", ["judge"], 3000); assert.deepEqual([r.ok, r.provider?.style, r.provider?.decides], [true, "chat", ["judge"]], r.text);
  way = "/g/v1/models/chat/completions"; list = {}; r = await findOut({ id: "n", name: "N", url: `${root}/g/v1/models`, style: "chat", models: ["m"], saved: true }, "k", ["m"], 3000); assert.deepEqual([r.ok, r.provider?.url], [true, `${root}/g/v1/models`], r.text);
  // What the person chose is tried alone first.
  way = "/g/v1/chat/completions"; list = { "/g/v1/models": data }; r = await go("/g/v1", "chat", ["big"]); assert.equal(r.ok, true); assert.deepEqual(seen.filter((x) => x.startsWith("POST")), ["POST /g/v1/chat/completions"]);
  r = await go("/g/v1", "auto", [], "bad"); assert.equal(r.ok, false); assert.match(r.text, /refused the key/); assert.ok(!seen.some((x) => x.startsWith("POST")));
  way = "/g/v1/x"; r = await go("/g/v1", "auto", ["big"], "bad"); assert.equal(r.text, "The provider refused the key (401).");
  way = "/nowhere"; r = await go("/g/v1"); assert.equal(r.ok, false); assert.match(r.text, /Nothing worked, tried with x-mini, big/);
  await assert.rejects(findOut({ id: "n", name: "N", url: "http://far.example", style: "auto", models: [] }, "k"), /https/);
});
test("a role is filled in only with a model that can be used, wherever it is offered", () => {
  const P = (id: string, models: string[], decides: string[] = []): Provider => ({ id, name: id, style: "chat", url: "https://g.example", models: [...models, ...decides], decides }), at = (providers: Provider[], ...ids: string[]) => { const { acts, checks } = suggest({ providers, acts: null, checks: null }, (p) => ids.includes(p.id)); return [acts && `${acts.provider}:${acts.model}`, checks && `${checks.provider}:${checks.model}`]; };
  const direct = P("a", ["claude-haiku-5-5"]), gate = P("g", ["gpt-6-luna", "anthropic/claude-haiku-5.5", "claude-haiku-5-5-pro"], ["typesafe/jev-1.9", "typesafe/jev-1.16", "typesafe/jev-latest", "typesafe/jev-router"]);
  assert.deepEqual(at([direct, gate]), [null, null]); assert.deepEqual(at([direct, gate], "g"), ["g:anthropic/claude-haiku-5.5", "g:typesafe/jev-1.16"]); assert.deepEqual(at([direct, gate], "a"), ["a:claude-haiku-5-5", null]);
  assert.deepEqual(at([P("o", ["gpt-6-luna", "jev-1.16"])], "o"), [null, null]); assert.deepEqual(at([P("t", [], ["jev-latest"])], "t"), [null, "t:jev-latest"]);
  // A choice stays, also beside a better known model. One whose provider has no key is none.
  const mine = { provider: "g", model: "gpt-6-luna" }, s = { providers: [direct, gate], acts: mine, checks: { provider: "a", model: "claude-haiku-5-5" } };
  assert.deepEqual(suggest(s, (p) => p.id === "g"), { ...s, acts: mine, checks: { provider: "g", model: "typesafe/jev-1.16" } }); assert.equal(suggest(s, (p) => p.id === "g", false).checks, null);
});

const Q = { system: "s", text: "t", name: "n", schema: {} };
/** What both ways of asking make of a model that does not answer. */
async function failures(style: Style, how: string) {
  const p: Provider = { id: "p", name: "P", style, url: style === "anthropic" || how === "refused" ? base : `${base}/v1`, models: ["m"] };
  if (how === "refused") { const s = createServer(); await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok)); p.url = `http://127.0.0.1:${(s.address() as any).port}`; await new Promise((ok) => s.close(ok)); }
  mode = how;
  const one = await ask(p, "sk-secret", "m", Q, 300).then(() => assert.fail(`${style} ${how}: ask worked`), (e) => modelError("P", e, "sk-secret"));
  const two = await write({ provider: p, key: "sk-secret", model: "m" }, Q, () => {}, new AbortController().signal, 300).then(() => assert.fail(`${style} ${how}: write worked`), (e) => e as ModelError);
  return [one, two];
}
for (const style of ["anthropic", "responses", "chat", "ollama"] as Style[]) test(`${style}: what waiting may help with is told apart from what it cannot help with`, async () => {
  const short = ["429", "529", "503", "drop", "cut off", "silent", "stalled", "refused", ...(style === "ollama" ? [] : ["nothing", "overloaded"])];
  for (const how of short) for (const e of await failures(style, how)) { assert.ok(e instanceof ModelError && e.again, `${how}: ${e.message}`); assert.match(e.message, /^P: /); }
  for (const how of ["401", "400", "redirect", ...(style === "ollama" ? [] : ["quota", "no credit"])]) for (const e of await failures(style, how)) { assert.ok(e instanceof ModelError && !e.again, `${how}: ${e.message}`); assert.ok(!e.message.includes("sk-secret"), how); }
});
test("a failure inside an answer counts like any other, with its wait time and the words of the provider", async () => {
  for (const e of await failures("responses", "failed")) assert.deepEqual([e.message, e.again, e.after], ["P: Slow down, please.", true, 19000]);
  for (const style of ["responses", "chat"] as Style[]) {
    for (const e of await failures(style, "busy inside")) { assert.deepEqual([e.again, e.after], [true, 3000], style); assert.match(e.message, /429/); }
    for (const e of await failures(style, "refused inside")) assert.equal(e.again, false, style);
  }
  const start = performance.now();
  for (const e of await failures("responses", "failed open")) assert.deepEqual([e.message, e.again], ["P: Not this, not even if you try again in a short time.", false]);
  assert.ok(performance.now() - start < 280, "it does not wait for the end of the connection");
  for (const e of await failures("chat", "refused words")) assert.equal(e.again, false);
  for (const e of await failures("chat", "refresh")) assert.equal(e.again, true);
  for (const e of [...await failures("chat", "broke"), ...await failures("anthropic", "broke")]) assert.equal(e.again, false);
  for (const e of await failures("anthropic", "billing")) assert.equal(e.again, false);
});
test("a key never gets into the reason, also not as it is written in JSON", () => {
  assert.equal(modelError("P", new Error(JSON.stringify({ detail: 'key a"b\\c is wrong' })), 'a"b\\c').message, 'P: {"detail":"key [key] is wrong"}.');
  assert.equal(modelError("P", new Error('{"key":"k\\\\tx"}'), "k\tx").message, 'P: {"key":"[key]"}.');
  const key = 'k/a"b\\c+$&', slash = JSON.stringify({ detail: JSON.stringify({ key }).replaceAll("/", "\\/") });
  for (const said of [key, JSON.stringify({ key }), JSON.stringify({ detail: JSON.stringify({ key }) }), slash, `{"key":"${key.replace("/", "\\u002F").replace(/["\\](?!u)/g, "\\$&")}"}`]) { const m = modelError("P", new Error(said), key).message; assert.ok(m.includes("[key]") && !/k\W+a|c\+/.test(m), m); }
});
test("the reason for a pause is a whole sentence, also in the words of a provider", () => {
  assert.equal(modelError("P", new Error("out of memory"), "").message, "P: out of memory."); assert.equal(modelError("P", { status: 401 }, "").message, "P: The provider refused the key (401).");
});
test("the wait time of the provider is read, in seconds, milliseconds or as a date", async () => {
  for (const style of ["anthropic", "responses", "chat", "ollama"] as Style[]) {
    for (const e of await failures(style, "429")) assert.equal(e.after, 7000, style);
    for (const e of await failures(style, "529")) assert.equal(e.after, 1500, style);
    for (const e of await failures(style, "503")) assert.ok(e.after > 27000 && e.after <= 30000, `${style} ${e.after}`);
  }
});
test("the pauses grow, or last as long as the provider asks; it ends after the last one, when it takes too long, and at once for what waiting cannot fix", () => {
  const busy = (after = 0) => new ModelError("P: busy.", true, after), now = Date.now();
  assert.deepEqual(PATIENCE.pauses.map((_, n) => pauseFor(busy(), n, now)), [2000, 4000, 8000, 16000, 32000]); assert.throws(() => pauseFor(busy(), 5, now), /^Error: P: busy\.$/);
  assert.equal(pauseFor(busy(19000), 0, now), 19000); assert.equal(pauseFor(busy(500), 1, now), 4000);
  assert.throws(() => pauseFor(busy(), 1, now - 119000), /^Error: P: busy\.$/); assert.throws(() => pauseFor(busy(600000), 0, now), /^Error: P: busy\. It asks to wait 10 minutes\.$/);
  assert.throws(() => pauseFor(new ModelError("P: refused."), 0, now), /refused/); assert.throws(() => pauseFor(new Error("a mistake in the app"), 0, now), /mistake/);
});
test("only an answer that got too long goes on without a wait; one that was held back does not", async () => {
  const p: Provider = { id: "p", name: "P", style: "chat", url: `${base}/v1`, models: ["m"] };
  for (const [why, early] of [["length", true], ["content_filter", false]] as const) {
    mode = `finish ${why}`; const e = await write({ provider: p, key: "", model: "m" }, Q, () => {}, new AbortController().signal, 2000).then(() => assert.fail("worked"), (e) => e as ModelError);
    assert.deepEqual([e.early, e.again, e.message], [early, false, `P: The model stopped early (${why}).`]);
  }
});
test("every request to a model is counted before it goes out, and one that the count refuses is not sent", async () => {
  let n = 0; const count = () => { n++; }, no = () => { throw new Error("the limit"); }, none = new AbortController().signal;
  for (const style of ["anthropic", "responses", "chat", "ollama"] as Style[]) {
    const provider: Provider = { id: "p", name: "P", style, url: style === "anthropic" ? base : `${base}/v1`, models: ["m"] }, m = { provider, key: "", model: "m" };
    mode = "drop"; seen = []; n = 0;
    await assert.rejects(ask(provider, "", "m", Q, 1000, undefined, count)); await assert.rejects(write({ ...m, spend: count }, Q, () => {}, none, 1000)); await assert.rejects(real({ ...m, spend: count }, Q, 1000, none));
    assert.deepEqual([n, seen.length], [3, 3], `${style}: a call that fails counts, too`);
    seen = [];
    await assert.rejects(ask(provider, "", "m", Q, 1000, undefined, no), /the limit/); await assert.rejects(write({ ...m, spend: no }, Q, () => {}, none, 1000), /^Error: the limit$/); await assert.rejects(real({ ...m, spend: no }, Q, 1000, none), /the limit/);
    assert.equal(seen.length, 0, style);
  }
  // A second request inside one question is a call of its own.
  mode = "stuck once"; seen = []; n = 0; await ask({ id: "p", name: "P", style: "chat", url: `${base}/v1`, models: ["m"] }, "", "m", Q, 3000, undefined, count).catch(() => {});
  assert.deepEqual([n, seen.length], [2, 2]);
  mode = "drop"; seen = []; n = 0; const jev: Provider = { id: "p", name: "P", style: "systemone", url: `${base}/v1`, models: [], decides: ["jev-1.16"] };
  await assert.rejects(decide(jev, "", "jev-1.16", "x", {}, 1000, undefined, count));
  const check = judgeWith({ provider: jev, key: "", model: "jev-1.16", spend: count }, () => "job", []);
  await check({ label: "Pay", role: "button", page: "p", query: "", href: "", submits_to: "", form: [], dialog: "", near: "" } as any, none, { do: "click" });
  assert.deepEqual([n, seen.length], [2, 2]);
  seen = []; await assert.rejects(decide(jev, "", "jev-1.16", "x", {}, 1000, undefined, no), /the limit/); assert.equal(seen.length, 0);
});
test("what a request took is read from every style of answer, and estimated and marked where the provider says nothing", async (c) => {
  let how = "usage"; const got: any[] = [];
  const s = createServer(async (q, r) => {
    let raw = ""; for await (const b of q) raw += b; const x = JSON.parse(raw); got.push(x);
    if (/^\d+$/.test(how)) { r.writeHead(Number(how), { "content-type": "application/json" }); return r.end("{}"); }
    if (how.startsWith("broke")) {
      // The stream says what it took, mostly nothing yet, and breaks off.
      const none = how === "broke 0/0", events = q.url!.endsWith("/v1/messages")
        ? [{ type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "m", content: [], stop_reason: null, usage: { input_tokens: none ? 0 : 5, output_tokens: none ? 0 : 1 } } }, { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }, { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "x".repeat(40) } }]
        : [{ id: "c", object: "chat.completion.chunk", choices: [{ index: 0, delta: { content: "x".repeat(40) } }] }, { id: "c", object: "chat.completion.chunk", choices: [], usage: { prompt_tokens: 0, completion_tokens: 0, cost: 0 } }];
      r.writeHead(200, { "content-type": "text/event-stream" }); r.write(events.map((o: any) => `${o.type ? `event: ${o.type}\n` : ""}data: ${JSON.stringify(o)}\n\n`).join("")); return void setTimeout(() => r.destroy(), 30);
    }
    if (how === "zero") { r.writeHead(200, { "content-type": "text/event-stream" }); return r.end([{ id: "c", object: "chat.completion.chunk", choices: [{ index: 0, delta: { content: "{}" }, finish_reason: "stop" }] }, { id: "c", object: "chat.completion.chunk", choices: [], usage: { prompt_tokens: 0, completion_tokens: 0 } }].map((o) => `data: ${JSON.stringify(o)}\n\n`).join("")); }
    if (how === "strict" && x.stream_options) { r.writeHead(400, { "content-type": "application/json" }); return r.end(JSON.stringify({ error: { message: "Unrecognized request argument: stream_options" } })); }
    const usage = how !== "silent" && how !== "strict", send = (...all: any[]) => { r.writeHead(200, { "content-type": "text/event-stream" }); r.end(all.map((o) => `${o.type ? `event: ${o.type}\n` : ""}data: ${JSON.stringify(o)}\n\n`).join("")); };
    if (q.url === "/api/chat") return r.end(JSON.stringify({ model: "m", message: { content: "{}" }, done: true, done_reason: "stop", ...(usage ? { prompt_eval_count: 11, eval_count: 3 } : {}) }) + "\n");
    if (q.url!.endsWith("/systemone")) return r.end(JSON.stringify({ model: "jev-1.16", answers: {}, ...(usage ? { usage: { prompt_tokens: 40, completion_tokens: 2, cost: 0.001 } } : {}) }));
    if (q.url!.endsWith("/v1/messages")) return send({ type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "m", content: [], stop_reason: null, usage: { input_tokens: 5, cache_read_input_tokens: 6, output_tokens: 1 } } }, { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }, { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "{}" } }, { type: "content_block_stop", index: 0 }, { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 7 } }, { type: "message_stop" });
    if (q.url!.endsWith("/responses")) return send({ type: "response.output_text.delta", delta: "{}", item_id: "i", output_index: 0, content_index: 0, sequence_number: 1 }, { type: "response.completed", sequence_number: 2, response: { id: "r", model: "m", status: "completed", output: [], ...(usage ? { usage: { input_tokens: 20, output_tokens: 4, cost: 0.002 } } : {}) } });
    send({ id: "c", object: "chat.completion.chunk", choices: [{ index: 0, delta: { content: "{}" }, finish_reason: "stop" }] }, ...(usage ? [{ id: "c", object: "chat.completion.chunk", choices: [], usage: { prompt_tokens: 30, completion_tokens: 9, cost: 0.003, ...(how === "byok" ? { is_byok: true, cost_details: { upstream_inference_cost: 0.02 } } : {}) } }] : []));
  });
  await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok)); c.after(() => { s.closeAllConnections(); s.close(); }); const root = `http://127.0.0.1:${(s.address() as any).port}`, none = new AbortController().signal;
  const told: any[] = [], spend = () => (u: any) => { told.push(u); }, one = { system: "s".repeat(400), text: "t".repeat(400), name: "n", schema: {} };
  const p = (style: Style): Provider => ({ id: "p", name: "P", style, url: style === "anthropic" ? root : `${root}/v1`, models: ["m"] });
  const took = async (style: Style) => { told.length = 0; await ask(p(style), "", "m", one, 2000, undefined, spend); await write({ provider: p(style), key: "", model: "m", spend }, one, () => {}, none, 2000); return told; };
  assert.deepEqual(await took("anthropic"), Array(2).fill({ input: 11, output: 7, read: 6 }));
  assert.deepEqual(await took("responses"), Array(2).fill({ input: 20, output: 4, cost: 0.002 }));
  assert.deepEqual(await took("chat"), Array(2).fill({ input: 30, output: 9, cost: 0.003 }));
  assert.deepEqual(await took("ollama"), Array(2).fill({ input: 11, output: 3 }));
  assert.deepEqual(got.filter((x) => x.stream_options).map((x) => x.stream_options), Array(2).fill({ include_usage: true }));
  told.length = 0; await decide({ id: "p", name: "P", style: "systemone", url: `${root}/v1`, models: [] }, "", "jev-1.16", "x", {}, 2000, undefined, spend); assert.deepEqual(told, [{ input: 40, output: 2, cost: 0.001 }]);
  // With an own key at OpenRouter it charges a fee only; the rest is paid to the provider behind it.
  how = "byok"; assert.deepEqual(await took("chat"), Array(2).fill({ input: 30, output: 9, cost: 0.003 + 0.02 }));
  // Nothing said: about a token for four characters, and it is marked.
  how = "silent"; assert.deepEqual(await took("chat"), Array(2).fill({ input: 200, output: 1, guessed: true }));
  // A picture counts, too, and so does a request that was cut off.
  told.length = 0; const stop = new AbortController(); await write({ provider: p("chat"), key: "", model: "m", spend }, { ...one, image: { type: "image/jpeg", base64: "AAAA" } }, () => stop.abort(), stop.signal, 2000); assert.deepEqual(told, [{ input: 1800, output: 1, guessed: true }]);
  // A gateway that gives up may still have passed the request on: it is not free.
  how = "504"; told.length = 0; await assert.rejects(ask(p("chat"), "", "m", one, 2000, undefined, spend)); await assert.rejects(write({ provider: p("anthropic"), key: "", model: "m", spend }, one, () => {}, none, 2000)); assert.deepEqual(told, Array(2).fill({ input: 200, output: 0, guessed: true }));
  // Free is only what surely never reached the model: a request the provider turned down, or one that got no connection.
  const both = async () => { told.length = 0; await assert.rejects(ask(p("chat"), "", "m", one, 2000, undefined, spend)); await assert.rejects(write({ provider: p("anthropic"), key: "", model: "m", spend }, one, () => {}, none, 2000)); return told; };
  for (how of ["400", "401", "403", "404", "429"]) assert.deepEqual(await both(), Array(2).fill({ input: 0, output: 0 }), how);
  for (how of ["408", "409", "499", "500"]) assert.deepEqual(await both(), Array(2).fill({ input: 200, output: 0, guessed: true }), how);
  const gone = createServer(); await new Promise<void>((ok) => gone.listen(0, "127.0.0.1", ok)); const port = (gone.address() as any).port; await new Promise((ok) => gone.close(ok));
  told.length = 0; for (const style of ["chat", "anthropic", "ollama"] as const) await assert.rejects(ask({ ...p(style), url: `http://127.0.0.1:${port}/v1` }, "", "m", one, 2000, undefined, spend)); assert.deepEqual(told, Array(3).fill({ input: 0, output: 0 }));
  // A stream that breaks off is never free, also if it said so.
  const cut = async (style: Style) => { told.length = 0; await write({ provider: p(style), key: "", model: "m", spend }, one, () => {}, none, 2000).catch(() => {}); return told; };
  how = "broke 0/0"; assert.deepEqual(await cut("chat"), [{ input: 200, output: 10, guessed: true }]); assert.deepEqual(await cut("anthropic"), [{ input: 200, output: 10, guessed: true }]);
  how = "broke after a count"; assert.deepEqual(await cut("anthropic"), [{ input: 5, output: 10, guessed: true }]);
  // Zero for a request that was answered is no count either.
  how = "zero"; assert.deepEqual(await took("chat"), Array(2).fill({ input: 200, output: 1, guessed: true }));
  how = "401";
  // A server that does not know the question about usage is asked again without it. Both requests count.
  how = "strict"; assert.deepEqual(await took("chat"), [{ input: 0, output: 0 }, { input: 200, output: 1, guessed: true }, { input: 200, output: 1, guessed: true }]);   // the second question knows it
});
test("the price of a model: what the person entered, else the list of a provider whose unit is known, else nobody knows", () => {
  const p = (style: Style, url: string, more: object = {}): Provider => ({ id: "p", name: "P", style, url, models: ["m", "other"], ...more });
  const listed = p("chat", "https://openrouter.ai/api/v1", { prices: { m: [1, 5] } });
  assert.deepEqual(priceOf(listed, "m"), { input: 1, output: 5 });
  assert.deepEqual(priceOf(listed, "m", [2, 3]), { input: 2, output: 3 });
  assert.equal(priceOf(listed, "other"), null);
  assert.deepEqual(priceOf(p("chat", "https://openrouter.ai/api/v1", { prices: { m: [1, 5, 0.1, 1.25] } }), "m"), { input: 1, output: 5, read: 0.1, write: 1.25 });
  // Anthropic itself prices its cache from the input price: a read a tenth of it, a write a quarter more.
  assert.deepEqual(priceOf(p("anthropic", "https://api.anthropic.com/v1"), "m", [4, 20]), { input: 4, output: 20, read: 0.4, write: 5 });
  assert.deepEqual(priceOf(p("anthropic", "https://gate.example/v1"), "m", [4, 20]), { input: 4, output: 20 });
  // An address on this Mac is not free by itself: what answers there may pass the calls on.
  for (const local of [p("ollama", "http://localhost:11434"), p("chat", "http://localhost:4000/v1")]) { assert.equal(priceOf(local, "m"), null); assert.deepEqual(priceOf(local, "m", [0, 0]), { input: 0, output: 0 }); }
  // Only OpenRouter itself is known to mean dollars, not a server that has its name somewhere in the address.
  assert.equal(sendsCost(listed), true); assert.equal(sendsCost(p("chat", "https://eu.openrouter.ai/api/v1")), true);
  for (const url of ["https://api.openai.com/v1", "https://gate.example/openrouter/v1", "https://openrouter.ai.example/v1", "https://notopenrouter.ai/v1", "http://127.0.0.1:1/openrouter"]) { assert.equal(sendsCost(p("chat", url)), false, url); assert.equal(priceOf(p("chat", url, { prices: { m: [1, 5] } }), "m"), null, url); }
});
test("prices are read from the list of OpenRouter alone, per million tokens, and stay with it", async (c) => {
  const real = globalThis.fetch; c.after(() => { globalThis.fetch = real; });
  const m = (id: string, pricing?: object) => ({ id, architecture: { output_modalities: ["text"] }, supported_parameters: ["structured_outputs"], pricing });
  globalThis.fetch = (async () => new Response(JSON.stringify({ data: [m("a/one", { prompt: "0.000001", completion: "0.000005" }), m("a/cached", { prompt: "0.000001", completion: "0.000005", input_cache_read: "0.0000001", input_cache_write: "0.00000125" }), m("a/varies", { prompt: "-1", completion: "-1" }), m("a/none")] }))) as typeof fetch;
  const p: Provider = { id: "p", name: "P", style: "chat", url: "https://openrouter.ai/api/v1", models: [] }, got = await listModels(p, "k");
  assert.deepEqual(got.prices, { "a/one": [1, 5], "a/cached": [1, 5, 0.1, 1.25] });
  assert.deepEqual(readProvider({ ...p, ...got }).prices, got.prices);
  assert.equal((await listModels({ ...p, url: "https://gate.example/openrouter/v1" }, "k")).prices, undefined);
  assert.ok(!("prices" in readProvider({ ...p, models: ["a/one"], prices: { "a/one": [1, -5], "a/two": [1, 1], x: "7" } })));
});
