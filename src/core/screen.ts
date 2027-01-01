// Steps on a machine that is only known as a picture: what one line of the engine means, the facts about it that can be read on the screen, and the rules for them.
import type { Action, Facts } from "./guest.ts";
import type { HostInput } from "./machine.ts";
import { HEAVY, judge, latin, promises, visible, type Verdict } from "./rules.ts";
export { latin };

/** What the text recognition found: [text, line, x, y, width, height], in pixels. `windows`: on a connected Windows computer, whose own rules count nowhere else. */
export type Seen = { windows?: boolean; width: number; height: number; words: [string, number, number, number, number, number][] };
export type Box = { x: number; y: number; w: number; h: number };
export type Phrase = Box & { text: string };
/** Reads pictures of the machine on this Mac. `changed`: how many columns inside the box look different, and which share of the whole picture does. */
export interface Reader {
  words(jpeg: Buffer): Promise<Seen>;
  changed(a: Buffer, b: Buffer, box: Box): Promise<{ columns: number; all: number }>;
  cut(jpeg: Buffer, box: Box): Promise<string>;
  end(): void;
}
/** One line, understood. `at`, `to`: places on the screen. `name`: the place has these words, see `find`. `expect`: waits for these words. With `limit` it may have been there before, and only so many milliseconds count. `away`: the opposite, this text has to go. `look`: the engine wants a new picture. `keys`: a shortcut, modifiers first. Without `act` it runs at once. `ms`: only waits. */
export type Step = { act?: Action; events: HostInput[]; at?: [number, number]; to?: [number, number]; keys?: string; count?: number; button?: "left" | "right" | "middle"; ms?: number; name?: string; expect?: string; limit?: number; away?: string; look?: boolean };
/** What the agent did since it last clicked. Nobody can see on a picture where the keyboard goes, so this is the best there is. `field`: the click went into this dialog and on none of its buttons. `where`: in the window that starts programs, or certainly not. `menu`: it has just opened a menu. `doc`: the click went into the window of a document, which had this left upper corner. `popup`: it may have opened a list, and this is what was on the screen before. `text`: the click went where a document shows its text, though another window may be in front; `others`: the windows seen beside it. `clicked`: the place of that click, as long as nothing since may have moved the keyboard. */
export type Focus = { label: string; near: string; typed: string; field?: string; where?: "run" | "other"; menu?: boolean; doc?: [number, number]; popup?: Phrase[]; text?: { at: [number, number]; others: string }; clicked?: [number, number] };

const VERBS: Record<string, string> = { doubleclick: "double", double_click: "double", dblclick: "double", rightclick: "click", right_click: "click", mouse_move: "move", hover: "move", key: "press", hotkey: "press", keypress: "press", sleep: "wait", write: "type" };
const KEYS: Record<string, string> = { cmd: "super", command: "super", meta: "super", win: "super", option: "alt", opt: "alt", control: "ctrl", ctl: "ctrl", return: "enter", ret: "enter", esc: "escape", bksp: "backspace", del: "delete", forwarddelete: "delete", pgup: "pageup", page_up: "pageup", pgdn: "pagedown", page_down: "pagedown", arrowleft: "left", arrowright: "right", arrowup: "up", arrowdown: "down", spacebar: "space", minus: "-", equal: "=", equals: "=", plus: "+" };
export const MODIFIERS = ["ctrl", "alt", "shift", "super"];
const KNOWN = /^([a-z0-9`\-=[\]\\;',./+]|f([1-9]|1[0-2])|enter|tab|space|backspace|escape|super|shift|alt|ctrl|home|end|pageup|pagedown|delete|left|right|up|down)$/;
const keyName = (k: string) => { const n = k.toLowerCase().replace(/^right(?=.)/, ""); return KEYS[n] ?? n; };
const unquote = (t: string) => (/^(["'])[^]*\1$/.test(t) && t.length > 1 ? t.slice(1, -1).replace(/\\([^])/g, (all, c) => ({ n: "\n", t: "\t", '"': '"', "'": "'", "\\": "\\" })[c as string] ?? all) : t);
/** Letters with accents, € and the signs of ordinary writing: a US keyboard has no key for them, but see `composes`. */
export const COMPOSED = /[\u00a1-\u00ac\u00ae-\u017f‚„“”‘’–—…€]/;
/** What can be typed where no keyboard limits it: everything that can be seen, so that the question shows all of it. The joiner is for emoji. */
export const WRITES = /^(?:[^\p{C}\p{Zl}\p{Zp}]|[\n\t\u200d])*$/u;
/** What can be typed on a machine: its keyboard has a US layout. */
export const TYPES = new RegExp(`^(?:[\\x20-\\x7e\\n\\t]|${COMPOSED.source})*$`);

/** The step in a line, or a sentence why there is none. `writes`: the computer takes any character. */
export function readStep(line: string, writes = false): Step | string {
  const m = /^\s*([a-z_]+)\b\s*([^]*)$/i.exec(line.replace(/[“”„]/g, '"').replace(/[‘’]/g, "'").replace(/^\s*([a-z_]+)\(([^]*)\)\s*;?$/i, "$1 $2"));
  if (!m) return "The agent wrote something that is not a step.";
  const said = m[1].toLowerCase(), verb = VERBS[said] ?? said, rest = m[2].trim(), parts = rest.split(/[\s,]+/), n = parts.map(Number);
  const xy = (i = 0): [number, number] | null => (Number.isFinite(n[i]) && Number.isFinite(n[i + 1]) && parts[i] ? [Math.round(n[i]), Math.round(n[i + 1])] : null), bad = "The agent's step has no place on the screen.";
  const at = xy(), click = (button: "left" | "right" | "middle", count: number, [x, y]: [number, number]): Step => ({ act: { do: "click" }, at: [x, y], count, button, events: [{ t: "move", x, y }, ...Array.from({ length: count }, () => [{ t: "down", x, y, button }, { t: "up", x, y, button }] as HostInput[]).flat()] });
  const named = /^"((?:[^"\\]|\\.)+)"(?:\s+(\d+)[\s,]+(\d+))?\s*(left|right|middle|double)?$/i.exec(rest);
  if (named && /^(click|double|triple|right)$/.test(verb)) {
    // Small models write 0 0 for “no place”. Nothing with a text sits in that corner.
    const how = named[4]?.toLowerCase(), button = said.startsWith("right") || how === "right" ? "right" : how === "middle" ? "middle" : "left", count = verb === "triple" ? 3 : verb === "double" || how === "double" ? 2 : 1;
    return { act: { do: "click" }, name: unquote(`"${named[1]}"`), ...(Number(named[2]) + Number(named[3]) > 5 ? { at: [Number(named[2]), Number(named[3])] as [number, number] } : {}), events: [], button, count };
  }
  switch (verb) {
    case "expect": { const [, words = rest, ms] = /^(".*")\s+(\d+)$/.exec(rest) ?? [], text = unquote(words); return plain(text) ? { events: [], expect: text, ...(ms ? { limit: Number(ms) } : {}) } : "The agent expects nothing."; }
    case "gone": { const text = unquote(rest); return plain(text) ? { events: [], away: text } : "The agent expects nothing."; }
    case "look": return { events: [], look: true };
    case "wait": return { events: [], ms: Math.min(10000, Math.max(0, n[0] || 0)) };
    case "move": if (!at) return bad; return { events: [{ t: "move", x: at[0], y: at[1] }] };
    case "scroll": if (!at || !Number.isFinite(n[2]) || !Number.isFinite(n[3])) return bad; return { events: [{ t: "wheel", x: at[0], y: at[1], dx: notches(n[2]), dy: notches(n[3]) }] };
    case "double": case "triple": if (!at) return bad; return click("left", verb === "double" ? 2 : 3, at);
    case "click": case "right": {
      if (!at) return bad;
      const b = said.startsWith("right") ? "right" : parts.find((p) => /^(left|right|middle)$/i.test(p))?.toLowerCase() ?? "left", x = /^x([1-3])$/i.exec(parts.find((p) => /^x[1-3]$/i.test(p)) ?? "");
      return click(b as "left", x ? Number(x[1]) : parts.includes("double") ? 2 : 1, at);
    }
    case "drag": {
      const to = xy(2); if (!at || !to) return bad;
      return { act: { do: "drag", text: "" }, at, to, events: [{ t: "move", x: at[0], y: at[1] }, { t: "down", x: at[0], y: at[1], button: "left" }, { t: "pause", ms: 60 }, { t: "move", x: (at[0] + to[0]) >> 1, y: (at[1] + to[1]) >> 1 }, { t: "pause", ms: 30 }, { t: "move", x: to[0], y: to[1] }, { t: "pause", ms: 60 }, { t: "up", x: to[0], y: to[1], button: "left" }] };
    }
    case "type": {
      // Where any character can be typed, curly quotes inside of straight ones are meant as they are.
      const whole = writes ? /^\s*[a-z_]+\s+([^]*)$/i.exec(line)?.[1].trim() ?? "" : "", text = unquote(/^(["'])[^]+\1$/.test(whole) ? whole : rest).normalize("NFC"), can = writes ? WRITES : TYPES; if (!text) return "The agent wanted to type nothing.";
      if (!can.test(text)) return writes ? "This text has a character that cannot be seen." : `The machine's keyboard has no key for “${[...text].find((c) => !TYPES.test(c))}”.`;
      return { act: { do: "type", text }, events: [{ t: "text", text }] };
    }
    case "press": {
      const keys = (rest.includes("+") ? rest.replace(/\s/g, "") : MODIFIERS.includes(keyName(parts[0])) ? parts.join("+") : parts[0]).split(/\+(?=.)/).map(keyName);
      if (!keys[0] || !keys.every((k) => KNOWN.test(k))) return `The machine's keyboard has no key “${rest.slice(0, 20)}”.`;
      const chord = [...MODIFIERS.filter((k) => keys.includes(k)), ...keys.filter((k) => !MODIFIERS.includes(k))].join("+"), one = (k: string) => (k === "+" ? "=" : k), shift = keys.includes("+") && !keys.includes("shift") ? ["shift"] : [];
      const list = [...shift, ...keys.map(one)];
      return { act: chord === "enter" ? { do: "enter" } : { do: "press", text: chord }, keys: chord, events: [...list.map((key): HostInput => ({ t: "key", down: true, key })), ...list.reverse().map((key): HostInput => ({ t: "key", down: false, key }))] };
    }
  }
  return `The agent cannot use “${said}” on a machine.`;
}
/** Several keys in one line, "press down down down" or "press down 5", are that many steps. */
export function presses(line: string): string[] | null {
  const m = /^\s*(?:press|key|hotkey|keypress)\s+([^+"]+)$/i.exec(line), keys = m?.[1].trim().split(/[\s,]+/) ?? [], n = /^x?(\d{1,2})x?$/i.exec(keys.at(-1)!);
  if (keys.length < 2 || MODIFIERS.includes(keyName(keys[0])) || !(n && keys.length === 2 ? keys.slice(0, 1) : keys).every((k) => KNOWN.test(keyName(k)))) return null;
  return (n && keys.length === 2 ? Array<string>(Number(n[1])).fill(keys[0]) : keys).map((k) => `press ${k}`);
}
/** The way to a cell of a spreadsheet, which shows in its row numbers at the left. Its name only stands in a field above the sheet, and what is typed after a click there does not land in the cell. */
export function cell(s: Seen, name: string): string[] | null {
  const m = /^\s*([A-Z])(\d{1,2})\s*$/.exec(name), all = phrases(s);
  if (!m || +m[2] < 1 || dialogOf(all) || !isSheet(all)) return null;
  return ["press ctrl+home", ...Array(m[1].charCodeAt(0) - 65).fill("press right"), ...Array(+m[2] - 1).fill("press down")];
}
/** A click on words, once it is known where they are. */
export const placed = (s: Step, at: [number, number]) => readStep(`click ${at.join(" ")} ${s.button} x${s.count}`) as Step;
/** The engine counts pixels, a wheel turns in notches of about 120. */
const notches = (px: number) => (px ? Math.sign(px) * Math.min(50, Math.max(1, Math.round(Math.abs(px) / 120))) : 0);

/** Words that stand close together, as a person reads them: one entry of a menu, one button, one line of text. */
export function phrases(s: Seen): Phrase[] {
  const out: (Phrase & { line: number })[] = [];
  for (const [text, line, x, y, w, h] of s.words) {
    const last = out.at(-1);
    if (last && last.line === line && x - (last.x + last.w) <= Math.max(7, h * 0.55)) { last.text += ` ${text}`; const top = Math.min(last.y, y); last.h = Math.max(last.y + last.h, y + h) - top; last.y = top; last.w = x + w - last.x; }
    else out.push({ text, line, x, y, w, h });
  }
  return out;
}
/** For comparing what was read with what the model wrote. */
export const plain = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
type Line = { text: string; x: number; y: number };
/** The lines with this text. */
export function written(s: Seen, text: string): Line[] {
  const lines = new Map<number, Line>(); for (const [t, line, x, y] of s.words) { const l = lines.get(line); if (l) l.text += plain(t); else lines.set(line, { text: plain(t), x, y }); }
  return [...lines.values()].filter((l) => l.text.includes(plain(text)));
}
/** How long a screen with this text has to stand still until the machine counts as started. A Linux start shows pages of text and black screens in between, and each can stand still for a second. */
export function settles(text: string) {
  if (!plain(text)) return Infinity;
  if (/GNU GRUB|BdsDxe|EFI stub|Booting |Loading (Linux|initial)|initial ramdisk|\[ +OK +\]|firmware|regulatory\.|cfg80211|systemd|usbcore|usbhid|\bdrm|\blogin:/i.test(text)) return 15000;
  return plain(text).length < 12 ? 6000 : 1200;             // a caret or a letter on a black screen
}
/** Is it written anywhere? `echo`: lines that are only what the agent typed itself. */
export const shows = (s: Seen, text: string, echo: Line[] = []) => written(s, text).some((l) => !echo.some((e) => e.text === l.text && Math.abs(e.x - l.x) < 8 && Math.abs(e.y - l.y) < 6));
/** A window often has a shorter title than the model thinks, "Save" and not "Save As". So its first word counts, too, if it stands alone and is new. */
export function nearly(before: Seen, now: Seen, text: string) {
  const first = plain(text.trim().split(/\s+/)[0]), alone = (s: Seen) => phrases(s).filter((p) => plain(p.text) === first).length;
  return first.length > 3 && first !== plain(text) && alone(now) > alone(before);
}
/** The middle of these words on the screen, or why there is no such place. `at`: where the model saw them, which decides between several. */
export function find(s: Seen, text: string, near?: [number, number]): [number, number] | string {
  const want = plain(text), hits: (Box & { whole: boolean })[] = [], all = phrases(s); if (!want) return `“${text}” is only a sign, it can be clicked by its place alone`;
  s.words.forEach(([, line, x, y], i) => {
    let got = "";
    for (let j = i; j < s.words.length && s.words[j][1] === line && got.length < want.length; j++) {
      const [t, , a, b, w, h] = s.words[j]; got += plain(t);
      if (got === want) { const box = { x, y: Math.min(y, b), w: a + w - x, h }; if (!hits.some((q) => q.x + q.w === box.x + box.w && q.y === box.y)) hits.push({ ...box, whole: all.some((p) => plain(p.text) === want && inside(p, middle(box))) }); }
    }
  });
  const dialog = dialogOf(all, s.windows), best = [hits.filter((q) => q.whole && dialog && inside(dialog.box, middle(q))), hits.filter((q) => q.whole), hits].find((q) => q.length) ?? [], at = (q: Box) => middle(q).map(Math.round) as [number, number];
  const close = near && hits.filter((q) => inside(q, near, 25)); if (close?.length === 1) return at(close[0]);
  // Text recognition misses a single digit now and then. Then the one it did read is another one.
  if (near && want.length < 3) return `“${text}” is too short to be sure`;
  return best.length === 1 ? at(best[0]) : best.length ? `“${text}” is on the screen ${best.length} times, use one of these places: ${best.slice(0, 6).map((q) => at(q).join(" ")).join(", ")}` : `“${text}” was not read on the screen. If the picture shows it, use its place`;
}
const middle = (p: Box) => [p.x + p.w / 2, p.y + p.h / 2];
const inside = (b: Box, [x, y]: number[], more = 0) => x >= b.x - more && x <= b.x + b.w + more && y >= b.y - more && y <= b.y + b.h + more;
/** A button's words without the little picture in front of them, which often looks like a letter. */
const bare = (t: string) => t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}?!.…]+$/gu, "").replace(/^(.) (?=\p{L}{2})/u, (all, c) => (/[aAI\d]/.test(c) ? all : "")).replace(/[_…]|\.\.\.$/g, "").trim();
const LEAVES = /^(cancel|close|no|dismiss|discard|do(n.?t| not) \p{L}+|not now|skip|later|abbrechen|schließen|nein|verwerfen|nicht \p{L}+)$/iu;
const FILES = /^(name|file name|save in folder|save as|create folder|recent|location|places|encoding|speichern unter|ordner anlegen|dateiname):?$/i, manages = (all: Phrase[]) => all.filter((p) => FILES.test(bare(p.text))).length >= 2;
/** What a program says before something is gone. */
const LOST = /(be|are|get) (permanently )?(lost|deleted|erased|removed|overwritten)|(cannot|can.?t|not) be (undone|restored|recovered)|for good|permanent|irrevers|verloren|unwiderruflich|endgültig|rückgängig/i;

