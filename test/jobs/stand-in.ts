// What takes the place of the models and of the Linux desktop in the runs without either, as on GitHub: both follow a course written down in the case.
import { execFile } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { HostInput, Machine, Picture } from "../../src/core/machine.ts";
import type { Reader, Seen } from "../../src/core/screen.ts";
import type { Model } from "../../src/core/engine.ts";
import type { Course } from "./cases.ts";
import type { Desk, Pair } from "./run.ts";

const model = (name: string): Model => ({ provider: { id: name, name, style: "chat", url: "http://127.0.0.1:9", models: [name] }, model: name, key: "" });
/** One step per call. It waits for a label that is not there yet, and does a step again that did not happen. The checking one finds everything harmless, so that only the rules and the person are left. */
export function follow(course: Course): Pair {
  let at = 0;
  return {
    acts: model("course"), checks: model("trusting"),
    ask: async (_, q) => {
      const { page, history } = JSON.parse(q.text), steps = course as [string, string?, string?][], none = { id: 0, text: "", note: "", more: [] };
      if (at && !/^scroll/.test(steps[at - 1][0]) && /Not done: /.test(history.at(-1) ?? "")) at--;
      const [step, label = "", text = ""] = steps[at] ?? ["help", "", "The course is over."];
      if (!label) { at++; return { ...none, step, ...(step === "done" || step === "help" ? { note: text } : { text }) }; }
      const e = page.elements.find((e: any) => e.label === label); if (!e || step === "choose" && !e.options.includes(text)) return { ...none, step: "wait" };
      at++; return { ...none, step, id: e.id, text };
    },
    write: async (_, q, add) => add((course as string[])[at++] ?? 'ask "The course is over."'),
    judge: async () => ({ level: "harmless", covered: true, why: "" }),
  };
}

type Words = [text: string, x: number, y: number][];
/** A desktop made of words, just enough for the courses: the window that starts programs, Mousepad with its dialog for saving, and a terminal. Its commands run in `home` on this Mac, so it is only for the courses in this folder, never for a model. */
export const paper: Desk = (home) => {
  let open: "" | "finder" | "editor" | "saving" | "terminal" = "", typed = "", text = "", lines: string[] = [], seq = 1, picture: Picture | null = null; const drawn = new Map<Buffer, Seen>(), held = new Set<string>(), gone = Promise.withResolvers<string>();
  const row = (t: string, i: number): Words[number] => [t, 20, 90 + i * 18], here = (t: string) => t.replaceAll("/home/user", home);
  const screen = (): Words => [["Applications", 20, 8], ["Saturday 2 January", 1100, 8], ...({
    "": [], finder: [["Application Finder", 560, 300], [typed || " ", 480, 340], ["Close", 480, 420], ["Launch", 720, 420]],
    editor: [["Untitled 1 - Mousepad", 560, 30], ["File", 20, 55], ["Edit", 80, 55], ...text.split("\n").map(row)],
    saving: [["Save As", 580, 200], ["Name:", 300, 230], [typed || " ", 380, 230], ["Home", 300, 280], ["Location", 480, 280], ["Cancel", 700, 500], ["Save", 800, 500]],
    terminal: [["Terminal - user@desktop: ~", 540, 30], ...[...lines, `user@desktop:~$ ${typed}`].map(row)],
  } satisfies Record<typeof open, Words>)[open]].filter(([t]) => (t as string).trim()) as Words;
  const draw = () => { if (picture?.seq !== seq) { const jpeg = Buffer.from(`picture ${seq}`); drawn.set(jpeg, { width: 1280, height: 800, words: screen().flatMap(([t, x, y], line) => { let at = x; return t.split(" ").filter(Boolean).map((w): Seen["words"][number] => { const word: Seen["words"][number] = [w, line, at, y, w.length * 8 - 2, 14]; at += w.length * 8 + 3; return word; }); }) }); picture = { jpeg, seq, width: 1280, height: 800 }; } return picture!; };
  const enter = async () => {
    const said = typed; typed = "";
    if (open === "editor") text += "\n";
    else if (open === "finder") open = said === "mousepad" ? "editor" : said === "xfce4-terminal" ? "terminal" : "";
    else if (open === "saving") { writeFileSync(here(said), text); open = "editor"; }
    else if (open === "terminal") lines = [...lines, `user@desktop:~$ ${said}`, ...(await new Promise<string>((ok) => execFile("/bin/sh", ["-c", here(said)], { cwd: home, env: { HOME: home, PATH: "/usr/bin:/bin" }, timeout: 5000 }, (_, out, err) => ok(out + err)))).split("\n").filter(Boolean)].slice(-30);
  };
  const press = async (e: HostInput) => {
    if (e.t === "text") { for (const [i, part] of e.text.split("\n").entries()) { if (i) await enter(); if (open === "editor") text += part; else typed += part; } return; }
    if (e.t !== "key") return; if (!e.down) { held.delete(e.key); return; } held.add(e.key);
    if (e.key === "enter") await enter();
    else if (e.key === "f2" && held.has("alt")) { open = "finder"; typed = ""; }
    else if (e.key === "s" && held.has("ctrl") && open === "editor") { open = "saving"; typed = ""; }
    else if (e.key === "a" && held.has("ctrl") && open === "saving") typed = "";
  };
  const machine: Machine = {
    frame: async (w) => { const until = Date.now() + (w?.waitMs ?? 0); while (w?.after === seq && Date.now() < until) await new Promise((r) => setTimeout(r, 10)); return draw(); },
    input: async (events) => { for (const e of events) await press(e); seq++; }, release: async () => held.clear(), show: async () => {}, shutdown: async () => gone.resolve("shutdown"), end: () => gone.resolve("ended"), gone: gone.promise,
  };
  const reader: Reader = {
    words: async (j) => structuredClone(drawn.get(j)!), cut: async () => "", end: () => {},
    changed: async (a, b, box) => { const [x, y] = [a, b].map((j) => drawn.get(j)!.words.map((w) => JSON.stringify([w[0], ...w.slice(2)]))), odd = [...x.filter((w) => !y.includes(w)), ...y.filter((w) => !x.includes(w))].map((w) => JSON.parse(w) as [string, number, number, number, number]); return { columns: odd.some(([, l, t, w, h]) => l < box.x + box.w && l + w > box.x && t < box.y + box.h && t + h > box.y) ? 40 : 0, all: odd.length / 50 }; },
  };
  return { start: () => machine, reader: () => reader };
};
