// What a person reads comes from the catalogue: no text is written into a window, every key is there, and what a text needs is handed to it.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import "../src/text/de.js";
import "../src/text/en.js";
import { helperTexts } from "../src/platform/machine-mac.ts";
import { inCatalogue } from "../src/platform/remote-mac.ts";
import { setLanguage, txShow } from "../src/text/index.ts";
import { infoPlist, PERMISSIONS } from "../src/text/infoplist.ts";
import { inBrowser, onMachine, type Folder } from "../src/core/folders.ts";
import { leftEnglish } from "./english.ts";
import { literals } from "./literals.ts";

const EN = (globalThis as any).HD_EN as Record<string, string | { one: string; other: string }>;
const src = join(import.meta.dirname, "..", "src");
const files = (dir: string, end: RegExp): string[] => readdirSync(join(src, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name), end) : end.test(e.name) ? [join(dir, e.name)] : []));
const read = (f: string) => readFileSync(join(src, f), "utf8");
const cook = (s: string) => s.replace(/\\n/g, "\n").replace(/\\(.)/g, "$1");

/** Written into a page as it is in every language: names, examples of what to type, and keys of the keyboard. */
const SAME = /^(HangarDive|Solution Pilots|© 2026 Solution Pilots|brew install 1password-cli|https:\/\/|shop\.example\.com.*|db\.example\.com.*|example\.com, shop\.example\.com|1Password|English|Deutsch)$/;      // a language is named in itself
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

const DE = (globalThis as any).HD_DE as typeof EN;
type Text = (typeof EN)[string];
const forms = (v: Text) => (typeof v === "string" ? ["text"] : Object.keys(v).sort());
/** The names that are put into a text, over all its forms. */
const puts = (v: Text) => [...new Set(Object.values(typeof v === "string" ? { text: v } : v).join("\n").match(/\{\w+\}/g) ?? [])].sort();

test("German has every text of English and no other", () => {
  assert.deepEqual(Object.keys(EN).filter((k) => !(k in DE)), [], "missing in German");
  assert.deepEqual(Object.keys(DE).filter((k) => !(k in EN)), [], "not in English");
});

test("a German text has the forms and placeholders of the English one", () => {
  const wrong = Object.keys(EN).filter((k) => k in DE && (String(forms(EN[k]!)) !== String(forms(DE[k]!)) || String(puts(EN[k]!)) !== String(puts(DE[k]!))));
  assert.deepEqual(wrong, []);
  assert.deepEqual(Object.keys(DE).filter((k) => Object.values(DE[k] as object | string).some((t) => !t)), [], "empty");
});

/** Said by their key only, never looked up by the English: where one English word needs two German ones. */
const BY_KEY = new Set(["set.on", "a.yesClick"]);
test("one English sentence has one German one: it is found by the sentence", () => {
  // Only a text into which nothing is put is looked up this way, and of two equal ones the first counts.
  const first = new Map<string, string>(), wrong: string[] = [];
  for (const [k, v] of Object.entries(EN)) {
    if (typeof v !== "string" || /\{\w+\}/.test(v) || BY_KEY.has(k)) continue;
    const other = first.get(v);
    if (other === undefined) first.set(v, k); else if (DE[k] !== DE[other]) wrong.push(`${other} / ${k}: ${v}`);
  }
  assert.deepEqual(wrong, []);
});

