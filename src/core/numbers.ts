// Bank and card numbers in the text of a page: found by their check digits, and replaced before the text goes to a model.
// A help, not a guarantee. Nothing in here knows Electron or the operating system.

/** How long an IBAN is in each country. Without that nobody knows where it ends, as words may follow right after it. */
const LENGTHS = new Map(Object.entries({
  15: "NO", 16: "BE", 18: "DK FI FK FO GL NL SD", 19: "MK SI", 20: "AT BA EE KZ LT LU MN XK", 21: "CH HR LI LV", 22: "BG BH CR DE GB GE IE ME RS VA", 23: "AE GI IL IQ OM SO TL",
  24: "AD CZ ES MD PK RO SA SE SK TN VG", 25: "AO CV GW LY MZ PT ST", 26: "DZ IR IS TR", 27: "BI CF CG CM DJ FR GA GQ GR IT KM MC MG MR SM TD", 28: "AL AZ BF BJ BY CI CY DO GT HN HU LB MA ML NE NI PL SN SV TG",
  29: "BR EG PS QA UA", 30: "JO KW MU YE", 31: "MT SC", 32: "LC", 33: "RU",
}).flatMap(([n, all]) => all.split(" ").map((c) => [c, Number(n)] as const)));
/** What may stand between the groups of a number, also in an address. */
const CODED = String.raw`%(?:20|09|0A|0D|2B|2D|C2%A0|C2%AD|E2%80%(?:8[0-F]|9[0-5]|AF))`, GAP = String.raw`[\s\p{Cf}]|\p{Pd}|${CODED}|\+`, CODES = new RegExp(CODED, "gi");
/** The kinds of cards by how their numbers begin, each with its lengths. Without that every tenth order number would count, as one check digit says little. */
const CARDS: [begins: RegExp, lengths: number[]][] = [
  [/^4/, [16, 19]], [/^(5[1-5]|222[1-9]|22[3-9]|2[3-6]|27[01]|2720)/, [16]], [/^3[47]/, [15]], [/^3(0|6|8|9)/, [14, 15, 16, 17, 18, 19]],
  [/^(6011|64[4-9]|65|62|35(2[89]|[3-8])|220[0-4])/, [16, 17, 18, 19]], [/^(60|8[12]|508|9792|8600|5614|9860)/, [16]], [/^(5018|5020|5038|5893|6304|6759|676[1-3])/, [12, 13, 14, 15, 16, 17, 18, 19]],
];
/** How the digits stand on a card or a bill: in one piece, or in these groups. Any other row of numbers is more likely a table. The longest come first. */
const LAYOUTS = [[4, 4, 4, 4, 3], [4, 4, 4, 4, 2], [4, 4, 4, 4, 1], [6, 13], [4, 4, 4, 4], [4, 6, 5], [4, 6, 4], [4, 4, 4, 3], [4, 4, 4, 2], [4, 4, 4, 1], [4, 4, 4]]
  .map((groups) => new RegExp(groups.map((n, i) => `${["", `(${GAP}|\\.|\\s\\p{Pd}\\s)`][i] ?? "\\1"}\\d{${n}}`).join("") + "(?!\\d)", "yui"));
const WHOLE = /\d{12,19}(?!\d)/y, CODE = new RegExp(`[A-Z]{2}(?=(?:${GAP}){0,3}\\d(?:${GAP}){0,3}\\d)`, "giu"), NEXT = new RegExp(`([A-Z\\d])((?:${GAP}){0,3})`, "yiu");

/** The rest of the number divided by 97, with letters as 10 to 35, is 1. */
function iban(t: string) { let r = 0; for (const c of t.slice(4) + t.slice(0, 4)) { const v = parseInt(c, 36); r = (r * (v > 9 ? 100 : 10) + v) % 97; } return r === 1; }
/** Every second digit from the right counts twice. */
function luhn(t: string) { let sum = 0; for (let i = 0; i < t.length; i++) { const d = Number(t.at(-1 - i)) * (i % 2 ? 2 : 1); sum += d > 9 ? d - 9 : d; } return sum % 10 === 0; }
const card = (t: string) => CARDS.some(([begins, lengths]) => lengths.includes(t.length) && begins.test(t)) && !/^(\d)\1+$/.test(t) && luhn(t);

