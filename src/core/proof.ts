// Where an answer comes from. The model names quotes, and only what really stood in the text the app got from a page counts.
// The same for steps with an effect: that a step was carried out is one thing, that the website confirmed it another.
import type { View } from "./guest.ts";
import { visible } from "./rules.ts";

/** `at`: the safe parts of the address, "" if the page has none. */
export type Quote = { text: string; at: string };
/** `sure`: the step was carried out as planned. `confirmed`: words of the website that were new after it, or null: open. */
export type Deed = { step: string; sure: boolean; confirmed: Quote | null };
/** What stands below an answer. `more`: steps with an effect before those. */
export type Proof = { quotes: Quote[]; deeds: Deed[]; more: number };
/** What the model says: these words stood on a page. `action`: the number of the step they confirm, or 0. */
export type Claim = { text: string; action: number };

const QUOTES = 3, DEEDS = 20, LONGEST = 200, SHORTEST = 4;
/** So much text of pages is kept in memory for one job. */
const KEPT = 20_000_000;
/** As the guest cleans the text of a page. It is not trusted to have done so. */
const tidy = (t: string) => visible(t).normalize("NFKC").replace(/\s+/g, " ").trim();
/** Models write other quotation marks and dashes than the page. Every sign stays one sign, so a place in here is the same place in the text. */
const fold = (t: string) => t.replace(/[“”„‟«»]/g, '"').replace(/[‘’‚‛‹›`´]/g, "'").replace(/[‐‑‒–—―−]/g, "-");
const SIGN = /[\p{L}\p{M}\p{N}]/u, NO_GAPS = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]/u;
/** Not a part of a word or a number: "5 €" does not stand in "15 €" or "-5 €", nor "20" in "20.50". */
function whole(t: string, from: number, to: number) {
  const before = t.slice(Math.max(0, from - 3), from), after = t.slice(to, to + 3), first = [...t.slice(from, from + 2)][0], last = [...t.slice(to - 2, to)].at(-1)!;
  const joined = (a = "", b = "") => SIGN.test(a) && SIGN.test(b) && !NO_GAPS.test(a) && !NO_GAPS.test(b);
  return !joined([...before].at(-1), first) && !joined(last, [...after][0]) && !(/\d/.test(first) && /\d[.,:]$|(^|[^\p{L}\p{N}])-$/u.test(before)) && !(/\d/.test(last) && /^[.,:]\d/.test(after));
}
/** The words as the page has them, or "". */
function stands(text: string, quote: string): string {
  const t = fold(text), q = fold(quote);
  for (const x of new Set([q, q.replace(/^["']+|["']+$/g, "").trim(), q.replace(/[.,;:]+$/, ""), q.replace(/^["']+|["'.,;:]+$/g, "").trim()])) {
    if (x.length < SHORTEST || !SIGN.test(x)) continue;
    for (let i = t.indexOf(x); i >= 0; i = t.indexOf(x, i + 1)) if (whole(t, i, i + x.length)) return text.slice(i, i + x.length);
  }
  return "";
}
const short = (t: string) => (t.length > LONGEST ? `${t.slice(0, LONGEST - 1).replace(/\s+\S*$/, "").toWellFormed()}…` : t);

/** After one of these the address names a person or an account. */
const WHOSE = /^(users?|profiles?|members?|accounts?|people|person|customers?|patients?|in|u|benutzer|nutzer|profile?|konto|konten|kunden?|mitglied(er)?|patient(en)?)$/i;
/** A part of an address that reads like words, a year or a small number, and not like a name for one thing or a secret. */
function plain(part: string) {
  const words = part.split(/[-_.,+ ]+/).filter(Boolean);
  return words.length > 0 && part.length <= 80 && (part.match(/\d/g)?.length ?? 0) <= 8 && words.every((w) => /^(\p{L}{1,24}\d{0,3}|\d{1,4}\p{L}{0,2})$/u.test(w) && (w.match(/\p{Ll}\p{Lu}/gu)?.length ?? 0) < 3);
}
/** The website and the readable parts of the path. An address can hold a key, a number of a customer or an e-mail address: what looks like one is "…", and what follows ? or # is left out. */
export function safeAddress(page: string): string {
  let u: URL; try { u = new URL(page); } catch { return ""; }
  if (!/^https?:$/.test(u.protocol)) return "";
  const names = u.hostname.split("."), host = names.map((n, i) => (i < names.length - 2 && n.length > 11 && /\d/.test(n) && /[a-z]/.test(n) ? "…" : n)).join(".") + (u.port && `:${u.port}`);
  const out: string[] = []; let whose = false;
  for (const p of u.pathname.split("/").filter(Boolean)) {
    let t = ""; try { t = decodeURIComponent(p); } catch { /* not readable, not shown */ }
    const s = !whose && plain(t) ? t : "…"; whose = WHOSE.test(t);
    if (s !== "…" || out.at(-1) !== "…") out.push(s);
  }
  return [host, ...out.slice(0, 6), ...(out.length > 6 ? ["…"] : [])].join("/");
}

/** The text of the pages of one job and its steps with an effect, in the order they came. */
export class Pages {
  private texts: { n: number; page: string; text: string; cut: boolean }[] = [];
  private deeds: { n: number; step: string; sure: boolean }[] = [];
  private begins: number[] = [];                           // each step with an effect, and each time the person did something in between: what is new after that is not from the step before
  private typed: string[] = [];
  private n = 0; private size = 0; private from = 0;
  private forgot = false;                                  // nobody can say any more what was new after a step

  /** What the model gets of a page. `cut`: there is more text, which nobody has seen yet. */
  saw(v: View, partOfFrame = Infinity) {
    const n = ++this.n;
    for (const p of [{ page: v.page, text: v.text, cut: !!v.cut }, ...(v.sight ? [{ page: v.page, text: v.sight, cut: !!v.cut }] : []), ...(v.frames ?? []).map((f) => ({ ...f, cut: f.text.length >= partOfFrame }))]) {
      const text = tidy(String(p.text ?? "")); if (!text || this.texts.some((o) => o.text === text && o.page === p.page)) continue;
      this.texts.push({ n, page: String(p.page), text, cut: p.cut }); this.size += text.length;
    }
    while (this.size > KEPT && this.texts.length > 1) { this.size -= this.texts.shift()!.text.length; this.forgot = true; }
  }
  /** The agent typed this. If a page repeats it, these are not the words of the website. */
  wrote(text: string) { const t = fold(tidy(text)).toLowerCase(); if (t) this.typed.push(t); }
  /** A step with an effect happened. `sure`: without anything that speaks against it. */
  did(step: string, sure: boolean) { this.begins.push(++this.n); this.deeds.push({ n: this.n, step, sure }); }
  /** The person did something themself. */
  handed() { if (this.mark !== this.n) this.begins.push(this.mark = ++this.n); }
  private mark = -1;
  /** The steps with an effect since the last answer, for the model. */
  open() { return this.deeds.slice(this.from).map((d, i) => ({ n: i + 1, step: d.step })); }

  private own(quote: string) { const q = fold(quote).toLowerCase(); return this.typed.some((t) => t.includes(q)); }
  private source(quote: string): Quote | null {
    for (let i = this.texts.length - 1; i >= 0; i--) { const t = this.texts[i], text = stands(t.text, quote); if (text) return this.own(text) ? null : { text: short(text), at: safeAddress(t.page) }; }
    return null;
  }
  /** Words confirm a step only if they were on no page before it, and nothing else happened between the step and the first page that has them. */
  private confirms(quote: string, deed: number): Quote | null {
    const at = this.texts.findIndex((t) => stands(t.text, quote)); if (at < 0 || this.forgot) return null;
    const t = this.texts[at], text = stands(t.text, quote), low = fold(text).toLowerCase();
    if (this.begins.findLast((b) => b < t.n) !== deed || this.own(text)) return null;
    // In capitals or as a part of a word it was there, too. And of a page that was cut nobody knows what else it had.
    if (this.texts.some((o) => o.n < deed && (fold(o.text).toLowerCase().includes(low) || o.cut && o.page === t.page))) return null;
    return { text: short(text), at: safeAddress(t.page) };
  }
  /** What the app can show for an answer. The next one begins after that. */
  proof(claims: Claim[] = []): Proof {
    const all = this.deeds.slice(this.from), said = claims.map((c) => ({ text: tidy(c.text), action: c.action > 0 && c.action <= all.length ? c.action : 0 })), quotes: Quote[] = [];
    this.from = this.deeds.length;
    const deeds = all.map((d, i) => ({ step: d.step, sure: d.sure, confirmed: said.filter((c) => c.action === i + 1).map((c) => this.confirms(c.text, d.n)).find((q) => q) ?? null }));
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
  const quote = (q: any): Quote | null => (typeof q?.text === "string" && typeof q.at === "string" ? { text: q.text, at: q.at } : null);
  return { quotes: x.quotes.map(quote).filter((q: Quote | null) => q).slice(0, QUOTES), more: Number.isInteger(x.more) && x.more > 0 ? x.more : 0,
    deeds: x.deeds.filter((d: any) => typeof d?.step === "string").slice(-DEEDS).map((d: any) => ({ step: d.step, sure: d.sure === true, confirmed: quote(d.confirmed) })) };
}
/** For an answer nothing can be shown for. */
export const unproven = (p: Proof) => !p.quotes.length && !p.deeds.some((d) => d.confirmed);
