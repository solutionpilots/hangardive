// Text recognition for the check of a step: a small Swift program with Apple Vision that stays open during a job.
import { spawn } from "node:child_process";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { latin, type Box, type Reader, type Seen } from "../core/screen.ts";
import { answered, Silent } from "../core/machine.ts";
import type { Place } from "./place.ts";

/** One running program. */
function open(bin: string) {
  const p = spawn(join(bin, "hangardive-read"), [], { stdio: ["pipe", "pipe", "pipe"] }), waiting: { resolve: (v: any) => void; reject: (e: Error) => void }[] = [];
  let over = false, why = "";
  const lost = () => { over = true; for (const w of waiting.splice(0)) w.reject(new Error("The text recognition ended.")); };
  p.on("error", lost); p.on("exit", lost); p.stdin.on("error", () => {});
  p.stderr.setEncoding("utf8").on("data", (d) => { why = (why + d).slice(-1000); });
  createInterface({ input: p.stdout }).on("line", (l) => { let v: any; try { v = JSON.parse(l); } catch { v = { error: "half an answer" }; } const w = waiting.shift(); if (v.error) w?.reject(new Error("The picture of the machine cannot be read.", { cause: why || v.error })); else w?.resolve(v); });
  return {
    ask: <T>(kind: string, numbers: number[], parts: Buffer[]) => new Promise<T>((resolve, reject) => {
      if (over) return reject(new Error("The text recognition ended."));
      const head = Buffer.alloc(5 + numbers.length * 4); head.writeUInt32BE(1 + numbers.length * 4 + parts.reduce((n, b) => n + b.length, 0), 0); head.write(kind, 4, "latin1");
      numbers.forEach((n, i) => head.writeInt32BE(Math.round(n), 5 + i * 4));
      waiting.push({ resolve, reject }); p.stdin.write(Buffer.concat([head, ...parts]));
    }),
    end: () => { over = true; p.stdin.end(); p.kill("SIGKILL"); },
  };
}
/** So long one answer may take, in ms, with everything that waits before it. The first one after an update can take half a minute, and be tried again. */
const READING = 90000;
/** The first picture after an update of macOS can take half a minute, so start it together with the machine. A program that failed is replaced: it can stay broken while a new one reads the same picture. */
export function startReader(place: Pick<Place, "bin">, limit = READING): Reader {
  let now = open(place.bin), over = false;
  const ask = async <T>(kind: string, numbers: number[], ...parts: Buffer[]): Promise<T> => {
    let used = now, late = false;
    const renew = () => { if (used === now) { now = open(place.bin); used.end(); } };       // others that waited for it come here too and use the new one
    const tries = async () => {
      for (let attempt = 1; ; attempt++) {
        used = now;
        try { return await used.ask<T>(kind, numbers, parts); }
        catch (e) {
          if (over || late) throw e;
          renew(); if (attempt === 3) { console.error((e as Error).message, (e as Error).cause ?? ""); throw e; }
        }
      }
    };
    try { return await answered(tries(), "The text recognition on this Mac gave no answer for more than a minute.", limit); }
    catch (e) { if (e instanceof Silent && !over) { late = true; renew(); } throw e; }
  };
  const place4 = (b: Box) => [b.x, b.y, b.w, b.h];
  return {
    words: async (jpeg) => { const s = await ask<Seen>("R", [], jpeg); for (const w of s.words) w[0] = latin(w[0]); return s; },
    changed: async (a, b, box) => { const v = await ask<{ box: [number, number]; all: number }>("C", [...place4(box), a.length], a, b); return { columns: v.box[0], all: v.all }; },
    cut: async (jpeg, box) => (await ask<{ jpeg: string }>("T", place4(box), jpeg)).jpeg,
    end: () => { over = true; now.end(); },
  };
}
