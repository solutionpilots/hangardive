// Voice input: what the person is asked before a recording leaves or anything is loaded, the way to a provider (a fake one on this Mac), and that no page of the app gets the microphone.
// The speech models are small made-up ones from the fake server, the recogniser is test/bin/fake-parakeet. Nothing is loaded from anywhere else.
// The last test needs the helper (scripts/build.sh); it reads a generated file, never the microphone.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { createHash } from "node:crypto";
import { LOCAL_MODELS, localModels, PARAKEET, sizeOf, SpeechStore, type SpeechModel } from "../src/core/speech-model.ts";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, test } from "node:test";
import { setLanguage } from "../src/text/index.ts";
import { leftEnglish } from "./english.ts";
import { DEFAULTS, listModels, type Provider } from "../src/core/models.ts";
import { CALLS } from "../src/core/work.ts";
import { boxQuestion, MINUTES, NO_VOICE, readVoice, refuseMedia, speechModels, transcribe, Voice, wav, wordsNote, type Deps, type Recording, type VoiceChoice } from "../src/core/voice.ts";
import { FRESH, readSaved } from "../src/app/saved.ts";
import { macVoice, recogniser } from "../src/platform/voice-mac.ts";
import { guardDialogs, onPrompt } from "../src/platform/prompts.ts";
import { present } from "../src/platform/presence-mac.ts";
import { deleteKeychain, listOnePassword, openKeychain, saveKeychain } from "../src/platform/logins-mac.ts";

const calls: { url: string; headers: IncomingMessage["headers"]; body: Buffer }[] = [];
let move = "", plain_ = "";      // where the fake server sends the next request on to, and what it answers as plain text
const FILES: Record<string, string> = { "Encoder.mlmodelc/weights/weight.bin": "w".repeat(5000), "vocab.json": "{}" };
const server = createServer((q, r) => {
  const parts: Buffer[] = []; q.on("data", (d) => parts.push(d)); q.on("end", () => {
    calls.push({ url: q.url!, headers: q.headers, body: Buffer.concat(parts) });
    if (q.url!.startsWith("/model/")) { const name = q.url!.slice(7); if (name in FILES) return r.end(FILES[name]); r.writeHead(404); return r.end(); }
    if (move) { r.writeHead(307, { location: move }); return r.end(); }
    if (plain_) { r.setHeader("content-type", "text/plain"); return r.end(plain_); }
    r.setHeader("content-type", "application/json");
    r.end(JSON.stringify(q.url!.includes("/models") ? { data: ["gpt-6-luna", "whisper-1", "gpt-4o-mini-transcribe", "gpt-4o-realtime-transcribe", "gpt-4o-transcribe-diarize", "tts-1"].map((id) => ({ id })).concat(q.url!.includes("output_modalities=transcription") ? [{ id: "deepgram/nova-3" }, { id: "x/voxtral:batch" }] : []) } : { text: " Open the orders page. " }));
  });
});
await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok)); after(() => server.close());
const at = `http://127.0.0.1:${(server.address() as any).port}/v1`;
const provider: Provider = { id: "fake", name: "Fake", style: "chat", url: at, models: [] };

/** A recorder that has heard one second when it is stopped, and everything around it. */
function world(choice: Partial<VoiceChoice> = {}, o: { missing?: string; yes?: boolean; os?: boolean; installed?: boolean } = {}) {
  const w = { choice: { ...NO_VOICE, kind: "model", local: "tiny", ...choice } as VoiceChoice, asked: [] as string[], done: [] as string[], installed: o.installed ?? true, yes: o.yes ?? true, provider: { ...provider }, key: "secret", voice: null as unknown as Voice, deps: null as unknown as Deps, listen: () => w.voice.listen((s) => { if (s.stage === "recording") w.done.push(`to ${s.to}`); }) };
  const record = (): Recording => {
    let end!: (b: Buffer) => void, fail!: (e: Error) => void; const audio = new Promise<Buffer>((ok, no) => { end = ok; fail = no; });
    w.done.push("record");
    return { started: Promise.resolve(), audio, stop: () => { w.done.push("stop"); end(Buffer.alloc(32000, 1)); }, kill: () => fail(new Error("killed")) };
  };
  const deps: Deps = {
    choice: () => w.choice, agree: async (address) => { w.choice = { ...w.choice, agreed: address }; },
    provider: async () => ({ provider: w.provider, key: w.key }), account: () => JSON.stringify([w.provider.url, w.provider.style, w.key]), ask: async (message) => { w.asked.push(message); return w.yes; }, record,
    apple: { status: async () => ({ os: o.os ?? true, language: "en_US", installed: w.installed }), load: async () => { w.done.push("load"); w.installed = true; }, transcribe: async () => { w.done.push("apple"); return "apple words"; } },
    local: { missing: async () => o.missing ?? "", transcribe: async (id, _, words) => { w.done.push(`${id} ${words.join("+")}`.trim()); return "local words"; } },
  };
  w.voice = new Voice(deps); w.deps = deps;
  return w;
}
const tick = () => new Promise((ok) => setTimeout(ok, 30));
async function said(w: ReturnType<typeof world>) { const r = w.listen(); await tick(); w.voice.stop(); return r; }

