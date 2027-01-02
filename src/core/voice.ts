// Voice input: where a recording goes, what the person is asked about that, and the way to a provider. The sound stays in memory. Knows neither Electron nor macOS.
import OpenAI, { toFile } from "openai";
import { explain, type Provider } from "./models.ts";
import type { SpeechModel } from "./speech-model.ts";
import { tr, tx, txShow } from "../text/index.ts";

export const MINUTES = 5, RATE = 16000;          // the recording: 16 kHz, one channel, 16 bits
/** `kind`: "" off, "apple" Apple's recognition on this Mac, "model" a model on this Mac (`local`), "provider" (`to`, with its `model`). `lang`: for Apple, "" as macOS is set.
 *  `agreed`: the address the person has said yes to sending recordings to. `words`: what is often heard wrong, such as names. */
export type VoiceChoice = { kind: "" | "apple" | "model" | "provider"; local: string; to: string; model: string; lang: string; agreed: string; words: string[] };
export const NO_VOICE: VoiceChoice = { kind: "", local: "", to: "", model: "", lang: "", agreed: "", words: [] };
export function readVoice(x: any): VoiceChoice {
  const text = (v: unknown) => (typeof v === "string" && v.length <= 2000 ? v : "");
  return { kind: ["apple", "model", "provider"].includes(x?.kind) ? x.kind : "", local: text(x?.local), to: text(x?.to), model: text(x?.model), lang: text(x?.lang), agreed: text(x?.agreed), words: readList(x?.words) };
}
/** As the person typed them, each once. */
export const readList = (x: unknown) => [...new Set((Array.isArray(x) ? x : []).map((w) => String(w).replace(/\s+/g, " ").trim()).filter((w) => w && w.length <= 60))].slice(0, 100);

