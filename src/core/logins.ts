// Saved logins: which exist, where they may be used, and hiding their parts from the models. The parts themselves come from a store
// on this Mac, one at a time, after the person has confirmed. Nothing in here knows Electron or the operating system.
import { numbersIn, type Numbers } from "./numbers.ts";
import { createHmac } from "node:crypto";
import { isLocal } from "./models.ts";
import type { Facts } from "./guest.ts";
import { visible } from "./rules.ts";

/** `sites`: exact origins such as https://example.com. `ref`: where the store finds it. `has`: which parts are filled in there, as far as known. Never holds a secret. */
export type Login = { id: string; name: string; sites: string[]; source: "1password" | "keychain"; ref: string; vault?: string; has?: Part[] };
export type Part = "user" | "password" | "code";
export const PARTS: Part[] = ["user", "password", "code"];
export const PART_NAMES: Record<Part, string> = { user: "user name", password: "password", code: "one-time code" };
/** Reads one part of one login. */
export type ReadPart = (l: Login, part: Part, signal: AbortSignal) => Promise<string>;

export function readSite(text: unknown): string {
  let u: URL;
  try { const t = String(text).trim(); u = new URL(/^[a-z]+:\/\//i.test(t) ? t : `https://${t}`); } catch { throw new Error("The website is not a valid address."); }
  if (u.username || u.password) throw new Error("The website must not contain a password.");
  if (u.protocol !== "https:" && !(u.protocol === "http:" && isLocal(u.href))) throw new Error("A saved login works on https:// websites only.");
  return u.origin;
}
export function readLogin(x: any): Login {
  const text = (v: unknown, what: string, most: number) => { const t = typeof v === "string" ? v.normalize("NFKC").trim() : ""; if (!t || t.length > most || /[\p{Cc}\p{Cf}]/u.test(t)) throw new Error(`${what} is missing or not valid.`); return t; };
  if (x?.source !== "1password" && x?.source !== "keychain") throw new Error("Unknown password store.");
  if (!Array.isArray(x.sites) || !x.sites.length || x.sites.length > 20) throw new Error("Enter at least one website.");
  // These go to a program as arguments. A leading dash would be read as an option.
  const ref = (v: unknown, what: string) => { const t = text(v, what, 200); if (t.startsWith("-")) throw new Error(`${what} is not valid.`); return t; };
  return { id: text(x.id, "The id", 60), name: text(x.name, "The name", 80), sites: [...new Set<string>(x.sites.map(readSite))], source: x.source, ref: ref(x.ref, "The entry"), ...(x.vault ? { vault: ref(x.vault, "The vault") } : {}), ...(Array.isArray(x.has) ? { has: PARTS.filter((p) => x.has.includes(p)) } : {}) };
}
export const siteOf = (address: string) => { try { return new URL(address).origin; } catch { return ""; } };
/** The logins that belong to this page, with the names of their parts and never the values. The models learn of no others. */
export const loginsAt = (all: Login[], page: string) => all.filter((l) => l.sites.includes(siteOf(page))).map((l) => ({ name: l.name, ...(l.has ? { has: l.has.map((p) => PART_NAMES[p]) } : {}) }));
/** The login for a field, or why it must not go there. */
export function matchLogin(all: Login[], name: string, f: Facts): Login | string {
  const l = all.find((x) => x.name === name && x.sites.includes(siteOf(f.page)));
  if (!l) return "there is no saved login with this name for this website";
  if (f.submits_to && !l.sites.includes(siteOf(f.submits_to))) return `the form sends to ${siteOf(f.submits_to) || "an unknown address"}, which does not belong to this login`;
  if (!PARTS.includes(f.choice as Part)) return "it is not clear which part of the login belongs here";
  return l;
}

/** A Keychain login after the person changed it. What they left empty stays as it was. */
export function edited(old: Record<Part, string>, typed: Record<Part, string>, dropCode: boolean): Record<Part, string> {
  const next = { user: typed.user || old.user || "", password: typed.password || old.password || "", code: typed.code || (dropCode ? "" : old.code || "") };
  if (!next.user && !next.password) throw new Error("Enter a user name or a password.");
  return next;
}
/** The six digits of an authenticator app, from its setup key or otpauth:// address. */
export function oneTimeCode(setup: string, now = Date.now()): string {
  let key = setup, digits = 6, period = 30, hash = "sha1";
  if (/^otpauth:/i.test(setup)) { const q = new URL(setup).searchParams; key = q.get("secret") ?? ""; digits = Number(q.get("digits") ?? 6); period = Number(q.get("period") ?? 30); hash = (q.get("algorithm") ?? "sha1").toLowerCase(); }
  key = key.toUpperCase().replace(/[\s=-]/g, "");
  if (!/^[A-Z2-7]{8,}$/.test(key) || ![6, 7, 8].includes(digits) || !(period >= 10 && period <= 120) || !["sha1", "sha256", "sha512"].includes(hash)) throw new Error("The setup key for one-time codes is not valid.");
  const bits = [...key].map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0")).join("");
  const counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(Math.floor(now / 1000 / period)));
  const mac = createHmac(hash, Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)))).update(counter).digest(), at = mac.at(-1)! & 15;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 10 ** digits).padStart(digits, "0");
}