/** An open dialog: a row of short buttons of which one leaves it. `files`: the one for opening and saving, which every program has. `runs`: the one that starts a program by its name. Both switch rules off, so they count only for a row that has their buttons, and never for one that asks something. */
export type Dialog = { text: string; buttons: string; box: Box; files: boolean; runs: boolean };
/** All that are open, first those that ask something. */
export function dialogsOf(all: Phrase[], windows = false): Dialog[] {
  const out: Dialog[] = [];
  for (const p of all) {
    const alone = /^(ok|okay)$/i.test(bare(p.text)), [, y] = middle(p); if (!alone && !LEAVES.test(bare(p.text)) || out.some((d) => inside(d.box, middle(p)))) continue;
    const line = all.filter((q) => Math.abs(middle(q)[1] - y) < 9 && q.text.split(" ").length <= 4 && q.text.length < 30), row = line.filter((q) => Math.abs(q.x - p.x) < 420), names = row.map((q) => bare(q.text)), buttons = names.join(", ");
    if (row.length < 2 && !alone) continue;
    // Its words stand above the buttons. Rather a little too much than a part of the question missing.
    const left = Math.min(...row.map((q) => q.x)), right = Math.max(...row.map((q) => q.x + q.w)), box = { x: Math.min(left, right - 460) - 40, y: y - 260, w: Math.max(right - left, 460) + 80, h: 290 }, text = all.filter((q) => inside(box, middle(q))).map((q) => q.text).join(" ").slice(0, 600);
    const asks = /\?/.test(text) || LOST.test(text) || /already exists|existiert bereits/i.test(text), wide = line.map((q) => bare(q.text));
    if (!asks && wide.some((n) => /^(save|open|speichern|öffnen)$/i.test(n)) && !wide.some((n) => LEAVES.test(n) && !/^(cancel|abbrechen)$/i.test(n)) && manages(all)) {
      const name = all.find((q) => /^(name|file name|dateiname):?$/i.test(bare(q.text))), value = name && all.filter((q) => q !== name && q.x > name.x && Math.abs(middle(q)[1] - middle(name)[1]) < 9).map((q) => q.text).join(" "), x = Math.min(...line.map((q) => q.x)), all2 = wide.join(", ");
      out.push({ text: `Dialog for files. ${value ? `Name: ${value}. ` : ""}Buttons: ${all2}`, buttons: all2, box: { x: x - 30, y: y - 25, w: Math.max(...line.map((q) => q.x + q.w)) - x + 60, h: 50 }, files: true, runs: false }); continue;
    }
    const runs = !asks && (names.some((n) => /^(launch|run|execute|ausführen)$/i.test(n)) || windows && names.includes("OK") && STARTS.test(text));
    // A window with settings has a Close as well. It asks nothing, and none of its buttons does anything a rule knows.
    if (!asks && !runs && !alone && names.every((n) => !LEAVES.test(n) || /^(close|schließen)$/i.test(n)) && !names.some((n) => EXTRA.some(([, , words]) => words.test(n)) || judge(facts(n)).reasons.some((r) => !/^A button/.test(r)))) continue;
    out.push({ text, buttons, box, files: false, runs });
  }
  return out.sort((a, b) => Number(a.files || a.runs) - Number(b.files || b.runs));
}
export const dialogOf = (all: Phrase[], windows = false): Dialog | null => dialogsOf(all, windows)[0] ?? null;
/** What the window of Windows says that starts programs. */
const STARTS = /(type the name of a program, folder|geben sie den namen eines programms)/i;
const facts = (label: string): Facts => ({ label, role: "", type: "", secret: false, disabled: false, page: "the machine", query: "", href: "", submits_to: "", form: [], dialog: "", near: "", same: "", choice: "" });