test("off until the person has chosen: nothing is recorded", async () => {
  assert.equal(NO_VOICE.kind, "");
  const w = world({ kind: "" }); await assert.rejects(w.listen(), /Settings, Voice/); assert.deepEqual(w.done, []);
});
test("a model on this Mac: it gets the list of words, nothing is asked and nothing goes out", async () => {
  const w = world({ words: ["Zynqora", "Quiring"] }), before = calls.length;
  assert.equal(await said(w), "local words");
  assert.deepEqual([w.asked, w.done, calls.length - before], [[], ["record", "to This Mac", "stop", "tiny Zynqora+Quiring"], 0]);
});
test("a model on this Mac that is not there: a sentence that says what to do, and nothing is recorded", async () => {
  const w = world({}, { missing: "Download the speech model first." });
  await assert.rejects(w.listen(), /Download the speech model/); assert.deepEqual(w.done, []);
});
test("Apple on this Mac: asked before a language is loaded, and before macOS 26 nothing happens", async () => {
  const no = world({ kind: "apple" }, { installed: false, yes: false });
  assert.equal(await no.listen(), ""); assert.match(no.asked[0], /Load .*English/); assert.deepEqual(no.done, []);
  const yes = world({ kind: "apple" }, { installed: false });
  assert.equal(await said(yes), "apple words"); assert.deepEqual(yes.done.slice(0, 2), ["load", "record"]);
  const old = world({ kind: "apple" }, { os: false }); await assert.rejects(old.listen(), /needs macOS 26/); assert.deepEqual(old.done, []);
});
test("a provider: asked once before the first recording, again for another address, and not sent without a yes", async () => {
  const no = world({ kind: "provider", to: "fake", model: "whisper-1" }, { yes: false }), before = calls.length;
  assert.equal(await no.listen(), "");
  assert.match(no.asked[0], /Send .*Fake/); assert.deepEqual([no.done, calls.length - before, no.choice.agreed], [[], 0, ""]);
  const w = world({ kind: "provider", to: "fake", model: "whisper-1" });
  assert.equal(await said(w), "Open the orders page.");
  assert.equal(w.choice.agreed, `${at}/audio/transcriptions`);
  await said(w); assert.equal(w.asked.length, 1);
  w.provider = { ...provider, url: at.replace("/v1", "/v2") };
  await said(w); assert.equal(w.asked.length, 2); assert.equal(calls.at(-1)!.url, "/v2/audio/transcriptions");
});
test("the questions before the first recording are in the chosen language, each with a yes and a no", async () => {
  for (const lang of ["en", "de"] as const) for (const choice of [{ kind: "provider", to: "fake", model: "whisper-1" }, { kind: "apple" }] as const) {
    const w = world(choice, { installed: false }), boxes: any[] = [];
    w.deps.ask = boxQuestion(async (q) => { boxes.push(q); return { response: 1 }; });
    setLanguage(lang);
    try { assert.equal(await w.listen(), ""); } finally { setLanguage("en"); }
    const said = [boxes[0].message, boxes[0].detail, ...boxes[0].buttons];
    assert.deepEqual([boxes.length, boxes[0].defaultId, boxes[0].cancelId, w.done], [1, 1, 1, []]);
    if (lang === "de") assert.deepEqual(leftEnglish(...said), []);
    else assert.match(said.join("\n"), choice.kind === "apple" ? /Load [^]*English[^]*\nCancel$/ : /Send [^]*Fake[^]*\nSend Recordings\nCancel$/);
    if (lang === "de") assert.match(said.join("\n"), choice.kind === "apple" ? /Englisch[^]*\nAbbrechen/ : /Fake[^]*\nAbbrechen/);
  }
});
test("cancel: nothing is sent, also while the question is open", async () => {
  const w = world({ kind: "provider", to: "fake", model: "whisper-1" }), before = calls.length;
  const r = w.listen(); await tick(); w.voice.cancel();
  assert.equal(await r, ""); assert.equal(calls.length, before);
  const early = world({ kind: "provider", to: "fake", model: "whisper-1" });
  const s = early.listen(); early.voice.cancel();
  assert.equal(await s, ""); assert.deepEqual(early.done, []);
});
const CHANGES: [string, (w: ReturnType<typeof world>) => void][] = [
  ["off", (w) => { w.choice = { ...w.choice, kind: "" }; }], ["this Mac", (w) => { w.choice = { ...w.choice, kind: "model" }; }], ["another model", (w) => { w.choice = { ...w.choice, model: "other" }; }],
  ["other words", (w) => { w.choice = { ...w.choice, words: ["new"] }; }], ["another address", (w) => { w.provider = { ...w.provider, url: at.replace("/v1", "/v2") }; }], ["another key", (w) => { w.key = "other"; }],
];
test("a change of the voice setting, the provider, its address or its key ends the recording, and nothing is sent", async () => {
  for (const [what, change] of CHANGES) {
    const before = calls.length, told = world({ kind: "provider", to: "fake", model: "whisper-1" }), r = told.listen(); await tick();
    change(told); told.voice.check();
    assert.equal(await Promise.race([r, tick().then(() => "still recording")]), "", what); assert.equal(calls.length, before, what);
    // Also if nobody said so: what counts now is compared right before sending.
    const untold = world({ kind: "provider", to: "fake", model: "whisper-1" }), q = untold.listen(); await tick();
    change(untold); untold.voice.stop();
    assert.equal(await q, "", what); assert.equal(calls.length, before, what);
  }
});
test("a yes that comes after the recording was thrown away is not kept", async () => {
  const w = world({ kind: "provider", to: "fake", model: "whisper-1" }); let answer!: (yes: boolean) => void;
  (w.voice as any).deps.ask = () => new Promise<boolean>((ok) => { answer = ok; });
  const r = w.listen(); await tick(); w.voice.cancel(); answer(true);
  assert.equal(await r, ""); assert.equal(w.choice.agreed, "");
});
test("no transcript in a log, also if the environment asks the library for one", async (t) => {
  const lines: string[] = []; for (const f of ["log", "debug", "info", "warn", "error"] as const) t.mock.method(console, f, (...a: unknown[]) => { lines.push(JSON.stringify(a)); });
  process.env.OPENAI_LOG = "debug"; plain_ = "my secret words";
  try { await assert.rejects(transcribe(provider, "secret", "whisper-1", Buffer.alloc(3200), ["Zynqora"]), /no text/); } finally { delete process.env.OPENAI_LOG; plain_ = ""; }
  assert.doesNotMatch(lines.join(), /secret words|Zynqora/);
});
test("after five minutes the recording stops by itself and becomes text", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const w = world(), r = w.listen();
  for (let i = 0; i < 20; i++) await Promise.resolve();
  t.mock.timers.tick(MINUTES * 60000 - 1); assert.ok(!w.done.includes("stop"));
  t.mock.timers.tick(1);
  assert.equal(await r, "local words");
});
test("to a provider: a WAV file with the model and the key, and never on to another address", async () => {
  const pcm = Buffer.alloc(3200, 7);
  assert.equal(await transcribe(provider, "secret", "whisper-1", pcm), "Open the orders page.");
  const c = calls.at(-1)!;
  assert.equal(c.url, "/v1/audio/transcriptions"); assert.equal(c.headers.authorization, "Bearer secret");
  assert.ok(c.body.includes(wav(pcm)) && c.body.includes("whisper-1"));
  assert.equal(wav(pcm).subarray(0, 4).toString(), "RIFF"); assert.equal(wav(pcm).readUInt32LE(24), 16000);
  const before = calls.length; move = `${at}/elsewhere`;
  try { await assert.rejects(transcribe(provider, "secret", "whisper-1", pcm)); } finally { move = ""; }
  assert.equal(calls.length, before + 1);
});
test("the list of words goes to a provider in the field its model has for it", async () => {
  const sent = async (p: Provider, model: string) => { await transcribe(p, "secret", model, Buffer.alloc(3200), ["Zynqora", "Quiring"]); return calls.at(-1)!.body.toString("latin1"); };
  assert.match(await sent(provider, "whisper-1"), /name="prompt"\r\n\r\nZynqora, Quiring/);
  const newer = await sent(provider, "gpt-transcribe");
  assert.ok(newer.includes('name="keywords[]"\r\n\r\nZynqora') && newer.includes('name="keywords[]"\r\n\r\nQuiring') && !newer.includes('name="prompt"'));
  const router = { ...provider, url: at.replace("/v1", "/openrouter/v1") };
  assert.match(await sent(router, "openai/whisper-1"), /name="prompt"/);
  assert.doesNotMatch(await sent(router, "deepgram/nova-3"), /Zynqora/);      // some refuse a field they do not know
  assert.doesNotMatch(await transcribe(provider, "secret", "whisper-1", Buffer.alloc(3200)).then(() => calls.at(-1)!.body.toString("latin1")), /name="prompt"/);
});
test("the app says which choice cannot use the list", () => {
  const c = { ...NO_VOICE, words: ["Zynqora"] };
  assert.match(wordsNote({ ...c, kind: "apple" }), /cannot use/);
  assert.equal(wordsNote({ ...c, kind: "model", local: PARAKEET.id }, undefined, PARAKEET), "");
  assert.match(wordsNote({ ...c, kind: "model" }, undefined, { ...PARAKEET, words: false }), /cannot use/);
  const router = { ...provider, url: "https://openrouter.ai/api/v1" };
  assert.match(wordsNote({ ...c, kind: "provider", model: "deepgram/nova-3" }, router), /cannot use/);
  assert.equal(wordsNote({ ...c, kind: "provider", model: "whisper-1" }, provider), "");
});
test("models for speech have a list of their own and are not offered for acting or checking", async () => {
  assert.deepEqual(await speechModels(provider, "secret"), ["gpt-4o-mini-transcribe", "whisper-1"]);
  assert.deepEqual((await listModels({ ...provider, url: at }, "secret")).models, ["gpt-6-luna"]);
  // OpenRouter says itself which models turn speech into text, whatever their names.
  const all = await speechModels({ ...provider, url: at.replace("/v1", "/openrouter/v1") }, "secret");
  assert.ok(calls.at(-1)!.url.endsWith("/models?output_modalities=transcription"));
  assert.ok(all.includes("deepgram/nova-3") && !all.includes("x/voxtral:batch"));
});
test("the choice is kept in the settings, and a damaged one means this Mac without any yes", () => {
  const voice = { kind: "provider", local: "", to: "fake", model: "whisper-1", lang: "", words: ["Zynqora"], agreed: "https://x.example/v1/audio/transcriptions" };
  assert.deepEqual(readSaved(JSON.stringify({ more: { voice } })).more.voice, voice);
  assert.deepEqual(readSaved(JSON.stringify({ more: {} })).more.voice, NO_VOICE);
  assert.deepEqual(readVoice({ kind: "cloud", to: 7, agreed: {}, words: 7 }), NO_VOICE);
});
test("settings of 0.4.0, without voice and without limits, are read as before", () => {
  const { voice, calls, money, prices, ...old } = FRESH, read = readSaved(JSON.stringify({ settings: DEFAULTS, keys: {}, more: old }));
  assert.deepEqual(read.lost, []); assert.deepEqual(read.more, FRESH); assert.deepEqual([voice, calls, money, prices], [NO_VOICE, CALLS, null, {}]);
});
test("no page of the app gets the microphone or the camera", () => {
  let request!: (c: unknown, what: string, done: (ok: boolean) => void) => void, check!: (c: unknown, what: string) => boolean;
  refuseMedia({ setPermissionRequestHandler: (f: any) => { request = f; }, setPermissionCheckHandler: (f: any) => { check = f; } });
  const asked = (what: string) => { let ok: boolean | undefined; request(null, what, (x) => { ok = x; }); return [ok, check(null, what)]; };
  assert.deepEqual(asked("media"), [false, false]);
  assert.deepEqual(asked("clipboard-sanitized-write"), [true, true]);      // Copy still works
});

