// The texts a person sees. The app works with the English sentence: it compares it, logs it and hands it to models and programs.
// Only where a person looks is it shown in the chosen language. See docs/development/texts.md.
import "./en.js";
import "./de.js";
import "./text.js";

export type Lang = "en" | "de";
export type Msg = { k: string; a?: Record<string, unknown> };
type Catalogue = Record<string, string | { one: string; other: string }>;
declare global { var HD_EN: Catalogue; var HD_DE: Catalogue; var HD_TEXT: { render: (lang: Lang, m: Msg) => string; fixed: (english: string) => Msg | undefined } }

let lang: Lang = "en";
export const setLanguage = (to: Lang) => { lang = to; };
/** German for any German of the Mac, unless the person chose a language. */
export const languageFor = (chosen: unknown, mac: string): Lang => (chosen === "de" || chosen === "en" ? chosen : /^de([-_]|$)/i.test(mac) ? "de" : "en");
export const language = () => lang;
export const render = (to: Lang, m: Msg) => HD_TEXT.render(to, m);
export const fixed = (english: string) => HD_TEXT.fixed(english);
/** In the chosen language: for what the app itself puts before the person. */
export const tx = (k: string, a?: Msg["a"]) => render(lang, { k, a });

/** The sentences with something put into them that the app has written, to show them later. */
const written = new Map<string, Msg>();
const MOST = 20000;      // more than the steps of all jobs the list keeps
const keep = (english: string, m: Msg) => { written.delete(english); written.set(english, m); if (written.size > MOST) written.delete(written.keys().next().value!); };
/** Only what the English sentence names: nothing else goes along where the text is kept. */
const needed = (k: string, a: NonNullable<Msg["a"]>) => {
  const v = HD_EN[k], all = typeof v === "string" ? v : v ? `${v.one} ${v.other}` : "";
  return Object.fromEntries(Object.entries(a).filter(([name]) => name === "n" || all.includes(`{${name}}`)));
};
/** The English sentence, for what the app keeps and compares. How to show it is remembered. */
export function tr(k: string, a?: Msg["a"]): string {
  const m = a ? { k, a: needed(k, a) } : { k }, english = render("en", m);
  if (a) keep(english, m);
  return english;
}
export const phrase = (english: string): Msg | undefined => written.get(english) ?? fixed(english);
/** Sentences one after the other, shown as one. */
export function joined(sentences: string[], by = " "): string {
  return sentences.length < 2 ? sentences.join("") : tr("text.join", { all: { join: sentences.map(part), by } });
}
/** A sentence of the app in the chosen language. Anything else stays as it is. */
export function txShow(english: string): string {
  if (lang === "en") return english;
  const m = phrase(english);
  return m ? render(lang, m) : english;
}
/** A sentence that is a part of another one: translated along if it is one of the app. */
export const part = (english: string): Msg | string => phrase(english) ?? english;

/** What goes with a record that is saved, so that its sentences can be shown after a new start. */
export function remembered(record: unknown): [string, Msg][] {
  const found = new Map<string, Msg>();
  const walk = (x: unknown) => {
    if (typeof x === "string") { const m = written.get(x); if (m) found.set(x, m); }
    else if (x && typeof x === "object") Object.values(x).forEach(walk);
  };
  walk(record);
  return [...found];
}
/** The record as it is to be written: with what is needed to show its sentences. */
export function withTexts<T extends object>(record: T): T & { texts?: [string, Msg][] } {
  const texts = remembered(record);
  return texts.length ? { ...record, texts } : record;
}
/** Back from a file: only a pair whose sentence is the one it gives. */
export function restore(pairs: unknown): void {
  const msg = (m: any): boolean => !!m && typeof m.k === "string" && Object.hasOwn(HD_EN, m.k) && (m.a === undefined || typeof m.a === "object");
  for (const p of Array.isArray(pairs) ? pairs : []) if (Array.isArray(p) && typeof p[0] === "string" && msg(p[1]) && render("en", p[1]) === p[0]) keep(p[0], p[1]);
}
