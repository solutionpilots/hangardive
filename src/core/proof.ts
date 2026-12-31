// Where an answer comes from. The model names quotes, and only what really stood in the text the app got from a page counts.
// The same for steps with an effect: that a step was carried out is one thing, that the website confirmed it another.
import type { View } from "./guest.ts";
import { visible } from "./rules.ts";
import { siteOf } from "./logins.ts";
import { clear, type Numbers, type Unit } from "./numbers.ts";

/** `at`: the safe parts of the address, "" if the page has none. */
export type Quote = { text: string; at: string };
/** `sure`: the step was carried out as planned. `confirmed`: words of the website that were new after it, or null: open. */
export type Deed = { step: string; sure: boolean; confirmed: Quote | null };
/** What stands below an answer. `more`: steps with an effect before those. */
export type Proof = { quotes: Quote[]; deeds: Deed[]; more: number };
/** What the model says: these words stood on a page. `action`: the number of the step they confirm, or 0. */
export type Claim = { text: string; action: number };

const QUOTES = 3, DEEDS = 20, CLAIMS = 25, LONGEST = 200, SHORTEST = 4;
/** So much text of pages is kept in memory for one job. */
const KEPT = 10_000_000;
/** So many places are looked at for one answer. A page made to have endless ones must not hold up the app. */
const PLACES = 100_000;
/** As the guest cleans the text of a page. It is not trusted to have done so. */
const tidy = (t: string) => visible(t).normalize("NFKC").replace(/\s+/g, " ").trim();
/** Models write other quotation marks and dashes than the page. Every sign stays one sign, so a place in here is the same place in the text. */
const fold = (t: string) => t.replace(/[“”„‟«»]/g, '"').replace(/[‘’‚‛‹›`´]/g, "'").replace(/[‐‑‒–—―−]/g, "-");
const DIGIT = /\p{Nd}/u, SIGN = /[\p{L}\p{M}\p{N}]/u, NO_GAPS = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]/u;
/** Not a part of a word or a number: "5 €" does not stand in "15 €" or "-5 €", nor "20" in "20.50", nor "250 €" in "1 250 €". */
function whole(t: string, from: number, to: number) {
  const before = t.slice(Math.max(0, from - 3), from), after = t.slice(to, to + 5), first = [...t.slice(from, from + 2)][0], last = [...t.slice(to - 2, to)].at(-1)!;
  const joined = (a = "", b = "") => SIGN.test(a) && SIGN.test(b) && !NO_GAPS.test(a) && !NO_GAPS.test(b);
  if (joined([...before].at(-1), first) || joined(last, [...after][0])) return false;
  if (DIGIT.test(first) && (/\p{Nd}[.,:٬٫]$|(^|[^\p{L}\p{N}])-$/u.test(before) || /\p{Nd}[ ']$/u.test(before) && /^\p{Nd}{3}(?!\p{Nd})/u.test(t.slice(from, from + 4)))) return false;
  return !(DIGIT.test(last) && (/^[.,:٬٫]\p{Nd}/u.test(after) || /^[ ']\p{Nd}{3}(?!\p{Nd})/u.test(after) && /(^|\P{Nd})\p{Nd}{1,3}$/u.test(t.slice(Math.max(0, to - 4), to))));
}
/** `part` stands in it as a word or a number of its own. */
function holds(t: string, part: string) { for (let i = t.indexOf(part); i >= 0; i = t.indexOf(part, i + 1)) if (whole(t, i, i + part.length)) return true; return false; }
/** What a quote may look like on the page: without the marks and the full stop a model puts around it. */
function forms(quote: string): string[] {
  const q = fold(quote);
  return [...new Set([q, q.replace(/^["']+|["']+$/g, "").trim(), q.replace(/[.,;:]+$/, ""), q.replace(/^["']+|["'.,;:]+$/g, "").trim()])].filter((x) => x.length >= SHORTEST && SIGN.test(x));
}
/** Never in the middle of a bank or card number: its beginning would no longer be recognised and hidden. */
const short = (t: string) => (t.length > LONGEST ? `${t.slice(0, clear(t, t.slice(0, LONGEST - 1).replace(/\s+\S*$/, "").length)).trimEnd().toWellFormed()}…` : t);

/** What follows one of these can be a key that opens something. Nobody can tell from its letters: "correct-horse-battery" reads like words. */
const OPENS = /^([a-z]*token|(api)?keys?|invit\w*|einladung(en)?|join|reset\w*|pass(word|wort)?\w*|kennwort|recover\w*|verif\w*|confirm|activat\w*|aktivier\w*|bestaetig\w*|bestätig\w*|share[ds]?|sharing|freigaben?|links?|magic\w*|sessions?|sid|o?auth\d?|codes?|secrets?|sig(nature)?|unsubscribe|abmelden|[stkijd])$/i;
/** After one of these the address names a person or an account. */
const WHOSE = /^(users?|profiles?|members?|accounts?|people|person|customers?|patients?|in|u|benutzer|nutzer|profile?|konto|konten|kunden?|mitglied(er)?|patient(en)?)$/i;
/** A part of an address that reads like words, a year or a small number, and not like a name for one thing or a secret. */
function plain(part: string) {
  const words = part.split(/[-_.,+ ]+/).filter(Boolean);
  return words.length > 0 && part.length <= 80 && (part.match(/\d/g)?.length ?? 0) <= 8 && words.every((w) => /^(\p{L}{1,20}\d{0,3}|\d{1,4}\p{L}{0,2})$/u.test(w) && (w.match(/\p{Ll}\p{Lu}/gu)?.length ?? 0) < 3);
}
/** A part of a path is often several words, "reset-password" or "accessToken". One letter counts only on its own. */
const says = (part: string, what: RegExp) => what.test(part) || part.replace(/(\p{Ll})(\p{Lu})/gu, "$1-$2").split(/[-_.]+/).some((w) => w.length > 2 && what.test(w));
/** The readable parts of a path, the rest as "…". Twice gives the same as once. */
function safeParts(parts: string[]): string[] {
  const out: string[] = []; let whose = false;
  for (const [i, t] of parts.entries()) {
    const s = !whose && plain(t) ? t : "…"; whose = says(t, WHOSE);
    if (s !== "…" || out.at(-1) !== "…") out.push(s);
    if (says(t, OPENS) && i < parts.length - 1) { if (s !== "…") out.push("…"); break; }
  }
  return out.length > 6 ? [...out.slice(0, 6), ...(out[5] === "…" ? [] : ["…"])] : out;
}
/** The website and the readable parts of the path. An address can hold a key, a number of a customer or an e-mail address: what looks like one is "…", and what follows ? or # is left out. This is a guess: a secret made of ordinary words in an unusual place would still be there. */
export function safeAddress(page: string): string {
  let u: URL; try { u = new URL(page); } catch { return ""; }
  if (!/^https?:$/.test(u.protocol)) return "";
  const names = u.hostname.split("."), host = names.map((n, i) => (i < names.length - 2 && n.length > 11 && /\d/.test(n) && /[a-z]/.test(n) ? "…" : n)).join(".") + (u.port && `:${u.port}`);
  return [host, ...safeParts(u.pathname.split("/").filter(Boolean).map((p) => { try { return decodeURIComponent(p); } catch { return "…"; } }))].join("/");
}
/** The part the addresses of one website share. */
function shared(all: string[]): string {
  const [first, ...rest] = all.map((a) => a.split("/")); let n = first.length;
  for (const a of rest) { let i = 0; while (i < n && a[i] === first[i]) i++; n = i; }
  return first.slice(0, n).join("/");
}
/** One text of a page as it is, for the person. `folded` and `low` are for comparing, with each bank or card number as one unit: the model may know it only by a name such as "<IBAN 1>". `read`: so much of `folded` the model got. `cut`: there is more, which nobody has seen. */
type Text = { n: number; doc: string; page: string; frame: boolean; text: string; units: Unit[]; folded: string; low: string; cut: boolean; read: number };
type Step = { n: number; step: string; sure: boolean; sites: string[] | null };

/** Where a place in the text for comparing stands in the text of the page, or -1 inside a number. */
function place(units: Unit[], i: number) { let by = 0; for (const u of units) { if (i <= u.at) break; if (i < u.end) return -1; by = u.to - u.end; } return i + by; }
/** So far both are the same. */
function alike(a: string, b: string) { let n = 0; while (n < a.length && a[n] === b[n]) n++; return n; }

/** What a model got of a page. */
export type Got = Partial<Pick<View, "text" | "sight" | "frames">>;

/** The text of the pages of one job and its steps with an effect, in the order they came. */
export class Pages {
  private texts: Text[] = [];
  private deeds: Step[] = [];
  private begins: number[] = [];                           // each step, and each time the person did something: what is new after that is not from the step before
  private typed = new Set<string>();
  private n = 0; private size = 0; private from = 0; private places = 0;
  private forgot = false;                                  // nobody can say any more what was new after a step

  private numbers: Numbers | null;
  /** `numbers`: names the bank and card numbers that are hidden from the models. */
  constructor(numbers: Numbers | null = null) { this.numbers = numbers; }
  private ways(text: string) { const { text: one, units } = this.numbers?.unite(text) ?? { text, units: [] }, folded = fold(one); return { text, units, folded, low: folded.toLowerCase() }; }
  /** Words of a model, or what it got: a name in them stands for its number. */
  private named(text: string) { const t = tidy(text); return this.numbers?.unite(t, true).text ?? t; }

  /** What the app got of a page, with the numbers. The model has not read it yet. `raw`: the same before logins were taken out, which changes its length. */
  saw(v: View, partOfFrame = Infinity, raw = v) {
    const n = ++this.n, doc = String(v.doc);
    for (const p of [{ page: v.page, text: v.text, cut: !!v.cut, frame: false }, ...(v.sight ? [{ page: v.page, text: v.sight, cut: !!v.cut, frame: false }] : []), ...(v.frames ?? []).map((f, i) => ({ ...f, cut: (raw.frames?.[i] ?? f).text.length >= partOfFrame, frame: true }))]) {
      const text = tidy(String(p.text ?? "")), page = String(p.page); if (!text || this.texts.some((o) => o.text === text && o.page === page && o.doc === doc && o.frame === p.frame)) continue;
      this.texts.push({ n, doc, page, frame: p.frame, ...this.ways(text), cut: p.cut, read: 0 }); this.size += text.length;
    }
    while (this.size > KEPT && this.texts.length > 1) { this.size -= this.texts.shift()!.text.length; this.forgot = true; }
  }
  /** The model got this of the page. Only that can be the source of an answer. `given`: the whole page as the models get it. */
  read(v: View, got?: Got, given: View = v) {
    const mark = (page: string, frame: boolean, is: string, whole: string, part = "") => {
      const text = tidy(String(is ?? "")), o = part && this.texts.find((o) => o.text === text && o.page === String(page) && o.doc === String(v.doc) && o.frame === frame);
      if (o) o.read = Math.max(o.read, part === whole ? o.folded.length : alike(fold(this.named(part)), o.folded));
    };
    const of = got ?? given;
    mark(v.page, false, v.text, given.text, of.text); if (v.sight) mark(v.page, false, v.sight, given.sight!, of.sight); of.frames?.forEach((f, i) => { const is = v.frames?.[i]; if (is) mark(is.page, true, is.text, f.text, f.text); });
  }
  /** A login came in, and pages from before can have it in their text: a piece of it would no longer be recognised in a quote. If one had it, this gives back what is left of the quotes below an earlier answer: those that such a page had, and has no more, go. The same words elsewhere do not save them. */
  cover(over: (t: string) => string): ((p: Proof) => Proof) | null {
    const had: { was: Text; is: Text }[] = [];
    for (const t of this.texts) {
      let end = t.read; while (place(t.units, end) < 0) end--;
      const text = over(t.text), read = over(t.text.slice(0, place(t.units, end))); t.page = over(t.page); if (text === t.text) continue;
      const was = { ...t }; had.push({ was, is: t }); Object.assign(t, this.ways(text)); t.read = alike(this.ways(read).folded, t.folded);      // the text has another length now
    }
    for (const d of this.deeds) d.step = over(d.step);
    if (!had.length) return null;
    const gone = (q: Quote) => { this.places = 0; const f = forms(this.named(q.text.replace(/…$/, ""))); return had.some((h) => this.stands(h.was, f) && !this.stands(h.is, f)) || this.places > PLACES; };
    return (p) => ({ ...p, quotes: p.quotes.filter((q) => !gone(q)), deeds: p.deeds.map((d) => (d.confirmed && gone(d.confirmed) ? { ...d, confirmed: null } : d)) });
  }
  /** The agent typed this. If a page repeats it, these are not the words of the website. */
  wrote(text: string) { const t = this.ways(tidy(text)).low; if (t) this.typed.add(t); }
  /** A step with an effect happened. `sure`: without anything that speaks against it. `sites`: the website it was on and the one it leads to, or null if nobody knows what the page said right before. */
  did(step: string, sure: boolean, sites: string[] | null) { this.begins.push(++this.n); this.deeds.push({ n: this.n, step, sure, sites }); }
  /** Something else happened: another step, or the person did something themself. */
  moved() { if (this.mark !== this.n) this.begins.push(this.mark = ++this.n); }
  private mark = -1;
  /** The steps with an effect since the last answer, for the model. */
  open() { return this.deeds.slice(this.from).map((d, i) => ({ n: i + 1, step: d.step })); }

  /** The words as the page has them, and `low` as they are compared, or null. Only in what the model read, and only if each number in them is still known as one when they stand alone: behind "%20" it is, behind "20" it is not. */
  private stands(t: Text, quote: string[]): { text: string; low: string } | null {
    for (const x of quote) for (let i = t.folded.indexOf(x); i >= 0 && i + x.length <= t.read; i = t.folded.indexOf(x, i + 1)) {
      if (++this.places > PLACES) return null;
      if (!whole(t.folded, i, i + x.length)) continue;
      const from = place(t.units, i), to = place(t.units, i + x.length); if (from < 0 || to < 0) continue;
      const text = t.text.slice(from, to); if (this.ways(text).folded === x) return { text, low: x.toLowerCase() };
      this.places += x.length;                               // looking for the numbers in it takes longer than the rest
    }
    return null;
  }
  private source(quote: string[]): Quote | null {
    let text = "", low = ""; const at = new Set<string>(), sites = new Set<string>();
    for (const t of this.texts) { const s = this.stands(t, quote); if (s) { ({ text, low } = s); at.add(safeAddress(t.page)); sites.add(siteOf(t.page)); } }
    // On several websites nobody knows which one was meant, nor after a search that did not come to its end.
    if (sites.size !== 1 || this.places > PLACES) return null;
    return [...this.typed].some((t) => t.includes(low)) ? null : { text: short(text), at: shared([...at]) };
  }
  /** Words confirm a step only if they were on no page before it, and a page had them before anything else happened. What another website says, also one inside the page, is not the word of this one. */
  private confirms(quote: string[], d: Step): Quote | null {
    if (this.forgot || !d.sure || !d.sites) return null;
    const end = this.begins.find((b) => b > d.n) ?? Infinity, before = this.texts.filter((t) => t.n < d.n);
    for (const t of this.texts) {
      if (t.n < d.n || t.n > end || !d.sites.includes(siteOf(t.page))) continue;
      const s = this.stands(t, quote); if (!s) continue;
      const { text, low } = s;
      if ([...this.typed].some((w) => w.includes(low) || (w.length < SHORTEST ? holds(low, w) : low.includes(w)))) return null;
      // In capitals or as a part of a word it was there, too. And of a page that was cut nobody knows what else it had, also when its address changes.
      if (before.some((o) => o.low.includes(low) || o.cut && (o.page === t.page || o.doc === t.doc && o.frame === t.frame))) return null;
      return { text: short(text), at: safeAddress(t.page) };
    }
    return null;
  }
  /** What the app can show for an answer. The next one begins after that. */
  proof(claims: Claim[] = []): Proof {
    this.places = 0;
    const all = this.deeds.slice(this.from), said = claims.slice(0, CLAIMS).map((c) => ({ text: forms(this.named(c.text)), action: c.action > 0 && c.action <= all.length ? c.action : 0 })), quotes: Quote[] = [];
    this.from = this.deeds.length;
    const deeds = all.map((d, i) => ({ step: d.step, sure: d.sure, confirmed: said.filter((c) => c.action === i + 1).map((c) => this.confirms(c.text, d)).find((q) => q) ?? null }));
    for (const c of said) {
      const q = c.action || quotes.length === QUOTES ? null : this.source(c.text);
      if (q && !quotes.some((o) => o.text.includes(q.text))) quotes.push(q);
    }
    return { quotes, deeds: deeds.slice(-DEEDS), more: Math.max(0, deeds.length - DEEDS) };
  }
}

/** From the file with earlier jobs: only what has the right form. */
export function readProof(x: any): Proof | undefined {
  if (!Array.isArray(x?.quotes) || !Array.isArray(x.deeds)) return undefined;
  const at = (a: string) => { const [host, ...parts] = a.split("/"); return [host, ...safeParts(parts.filter(Boolean))].join("/"); };
  const quote = (q: any): Quote | null => (typeof q?.text === "string" && q.text.trim() && q.text.length <= LONGEST && typeof q.at === "string" && q.at.length <= 1000 && !/[?#@\\\p{Cc}]|:\/|^[^/]*\s/u.test(q.at) ? { text: q.text, at: at(q.at) } : null);
  return { quotes: x.quotes.map(quote).filter((q: Quote | null) => q).slice(0, QUOTES), more: Number.isInteger(x.more) && x.more > 0 ? x.more : 0,
    deeds: x.deeds.filter((d: any) => typeof d?.step === "string" && d.step.trim()).slice(-DEEDS).map((d: any) => ({ step: d.step.slice(0, 20000), sure: d.sure === true, confirmed: d.sure === true ? quote(d.confirmed) : null })) };
}
/** For an answer nothing can be shown for. */
export const unproven = (p: Proof) => !p.quotes.length && !p.deeds.some((d) => d.confirmed);