/** Providers whose interface has a way for speech. */
export const speaks = (p: Provider) => p.style === "responses" || p.style === "chat";
export const addressOf = (p: Provider) => `${p.url}/audio/transcriptions`;
const isRouter = (p: Provider) => p.style === "chat" && /openrouter/i.test(p.url);
/** OpenRouter passes a prompt on to some makers only, and some refuse what they do not know. */
const takesWords = (p: Provider, model: string) => !isRouter(p) || /^openai\//.test(model);
/** What the settings say under the list if the choice cannot use it, else "". */
export function wordsNote(c: VoiceChoice, p?: Provider, m?: SpeechModel): string {
  if (c.kind === "apple") return tr("voice.appleList");
  if (c.kind === "model" && m && !m.words) return tr("voice.modelList", { name: m.name });
  if (c.kind === "provider" && p && c.model && !takesWords(p, c.model)) return tr("voice.thisList");
  return "";
}
/** The models of a provider that turn a finished recording into text. OpenRouter says which these are, from others they are known by their names. */
export async function speechModels(p: Provider, key: string): Promise<string[]> {
  const router = isRouter(p);
  const r = await fetch(`${p.url}/models${router ? "?output_modalities=transcription" : ""}`, { headers: key ? { authorization: `Bearer ${key}` } : {}, redirect: "error", signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw Object.assign(new Error(r.statusText), { status: r.status });
  const data = (await r.json() as any)?.data;
  if (!Array.isArray(data)) throw new Error(tr("voice.noModels"));
  const speech = (m: string) => (router ? !/:batch$/.test(m) : /whisper|transcri/i.test(m) && !/realtime|diariz/i.test(m));
  return data.map((m: any) => m?.id).filter((m: unknown): m is string => typeof m === "string" && m.length <= 200 && speech(m)).sort().slice(0, 100);
}
export function wav(pcm: Buffer): Buffer {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + pcm.length, 4); h.write("WAVEfmt ", 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(RATE, 24); h.writeUInt32LE(RATE * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}
/** The recording goes to this address and to no other one, also not if the server there asks for that. */
export async function transcribe(p: Provider, key: string, model: string, pcm: Buffer, words: string[] = [], signal?: AbortSignal): Promise<string> {
  const client = new OpenAI({ baseURL: p.url, apiKey: key || "none", organization: null, project: null, maxRetries: 0, timeout: 120000, logLevel: "off", fetchOptions: { redirect: "error" } });
  // The newest ones of OpenAI have a field for single words, the others the usual one for context.
  const list = !words.length || !takesWords(p, model) ? {} : !isRouter(p) && /^gpt-transcribe/.test(model) ? { keywords: words } : { prompt: words.join(", ") };
  const r = await client.audio.transcriptions.create({ file: await toFile(wav(pcm), "speech.wav", { type: "audio/wav" }), model, ...list }, { signal });
  if (typeof r?.text !== "string") throw new Error(tr("voice.noText"));
  return r.text.trim();
}

export type Recording = { started: Promise<void>; audio: Promise<Buffer>; stop(): void; kill(): void };
/** Speech on this Mac, see platform/voice-mac.ts. `language`: the one Apple uses for `lang`, null if it does not know it. */
export type Apple = {
  status(lang: string): Promise<{ os: boolean; language: string | null; installed: boolean }>;
  load(lang: string, signal: AbortSignal): Promise<void>; transcribe(lang: string, pcm: Buffer, signal?: AbortSignal): Promise<string>;
};
/** The models on this Mac, see speech-model.ts. `missing`: why this one cannot be used yet, else "". */
export type Local = { missing(id: string): Promise<string>; transcribe(id: string, pcm: Buffer, words: string[], signal?: AbortSignal): Promise<string> };
type Box = { type: "question"; message: string; detail: string; buttons: string[]; defaultId: number; cancelId: number };
/** `Deps.ask` as a dialog: the words come in English and are shown in the chosen language. */
export const boxQuestion = (show: (q: Box) => Promise<{ response: number }>) => async (message: string, detail: string, yes: string) =>
  (await show({ type: "question", message: txShow(message), detail: txShow(detail), buttons: [txShow(yes), tx("main.cancel")], defaultId: 1, cancelId: 1 })).response === 0;
export type Deps = {
  choice(): VoiceChoice; agree(address: string): Promise<void>;
  provider(id: string): Promise<{ provider: Provider; key: string }>;
  /** Changes when the provider's address or key does, "" if there is none. */
  account(id: string): string;
  /** A question of the app itself. */
  ask(message: string, detail: string, yes: string): Promise<boolean>;
  record(): Recording; apple: Apple; local: Local;
};
export type Stage = { stage: "preparing" | "recording" | "working"; to: string };

/** One recording at a time, from the press of the button to the text. */
export class Voice {
  private now: { end: AbortController; stamp: string; rec?: Recording } | null = null;
  private deps: Deps;
  constructor(deps: Deps) { this.deps = deps; }
  get busy() { return !!this.now; }
  private own = false;
  /** Some dialog opens: the recording is thrown away. The question the recording itself asks first does not count. */
  interrupt() { if (!this.own) this.cancel(); }
  /** A question of a recording's own. Its dialog opens while this is being called. */
  private question(message: string, detail: string, yes: string) { this.own = true; try { return this.deps.ask(message, detail, yes); } finally { this.own = false; } }
  /** Everything a recording depends on. The yes for an address is given on the way and is not part of it. */
  private stamp() { const c = this.deps.choice(); return JSON.stringify([{ ...c, agreed: "" }, c.kind === "provider" ? this.deps.account(c.to) : ""]); }
  /** After a setting changed: a recording made for what was chosen before is thrown away. */
  check() { if (this.now && this.stamp() !== this.now.stamp) this.cancel(); }
  /** The text, or "" if the person cancelled or said no. */
  async listen(tell: (s: Stage) => void): Promise<string> {
    if (this.now) throw new Error(tr("voice.running"));
    const me: NonNullable<Voice["now"]> = { end: new AbortController(), stamp: this.stamp() }, signal = me.end.signal; this.now = me;
    let limit: NodeJS.Timeout | undefined;
    try {
      const to = await this.ready(tell, signal);
      if (!to || signal.aborted) return "";
      const rec = me.rec = this.deps.record(); rec.audio.catch(() => {});
      await rec.started; if (signal.aborted) return "";
      tell({ stage: "recording", to: to.name });
      limit = setTimeout(() => rec.stop(), MINUTES * 60000);
      const pcm = await rec.audio; if (signal.aborted) return "";
      if (pcm.length < RATE / 2) throw new Error(tr("voice.tooShort"));
      tell({ stage: "working", to: to.name });
      if (this.stamp() !== me.stamp) return "";      // what counts now is compared right before the recording leaves this class
      const text = (await to.text(pcm, signal)).trim();
      if (signal.aborted) return "";
      if (!text) throw new Error(tr("voice.noWords"));
      return text;
    } catch (e) { if (signal.aborted) return ""; throw e; }
    finally { clearTimeout(limit); me.rec?.kill(); if (this.now === me) this.now = null; }
  }
  /** Everything that has to be settled before the microphone opens. Null: the person said no. */
  private async ready(tell: (s: Stage) => void, signal: AbortSignal): Promise<{ name: string; text: (pcm: Buffer, signal: AbortSignal) => Promise<string> } | null> {
    const c = this.deps.choice(), { apple, local } = this.deps;
    if (!c.kind) throw new Error(tr("voice.chooseHow"));
    if (c.kind === "provider") {
      tell({ stage: "preparing", to: "" });
      const { provider: p, key } = await this.deps.provider(c.to), address = addressOf(p);
      if (!c.model) throw new Error(tr("voice.chooseModel"));
      if (c.agreed !== address) {
        if (signal.aborted || !(await this.question(tr("voice.sendAsk", { name: p.name }), tr("voice.sendMore", { address, model: c.model }), tr("voice.send")))) return null;
        if (signal.aborted) return null;
        await this.deps.agree(address);
      }
      return { name: p.name, text: (pcm, s) => transcribe(p, key, c.model, pcm, c.words, s).catch((e) => { throw new Error(`${p.name}: ${explain(e, key)}`); }) };
    }
    tell({ stage: "preparing", to: tr("voice.thisMac") });
    if (c.kind === "model") {
      const missing = await local.missing(c.local); if (missing) throw new Error(missing);
      return { name: tr("voice.thisMac"), text: (pcm, s) => local.transcribe(c.local, pcm, c.words, s) };
    }
    const s = await apple.status(c.lang);
    if (!s.os) throw new Error(tr("voice.needsMac"));
    if (!s.language) throw new Error(tr("voice.language"));
    const lang = s.language;
    if (!s.installed) {
      if (signal.aborted || !(await this.question(tr("voice.loadAsk", { language: { language: lang } }), tr("voice.loadMore"), tr("voice.load")))) return null;
      if (signal.aborted) return null;
      await apple.load(lang, signal);
    }
    return { name: tr("voice.thisMac"), text: (pcm, s) => apple.transcribe(lang, pcm, s) };
  }
  /** Ends the recording, what was said so far becomes text. Before the microphone is open this cancels. */
  stop() { if (this.now?.rec) this.now.rec.stop(); else this.cancel(); }
  cancel() { this.now?.end.abort(); this.now?.rec?.kill(); }
}

type Permissions = { setPermissionRequestHandler(f: (c: any, what: string, done: (ok: boolean) => void) => void): void; setPermissionCheckHandler(f: (c: any, what: string) => boolean): void };
/** No page of the app gets the microphone or the camera. Only the small program that records uses the microphone. */
export function refuseMedia(session: Permissions) {
  session.setPermissionRequestHandler((_, what, done) => done(what !== "media"));
  session.setPermissionCheckHandler((_, what) => what !== "media");
}