test("whatever dialog of the app or of macOS opens, it ends the recording first, the question of the recording itself does not", async () => {
  const box = { showMessageBox: async () => ({ response: 0 }), showMessageBoxSync: () => 0, showOpenDialog: async () => ({}), showSaveDialog: async () => ({}) };
  guardDialogs(box);
  const bin = mkdtempSync(join(tmpdir(), "prompt-")); process.on("exit", () => rm(bin));
  writeFileSync(join(bin, "HangarDive"), "#!/bin/sh\necho {}\n"); chmodSync(join(bin, "HangarDive"), 0o755);
  const signal = new AbortController().signal, env = { ...process.env }; process.env.HANGARDIVE_TEST_PAGE = "1"; process.env.HANGARDIVE_OP = join(bin, "HangarDive");
  const prompts: [string, () => unknown][] = [...Object.entries(box).map(([name, f]) => [name, f] as [string, () => unknown]),
    ["Touch ID", () => present({ bin } as any, "why", signal)], ["the Keychain", () => openKeychain({ bin } as any, "id", "why", signal)], ["saving a login", () => saveKeychain({ bin } as any, "id", { user: "u", password: "p", code: "" })], ["deleting a login", () => deleteKeychain({ bin } as any, "id")], ["1Password", () => listOnePassword("", signal).catch(() => {})]];
  for (const [what, open] of prompts) {
    const w = world({ kind: "provider", to: "fake", model: "whisper-1" }), before = calls.length; onPrompt(() => w.voice.interrupt());
    w.deps.ask = async () => (await box.showMessageBox()).response === 0;      // the question before the first recording is a dialog, too
    const r = w.listen(); await tick(); assert.deepEqual(w.done, ["record", "to Fake"], what);
    await open();
    assert.equal(await Promise.race([r, tick().then(() => "still recording")]), "", what); assert.equal(calls.length, before, what);
  }
  onPrompt(() => {}); process.env = env;
});
const sha = (t: string) => createHash("sha256").update(t).digest("hex");
const tiny: SpeechModel = { id: "tiny", folder: "tiny-model", program: "tiny", words: true, name: "Tiny", license: "none", about: "", from: `${at.replace("/v1", "/model")}/`, files: Object.entries(FILES).map(([path, t]) => ({ path, size: t.length, sha256: sha(t) })) };
const plain = (url: string, signal: AbortSignal) => fetch(url, { signal });
function store(model = tiny) { const dir = mkdtempSync(join(tmpdir(), "speech-")); process.on("exit", () => rm(dir)); return { dir, s: new SpeechStore(dir, model, plain) }; }

