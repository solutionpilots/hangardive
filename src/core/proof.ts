// Where an answer comes from. The model names quotes, and only what really stood in the text the app got from a page counts.
// The same for steps with an effect: that a step was carried out is one thing, that the website confirmed it another.
import type { View } from "./guest.ts";
import { visible } from "./rules.ts";
import { siteOf } from "./logins.ts";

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
const SIGN = /[\p{L}\p{M}\p{N}]/u, NO_GAPS = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]/u;
/** Not a part of a word or a number: "5 €" does not stand in "15 €" or "-5 €", nor "20" in "20.50", nor "250 €" in "1 250 €". */
function whole(t: string, from: number, to: number) {
  const before = t.slice(Math.max(0, from - 3), from), after = t.slice(to, to + 5), first = [...t.slice(from, from + 2)][0], last = [...t.slice(to - 2, to)].at(-1)!;
  const joined = (a = "", b = "") => SIGN.test(a) && SIGN.test(b) && !NO_GAPS.test(a) && !NO_GAPS.test(b);
  if (joined([...before].at(-1), first) || joined(last, [...after][0])) return false;
  if (/\d/.test(first) && (/\d[.,:]$|(^|[^\p{L}\p{N}])-$/u.test(before) || /\d[ ']$/.test(before) && /^\d{3}(?!\d)/.test(t.slice(from, from + 4)))) return false;
  return !(/\d/.test(last) && (/^[.,:]\d/.test(after) || /^[ ']\d{3}(?!\d)/.test(after) && /(^|\D)\d{1,3}$/.test(t.slice(Math.max(0, to - 4), to))));
}
const ways = (text: string) => { const folded = fold(text); return { text, folded, low: folded.toLowerCase() }; };
/** `part` stands in it as a word or a number of its own. */
function holds(t: string, part: string) { for (let i = t.indexOf(part); i >= 0; i = t.indexOf(part, i + 1)) if (whole(t, i, i + part.length)) return true; return false; }
/** What a quote may look like on the page: without the marks and the full stop a model puts around it. */
function forms(quote: string): string[] {
  const q = fold(quote);
  return [...new Set([q, q.replace(/^["']+|["']+$/g, "").trim(), q.replace(/[.,;:]+$/, ""), q.replace(/^["']+|["'.,;:]+$/g, "").trim()])].filter((x) => x.length >= SHORTEST && SIGN.test(x));
}
const short = (t: string) => (t.length > LONGEST ? `${t.slice(0, LONGEST - 1).replace(/\s+\S*$/, "").toWellFormed()}…` : t);

/** What follows one of these can be a key that opens something. Nobody can tell from its letters: "correct-horse-battery" reads like words. */
const OPENS = /^([a-z]*token|(api)?keys?|invit\w*|einladung(en)?|join|reset\w*|pass(word|wort)?|kennwort|recover\w*|verif\w*|confirm|activat\w*|aktivier\w*|bestaetig\w*|bestätig\w*|share[ds]?|sharing|freigaben?|links?|magic\w*|sessions?|sid|o?auth\d?|codes?|secrets?|sig(nature)?|unsubscribe|abmelden|[stkijd])$/i;
/** After one of these the address names a person or an account. */
const WHOSE = /^(users?|profiles?|members?|accounts?|people|person|customers?|patients?|in|u|benutzer|nutzer|profile?|konto|konten|kunden?|mitglied(er)?|patient(en)?)$/i;
/** A part of an address that reads like words, a year or a small number, and not like a name for one thing or a secret. */
function plain(part: string) {
  const words = part.split(/[-_.,+ ]+/).filter(Boolean);
  return words.length > 0 && part.length <= 80 && (part.match(/\d/g)?.length ?? 0) <= 8 && words.every((w) => /^(\p{L}{1,20}\d{0,3}|\d{1,4}\p{L}{0,2})$/u.test(w) && (w.match(/\p{Ll}\p{Lu}/gu)?.length ?? 0) < 3);
}
/** The website and the readable parts of the path. An address can hold a key, a number of a customer or an e-mail address: what looks like one is "…", and what follows ? or # is left out. This is a guess: a secret made of ordinary words in an unusual place would still be there. */
export function safeAddress(page: string): string {
  let u: URL; try { u = new URL(page); } catch { return ""; }
  if (!/^https?:$/.test(u.protocol)) return "";
  const names = u.hostname.split("."), host = names.map((n, i) => (i < names.length - 2 && n.length > 11 && /\d/.test(n) && /[a-z]/.test(n) ? "…" : n)).join(".") + (u.port && `:${u.port}`);
  const out: string[] = [], parts = u.pathname.split("/").filter(Boolean); let whose = false;
  for (const [i, p] of parts.entries()) {
    let t = ""; try { t = decodeURIComponent(p); } catch { /* not readable, not shown */ }
    const s = !whose && plain(t) ? t : "…"; whose = WHOSE.test(t);
    if (s !== "…" || out.at(-1) !== "…") out.push(s);
    if (OPENS.test(t) && i < parts.length - 1) { out.push("…"); break; }
  }
  return [host, ...out.slice(0, 6), ...(out.length > 6 ? ["…"] : [])].join("/");
}

/** The part the addresses share, or null if they are of different websites: then nobody knows which one was meant. */
function shared(all: string[]): string | null {
  const [first, ...rest] = all.map((a) => a.split("/")); let n = first.length;
  for (const a of rest) { let i = 0; while (i < n && a[i] === first[i]) i++; n = i; }
  return n ? first.slice(0, n).join("/") : null;
}
/** One text of a page. `read`: so much of it the model got. `cut`: there is more, which nobody has seen. */
type Text = { n: number; doc: string; page: string; frame: boolean; text: string; folded: string; low: string; cut: boolean; read: number };
type Step = { n: number; step: string; sure: boolean; site: string | null };

/** The text of the pages of one job and its steps with an effect, in the order they came. */
export class Pages {
  private texts: Text[] = [];
  private deeds: Step[] = [];
  private begins: number[] = [];                           // each step, and each time the person did something: what is new after that is not from the step before
  private typed = new Set<string>();
  private n = 0; private size = 0; private from = 0; private places = 0;
  private forgot = false;                                  // nobody can say any more what was new after a step

  /** What the app got of a page. The model has not read it yet. `raw`: the same before logins were taken out, which changes its length. */
  saw(v: View, partOfFrame = Infinity, raw = v) {
    const n = ++this.n, doc = String(v.doc);
    for (const p of [{ page: v.page, text: v.text, cut: !!v.cut, frame: false }, ...(v.sight ? [{ page: v.page, text: v.sight, cut: !!v.cut, frame: false }] : []), ...(v.frames ?? []).map((f, i) => ({ ...f, cut: (raw.frames?.[i] ?? f).text.length >= partOfFrame, frame: true }))]) {
      const text = tidy(String(p.text ?? "")), page = String(p.page); if (!text || this.texts.some((o) => o.text === text && o.page === page && o.doc === doc && o.frame === p.frame)) continue;
      this.texts.push({ n, doc, page, frame: p.frame, ...ways(text), cut: p.cut, read: 0 }); this.size += text.length;
    }
    while (this.size > KEPT && this.texts.length > 1) { this.size -= this.texts.shift()!.text.length; this.forgot = true; }
  }
  /** The model got this page, but only so many signs of its text. Only what it got can be the source of an answer. */
  read(v: View, most = Infinity) {
    const got = (page: string, frame: boolean, whole: string, part = whole) => { const text = tidy(String(whole ?? "")), o = this.texts.find((o) => o.text === text && o.page === String(page) && o.doc === String(v.doc) && o.frame === frame); if (o) o.read = Math.max(o.read, part === whole ? text.length : tidy(part).length); };
    got(v.page, false, v.text, String(v.text ?? "").slice(0, most)); if (v.sight) got(v.page, false, v.sight); for (const f of v.frames ?? []) got(f.page, true, f.text);
  }
  /** A login came in, and pages from before can have it in their text: a piece of it would no longer be recognised in a quote. */
  cover(over: (t: string) => string) { for (const t of this.texts) { const text = over(t.text); if (text !== t.text) { Object.assign(t, ways(text)); t.read = Math.min(t.read, text.length); } t.page = over(t.page); } for (const d of this.deeds) d.step = over(d.step); }
  /** The agent typed this. If a page repeats it, these are not the words of the website. */
  wrote(text: string) { const t = fold(tidy(text)).toLowerCase(); if (t) this.typed.add(t); }
  /** A step with an effect happened. `sure`: without anything that speaks against it. `site`: the website it was on, or null if nobody knows what the page said right before. */
  did(step: string, sure: boolean, site: string | null) { this.begins.push(++this.n); this.deeds.push({ n: this.n, step, sure, site }); }
  /** Something else happened: another step, or the person did something themself. */
  moved() { if (this.mark !== this.n) this.begins.push(this.mark = ++this.n); }
  private mark = -1;
  /** The steps with an effect since the last answer, for the model. */
  open() { return this.deeds.slice(this.from).map((d, i) => ({ n: i + 1, step: d.step })); }

  /** The words as the page has them, or "". Only in what the model read. */
  private stands(t: Text, quote: string[]): string {
    for (const x of quote) for (let i = t.folded.indexOf(x); i >= 0 && i + x.length <= t.read; i = t.folded.indexOf(x, i + 1)) {
      if (++this.places > PLACES) return "";
      if (whole(t.folded, i, i + x.length)) return t.text.slice(i, i + x.length);
    }
    return "";
  }
  private source(quote: string[]): Quote | null {
    let text = ""; const at = new Set<string>();
    for (const t of this.texts) { const s = this.stands(t, quote); if (s) { text = s; at.add(safeAddress(t.page)); } }
    const q = fold(text).toLowerCase(); if (!text || [...this.typed].some((t) => t.includes(q))) return null;
    const one = shared([...at]); return one === null ? null : { text: short(text), at: one };
  }
  /** Words confirm a step only if they were on no page before it, and a page had them before anything else happened. What an embedded page of another website says is not the word of this one. */
  private confirms(quote: string[], d: Step): Quote | null {
    if (this.forgot || !d.sure || d.site === null) return null;
    const end = this.begins.find((b) => b > d.n) ?? Infinity, before = this.texts.filter((t) => t.n < d.n);
    for (const t of this.texts) {
      if (t.n < d.n || t.n > end || t.frame && siteOf(t.page) !== d.site) continue;
      const text = this.stands(t, quote), low = fold(text).toLowerCase(); if (!text) continue;
      if ([...this.typed].some((w) => w.includes(low) || holds(low, w))) return null;
      // In capitals or as a part of a word it was there, too. And of a page that was cut nobody knows what else it had, also when its address changes.
      if (before.some((o) => o.low.includes(low) || o.cut && (o.page === t.page || o.doc === t.doc && o.frame === t.frame))) return null;
      return { text: short(text), at: safeAddress(t.page) };
    }
    return null;
  }
  /** What the app can show for an answer. The next one begins after that. */
  proof(claims: Claim[] = []): Proof {
    this.places = 0;
    const all = this.deeds.slice(this.from), said = claims.slice(0, CLAIMS).map((c) => ({ text: forms(tidy(c.text)), action: c.action > 0 && c.action <= all.length ? c.action : 0 })), quotes: Quote[] = [];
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
  const quote = (q: any): Quote | null => (typeof q?.text === "string" && q.text.trim() && q.text.length <= LONGEST && typeof q.at === "string" && q.at.length <= 1000 && !/[?#@\\\p{Cc}]|:\//u.test(q.at) ? { text: q.text, at: q.at } : null);
  return { quotes: x.quotes.map(quote).filter((q: Quote | null) => q).slice(0, QUOTES), more: Number.isInteger(x.more) && x.more > 0 ? x.more : 0,
    deeds: x.deeds.filter((d: any) => typeof d?.step === "string" && d.step.trim()).slice(-DEEDS).map((d: any) => ({ step: d.step.slice(0, 1000), sure: d.sure === true, confirmed: d.sure === true ? quote(d.confirmed) : null })) };
}
/** For an answer nothing can be shown for. */
export const unproven = (p: Proof) => !p.quotes.length && !p.deeds.some((d) => d.confirmed);
