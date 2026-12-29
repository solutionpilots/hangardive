// Providers against a server in this file. No real provider is called.
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { after, before, test } from "node:test";
import { DEFAULTS, readSettings, readUrl, tryModel, warnings, type Provider, type Style, sameModel, listModels, decide, decidesOnly, ask, readProvider } from "../src/core/models.ts";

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
    if (mode === "stuck" || (mode === "stuck once" && seen.length === 1)) { r.writeHead(200, { "content-type": "text/event-stream" }); r.write(`data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", choices: [{ index: 0, delta: { content: '{"colour":"red"' + " ".repeat(300) }, finish_reason: null }] })}\n\n`); return; }
    const image = flat.match(/iVBOR[A-Za-z0-9+/=]+/)![0], number = Number(flat.match(/number (\d+)/)![1]);
    const colour = mode === "blind" ? { red: "blue", green: "red", blue: "green" }[look(image)] : look(image);
    const out = mode === "prose" ? "The colour is red." : mode === "other" ? '{"colour":"red"}' : mode === "more" ? JSON.stringify({ colour, number, extra: 1 }) : JSON.stringify({ colour, number }), half = [out.slice(0, 8), out.slice(8)];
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
  assert.deepEqual(readSettings(structuredClone(DEFAULTS)), DEFAULTS); assert.deepEqual(warnings(DEFAULTS), []);
  const s = readSettings({ ...DEFAULTS, providers: [DEFAULTS.providers[0]] }); assert.equal(s.checks, null); assert.match(warnings(s).join(), /checks/);
  assert.match(warnings({ ...DEFAULTS, checks: DEFAULTS.acts }).join(), /same model/);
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