test("the speech model: loaded file by file, checked, then there as a whole, and deleted again", async () => {
  const { dir, s } = store(), seen: number[] = [];
  assert.equal(s.installed, false);
  await s.load((done) => seen.push(done));
  assert.equal(s.installed, true); assert.equal(seen.at(-1), sizeOf(tiny));
  assert.equal(readFileSync(join(dir, "tiny-model", "vocab.json"), "utf8"), "{}");
  s.remove(); assert.equal(s.installed, false); assert.ok(!existsSync(join(dir, "tiny-model")));
});
test("the speech model: a file with another checksum is refused and nothing counts as installed", async () => {
  for (const at of [0, 1]) {
    const bad = { ...tiny, files: tiny.files.map((f, i) => (i === at ? { ...f, sha256: "0".repeat(64) } : f)) };
    const { dir, s } = store(bad);
    await assert.rejects(s.load(), /does not match/); assert.equal(s.installed, false); assert.ok(!existsSync(join(dir, "tiny-model")));
    assert.ok(!existsSync(join(dir, "tiny-model.part", bad.files[at].path)));
  }
});
test("the speech model: one fixed version of each in the list, every file with a checksum, 483 MB", () => {
  assert.deepEqual(LOCAL_MODELS.map((m) => m.id), ["parakeet-v3"]);
  assert.match(PARAKEET.from, /\/resolve\/[0-9a-f]{40}\/$/);
  assert.ok(PARAKEET.files.every((f) => /^[0-9a-f]{64}$/.test(f.sha256)));
  assert.equal(PARAKEET.folder, "parakeet-tdt-0.6b-v3");      // the name the recogniser looks for
  assert.equal(sizeOf(PARAKEET), 483105645);
});
test("the recogniser gets the sound and the folder of the model", async () => {
  const r = recogniser(resolve("test/bin/fake-parakeet"));
  assert.equal(await r.transcribe(Buffer.alloc(32000), tmpdir(), []), "words heard on this Mac");
  assert.equal(await r.transcribe(Buffer.alloc(32000), tmpdir(), ["Zynqora"]), "words heard on this Mac, with Zynqora");
  await assert.rejects(r.transcribe(Buffer.alloc(32000), "/nowhere", []), /no model/);
});

