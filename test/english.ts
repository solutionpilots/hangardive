// The guard for what a person is asked and warned of: in German, no sentence of the catalogue is left in English.
import "../src/text/de.js";
import "../src/text/en.js";

type Catalogue = Record<string, string | { one: string; other: string }>;
const { HD_EN: EN, HD_DE: DE } = globalThis as unknown as { HD_EN: Catalogue; HD_DE: Catalogue };
const forms = (v: Catalogue[string]) => (typeof v === "string" ? [v] : [v.one, v.other]);
const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Each English text with a way to find it. One of several words is found anywhere, a single word only where it is all of the text, as on a button. */
const ENGLISH = Object.entries(EN).flatMap(([k, v]) => forms(v).flatMap((english, i) => {
  const parts = english.split(/\{\w+\}/), words = parts.join(" ").match(/\p{L}+/gu)?.length ?? 0;
  if (!words || english === forms(DE[k]!)[i]) return [];
  // Of one word only, as "{a} and {b}", what is put into it is a single word or a quoted name, or it would find any sentence that holds the word.
  const body = parts.map(literal).join(words > 1 ? "[^]*?" : "(?:“[^”]*”|\\S*)");
  return [{ english, find: new RegExp(words > 1 ? `(?<![\\p{L}-])${body}(?![\\p{L}-])` : `^${body}$`, "u") }];
}));
/** The English sentences of the catalogue that a German text still holds. */
export const leftEnglish = (...shown: string[]) => shown.flatMap((text) => ENGLISH.filter((e) => e.find.test(text)).map((e) => `${e.english}  ←  ${text}`));
