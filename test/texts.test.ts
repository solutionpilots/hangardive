// What a person reads comes from the catalogue: no text is written into a window, every key is there, and what a text needs is handed to it.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import "../src/text/en.js";
import { literals } from "./literals.ts";

const EN = (globalThis as any).HD_EN as Record<string, string | { one: string; other: string }>;
const src = join(import.meta.dirname, "..", "src");
const files = (dir: string, end: RegExp): string[] => readdirSync(join(src, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name), end) : end.test(e.name) ? [join(dir, e.name)] : []));
const read = (f: string) => readFileSync(join(src, f), "utf8");
const cook = (s: string) => s.replace(/\\n/g, "\n").replace(/\\(.)/g, "$1");

/** Written into a page as it is in every language: names, examples of what to type, and keys of the keyboard. */
const SAME = /^(HangarDive|Solution Pilots|© 2026 Solution Pilots|brew install 1password-cli|https:\/\/|shop\.example\.com.*|db\.example\.com.*|example\.com, shop\.example\.com|1Password)$/;
test("no text is written into a page", () => {
  const found: string[] = [];
  for (const f of files("app", /\.html$/)) {
    // What is there before the scripts have run is the English of its own key, so that the two cannot drift apart.
    const page = read(f).replace(/<!--[\s\S]*?-->/g, "").replace(/(\sdata-t="([^"]+)"[^>]*>)([^<]+)</g, (all, tag, key, text) => (EN[key] === text ? `${tag}<` : all));
    for (const m of page.matchAll(/>([^<]+)</g)) if (/\p{L}{2}/u.test(m[1]!) && !SAME.test(m[1]!.trim())) found.push(`${f}: ${m[1]!.trim()}`);
    for (const m of page.matchAll(/\s(?:title|aria-label|placeholder|alt|label)="([^"]*)"/g)) if (/\p{L}{2}/u.test(m[1]!) && !SAME.test(m[1]!)) found.push(`${f}: ${m[1]}`);
  }
  for (const f of files("app", /\.css$/)) for (const m of read(f).matchAll(/content:\s*"([^"]*)"/g)) if (/\p{L}{2}/u.test(m[1]!)) found.push(`${f}: ${m[1]}`);
  assert.deepEqual(found, []);
});

/** A key of the catalogue. */
const KEY = new RegExp(`^(?!desktop\\.version$)(${[...new Set(Object.keys(EN).map((k) => k.split(".")[0]))].join("|")})\\.(?!(html|py|ts|js|json|raw|wav|log|efi)$)\\w+$`);
/** Not a text: keys of the keyboard, selectors, class names and what a program is told. */
const CODE = new Set(["Enter", "Escape", "Dead", "Meta", "Process", "Files", "ArrowDown", "ArrowUp", "HangarDive", "Claude", "1Password", "KB", "MB", "GB",
  "summary small", "row soft", "picker places", "brew install 1password-cli", "use strict", "input, select, button", "small.network", "form .result", "button:not(:disabled)", "ollama.com",
  // The English of the core and what a guest calls its clicks: these are compared with, and shown only through the catalogue.
  "Uploading", "mouse button", "double click", "triple click", "right click", "middle click", "right double click", "middle double click", "right triple click", "middle triple click"]);
const words = (s: string) => {
  const t = s.replace(/\$\{[^}]*\}/g, " ").trim();
  if (CODE.has(t) || KEY.test(t) || /^[.#[]|^data:|[{}<>=]|^\d+px|px$/.test(t)) return false;
  return /\p{L}{2,}[ ,;:.!?]+\p{L}{2,}/u.test(t) || /^\p{Lu}\p{Ll}+[.?!…:]?$/u.test(t);
};
test("no text is written into a window's script", () => {
  const found: string[] = [];
  for (const f of files("app", /\.js$/)) for (const l of literals(read(f))) if (words(l.text)) found.push(`${f}:${l.line}: ${l.text}`);
  assert.deepEqual(found, []);
});

const used = () => {
  const all = new Map<string, string>();
  for (const f of files("", /\.(ts|js)$/)) { if (/^text\/(en|de)\.js$/.test(f)) continue; for (const l of literals(read(f))) if (KEY.test(l.text)) all.set(l.text, f); }
  for (const f of files("app", /\.html$/)) for (const m of read(f).matchAll(/data-t(?:-[\w-]+)?="([^"]*)"/g)) all.set(m[1]!, f);
  return all;
};
test("every key is in the catalogue, and every entry of it is used", () => {
  const all = used();
  assert.deepEqual([...all].filter(([k]) => !(k in EN)).map(([k, f]) => `${f}: ${k}`), []);
  assert.deepEqual(Object.keys(EN).filter((k) => !all.has(k)), []);
});

test("every key that is asked for is in the catalogue", () => {
  const found: string[] = [];
  // Also a key whose first part the catalogue does not know, which the look above takes for a file name or the like.
  for (const f of files("", /\.(ts|js)$/)) for (const m of read(f).matchAll(/(?<![\w.])(?:tx|tr|txSet\([^,()]+,\s*)\(?\s*"([\w-]+\.\w+)"/g)) if (!/^text\/(en|de)\.js$/.test(f) && !(m[1]! in EN)) found.push(`${f}: ${m[1]}`);
  assert.deepEqual(found, []);
});

const places = (v: string | { one: string; other: string }) => [...new Set([...(typeof v === "string" ? v : `${v.one} ${v.other}`).matchAll(/\{(\w+)\}/g)].map((m) => m[1]!))];
test("a text is handed everything it names", () => {
  const found: string[] = [];
  for (const f of files("", /\.(ts|js)$/)) {
    if (f.startsWith("text/")) continue;
    const code = read(f), all = literals(code);
    // The same code with every string blanked, so that brackets and commas can be counted.
    let bare = code; for (const l of all) bare = bare.slice(0, l.start) + "_".repeat(l.end - l.start) + bare.slice(l.end);
    for (const call of bare.matchAll(/(?<![\w.])(?:tx|tr)\(/g)) {
      const parts: [number, number][] = []; let depth = 0, from = call.index + call[0].length, i = from;
      for (; i < bare.length; i++) { const c = bare[i]!; if ("([{".includes(c)) depth++; else if (")]}".includes(c)) { if (!depth) break; depth--; } else if (c === "," && !depth) { parts.push([from, i]); from = i + 1; } }
      parts.push([from, i]);
      const keys = all.filter((l) => l.start >= parts[0]![0] && l.end <= parts[0]![1] && l.text in EN).map((l) => l.text);
      const given = parts[1] ? bare.slice(...parts[1]).trim() : "";
      if (parts[1] && !given.startsWith("{")) continue;      // handed over as one value: the tests of that part see to it
      const names = new Set<string>(); let d = 0, name = "";
      for (const c of `${given.slice(1, -1)},`) { if ("([{".includes(c)) d++; else if (")]}".includes(c)) d--; if (c === "," && !d) { const n = /^\s*(?:\.\.\.)?([\w$]+)/.exec(name)?.[1]; if (n) names.add(n); name = ""; } else name += c; }
      for (const k of keys) { const missing = places(EN[k]!).filter((p) => !names.has(p)); if (typeof EN[k] !== "string" && !names.has("n")) missing.push("n"); if (missing.length) found.push(`${f}: ${k} lacks ${missing.join(", ")}`); }
    }
  }
  assert.deepEqual(found, []);
});