test("the recogniser gets none of the environment, so that nothing in it can switch a log on", async () => {
  const folder = mkdtempSync(join(tmpdir(), "env-")), program = join(folder, "p");
  writeFileSync(program, `#!${process.execPath}\nconsole.log(JSON.stringify({ text: Object.keys(process.env).join(" ") }));\n`, { mode: 0o755 });
  process.env.FLUIDAUDIO_BIAS_LOG = "1";
  try { const got = await recogniser(program).transcribe(Buffer.alloc(32), folder, []); assert.match(got, /HANGARDIVE_WORDS/); assert.doesNotMatch(got, /FLUIDAUDIO/); }
  finally { delete process.env.FLUIDAUDIO_BIAS_LOG; rm(folder); }
});
const weights = "Encoder.mlmodelc/weights/weight.bin";
test("the finished files on the disk are what is checked", async () => {
  // The first file changes while the second is on its way: what was received was right, what lies there is not.
  const { dir, s } = store(), bad = new SpeechStore(dir, tiny, (url, signal) => { if (url.endsWith("vocab.json")) writeFileSync(join(dir, "tiny-model.part", weights), "x".repeat(5000)); return plain(url, signal); });
  await assert.rejects(bad.load(), /does not match/); assert.equal(s.installed, false); assert.ok(!existsSync(join(dir, "tiny-model")));
});
test("a damaged model is noticed before its first use, never handed on, and Download repairs it", async () => {
  const { dir, s } = store(); await s.load();
  writeFileSync(join(dir, "tiny-model", weights), "x".repeat(5000));      // the same length
  const after = new SpeechStore(dir, tiny, plain), ran: string[] = [], local = localModels([after], () => true, async () => { ran.push("ran"); return "text"; });
  assert.match(await local.missing("tiny"), /damaged/); await assert.rejects(local.transcribe("tiny", Buffer.alloc(2), []), /damaged/); assert.deepEqual(ran, []);
  assert.equal(after.installed, false);
  const before = calls.length; await after.load();
  assert.equal(after.installed, true); assert.equal(calls.length - before, 1);      // only the damaged file
  assert.equal(await local.missing("tiny"), ""); assert.equal(await local.transcribe("tiny", Buffer.alloc(2), []), "text");
});
test("no link is followed, neither when the model is written nor when it is deleted", async () => {
  const outside = mkdtempSync(join(tmpdir(), "outside-")), victim = join(outside, "weight.bin");
  try {
    for (const place of ["tiny-model.part", "tiny-model"]) {
      writeFileSync(victim, "mine");
      const { dir, s } = store(); mkdirSync(join(dir, place, "Encoder.mlmodelc"), { recursive: true }); symlinkSync(outside, join(dir, place, "Encoder.mlmodelc", "weights"));
      await assert.rejects(s.load(), /link/); s.remove();
      assert.equal(readFileSync(victim, "utf8"), "mine", place);
    }
    writeFileSync(victim, "mine");
    const { dir, s } = store(); mkdirSync(join(dir, "tiny-model.part"), { recursive: true }); symlinkSync(victim, join(dir, "tiny-model.part", "vocab.json"));
    await s.load(); assert.equal(s.installed, true); assert.equal(readFileSync(victim, "utf8"), "mine");
  } finally { rm(outside); }
});
test("only the files of the app's own list are deleted", async () => {
  const { dir, s } = store(); mkdirSync(join(dir, "tiny-model"), { recursive: true }); writeFileSync(join(dir, "tiny-model", "mine.txt"), "mine");
  await s.load(); assert.equal(readFileSync(join(dir, "tiny-model", "mine.txt"), "utf8"), "mine");
  s.remove(); assert.equal(readFileSync(join(dir, "tiny-model", "mine.txt"), "utf8"), "mine"); assert.ok(!existsSync(join(dir, "tiny-model", "vocab.json")) && !existsSync(join(dir, "tiny-model", "Encoder.mlmodelc")));
});
test("the recogniser is built only from the source of the named commit, also from what is kept from before", () => {
  const folder = mkdtempSync(join(tmpdir(), "build-"));
  try {
    const put = (path: string, text: string, mode = 0o644) => { mkdirSync(join(folder, path, ".."), { recursive: true }); writeFileSync(join(folder, path), text, { mode }); };
    put("scripts/build-parakeet.sh", readFileSync("scripts/build-parakeet.sh", "utf8"), 0o755);
    put("bin/swift", `#!/bin/sh\necho built >> "${folder}/ran"\nmkdir -p "${folder}/.build/parakeet/release"; touch "${folder}/.build/parakeet/release/hangardive-parakeet"\n`, 0o755);
    put("bin/git", "#!/bin/sh\nexit 1\n", 0o755);      // nothing is fetched here
    put("other/Package.swift", "// another source\n");
    put(".build/fluidaudio/FluidAudio/Package.swift", "// kept from before\n"); put(".build/fluidaudio/FluidAudio/.commit", "7e73ea3099706a21cf06e478c4440d1e9cdd0830\n"); put(".build/fluidaudio/source/Package.swift", "// kept from before\n");
    for (const FLUIDAUDIO of [join(folder, "other"), ""]) assert.throws(() => execFileSync(join(folder, "scripts/build-parakeet.sh"), { env: { ...process.env, PATH: `${folder}/bin:${process.env.PATH}`, FLUIDAUDIO }, stdio: "pipe" }));
    assert.ok(!existsSync(join(folder, "ran")));
  } finally { rm(folder); }
});