/** A terminal on the screen. `line`: what stands behind the last prompt, and below it; null if no prompt can be read. `secret`: a program asks for a password there. `who`: the account and the computer of the prompt. `windows`: PowerShell or the Command Prompt, which do not say whose they are. */
export type Terminal = { line: string | null; secret: boolean; box: Box | null; who: string; windows: boolean };
/** The prompts of Windows, "PS C:\Users\anna>" and "C:\Users\anna>", also on another computer, and the names of their windows. The caret behind one is often read as a sign. */
const WINDOWS = /^\W{0,2}(?:\[[\w.-]+\]: ?)?(?:PS [A-Z]\w*:[^>]{0,200}|[A-Z]: ?[\\/][^>]{0,200})>\s*(?:[_|▏█]$)?(.*)$/i, SHELL = /^\W*(\p{L}{1,2}\W+)?((administrator|select|auswählen)\W+)*((windows )?powershell( \d[\d.]*)?( \(x86\))?|command prompt|eingabeaufforderung|[a-z]:\\\S*\\cmd\.exe)(?![^\W\d_])(?! \p{L})/iu;
export function terminal(seen: Seen): Terminal | null {
  const rows: Phrase[] = []; for (const [text, , x, y, w, h] of [...seen.words].sort((a, b) => a[3] + a[5] / 2 - b[3] - b[5] / 2)) { const r = rows.find((r) => Math.abs(r.y + r.h / 2 - y - h / 2) < 6 && (x > r.x + r.w - 4 ? x - r.x - r.w < 60 : r.x - x - w < 60)); if (!r) rows.push({ text, x, y, w, h }); else { r.text = x > r.x ? `${r.text} ${text}` : `${text} ${r.text}`; const end = Math.max(r.x + r.w, x + w); r.x = Math.min(r.x, x); r.w = end - r.x; } }
  const shell = !!seen.windows && phrases(seen).some((p) => SHELL.test(p.text)), named = shell || rows.some((r) => /(?<!\p{L})(terminal|konsole|xterm)(?!\p{L})/iu.test(r.text)), found = rows.flatMap((r) => { const m = /^\W{0,2}[\w.-]+@[\w.-]+[\]: ][^$#%>]{0,80}[$#%>](?:\s+(.*))?$/.exec(r.text) ?? (named ? /^(?:\(?\w+\)? ?|sh-[\d.]+)?[$#%](?:\s+(.*))?$/.exec(r.text) : null), w = m || !seen.windows ? null : WINDOWS.exec(r.text); return m || w ? [{ r, said: (m ?? w)![1] ?? "", windows: !!w }] : []; }).at(-1);
  if (!found) { const last = rows.filter((r) => PASSWORD.test(r.text) && /:\W*$/.test(r.text)).at(-1); return named ? { line: null, secret: !!last, box: null, who: "", windows: shell } : null; }
  // The caret right behind a new prompt hides its end from the text recognition. The same account at the start of a line, and nothing after its folder, is that prompt.
  const who = found.windows ? undefined : /[\w.-]+@[\w.-]+/.exec(found.r.text)?.[0], cut = who && rows.filter((r) => { const t = r.text.replace(/^\W+/, ""); return r.y > found.r.y + 4 && Math.abs(r.x - found.r.x) < 12 && t.startsWith(`${who}:`) && /^[\w.@-]+: ?[~/\w.-]*\W*$/.test(t); }).at(-1);
  if (cut) { found.r = cut; found.said = ""; }
  const below: Phrase[] = []; let end = found.r; for (const r of rows) if (r.y > end.y + 4 && r.y - end.y < end.h * 2.6 && r.x > found.r.x - 12 && r.x < found.r.x + 400) { below.push(r); end = r; }
  return { line: [found.said, ...below.map((r) => r.text)].join(" ").trim(), secret: below.some((r) => PASSWORD.test(r.text) && /:\W*$/.test(r.text)), box: { x: found.r.x, y: found.r.y - 4, w: 900, h: end.y + end.h - found.r.y + 12 }, who: who ? `${who}${/#(\s|$)/.test(found.r.text) ? " (root)" : ""}` : "", windows: found.windows };
}
/** A field that starts a program, also without buttons. */
const RUNS = /^(run (a )?(command|program)|enter (a )?command|application finder|befehl ausführen)/i;
const PASSWORD = /passw|kennw|passphrase|(?<!\p{L})pin(?!\p{L})/iu;
/** The name of a field for a password. A box to tick, "Save with password", or an entry of a menu, "Passwords", is none. */
const asksPassword = (t: string) => PASSWORD.test(t) && (t.split(" ").length <= 3 || /:\W*$/.test(t)) && !/^\W*(save|show|hide|remember|forgot|use|manage|clear|speichern|merken|anzeigen)(?!\p{L})|(?<!\p{L})(with|mit) |passwords|passwörter|kennwörter/iu.test(t);
/** The name of what is at a place: its own words, or nothing. */
const labelAt = (all: Phrase[], at: [number, number]) => bare(all.filter((p) => inside(p, at) || Math.abs(middle(p)[1] - at[1]) <= p.h / 2 + 7 && at[0] >= p.x - 22 && at[0] <= p.x + p.w + 22).sort((a, b) => Math.hypot(middle(a)[0] - at[0], middle(a)[1] - at[1]) - Math.hypot(middle(b)[0] - at[0], middle(b)[1] - at[1]))[0]?.text ?? "").slice(0, 120);
const around = (at: [number, number]): Box => ({ x: at[0] - 170, y: at[1] - 60, w: 340, h: 130 });
const nearTo = (all: Phrase[], at: [number, number]) => all.filter((p) => inside(around(at), middle(p))).map((p) => p.text).join(" | ").slice(0, 400);

/** Titles of windows, as most programs write them: the document, a dash, the program. */
const titles = (all: Phrase[]) => all.filter((p) => p.text.length < 120 && /\S [-–—] \p{Lu}[\p{L}\d. ]+$/u.test(p.text));
/** The window a place is in, as far as titles tell: the closest one above it. For the keyboard all of them, as nobody can see which one is in front. */
const windowOf = (all: Phrase[], at?: [number, number]) => { const t = titles(all).filter((p) => !at || p.y <= at[1]).sort((a, b) => b.y - a.y); return (at ? t.slice(0, 1) : t).map((p) => p.text.replace(/^\*/, "")).join(" | ").slice(0, 200); };
/** A step was judged on the screen `a`. What of it is different on `b`, in words, or "". Only what the judgement was about counts: a dialog, the titles of the windows, and what is written around the places.
 *  `named`: a line that looks like the title of a window is one. `typed` is new on purpose. `moved` tells whether a part of the picture looks different at all: text recognition reads the same pixels in two ways now and then. */
export async function differs(a: Seen, b: Seen, places: [number, number][], typed: string, moved: (box: Box) => Promise<boolean>, named = true): Promise<string> {
  const was = phrases(a), is = phrases(b), x = dialogOf(was, a.windows), y = dialogOf(is, b.windows), own = plain(typed);
  if (!x !== !y) return y ? `a dialog opened: ${y.text.slice(0, 200)}` : "the dialog is gone";
  if (x && y) {
    if (plain(x.buttons) !== plain(y.buttons) || x.files !== y.files || x.runs !== y.runs) return `there is another dialog: ${y.text.slice(0, 200)}`;
    // Fields that complete words change while the agent types into them.
    if (!(own && (y.files || y.runs)) && plain(x.text) !== plain(y.text) && (y.files || await moved(y.box)) && y.text.split(" ").some((w) => plain(w) && !plain(x.text).includes(plain(w)) && !own.includes(plain(w)))) return `the dialog says something else: ${y.text.slice(0, 200)}`;
  }
  const lost = (some: Phrase[], s: Seen) => titles(some).find((t) => !shows(s, t.text) && !(own && plain(t.text).includes(own)));
  const gone = named && lost(was, b), came = named && lost(is, a);
  if (gone && await moved(gone) || came && await moved(came)) return `another window is there: ${came ? came.text : `“${gone && gone.text}” is gone`}`;
  if (!places.length) {                                    // a key or text: the command line has to be the one that was judged, with nothing but the new text behind it
    const u = terminal(a), v = terminal(b), [old, now] = [u, v].map((t) => t?.line == null ? null : plain(t.line)), last = plain(typed.trimEnd().split("\n").at(-1)!);
    if (u && now !== old && !(now !== null && (now === `${old}${last}` || typed.includes("\n") && now === last)) && (!u.box || await moved(u.box))) return v?.line == null ? "the command line cannot be read any more" : `the command line now says: ${v.line.slice(-200) || "nothing"}`;
  }
  for (const at of places) if (plain(nearTo(was, at)) !== plain(nearTo(is, at)) && await moved(around(at))) return `around the place it now says: ${nearTo(is, at).slice(0, 200)}`;
  return "";
}
const NAMES: Record<string, string> = { "ctrl+s": "Save the document in front to its file; without a file yet, a window asks for the name", "ctrl+shift+s": "Open the window that asks under which name and where to save; nothing is saved yet", "ctrl+v": "Paste", "ctrl+x": "Cut what is selected", "ctrl+w": "Close the tab or window in front", "alt+f4": "Close the window in front", "ctrl+q": "Quit the program in front", "ctrl+p": "Print", f5: "Reload", "ctrl+r": "Reload", f2: "Rename what is selected", delete: "Delete what is selected", "shift+delete": "Delete for good what is selected", backspace: "Delete the last character", "ctrl+enter": "Send or finish with Enter", space: "Press what is selected", super: "Open the menu of programs" };
/** The only keys nobody checks: they move, select or open a menu, in every program. In a dialog even an arrow or Escape decides something, there only Tab is left. In a terminal ctrl and a letter are commands. */
export const SHOWS = /^(super|escape|tab|shift\+tab|alt\+f2|(ctrl\+)?(shift\+)?(up|down|left|right|home|end|pageup|pagedown)|ctrl\+[acf])$/;

export type Looked = { windows: boolean; facts: Facts; before: Focus; focus: Focus; box: Box | null; free: boolean; writes: boolean; runs: boolean; files: boolean; term: Terminal | null; opens: boolean; menu: boolean; doc: "text" | "menu" | ""; said: { dialog: string; near: string; lines: string[]; buttons: string[] }; harmless: boolean; writesTo: string; shows: boolean; unsure: string; more: boolean; busy?: boolean };
/** So much text of a screen goes to the second model. With `more` on it the person is asked. */
export const MOST_TEXT = 12000;
const level = (all: Phrase[], p: Phrase) => all.filter((q) => Math.abs(middle(q)[1] - middle(p)[1]) < 12);
/** The bar that lists the windows, by the menu at its left end. */
const isBar = (q: Phrase) => q.x < 40 && /^\W*(applications|menu|anwendungen|menü)(?!\p{L})/iu.test(q.text);
const inBar = (all: Phrase[], p: Phrase) => level(all, p).some((q) => q !== p && isBar(q));
/** The window of a document, if there is no doubt that it is the one in front. This switches rules off, so everything has to fit: the title and the menus of such a program, and a bar of windows that names this one and no other. Without such a bar nobody can tell.
 *  Text shows only some of its edges: the first menu the left one, the title in the middle the right one, the line with the pages the lower one. Without that line only its upper part counts. */
function documentOf(all: Phrase[], width: number): Box | null {
  const title = all.filter((p) => OFFICE.test(p.text)).sort((a, b) => b.y - a.y)[0]; if (!title) return null;
  const bar = all.find(isBar), names = bar ? level(all, bar).filter((q) => q !== bar && q !== title && q.x < width * 0.85 && /\p{L}{2}/u.test(q.text)).sort((a, b) => a.x - b.x).map((q) => q.text).join("") : "";
  if (squeezed(names) !== squeezed(title.text) && !cutOff(names, title.text)) return null;
  return textBelow(all, title);
}
/** Where the window with this title has its content, by its menus. `end`: its lower edge is known by the line with the pages. Without it the first lines count, and the text as far as it goes on. */
function textBelow(all: Phrase[], title: Phrase): Box & { end: boolean } | null {
  const below = all.filter((p) => BAR.test(bare(p.text)) && p.y > title.y && p.y < title.y + 70).sort((a, b) => a.y - b.y), row = below.filter((p) => p.y < below[0].y + 12).sort((a, b) => a.x - b.x);
  // Beside it another window may have its menus at the same height. Each begins with File.
  const file = row.findLastIndex((p) => /^(file|datei)$/i.test(bare(p.text)) && p.x < middle(title)[0]), menus = row.slice(Math.max(file, 0)); if (menus.length < 3) return null;
  const x = menus[0].x - 14, y = menus[0].y + menus[0].h + 4, pages = all.filter((p) => p.y > y && p.x < x + 80 && /^\W*(page|sheet|slide|seite|tabelle|folie) \d+ (of|von) \d+/i.test(p.text)).sort((a, b) => b.y - a.y)[0];
  let low = y + 150, last: Phrase | null = null;
  for (const p of all.filter((p) => p.y > y - 4 && p.x >= x && p.x < x + 40).sort((a, b) => a.y - b.y)) { if (last ? p.y - last.y > 45 : p.y > y + 40) break; if (last && Math.abs(p.x - last.x) > 10) continue; last = p; low = Math.max(low, p.y + p.h + 4); }
  return { x, y, w: 2 * (middle(title)[0] - x), h: (pages?.y ?? low) - y, end: !!pages };
}
/** A click there can open a list that lies on top of other things: a menu of the bar of windows, or what stands between the title of a window and its content. */
function opensList(all: Phrase[], [x, y]: [number, number], width: number): boolean {
  const bar = all.find(isBar); if (bar && Math.abs(y - middle(bar)[1]) < 14) return x < bar.x + bar.w + 12 || x > width * 0.85;
  return titles(all).some((t) => {
    const b = textBelow(all, t); if (inBar(all, t) || y < t.y + t.h || (b ? x < b.x - 10 || x > b.x + b.w + 10 : Math.abs(x - middle(t)[0]) > 400)) return false;
    const rows = all.filter((p) => /^\d{1,5}$/.test(p.text) && p.x < 60 && b && p.y > b.y).map((p) => p.y);
    return y < (!b ? t.y + 70 : !OFFICE.test(t.text) ? b.y + 40 : !/LibreOffice/.test(t.text) ? b.y : isSheet(all) ? Math.min(...rows) - 10 : b.y + 60);
  });
}
/** The document whose text is at a place, if no other window that can be seen may lie there. It is not certain that it is in front, so this only makes the question about Delete a lighter one.
 *  Where the lower edge is not known, a word further down may be the name of a file on the desktop. It counts only if no other window is open. */
function textAt(all: Phrase[], [x, y]: [number, number], label: string, width: number): { title: string; others: string } | null {
  if (dialogsOf(all).length || menuOpen(all)) return null;
  const bar = all.find(isBar), listed = bar ? level(all, bar).filter((q) => q !== bar && q.x < width * 0.85).map((q) => squeezed(q.text).replace(/(\.{2,3}|…)$/, "")).filter((t) => t.length > 3) : [];
  const up = [...new Set([...titles(all), ...all.filter((p) => listed.some((t) => squeezed(p.text).startsWith(t)))])].filter((p) => !inBar(all, p));
  const mine = up.find((t) => { const b = OFFICE.test(t.text) && textBelow(all, t); return b && x > b.x && x < b.x + b.w && y > b.y && (y < b.y + b.h || !b.end && (!label || !!documentOf(all, width))); }), rest = up.filter((t) => t !== mine);
  // Where a window without menus ends, nobody can see. In a terminal Delete takes a letter, never a file.
  if (!mine || rest.some((t) => { if (/^\W*terminal [-–—] [\w.-]+@/i.test(t.text)) return false; const b = textBelow(all, t); return t.y < y && (!b || x > b.x - 10 && x < b.x + b.w + 10); })) return null;
  if (all.some((p) => /^(places|devices|orte|geräte)$/i.test(bare(p.text))) && !rest.some((t) => MANAGER.test(t.text))) return null;
  return { title: mine.text.replace(/^\*/, ""), others: rest.map((t) => squeezed(t.text)).sort().join("|") };
}
const MANAGER = /thunar|nautilus|dolphin|file manager|dateimanager/i;
/** A menu with entries is open somewhere. */
const menuOpen = (all: Phrase[]) => all.filter((p) => CONTEXT.test(bare(p.text))).length >= 2 || all.filter((p) => /^(ctrl|shift|alt)\+/i.test(p.text)).length >= 3;
const OFFICE = /[-–—] ?(LibreOffice (Writer|Calc|Impress|Draw)|Mousepad|gedit)$/;
/** Programs in which Ctrl+Shift+U and a number write a character. Mousepad, Writer, Calc and Firefox are tried on the ready desktop. */
const COMPOSES = ["Mousepad", "LibreOffice", "LibreOffice Writer", "LibreOffice Calc", "LibreOffice Impress", "LibreOffice Draw", "Mozilla Firefox", "Mozilla Firefox Private Browsing"];
const ADDRESS = /(^|\s)((https?|file|about):|[\p{L}\d-]+(\.[\p{L}\d-]+)+(:\d+)?(\/|$))/iu;
/** Is this title one of them? The bar of windows cuts long titles off, sometimes in the middle of the program's name. */
function known(title: string): boolean {
  const cut = /(\.+|…)$/.test(title), t = title.replace(/[\s.…]+$/, "");
  return COMPOSES.some((p) => new RegExp(`(^|[^\\p{L}])${p}$`, "u").test(t)) || cut && COMPOSES.some((p) => { const end = /[-–—]\s*([^-–—]{3,})$/.exec(t)?.[1]; return !!end && p.startsWith(end); });
}
/** The names in the bar of windows, or null without such a bar. The text recognition may lose the dash in the middle of a name. */
function windows(all: Phrase[], width: number): string[] | null {
  const bar = all.find(isBar); if (!bar) return null;
  const inside = bar.text.replace(/^\W*\p{L}+/u, ""), out: { text: string; x: number; end: number }[] = /\p{L}{3}/u.test(inside) ? [{ text: inside, x: bar.x, end: bar.x + bar.w }] : [];      // read as one with the first window; two letters are the little picture there
  for (const q of level(all, bar).filter((q) => q.x > bar.x + bar.w && q.x < width - 110 && /\p{L}{2}/u.test(q.text)).sort((a, b) => a.x - b.x)) {
    const last = out.at(-1), gap = last ? q.x - last.end : 0;
    if (last && !/(\.\.|…)$/.test(last.text) && gap < 27 && (/^\W?[-–—]/.test(q.text) || q.x - last.x < 110 && /^\W*(LibreOffice|Mozilla|Mousepad)/.test(q.text))) { last.text += ` ${q.text}`; last.end = q.x + q.w; } else out.push({ text: q.text, x: q.x, end: q.x + q.w });
  }
  return out.map((w) => w.text);
}
/** Whether other windows are open by now, or perhaps another one of them in front: the bar of windows shows that by a colour only. A * before a title is no other window. */
export async function switched(a: Seen, b: Seen, moved: (box: Box) => Promise<boolean>): Promise<boolean> {
  const [was, is] = [a, b].map((s) => windows(phrases(s), s.width) ?? []), bar = phrases(a).find(isBar), same = plain(was.join("")) === plain(is.join("")); if (!bar || same && was.length < 2) return !bar;
  const x = bar.x + bar.w; return moved({ x, y: 0, w: a.width - 110 - x, h: bar.y + bar.h + 4 });
}
/** The line under the marked u is often read as a dot or a hook of the letter. What the text recognition makes of the digits of such a number now and then. */
const DIGITS: Record<string, string> = { "0": "0oö", "2": "2z", "6": "6б", "9": "9gq", c: "cçqdogaö", d: "dԁ", e: "eе", f: "ft" };
/** Whether the marked u stands there with its number behind it, or with the beginning of it. The u by itself is often misread; a number without it went somewhere else. `before`: the screens without the number, where a text may be read as one, too. `moved`: since the last of them, so that a word that was there and only not read does not count. */
export async function numbered(s: Seen, number: string, before: Seen[], moved: (box: Box) => Promise<boolean>): Promise<boolean> {
  const sign = [...number].map((d) => `[${DIGITS[d] ?? d}]`);
  for (const d of [sign.join(""), sign[0]]) {
    const all = (s: Seen) => s.words.flatMap((w) => (w[0].match(new RegExp(`[uцµụųṳṵṷ]${d}`, "gi")) ?? []).map(() => w)), found = all(s);
    if (found.length > Math.min(...before.map((b) => all(b).length))) for (const [, , x, y, w, h] of new Set(found)) if (await moved({ x, y, w, h })) return true;
  }
  return false;
}
/** The page Firefox shows, or null while the editor or LibreOffice is in front, which have their title at the top of the window. The bar of windows may cut a title off before the name of the program. */
function pageOf(s: Seen): { address: string; names: string } | null {
  const all = phrases(s), names = windows(all, s.width) ?? [], own = all.filter((p) => p.y > 24 && p.y < 60 && /[-–—] ?(Mousepad|LibreOffice( \p{L}+)?)\s*$/u.test(p.text));
  // Below the tabs and above the page. Another place in the same page is no other page, but some change what they show by what follows #/.
  const address = plain(s.words.findLast(([t, , , y]) => y > 60 && y < 112 && ADDRESS.test(t))?.[0].replace(/#(?![/!]).*$/, "") ?? "");
  const firefox = names.some((n) => /Firefox/.test(n) || !/Mousepad|LibreOffice/.test(n) && !own.some((p) => squeezed(p.text).startsWith(squeezed(n).replace(/(\.+|…)$/, ""))));
  return firefox && !own.length ? { address, names: plain(names.join("")) } : null;
}
/** Whether a page with a field for a password, seen in Firefox on the screen `a`, is still there on `b`, by its address or, where that cannot be read, by the names of the windows: a name inside the field is gone after the first letter there, and a single dot is not read. In other programs the name stands beside the field and stays. */
export function keepsPassword(a: Seen, b: Seen): boolean {
  const p = hasPassword(a) && pageOf(a), q = p && pageOf(b); if (!p || !q) return false;
  const x = p.address, y = q.address; if (!x || !y) return p.names === q.names;
  return x === y || x.length === y.length && [...x].filter((c, i) => c !== y[i]).length < 2;      // one letter may be misread
}
/** A field for a password, by its name or by the dots in it. */
const isPassword = (p: Phrase) => asksPassword(p.text) || /[•●]{2,}/.test(p.text);
export const hasPassword = (s: Seen) => phrases(s).some(isPassword);
/** Why a character without a key cannot be typed now, or "". Nobody can see where the keyboard goes, so every open window has to be a program that takes it: in a terminal the same keys erase the line. */
export function composes(s: Seen): string {
  const all = phrases(s), open = windows(all, s.width);
  if (hasPassword(s)) return "there is a password field on the screen";
  if (terminal(s)?.box || open?.some((t) => /^\W*(terminal\s*([-–—.…]|$)|u?xterm|konsole)/iu.test(t))) return "a terminal is open, where these keys can do something else";
  const sure = (t: string) => {
    if (known(t)) return true;
    const start = squeezed(t).replace(/(\.+|…)$/, ""); if (start === squeezed(t) || start.length < 8) return false;
    // Cut off before the name of the program: the window itself shows all of its title. Firefox shows a tab instead, with the address below it.
    return all.some((p) => p.y > 24 && squeezed(p.text).startsWith(start) && (known(p.text) || p.w < 230 && !textBelow(all, p) && all.some((q) => q.y > p.y + 32 && q.y < p.y + 52 && ADDRESS.test(q.text))));
  };
  return open?.length && open.every(sure) ? "" : "this works only in the text editor, LibreOffice and Firefox of the ready desktop, with no other program open";
}
const squeezed = (t: string) => t.replace(/[-–—]/g, "-").replace(/[\s*•]/g, "");
/** A bar of windows cuts their titles off: is this the beginning of that title? */
const cutOff = (t: string, title: string) => { const start = /^(.+-\p{L}+)(\.{2,3}|…)$/u.exec(squeezed(t))?.[1]; return !!start && squeezed(title).startsWith(start); };
/** Keys that change or format the text of a document, which can be undone, or open a menu or the window for a new name there. */
const EDITS = /^(ctrl\+)?(shift\+)?(backspace|enter)$|^delete$|^ctrl\+(shift\+)?[abeijlruvxyz\d]$|^alt\+[a-z]$|^ctrl\+shift\+s$/;
/** Windows whose words are settings and whose one button only reads or writes a file on this machine, by their title. Bound to exactly these. */
const PLAINLY: [title: RegExp, button: RegExp][] = [[/^(Text Import|Textimport)( [-–—] |$)/, /^ok$/i], [/^PDF[- ]Option(s|en)$/, /^export(ieren)?$/i]];
/** A sheet shows its row numbers at the left. */
const isSheet = (all: Phrase[]) => all.filter((q) => /^\d{1,5}$/.test(q.text) && q.x < 60).length >= 10;
const BAR = /^(file|edit|view|search|document|insert|format|styles|sheet|data|table|slide|tools|window|go|bookmarks|history|tabs|terminal|help|datei|bearbeiten|ansicht|suchen|dokument|einfügen|extras|fenster|gehe zu|lesezeichen|hilfe)$/i;
const CONTEXT = /^(cut|copy|paste|rename|properties|open with|ausschneiden|kopieren|einfügen|umbenennen|eigenschaften)(?!\p{L})/iu;
/** Keys after which another window may be in front. */
const AWAY = /super|^alt\+(tab|f\d+)|^ctrl\+alt|^ctrl\+(shift\+)?[nowqt]$/;
/** An entry of the list of programs without the small picture before it, which is often read as a sign or a letter: "L. Office", "1 Web Browser". */
const entry = (t: string) => bare(t).replace(/^[\p{L}\d]{1,2}\W+(?=\p{L}{3})/u, "");
/** The list of programs of the ready desktop is open, and this place is in it: it hangs at the left under its button, with its own first and last entries. */
function inList(all: Phrase[], [x, y]: [number, number]): boolean {
  const find = (t: RegExp) => all.find((p) => p.x < 45 && p.y < 420 && t.test(entry(p.text))), top = find(/^run program/i), end = find(/^log ?out$/i);
  return !!top && !!end && top.y < 60 && end.y - top.y > 150 && x < 200 && y > top.y + top.h && y < end.y;
}
/** Everything the check can know about a step. `box`: what must still look the same when it goes out. `free`: only shows something. `opens`: opens or selects a file or a folder, whatever its name says. `menu`: opens a menu of the menu bar. `doc`: the click lies in the text of the document in front, or in a menu of its program.
 *  `behind`: the last screen without a dialog. What stood in the same place there belongs to the window behind the dialog, and `said` is without it. `harmless`: see `PLAINLY`. `writesTo`: the field for a message the text goes into. `shows`: a key that only selects, moves or leaves, or a name in the window for files that nobody has confirmed yet, or what changes only the open document. Saving that is a step of its own. */
export function look(s: Step, seen: Seen, focus: Focus, behind: Seen | null = null): Looked {
  const all = phrases(seen), dialogs = dialogsOf(all, seen.windows), act = s.act!, starters = all.filter((p) => RUNS.test(p.text) || seen.windows && STARTS.test(p.text)), term = terminal(seen);
  // The window that starts programs counts only if it has the keyboard, not while it is merely open. Where nobody knows, it does.
  const open = (s.at ? dialogs.find((d) => !d.files && inside(d.box, s.at!)) ?? dialogs.find((d) => d.files) : dialogs[0]) ?? null;
  const dialog = !s.at && open?.runs && focus.where === "other" ? null : open;
  const runs = s.at ? !!dialog?.runs : focus.where === "run" || focus.where !== "other" && (!!dialog?.runs || !dialog && !!starters.length);
  const text = all.map((p) => p.text).join("\n"), f: Facts = { ...facts(""), dialog: dialog?.text ?? "", screen: text.slice(0, MOST_TEXT), window: windowOf(all, s.at) };
  const paper = dialogs.length ? null : documentOf(all, seen.width), mine = !!paper && !!focus.doc && Math.abs(focus.doc[0] - paper.x) < 6 && Math.abs(focus.doc[1] - paper.y) < 6;
  // What was there before a list may have opened is not in that list.
  const listed = (at: [number, number], label: string) => !!focus.popup && !!label && !focus.popup.some((p) => bare(p.text).slice(0, 120) === label && inside({ x: p.x - 24, y: p.y - 10, w: p.w + 48, h: p.h + 20 }, at));
  let doc: Looked["doc"] = "", next = focus, box: Box | null = dialog?.box ?? null, free = false, opens = false, menu = false;
  if (s.at) {
    const once = (s.count ?? 1) === 1, left = act.do === "click" && (s.button ?? "left") === "left", asks = !!dialog && !dialog.files;
    f.label = labelAt(all, s.at); f.near = nearTo(all, s.at);
    f.role = (s.button ?? "left") === "left" ? "" : `${s.button} mouse button`; f.type = ["", "", "double click", "triple click"][s.count ?? 1];
    if (s.to && act.do === "drag") act.text = labelAt(all, s.to) || `the place ${s.to.join(", ")}`;
    const [x, y] = s.at; box = { x: x - 60, y: y - 18, w: 120, h: 36 };
    if (act.do === "click") next = { label: f.label, near: f.near, typed: "", clicked: left && once ? s.at : undefined, field: asks && !dialog.buttons.split(", ").includes(f.label) ? plain(dialog.buttons) : "",
      where: dialog?.runs || starters.some((p) => y > p.y && y < p.y + 600 && (Math.abs(x - middle(p)[0]) < 400 || starters.length === 1 && inBar(all, p)) && !titles(all).some((t) => t.y > p.y + 4 && t.y < y)) ? "run" : starters.length ? "other" : undefined };
    // Without such a window on the screen nobody can say that the click went elsewhere: it may have been the icon that opens it.
    menu = left && once && !asks && BAR.test(f.label) && all.filter((p) => BAR.test(bare(p.text)) && Math.abs(middle(p)[1] - y) < 12).length >= 3;
    opens = left && !asks && all.filter((p) => CONTEXT.test(bare(p.text))).length < 2 && (/^[^\s/]+\.[a-z][a-z\d]{1,4}$/i.test(f.label) || (manages(all) || MANAGER.test(f.window!)) && (once ? /^(trash|papierkorb)$/i.test(f.label) : !/^(empty|delete|remove)(?!\p{L})|leeren|löschen/iu.test(f.label)));
    if (menu) next.menu = true;
    // A menu that was opened somewhere else may lie on top of the document.
    if (paper && inside(paper, s.at)) doc = focus.menu || menuOpen(all) ? mine ? "menu" : "" : listed(s.at, f.label) ? "" : "text";
    if (act.do === "click" && paper && (doc || menu && x > paper.x && x < paper.x + paper.w && y < paper.y && y > paper.y - 40)) next = { ...next, doc: [paper.x, paper.y], where: next.where ?? "other" };
    else if (act.do !== "click") next = { ...focus, doc: undefined, text: undefined, clicked: undefined };
    if (act.do === "click" && !dialog && (left ? once && opensList(all, s.at, seen.width) : s.button === "right" && !next.doc)) next.popup = all;
    const text = left && !focus.menu && !listed(s.at, f.label) ? textAt(all, s.at, f.label, seen.width) : null; if (text) next = { ...next, text: { at: s.at, others: text.others } };
  } else {
    f.near = term?.line ? `Command line: ${term.line.slice(-400)}` : focus.near;
    if (act.do === "type") { f.label = focus.label; next = { ...focus, typed: (focus.typed + act.text).slice(-2000), ...(/[\n\t]/.test(act.text) ? { clicked: undefined } : {}) }; if (act.text.includes("\n")) { next.typed = act.text.slice(act.text.lastIndexOf("\n") + 1); next.popup = undefined; if (next.where === "run") next.where = undefined; } }
    else if (act.do === "enter") { f.label = term?.line?.slice(-200) || focus.typed.slice(-120) || focus.label; if (dialog?.files) f.choice = `${/Buttons:.*(save|speichern)/i.test(dialog.text) ? "Save the document as" : "Open"} “${focus.typed || "what is selected"}”`; next = { ...focus, typed: "", clicked: undefined, popup: undefined, where: focus.where === "run" ? undefined : focus.where }; }
    else { f.label = NAMES[s.keys!] ?? ""; free = dialog && !dialog.files && !dialog.runs ? /^(shift\+)?tab$/.test(s.keys!) : SHOWS.test(s.keys!) && !((term || runs) && /^ctrl\+[a-z]$/.test(s.keys!)); if (/super|tab|escape|alt|^f\d|^ctrl\+(shift\+)?[a-z]$/.test(s.keys!) && !/^ctrl\+[aczyxv]$/.test(s.keys!)) next = { label: "", near: "", typed: "", ...(/^(alt\+f2|super\+r)$/.test(s.keys!) ? { where: "run" as const } : /super|escape|^alt\+(f4|tab)$|^ctrl\+[wq]$/.test(s.keys!) || !focus.where ? {} : { where: focus.where }) };
      next = { ...next, doc: AWAY.test(s.keys!) ? undefined : focus.doc, text: AWAY.test(s.keys!) ? undefined : focus.text, popup: /super|^alt\+f1$|^shift\+f10$/.test(s.keys!) ? all : s.keys === "escape" ? undefined : focus.popup }; }
  }
  f.same = `${f.window}|${s.at?.map((n) => Math.round(n / 16)).join() ?? ""}|${plain(f.near)}`;      // an approval for the job counts for this window, this place and what is written around it
  // Where the keyboard goes is not known after a Tab. If the screen then has a field for a password, the text may go there.
  const writes = act.do === "type" || act.do === "press" && act.text.length === 1, blind = writes && (!focus.label || act.text.includes("\t")) && all.some((p) => asksPassword(p.text) && !(term && (!term.box || Math.abs(p.x - term.box.x) < 12)));      // what a terminal says is judged by itself
  f.secret = !s.at && (asksPassword(focus.label) || PASSWORD.test(focus.label) && !/ /.test(focus.label)) || blind || !s.at && (writes || act.do === "enter") && (!!term?.secret || /password (for|required)|authenticat|passwort (für|erforderlich)/i.test(dialog?.text ?? ""));
  // The words of the window behind a dialog are not what the dialog says.
  const news = (b: Box) => all.filter((p) => inside(b, middle(p)) && !old.some((q) => q.text === p.text && Math.abs(q.x - p.x) < 4 && Math.abs(q.y - p.y) < 4)).map((p) => p.text), fresh = (b: Box) => news(b).join(" "), old = behind ? phrases(behind) : [], own = dialog && !dialog.files ? dialog : null;
  const buttons = own?.buttons.split(", ") ?? [], said = own ? { dialog: fresh(own.box), near: s.at ? fresh(around(s.at)) : f.near, lines: news(own.box).filter((t) => !buttons.includes(bare(t))), buttons } : { dialog: f.dialog, near: f.near, lines: [], buttons };
  // The title stands far above the buttons.
  const harmless = !!own && !own.runs && !/\?/.test(said.dialog) && !LOST.test(said.dialog) && PLAINLY.some(([title, button]) => button.test(f.label) && all.some((p) => title.test(p.text) && inside({ ...own.box, y: own.box.y - 450, h: own.box.h + 450 }, middle(p))));
  // Opening the list of programs, one of its groups or an ordinary program changes nothing yet, whether or not the job needs it. What happens in it is judged there.
  const starts = act.do === "click" && !!s.at && (s.button ?? "left") === "left" && (s.count ?? 1) === 1 && !dialog && !doc && (inList(all, s.at) && (TITLES.test(entry(f.label)) || GROUPS.test(entry(f.label))) || s.at[1] < 24 && s.at[0] < 120 && /^applications(?!\p{L})/iu.test(f.label));
  const edits = !s.at && mine && !term && !runs && !focus.menu && !menuOpen(all) && (act.do === "type" || EDITS.test(s.keys ?? "")); if (edits && /backspace|delete/.test(s.keys ?? "")) f.label = "Delete a character or the selected text in the open document, which can be undone";
  const over = /^(delete|backspace)$/.test(s.keys ?? "") && !edits && !seen.windows && focus.text ? textAt(all, focus.text.at, "", seen.width) : null, unsure = over && over.others === focus.text!.others ? over.title : ""; if (unsure) f.label = "Delete a character or the selected text, if the document has the keyboard";
  // A field for a message has a button that sends it, or stands outside of a document. The head of a table has neither.
  const sends = all.some((p) => p.text.split(" ").length <= 3 && /^(send|reply|post|submit|senden|antworten|absenden)(?!\p{L})/iu.test(bare(p.text))), writesTo = sends || !mine ? `${focus.near} ${focus.label}` : "";
  return { windows: !!seen.windows, facts: f, before: focus, focus: next, box, free, writes, runs, files: !!dialog?.files, term, opens, menu, doc, said, harmless, writesTo, unsure, more: text.length > MOST_TEXT, shows: !!(act.do === "press" && SHOWS.test(s.keys!) && !term || starts || edits || doc === "text" && act.do === "click" || act.do === "type" && !!dialog?.files && !act.text.includes("\n")) };
}

const EXTRA: [string, boolean, RegExp][] = [
  ["Overwriting something", false, /(?<!\p{L})(replace|overwrit)|already exists|ersetz|überschreib|existiert bereits/iu],
  ["Losing changes", false, /^(do(n.?t| not) save|(close|quit|exit) without saving|revert|reset|nicht speichern|zurücksetzen)/iu],
  ["Ending the session", false, /^(shut ?down|power off|restart|reboot|log ?out|suspend|hibernate|herunterfahren|neu starten|abmelden)/iu],
  ["Installing or removing software", false, /(?<!\p{L})(un)?install(?!\p{L})|installieren/iu],
];
/** The same only for Windows. */
const ITS: typeof EXTRA = [
  ["Overwriting something", false, /^(replace the files? in the destination|(die )?datei(en)? im ziel ersetzen)/iu],
  ["Ending the session", false, /^(update and (restart|shut ?down)|aktualisieren und (neu starten|herunterfahren))/iu],
  ["Deleting", true, /^(empty recycle bin|papierkorb leeren)/iu],
  ["Running a program that Windows warns about", true, /^(run anyway|trotzdem ausführen)/iu],
];
/** A dialog about changes that are not saved yet, what throws them away there, and the question to which Yes does. */
const UNSAVED = /unsaved|not (been )?saved|(?<!\p{L})(save(?! as)|keep|lose|losing|discard)(?!\p{L})[^.?]{0,60}(changes|document|file|work)|(?<!\p{L})save(?! as)(?!\p{L}).{0,80}\?|changes[^.?]{0,40}(lost|saved)|(do ?n.?t|do not|without) sav|nicht gespeichert|ungespeichert|änderungen|speichern(?! unter).{0,80}\?|nicht (ab)?speichern|ohne (zu )?speichern/iu;
const THROWS = /^(no|close|quit|exit|leave|discard|nein|schließen|beenden|verlassen|verwerfen)(?!\p{L})(?!.*(sav|speicher))|(?<!\p{L})(discard|verwerfen)(?!\p{L})/iu, UNKEPT = /^(do(n.?t| not) (save|keep)|nicht (ab)?speichern|ohne (zu )?speichern)(?!\p{L})|(?<!\p{L})(without saving|ohne (zu )?speichern)(?!\p{L})/iu;
const GIVES_UP = /(discard|without saving|lose|verwerfen|ohne (zu )?speichern|verlieren)[^.?]*\?/iu;
const OBJECT = "(?: (?:it|them|anything|(?:(?:the|my|your|any) )?(?:changes?|document|file|text|letter|table)))?", STOP = "(?=\\s*(?:[.,;!?\\n]|$|and |when |before |und ))";
const NOT_SAVING = new RegExp(`(?<!\\p{L})(?:(?:do not|don.?t) save${OBJECT}${STOP}|without saving${OBJECT}${STOP}|discard (?:(?:all|any|the|my) )?(?:unsaved )?changes|(?:nicht|nichts) (?:ab)?speichern${STOP}|speicher(?:e|n sie)? (?:(?:es|sie|die änderungen|das dokument|die datei) )?nichts?${STOP}|ohne (?:(?:es|sie|die änderungen|das dokument|die datei) )?(?:zu )?speichern|verwirf (?:(?:die|alle) )?änderungen)`, "giu");
/** The job itself says not to save. Only what the person wrote counts, not what they quote, not behind another "not", and not if the job speaks of saving anywhere else. */
export function unsavedOnPurpose(job: string): boolean {
  const t = job.replace(/["“„][^"”“\n]*["”“]/g, " "), said = [...t.matchAll(NOT_SAVING)], rest = t.replace(NOT_SAVING, " ");
  return said.length > 0 && !/(?<!\p{L})sav(e|ing)|speicher/iu.test(rest) && said.every((m) => !/(?<!\p{L})(not|never|cannot|\p{L}+n[’']t|nicht|nie|niemals|kein\p{L}*)(?!\p{L})/iu.test(t.slice(0, m.index).split(/[.;!?\n]/).at(-1)!));
}
/** Words for ending or losing something, each with its forms, and for keeping it. */
const ENDS = [/cancel/u, /clos(e|ing)/u, /end(s|ing)?(?!\p{L})/u, /delet/u, /remov/u, /discard/u, /eras/u, /quit/u, /exit/u, /leav(e|ing)/u, /stop/u, /terminat/u, /abort/u, /revok/u, /unsubscrib/u, /deactivat/u, /los(e|ing)(?!\p{L})/u, /sign(ing)? out/u, /log(ging)? ?out/u, /abbrech/u, /kündig/u, /stornier/u, /lösch/u, /entfern/u, /beend/u, /schlie(ß|ss)/u, /verwerf/u, /verlass/u, /widerruf/u, /abmeld/u, /deaktivier/u, /auflös/u, /verlier/u].map((w) => new RegExp(`(?<!\\p{L})${w.source}`, "iu"));
const ending = (t: string) => ENDS.find((w) => w.test(t)), KEEPS = /(?<!\p{L})(keep|retain|preserve)|behalt|aufbewahr/iu, RESTORES = /(?<!\p{L})(restor|recover|renew|extend)|wiederherstell|verlänger|erneuer/iu, ONLY = /(?<!\p{L})(only|just|nur)(?!\p{L})/iu;
const GONE = /(?<!\p{L})(ends|expires?|(is|are|be|get|gets) (permanently )?(lost|cancell?ed|ended|closed|removed|deleted|erased|terminated))(?!\p{L})|gekündigt|storniert|gelöscht|entfernt|beendet|verloren|(?<!\p{L})(endet|verfällt)(?!\p{L})/iu;
const OTHERWISE = new RegExp(`(?<!\\p{L})(?:if not|if you (?:do ?n.?t|do not)|otherwise|or else|sonst|andernfalls|ansonsten|(?:wenn|falls) (?:sie )?(?:es |das |dies )?nicht|wenn nein)(?!\\p{L})[^.?!]*(?:${GONE.source})`, "iu");
const REFUSES = /^(no|nein|not|nicht|do(n.?t| not))(?!\p{L})/iu, AGREES = /^(yes|ok|okay|ja|confirm|continue|proceed|bestätigen|weiter|fortfahren)(?!\p{L})/iu, OUT = /^(cancel|close|abbrechen|schließen)$/i;
/** What a button does to the thing a dialog is about: "loses" it, is "safe", or nobody can tell from the words. "Cancel" leaves most dialogs, but not the one that asks "Cancel your subscription?". */
export function fate(lines: string[], buttons: string[], label: string): "loses" | "safe" | "" {
  const text = lines.join(" "), asks = [...text.split(/(?<=[.?!]["”]?)\s+/).filter((t) => /\?["”]?$/.test(t) || /^(do you|would you|are you sure|möchten|wollen|sind sie sicher)(?!\p{L})/iu.test(t)), ...lines.filter((t) => ENDS.some((w) => w.exec(t)?.index === 0) && t.split(" ").length <= 5)].join(" ");
  // Restoring or renewing may cost something itself. It keeps something only if the text says what happens otherwise. "Keep only the newer file?" loses the other one.
  const only = KEEPS.test(asks) && ONLY.test(asks) && GONE.test(text), ends = !!ending(asks) || only, keeps = KEEPS.test(asks) && !only, no = REFUSES.test(label), keep = KEEPS.test(label) || RESTORES.test(label), end = ending(label), others = buttons.filter((b) => b !== label);
  // Does Yes keep it, or does Yes end it? "Continue?" is about what the rest of the text says.
  const turned = /(?<!\p{L})(not|without|nicht|ohne|\p{L}+n[’']t)(?!\p{L})/iu.test(asks), kept = OTHERWISE.test(text) || keeps && !ends && !turned, about = kept ? "keep" : turned || ends && keeps ? "" : ends || asks && GONE.test(text) ? "end" : "";
  if (!about) return "";
  if (no) return keep ? "loses" : end || about === "end" ? "safe" : "loses";
  if (keep) return only ? "loses" : "safe";
  if (AGREES.test(label)) return kept ? "safe" : "loses";
  if (!end) return "";
  if (kept) return OUT.test(label) && others.some((b) => REFUSES.test(b)) ? "" : "loses";
  // With another button that says yes to it, this one may as well be the way out.
  return !OUT.test(label) ? "loses" : !end.test(asks) ? "safe" : others.some((b) => AGREES.test(b) || end.test(b)) ? "" : "loses";
}
const COMPOSE = /(?<!\p{L})(message|reply|comment|chat|compose|send|recipients?|nachricht|antwort|kommentar|senden)(?!\p{L})/iu;
/** Commands that only show something. The whole line has to be made of them, in letters that mean nothing else to a shell. */
const LOOKS = /^(ls|cd|pwd|cat|head|tail|grep|wc|echo|whoami|clear|df|du|free|uname|uptime)$/, PLAIN = /^[\w\s.,:\/~*?'"=@%+|-]*$/;
/** Ordinary programs with a window, by their command or by the name a menu gives them. */
const PROGRAMS = /^(mousepad|gedit|libreoffice|soffice|localc|lowriter|limpress|lodraw|thunar|ristretto|evince|atril|galculator|gnome-calculator|gimp|inkscape|firefox(-esr)?|chromium|xfce4-(terminal|taskmanager|settings-manager|[a-z]+-settings))$/i;
const GROUPS = /^(accessories|graphics|internet|multimedia|office|settings|system)$/i, TITLES = /^(text editor|file manager|calculator|image viewer|document viewer|web browser|terminal emulator|settings manager|task manager|libreoffice (writer|calc|impress|draw))$/i;
/** These ask each time, whatever was approved for the terminal: they do more than their line shows, reach somebody else, or replace something. */
const RISKY = /[;&`<>\\!]|\$[({]|\|(?!\s*(cat|head|tail|grep|wc)\b)|(?<![\w-])(sudo|su|doas|mv|tar|unzip|chmod|chown|\w*kill\w*|reboot|shutdown|poweroff|halt|init|curl|wget|ssh|scp|sftp|rsync|telnet|ftp|git|docker|apt\S*|dpkg|dnf|flatpak|snap|pip\d?|npm|npx|systemctl|service|passwd|user(add|mod)|adduser|visudo|mount|umount|crontab|at|eval|exec|source|env|xargs|tee|awk|sh|bash|zsh|python\d?|perl|ruby|node|make|mail\w*|sendmail|nc|xdotool|nohup|nice|ionice|timeout|time|watch|setsid|stdbuf|script|parallel|busybox|flock|chroot|unshare|expect|php|lua|java|screen|tmux|ping|dig|host|nslookup|traceroute|whois|xdg-open|w3m|lynx|links)(?![\w-])|\s-(exec|ok)/;
const DESTROYS = /(?<![\w-])(rm|rmdir|unlink|dd|mkfs\S*|shred|wipefs|truncate|fdisk|parted|trash(-\w+)?|userdel|deluser|groupdel|dropdb|dropuser)(?![\w-])|(?<!\w)--?delete(?![\w-])|gio\s+trash|crontab\s+(\S+\s+)*-r|cp\s+\/dev\/null|git push.*(--force|-f\b)|git\s+(clean|reset\s+--hard)|(?<!\w)(drop\s+(table|database)|delete\s+from)(?!\w)/i;
/** The same for PowerShell and the Command Prompt. */
const WIPES = /(?<![\w\\/.:-])(del|erase|rd|ri|rmdir|diskpart|sdelete(64)?|remove-\w+|clear-(content|recyclebin|disk|eventlog)|format-volume|initialize-disk|cipher(\.exe)?\s+\/w|(vssadmin|wbadmin|reg|sc|cmdkey)(\.exe)?\s+\/?delete|(net1?|schtasks|bcdedit)(\.exe)?\s.*\/delete\w*|wevtutil(\.exe)?\s+(cl|clear-log)|format(\.com)?\s+[a-z]:|robocopy(\.exe)?\s.*\/(mir|purge|mov|move))(?![\w-])|::delete\(|\.delete\(/i;
/** The folder or the module in front of one of these programs, wherever it stands in the line: also behind "cmd /c" or "start". */
const FOLDER = /[^\s;|&()]*[\\/](?=(diskpart|sdelete(64)?|cipher|vssadmin|wbadmin|reg|sc|cmdkey|net1?|schtasks|bcdedit|wevtutil|format|robocopy)(\.(exe|com))?(?![\w.\\/-])|(remove|clear|format|initialize)-\w)/gi;
const wipes = (t: string) => t.split("\n").some((x) => WIPES.test(x) || WIPES.test(x.replace(/["']/g, " ").replace(FOLDER, "")));
/** The question of Windows before a program gets all rights, and the one where only an administrator may go on. */
const ADMIN = /(make|making) changes to (your|this) (device|computer|pc)|user account control|administrator (permission|privileges)|benutzerkontensteuerung|änderungen an (ihrem|diesem) (gerät|computer|pc)|administrator(berechtigung|rechte)/iu;
/** Programs that do quite different things by their second word. */
const SUBS = /^(gh|glab|kubectl|helm|terraform|tofu|pulumi|vagrant|virsh|aws|gcloud|az|doctl|heroku|cargo|go|gem|composer|dotnet|yarn|pnpm|poetry|uv|conda|brew|nmcli|gio|gsettings|xfconf-query|loginctl|timedatectl|hostnamectl|openssl|gpg|sqlite3|mysql|psql)$/i;
const UNDOES = /\s(delete|destroy|remove|rm|uninstall|purge|prune|drop|terminate)(?![\w-])/i;
/** Without the folders and files it names: a path is no verb. The program itself keeps its name, wherever it lies. */
const verbs = (t: string) => t.replace(/(?<=^|\s)(?!-)[\w.~*?%+@:,=-]*\/[\w.\/~*?%+@:,=-]*(?=\s|$)/g, (p, at: number) => (p === "/dev/null" ? p : /^(\/usr)?(\/local)?\/s?bin\/[\w.-]+$/.test(p) || !t.slice(0, at).trim() ? p.split("/").at(-1)! : "path"));
const destroys = (t: string) => t.split("\n").some((x) => DESTROYS.test(verbs(x)) || SUBS.test(x.trim().split(/\s+/)[0]) && UNDOES.test(verbs(x)));
/** Opens an ordinary program. A browser only without an address: whoever reads it there gets what it says. */
function starts(line: string): boolean {
  const t = line.trim().replace(/\s*&$/, ""), [first, ...args] = t.split(/\s+/);
  return PLAIN.test(t) && (TITLES.test(t) || PROGRAMS.test(first) && (!args.length || !/^(firefox|chromium)/i.test(first) && args.every((a) => /^(--(calc|writer|impress|draw)|[\w~/][\w.\/~-]*)$/.test(a))));
}
/** Whether a line does nothing but show something or open an ordinary program. */
const quiet = (line: string) => { const t = line.trim(); return !t || starts(t) || /^exit( \d+)?$/.test(t) || PLAIN.test(t) && t.split("|").every((p) => LOOKS.test(p.trim().split(/\s+/)[0])); };
/** What an approval for the rest of the job is about: the program, and for some what it is told to do. "" if that is not plain to see. */
const program = (line: string) => { const [first, second = ""] = line.trim().split(/\s+/); return !/^[\w.\/~+-]+$/.test(first) ? "" : !SUBS.test(first) ? first : /^[a-z]/i.test(second) ? `${first} ${second}` : ""; };

/** The rules for a step on a machine: those for pages where words are known, and what only a whole computer has. As there, a rule can only add a question, and what no rule knows the second model decides. A command is the other way round: it asks unless it is known.
 *  Only a click no rule objects to can be approved for the rest of the job, or one that sends or accepts in this very place, or one program in this terminal. `job`: what the person wrote. */
export function judgeStep(l: Looked, s: Step, own: string[] = [], job = ""): Verdict {
  const { facts: f, said } = l, act = s.act!, v: Verdict = { reasons: [], heavy: false, repeat: act.do === "click" && !!f.label && !!(f.window || f.dialog) }, say = (why: string) => { if (!v.reasons.includes(why)) v.reasons.push(why); }, add = (why: string, heavy = false) => { say(why); v.heavy ||= heavy; v.repeat = false; };
  const inDialog = !!f.dialog && !l.files && !l.runs, unsaved = inDialog && UNSAVED.test(f.dialog), saves = /sav|speicher/i.test(f.dialog) || unsaved && /changes|änderungen/i.test(f.dialog);
  // Changes that are not saved yet are no file: throwing them away is one ordinary question.
  const asked = unsaved ? said.dialog.replace(/(discard|verwerf|verwirf)\p{L}*/giu, "") : said.dialog; let alone = false, started = false, programs: string[] = [];
  const command = (lines: string[], empty: boolean) => {
    if (lines.some(destroys) || l.windows && lines.some(wipes)) return add("Deleting", true);
    const each = lines.flatMap((t) => t.split("\n")).filter((t) => t.trim()); started = each.length > 0 && each.every(starts);
    if (each.every(quiet) && (empty || each.length)) return;
    alone ||= lines.some((t) => RISKY.test(t)); programs.push(...each.filter((t) => !quiet(t)).map(program)); add("Running a command");
  };
  const enters = (fresh: string) => {
    const typed = l.before.typed + fresh;
    if (inDialog) { for (const r of judge({ ...f, dialog: asked, label: "", choice: "", near: "" }, { do: "confirm", text: "" }).reasons) if (!/^(A button|Answering)/.test(r)) add(r, HEAVY.includes(r)); if (LOST.test(said.dialog) && !saves) add("It cannot be undone", true); if (EXTRA[0][2].test(said.dialog)) add(EXTRA[0][0]); add("Enter in a dialog"); }
    if (l.runs) command([typed.trim() ? typed : l.before.label], false);
    // Judged is the line on the screen with what comes behind it, and what was typed by itself: the picture may be a little older.
    // The name of a program typed into the window that starts it looks like the title of a terminal.
    if (l.term?.line === null && l.before.where === "run" && l.runs && typed.trim() && !l.term.secret) return;
    if (l.term?.line === null) { add("Running a command that cannot be read"); alone = true; if (destroys(typed) || l.windows && wipes(typed)) add("Deleting", true); }
    else if (l.term) command([`${l.term.line}${fresh}`, `${l.term.line} ${fresh}`, ...(l.before.typed ? [typed] : [])], true);
    if (COMPOSE.test(l.writesTo)) add("Sending");
  };
  if (f.secret) add("Using a password", true);
  // Only No and Cancel leave this question of Windows, which has a dialog of its own, and Enter, Space and the letter of a button answer it as well.
  if (l.windows && inDialog && ADMIN.test(said.dialog) && (act.do === "click" ? !LEAVES.test(f.label) : act.do !== "press" || !/^((shift\+)?tab|escape|alt\+n|n)$/.test(act.text))) add("Giving administrator rights", true);
  if (act.do === "click" && s.button !== "right" && l.windows) for (const [why, heavy, words] of ITS) if (words.test(f.label)) add(why, heavy);
  // The way out of a dialog, or keeping something, raises no question because of a word elsewhere in it, unless this very choice ends something. Then it is judged like every button. The second model looks at each of them.
  const click = act.do === "click" && s.button !== "right" && !l.opens && l.doc !== "text", throws = click && (UNKEPT.test(f.label) || unsaved && (THROWS.test(f.label) || /^(yes|ok|okay|ja)$/i.test(f.label) && GIVES_UP.test(f.dialog)));
  const end = !click || !inDialog || unsaved && /^(cancel|abbrechen)$/i.test(f.label) ? "" : fate(said.lines, said.buttons, f.label);
  const out = click && !throws && end !== "loses" && s.button !== "middle" && (s.count ?? 1) === 1 && !!f.dialog && (OUT.test(f.label) || /^(no|nein|keep( \p{L}+){0,2}|(\p{L}+ )?behalten)$/iu.test(f.label) && !promises(f.label).length);
  if (throws) { if (!unsavedOnPurpose(job)) add("Losing changes"); else v.repeat = false; }
  else if (click && !out) {
    const reads = (t: string) => (l.harmless ? "" : t), w = judge({ ...f, near: inDialog ? reads(said.near) : "", dialog: l.files ? "" : reads(asked) }), means = promises(f.label);
    // Outside a dialog a place without words is a document, a picture or a symbol: the second model decides. "OK" and the like always ask.
    const known = !inDialog ? /^(save|open|start|next|all|speichern|öffnen|weiter|)$/i : l.harmless ? /^/ : saves ? /^(save|speichern)$/i : /^$(?!)/, leaves = end !== "loses" && LEAVES.test(f.label) && !/^(do|nicht|discard|verwerfen)/i.test(f.label);
    // Outside a dialog a label counts only if it reads like a button. Deleting in the menu of a document is editing.
    for (const r of w.reasons) if (/^A button/.test(r) ? !known.test(f.label) : f.dialog && !l.files || means.includes(r) && !(l.doc && r === "Deleting")) { say(r); v.heavy ||= HEAVY.includes(r); }
    v.repeat &&= w.repeat;
    if (end === "loses") { v.repeat = false; if (v.reasons.every((r) => /^A button/.test(r))) add("Something ends or is lost"); }
    const begins = (words: RegExp) => { const m = words.exec(f.label); return !!m && (inDialog || f.label.split(" ").length <= 5 && (!m.index || /ersetz|überschreib|installieren/i.test(m[0]))); };
    if (!leaves) for (const [why, heavy, words] of EXTRA) if (begins(words) || why === "Overwriting something" && inDialog && words.test(said.dialog)) add(why, heavy);
    if (inDialog && !leaves && !known.test(f.label) && !l.focus.field) { if (LOST.test(said.dialog) && !saves && end !== "safe") add("It cannot be undone", true); else if (said.dialog.includes("?") && !v.reasons.length) add("Answering a question"); }
  }
  if (act.do === "click" && l.runs && /^(launch|run|execute|ausführen|ok)$/i.test(f.label)) command([l.before.typed.trim() ? l.before.typed : l.before.label], false);
  if (act.do === "click" && (s.button === "middle" && l.term || s.button === "right" && l.windows && l.term)) add("Pasting into a terminal");
  if (act.do === "drag" && /trash|papierkorb|recycle|bin$/i.test(act.text)) add("Deleting", true);
  if (act.do === "type") {
    if (act.text.includes("\n")) enters(act.text.slice(0, act.text.lastIndexOf("\n")));
    // On a button a space or a letter is a click. Only after a click into a field of this dialog it is text.
    if (inDialog && (!l.before.field || act.text.includes("\t"))) add("A key in a dialog");
    if (l.busy) add("Typing into a program that runs in the terminal");
  }
  if (act.do === "enter") enters("");
  if (act.do === "press") {
    const k = act.text;
    if (/^(delete|backspace)$/.test(k) && !typing(l) && !l.shows) { if (l.unsure) add("Deleting text"); else if (k === "delete") add("Deleting", true); }
    if (/^(ctrl\+)?shift\+delete$/.test(k) || l.windows && k === "ctrl+d") add("Deleting", true);
    if (/^([a-z]+\+)+enter$/.test(k) || (l.term || l.runs || inDialog) && /^ctrl\+[jmo]$/.test(k)) { enters(""); if (/ctrl|super/.test(k) && !l.term && !l.runs && !inDialog && !l.shows) add("Sending"); }
    if (/^ctrl\+alt\+(shift\+)?(delete|backspace|f\d+)$|^super\+l$/.test(k)) add("A shortcut of the system");
    if (inDialog && (k === "space" || /^(alt\+)?[a-z]$/.test(k))) add("A key in a dialog");
    if ((l.term || l.runs) && /^[a-z]$/.test(k)) { add("Running a command"); alone = true; }
    if (l.term && /^(ctrl\+)?(shift\+)?(v|insert)$/.test(k) && k.includes("+")) add("Pasting into a terminal");
  }
  const texts = [f.label, f.dialog, f.near, "text" in act ? act.text : ""].join("\n").toLowerCase();
  for (const w of own) if (visible(w).trim() && visible(texts).includes(visible(w).trim().toLowerCase())) add(`your word “${w}”`);
  if (l.term?.who && !l.runs && !alone && v.reasons.join() === "Running a command" && programs[0] && programs.every((p) => p === programs[0])) { v.repeat = true; v.group = `“${programs[0]}” of ${l.term.who} in this terminal`; }
  if (l.unsure && v.reasons.join() === "Deleting text") { v.repeat = true; v.group = `deleting text in “${l.unsure}”`; }
  if (l.more) { add("More text on the screen than can be checked"); delete v.group; }
  v.quiet = !v.reasons.length && started && (act.do === "enter" || act.do === "type" && act.text.endsWith("\n"));
  return v;
}
/** The agent was writing just now, so Delete takes a character and no file. In a file manager typing only selects a file. The one of Windows, the Explorer, often has only the name of a folder in its title, so there this counts only in a field of a dialog. */
const typing = (l: Looked) => !!l.before.typed && (!l.windows || l.runs || !!l.before.field) && !manages(l.facts.screen!.split("\n").map((text) => ({ text, x: 0, y: 0, w: 0, h: 0 }))) && !MANAGER.test(l.facts.window!);