/** What a dialog, a menu or a window of the app itself says. */
const NAMES = /^(HangarDive|1Password|Claude|darwin)$/;
const SAID = /\b(label|buttonLabel|title|message|detail|body)\s*:\s*([\w.]+ ===? [\w!]+ \? )?$|\bbuttons:\s*\[[^\]]*$|\.setTitle\($|\.setToolTip\($/;
test("no text of a dialog or a menu is written into the app", () => {
  const found: string[] = [];
  for (const f of files("app", /\.ts$/)) {
    const code = read(f);
    for (const l of literals(code)) if (SAID.test(code.slice(code.lastIndexOf("\n", l.start) + 1, l.start)) && /\p{L}{2}/u.test(l.text.replace(/\$\{[^}]*\}/g, "")) && !NAMES.test(l.text) && !KEY.test(l.text)) found.push(`${f}:${l.line}: ${l.text}`);
  }
  assert.deepEqual(found, []);
});

/** What the core writes for the person into the log or the state has a key, so that it can be said in German. */
const TOLD = /\b(jot\("\w+",[^;]*|notice:\s*|help:\s*)$/;
test("no sentence for the person is put together without a key", () => {
  const found: string[] = [];
  for (const f of files("core", /\.ts$/)) {
    const code = read(f);
    for (const l of literals(code)) if (TOLD.test(code.slice(code.lastIndexOf("\n", l.start) + 1, l.start)) && /^\p{Lu}\p{Ll}/u.test(l.text)) found.push(`${f}:${l.line}: ${l.text}`);
  }
  assert.deepEqual(found, []);
});

const swift = (dir: string) => readdirSync(join(src, "..", "Sources", dir)).filter((f) => f.endsWith(".swift")).map((f) => readFileSync(join(src, "..", "Sources", dir, f), "utf8")).join("\n");
test("the window where a system is set up is handed every text it says", () => {
  const asked = [...swift("hangardive-vm").matchAll(/\bsaid\("((?:[^"\\]|\\.)*)"\)/g)].map((m) => m[1]!);
  setLanguage("de");
  try { const given = helperTexts(); assert.ok(asked.length > 6); assert.deepEqual(asked.filter((s) => !given[s] || given[s] === s), []); } finally { setLanguage("en"); }
  assert.doesNotMatch(swift("hangardive-vm"), /(messageText|informativeText) = "|addButton\(withTitle: "|addItem\(withTitle: "|NSMenu\(title: "(?!HangarDive")/);
});
test("why a computer could not be connected has its German", () => {
  // The helper's English, with a number or a list put in where it puts one in.
  const said = swift("remote").split("\n").flatMap((line, i, all) => (/Fail\("(unreachable|refused|password|security|this-mac|server|lost)"/.test(line) ? [...`${line}\n${/\? "[^"]*"$/.test(line) ? all[i + 1] : ""}`.matchAll(/"((?:[^"\\]|\\\([\w.()]+\)|\\.)*[ .](?:[^"\\]|\\\([\w.()]+\)|\\.)*\.)"/g)].map((m) => m[1]!) : []))
    .map((s) => s.replace("\\(port)", "5900").replace("\\(Secret.names(kinds))", "Apple"));
  setLanguage("de");
  try { assert.ok(said.length > 15, `${said.length}`); assert.deepEqual(said.filter((s) => txShow(inCatalogue(s)) === s), []); } finally { setLanguage("en"); }
});

test("what macOS asks in the app's name has its German, and the English is the one the package has", () => {
  const made = readFileSync(join(src, "..", "scripts", "make-app.sh"), "utf8"), german = infoPlist();
  for (const [name, key] of Object.entries(PERMISSIONS)) { assert.ok(made.includes(EN[key] as string), key); assert.ok(german.includes(`${name} = ${JSON.stringify((globalThis as any).HD_DE[key])};\n`), name); }
  assert.match(made, /de\.lproj\/InfoPlist\.strings/);
});

test("a window without a preload is told the language with its page, and again after a change", () => {
  const main = readFileSync(join(src, "app", "main.ts"), "utf8"), about = main.slice(main.indexOf("function about()"), main.indexOf("const send = "));
  assert.doesNotMatch(about, /preload: join/); assert.match(about, /loadFile\(join\(import\.meta\.dirname, "about\.html"\), \{ query: \{ version: app\.getVersion\(\), lang: language\(\) \} \}\)/);
  assert.match(main, /onLanguage\(\(\) => \{ menus\(\); changed\(\); sayAbout\(\); \}\);/);
});

test("the guard for German finds an English sentence, also within a German one and with names put into it", () => {
  assert.equal(leftEnglish("Bitte beachte: It can read, change and delete the files in “Inbox”.").length, 1);
  assert.equal(leftEnglish("Send").length, 1);
  assert.deepEqual(leftEnglish("Senden", "Er kann die Dateien in „Send“ lesen."), []);
});

test("in German, what jobs can do with several folders leaves no English sentence, whatever their rights", () => {
  const folder = (path: string, use: Folder["use"], downloads = false) => ({ path, is: 1, use, ...(downloads ? { downloads } : {}) }) as Folder;
  const all = [folder("/u/Inbox", "both", true), folder("/u/Archive", "read"), folder("/u/Out", "write")];
  const english = [inBrowser(all), onMachine(all)];
  assert.match(english[0]!, /“Inbox”.*\. .*“Inbox”/); assert.match(english[1]!, /“Inbox”.*“Archive”.*“Out”/);
  setLanguage("de");
  try { for (const some of [all, all.slice(0, 2), all.slice(1)]) assert.deepEqual(leftEnglish(txShow(inBrowser(some)), txShow(onMachine(some))), []); } finally { setLanguage("en"); }
});

test("no sentences of the app are joined so that they cannot be told apart again", () => {
  // `desktop.addedLater` is a part of what the model is handed, which stays English.
  const found: string[] = [];
  for (const f of files("", /\.ts$/)) read(f).split("\n").forEach((line, i) => { if (/(?<![\w.])tr\([^\[\]]*\]\s*(\.filter\(Boolean\))?\.join\("(?: |\\n)*"\)/.test(line) && !line.includes('tr("desktop.addedLater"')) found.push(`${f}:${i + 1}`); });
  assert.deepEqual(found, []);
});