/** Replaces known secrets in everything a model gets, also as they appear in addresses or after the page text was tidied.
 *  Everything else in an address stays readable: a recipient or an amount in it may decide whether a step is right. */
export class Veil {
  private known = new Map<string, string>();
  private raw = new Map<string, string>();
  /** True from the first use of a login on. */
  on = false;
  clear() { this.known.clear(); this.raw.clear(); }
  add(value: string, name: string) {
    this.on = true;
    const user = name === "user name";      // it never takes the place of a password that is the same
    if (value.trim() && !(user && this.raw.has(value.trim()))) this.raw.set(value.trim(), `<${name}>`);
    for (const v of [value, ...(user ? [] : [value.toUpperCase()]), visible(value).normalize("NFKC").replace(/\s+/g, " ").trim(), encodeURIComponent(value), new URLSearchParams([["", value]]).toString().slice(1), Buffer.from(value).toString("base64")]) if (v && !(user && this.known.has(v))) this.known.set(v, `<${name}>`);
  }
  /** A short one counts only as a whole word, or half of a page would go. */
  private find(v: string, flags: string) { const q = v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); return new RegExp(v.length > 4 ? q : `(?<![\\p{L}\\p{N}])${q}(?![\\p{L}\\p{N}])`, flags); }
  /** One piece of an address, decoded up to three times. */
  private piece(p: string, but: string): string {
    let v = p;
    for (let n = 0; n < 4; n++) {
      for (const t of [v, Buffer.from(v, "base64").toString()]) for (const [s, name] of this.raw) if (name !== but && this.find(s, "iu").test(t)) return name;
      let next = v; try { next = decodeURIComponent(v.replaceAll("+", " ")); } catch { /* not encoded */ }
      if (next === v) break;
      v = next;
    }
    return p;
  }
  private address(a: string, but: string) { return a.split(/([/?#&;=]+)/).map((p, n) => (n % 2 || !p ? p : this.piece(p, but))).join(""); }
  /** The same for what the person wrote: a user name they mention themselves, often an e-mail address, is part of the job. */
  own<T>(x: T): T { return this.over(x, `<${PART_NAMES.user}>`); }
  /** `numbers`: hides bank and card numbers in the same go, each as a whole. A user name can be a few digits of one, and what is left of the number would no longer be known as one. `keep`: leaves those that would be hidden as they are, but whole, for what the app keeps for the person. */
  over<T>(x: T, but = "", numbers?: Numbers, keep = false): T {
    if (!this.on) return numbers && !keep ? numbers.over(x) : x;
    if (typeof x === "string") {
      let s = x.replace(/https?:\/\/[^\s"<>]+/g, (a) => this.address(a, but));
      const names: string[] = [], known = [...this.known].filter(([, n]) => n !== but).sort((a, b) => b[0].length - a[0].length), take = (some: typeof known) => { for (const [v, name] of some) s = s.replace(this.find(v, name === `<${PART_NAMES.user}>` ? "gu" : "giu"), () => name); };      // a page may show a password in capitals. A user name can be an ordinary word
      if (!numbers) { take(known); return s as T; }
      s = s.replace(/[\u{100000}-\u{10FFFD}]/gu, "\ufffd");      // a page that has such a sign itself would get a number in its place, between signs that keep it from being known as one
      // A secret that begins or ends inside of a number is hidden with it in one piece, or a part of either would stay. For as long as the rest is looked through, a sign no text has any more stands for each: the names have words and digits, too.
      const cuts: { from: number; to: number; out: string }[] = [];
      const secrets = known.flatMap(([v, name]) => [...s.matchAll(this.find(v, name === `<${PART_NAMES.user}>` ? "gu" : "giu"))].map((m) => ({ a: m.index, b: m.index + m[0].length, name })));
      for (const f of numbersIn(s)) {
        const was = s.slice(f.from, f.to), is = numbers.over(was), c = { from: f.from, to: f.to, out: keep ? was : is }; if (is === was) continue;      // one the person gave themselves
        // Until nothing reaches over its edges any more: with one secret it gets longer, and another may only touch it then.
        for (let more = true; more; ) {
          more = false;
          for (const { a, b, name } of secrets) {
            if (b <= c.from || a >= c.to || a >= c.from && b <= c.to) continue;
            c.out = a <= c.from && b >= c.to ? name : a < c.from ? name + c.out : c.out + name; c.from = Math.min(a, c.from); c.to = Math.max(b, c.to); more = true;
          }
        }
        const last = cuts.at(-1); if (last && c.from < last.to) { last.to = Math.max(last.to, c.to); last.out += c.out; } else cuts.push(c);
      }
      let at = 0, t = ""; for (const c of cuts) { t += s.slice(at, c.from) + String.fromCodePoint(0x100000 + names.push(c.out) - 1); at = c.to; }
      s = t + s.slice(at); take(known);
      return s.replace(/[\u{100000}-\u{10FFFD}]/gu, (c) => names[c.codePointAt(0)! - 0x100000] ?? c) as T;
    }
    if (Array.isArray(x)) return x.map((y) => this.over(y, but, numbers, keep)) as T;
    if (x && typeof x === "object") return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, this.over(k === "query" && typeof v === "string" ? this.address(v, but) : v, but, numbers, keep)])) as T;
    return x;
  }
}
