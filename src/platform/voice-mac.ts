// Recording and Apple's speech recognition, by a small Swift program that is started for one thing and ends, and the recognisers of the models on this Mac. The sound goes through pipes and is never a file.
import { spawn } from "node:child_process";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { MINUTES, RATE, type Apple, type Recording } from "../core/voice.ts";
import type { Place } from "./place.ts";

const SAID: Record<string, string> = {
  denied: "HangarDive may not use the microphone. Allow it in System Settings, Privacy & Security, Microphone.",
  nomic: "This Mac has no microphone that HangarDive can use. Connect one and try again.",
};
const GONE = "The recording failed. If macOS has blocked the microphone, allow HangarDive in System Settings, Privacy & Security, Microphone.";

/** `from`: a sound file instead of the microphone, for tests. */
export function macVoice(place: Pick<Place, "bin">, from?: string) {
  const bin = () => join(place.bin, "hangardive-voice");
  /** One question, one line of JSON back. */
  const run = (args: string[], signal?: AbortSignal, input?: Buffer) => ask(bin(), args, process.env, signal, input);
  const apple: Apple & { languages(): Promise<string[]> } = {
    status: (lang) => run(["status", lang || Intl.DateTimeFormat().resolvedOptions().locale]),
    languages: async () => (await run(["languages"])).languages,
    load: async (lang, signal) => { await run(["load", lang], signal); },
    transcribe: async (lang, pcm, signal) => (await run(["transcribe", lang], signal, pcm)).text,
  };
  function record(): Recording {
    const p = spawn(bin(), ["record", ...(from ? ["--from", from] : [])], { stdio: ["pipe", "pipe", "pipe"] }), parts: Buffer[] = [];
    let size = 0, why = "", begun = false, done!: () => void, failed!: (e: Error) => void;
    const started = new Promise<void>((ok, no) => { done = ok; failed = no; });
    const audio = new Promise<Buffer>((ok, no) => {
      const bad = () => { const e = new Error(SAID[why] ?? GONE); failed(e); no(e); };
      p.on("error", bad); p.on("close", (code) => { if (code === 0 && begun) ok(Buffer.concat(parts)); else bad(); });
    });
    started.catch(() => {}); audio.catch(() => {}); p.stdin.on("error", () => {});
    p.stdout.on("data", (d: Buffer) => { if (size < MINUTES * 60 * RATE * 2) { parts.push(d); size += d.length; } });
    createInterface({ input: p.stderr }).on("line", (l) => { let v: any; try { v = JSON.parse(l); } catch { return; } if (v.recording) { begun = true; done(); } else if (v.error) why = v.error; });
    return { started, audio, stop: () => p.stdin.end(), kill: () => { p.kill(); } };
  }
  return { record, apple };
}
/** One program, one answer. */
const ask = (program: string, args: string[], env: NodeJS.ProcessEnv, signal?: AbortSignal, input?: Buffer) => new Promise<any>((resolve, reject) => {
  const p = spawn(program, args, { stdio: ["pipe", "pipe", "ignore"], env, signal }); let out = "";
  p.on("error", reject); p.stdin.on("error", () => {});
  p.stdout.setEncoding("utf8").on("data", (d) => { out += d; });
  p.on("close", (code) => { let v: any; try { v = JSON.parse(out); } catch { v = null; } if (code === 0 && v) resolve(v); else reject(new Error(`Speech recognition on this Mac failed${v?.error ? `: ${v.error}` : "."}`)); });
  p.stdin.end(input);
});
/** Only what a program needs to run, and what is meant for it. A library in there may write what it hears into a log if a variable asks for that. */
const bare = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => ["PATH", "HOME", "TMPDIR"].includes(k) || k.startsWith("HANGARDIVE_")));
/** The recogniser of a model: `transcribe FOLDER_OF_THE_MODEL`, the sound on standard input, the list of words as JSON in HANGARDIVE_WORDS, not among the arguments which every program can see. One line of JSON back. */
export function recogniser(program: string) {
  return {
    transcribe: async (pcm: Buffer, model: string, words: string[], signal?: AbortSignal): Promise<string> => (await ask(program, ["transcribe", model], { ...bare(), HANGARDIVE_WORDS: JSON.stringify(words) }, signal, pcm)).text,
  };
}