/** `id`: without spaces and in capitals, the same for every way to write it. */
type Found = { from: number; to: number; id: string; kind: "IBAN" | "card number" };
/** A sign written as its number in an address, such as %20 or %3D, belongs to no number after it. */
const before = (s: string, at: number) => (/%[\dA-F]{2}$/i.test(s.slice(Math.max(0, at - 3), at)) ? "" : s.slice(Math.max(0, at - 1), at));
function ibanAt(s: string, at: number): Found | null {
  const code = s.slice(at, at + 2), all = LENGTHS.get(code.toUpperCase()); if (!all) return null;
  let id = "", to = at; NEXT.lastIndex = at;
  while (id.length < all) { const m = NEXT.exec(s); if (!m) return null; id += m[1].toUpperCase(); to = m.index + 1; }
  // On a page the word before or after it often sticks to it. In small letters it would be a word itself.
  const near = [before(s, at), s.slice(to, to + 1)], stuck = /^[A-Z]{2}$/.test(code) ? /\d/ : /[\p{L}\d]/u;
  return near.some((c) => stuck.test(c)) || !/^..\d\d/.test(id) || id.replace(/\D/g, "").length < 11 || !iban(id) ? null : { from: at, to, id, kind: "IBAN" };
}
function cardAt(s: string, at: number): Found | null {
  if (/\d/.test(before(s, at)) || /\d[.,]$/.test(s.slice(Math.max(0, at - 2), at))) return null;      // the middle of a longer number, or what follows its point
  for (const r of [WHOLE, ...LAYOUTS]) {
    r.lastIndex = at; const m = r.exec(s); if (!m) continue;
    const id = m[0].replace(CODES, "").replace(/\D/g, ""); if (card(id)) return { from: at, to: at + m[0].length, id, kind: "card number" };
  }
  return null;
}
/** All numbers in a text, in its order. */
export function numbersIn(s: string): Found[] {
  const out: Found[] = []; if (!/\d/.test(s)) return out;
  CODE.lastIndex = 0; for (let m; (m = CODE.exec(s)); ) { const f = ibanAt(s, m.index); if (f) out.push(f); CODE.lastIndex = f ? f.to : m.index + 1; }
  const ibans = [...out]; let n = 0;                         // the next one that is not behind us yet
  for (let at = 0; at < s.length; at++) { while (ibans[n]?.to <= at) n++; if (ibans[n]?.from <= at) { at = ibans[n].to - 1; continue; } if (!/\d/.test(s[at])) continue; const f = cardAt(s, at); if (f) { out.push(f); at = f.to - 1; } }
  return out.sort((a, b) => a.from - b.from);
}

/** Where a text can end at the latest at `to` without cutting a number: the rest of one would no longer be recognised. */
export const clear = (s: string, to: number) => numbersIn(s).find((f) => f.from < to && to < f.to)?.from ?? to;

/** What stands for a number, as it is and as an address has it. */
const MARK = /(?:<|%3C)(?:IBAN|card(?: |%20|\+)number)(?: |%20|\+)\d+(?:>|%3E)/i;
export const marked = (text: string) => MARK.test(text);
const NAME = /<(?:IBAN|card number) \d+>/g;
/** A number in a text where each is one unit: `at` to `end` there, `from` to `to` in the text as it was. */
export type Unit = { at: number; end: number; from: number; to: number };
/** For a model that gets a text with one of them. */
export const HIDDEN = `"<IBAN 1>", "<card number 1>" and the like stand for a bank or card number that the app hides from you. The same number always has the same name, so you can compare them.`;

/** Hides none, for what the app keeps for the person: `Veil.over` then leaves every number whole, also if a user name is a few digits of one. Broken up it would no longer be known as one, and its pieces could go to a model. */
export const WHOLE_NUMBERS: Pick<Numbers, "over"> = { over: <T>(x: T, mark?: (number: string) => string): T => {
  if (!mark || typeof x !== "string") return x;
  let out = "", at = 0; for (const f of numbersIn(x)) { out += x.slice(at, f.from) + mark(x.slice(f.from, f.to)); at = f.to; } return (out + x.slice(at)) as T;
} };

/** Replaces bank and card numbers in everything a model gets. `given`: the person's own words for the job, which the models get as they are, so a number in them is not hidden anywhere. */
export class Numbers {
  private names = new Map<string, string>(); private count = { IBAN: 0, "card number": 0 }; private given: () => string[];
  constructor(given: () => string[]) { this.given = given; }
  clear() { this.names.clear(); this.count = { IBAN: 0, "card number": 0 }; }
  /** `mark`: writes something else in place of the name. */
  over<T>(x: T, mark = (name: string) => name): T {
    const open = new Set(this.given().flatMap(numbersIn).map((f) => f.id));
    const name = ({ id, kind }: Found) => { let n = this.names.get(id); if (!n) this.names.set(id, (n = `<${kind} ${++this.count[kind]}>`)); return n; };
    const text = (s: string) => { let out = "", at = 0; for (const f of numbersIn(s)) if (!open.has(f.id)) { out += s.slice(at, f.from) + mark(name(f)); at = f.to; } return at ? out + s.slice(at) : s; };
    const all = (y: unknown): unknown => (typeof y === "string" ? text(y) : Array.isArray(y) ? y.map(all) : y && typeof y === "object" ? Object.fromEntries(Object.entries(y).map(([k, v]) => [k, all(v)])) : y);
    return all(x) as T;
  }
  /** For comparing: each number as one unit between two signs that belong to no word, the same for every way to write it and whether or not it is hidden. `named`: also where a model wrote the name of one. `units`: where each stands now, and where it stood. */
  unite(s: string, named = false): { text: string; units: Unit[] } {
    const all: { from: number; to: number; id: string }[] = numbersIn(s), units: Unit[] = []; let text = "", at = 0;
    if (named) { const of = new Map([...this.names].map(([id, n]) => [n, id])); for (const m of s.matchAll(NAME)) { const id = of.get(m[0]); if (id) all.push({ from: m.index, to: m.index + m[0].length, id }); } all.sort((a, b) => a.from - b.from); }
    for (const f of all) { text += s.slice(at, f.from); const one = `\ue000${f.id}\ue001`; units.push({ at: text.length, end: text.length + one.length, from: f.from, to: f.to }); text += one; at = f.to; }
    return { text: text + s.slice(at), units };
  }
  /** Whether something in it would be hidden. */
  hides(x: unknown): boolean { return JSON.stringify(this.over(x)) !== JSON.stringify(x); }
}