const bin = resolve(".build/release");
const there = existsSync(join(bin, "hangardive-voice"));
const apple = macVoice({ bin }).apple;
const english = there && await apple.status("en-US").then((s) => s.installed, () => false);
test("the helper: a generated file becomes 16 kHz PCM in memory", { skip: !there && "needs scripts/build.sh" }, async () => {
  const folder = mkdtempSync(join(tmpdir(), "voice-")), file = join(folder, "en.wav");
  try {
    execFileSync("say", ["-v", "Samantha", "-o", file, "--data-format=LEI16@22050", "Open the orders page."]);
    const rec = macVoice({ bin }, file).record(); await rec.started; rec.stop();
    const pcm = await rec.audio; assert.ok(pcm.length > 16000 && pcm.length < 160000);      // one to five seconds at 16 kHz
    if (english) assert.match(await apple.transcribe("en-US", pcm), /open the orders page/i);
    const none = macVoice({ bin }, join(folder, "gone.wav")).record(); none.audio.catch(() => {});
    await assert.rejects(none.started, /recording failed/i);
  } finally { rm(folder); }
});
function rm(folder: string) { rmSync(folder, { recursive: true, force: true }); }
test("a second press on Download waits for the first, so that nothing unchecked is taken for checked", async () => {
  const { dir, s } = store(); await s.load();
  writeFileSync(join(dir, "tiny-model", weights), "x".repeat(5000));
  let go!: () => void; const held = new Promise<void>((ok) => { go = ok; }), slow = async (url: string, signal: AbortSignal) => { await held; return plain(url, signal); };
  const again = new SpeechStore(dir, tiny, slow), first = again.load(); let done = false; const second = again.load().then(() => { done = true; });
  await tick(); assert.equal(done, false);
  go(); await Promise.all([first, second]); assert.equal(again.installed, true); assert.equal(await again.verify(), true);
  // Cancel and Download right after it: loading begins again.
  const other = store(); let on!: () => void; const wait = new Promise<void>((ok) => { on = ok; }), cut = new SpeechStore(other.dir, tiny, async (url, signal) => { await wait; return plain(url, signal); });
  const a = cut.load(); cut.cancel(); const b = cut.load(); on(); await a; await b; assert.equal(cut.installed, true);
});
test("a file that could not be read is read again at the next try", async () => {
  const { dir, s } = store(); await s.load(); const later = new SpeechStore(dir, tiny, plain), file = join(dir, "tiny-model", weights);
  chmodSync(file, 0); await assert.rejects(later.verify(), /EACCES/);
  chmodSync(file, 0o600); assert.equal(await later.verify(), true);
});
