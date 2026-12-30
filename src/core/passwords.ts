// Reads the file that Apple's Passwords app, or a browser, exports. Knows neither Electron nor the operating system.
import { oneTimeCode, readSite } from "./logins.ts";

export type Exported = { name: string; site: string; user: string; password: string; code: string };
/** The rows of a file with commas. A field in quotes may hold commas, line breaks and doubled quotes. */
export function readCsv(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = [], field = "", quoted = false;
  const s = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) { if (c !== '"') field += c; else if (s[i + 1] === '"') { field += c; i++; } else quoted = false; }
    else if (c === '"' && !field) quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && s[i + 1] === "\n") i++; row.push(field); rows.push(row); row = []; field = ""; }
    else field += c;
  }
  if (quoted) throw new Error("This file is damaged or not complete.");
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some(Boolean));
}
/** The entries that can work here: with a website on https and something to fill in. `left`: how many could not. */
export function readExport(text: string): { entries: Exported[]; left: number } {
  const [head = [], ...rows] = readCsv(text), at = (...names: string[]) => head.findIndex((h) => names.includes(h.trim().toLowerCase()));
  const title = at("title", "name"), url = at("url"), user = at("username"), password = at("password"), code = at("otpauth");
  if (url < 0 || user < 0 || password < 0) throw new Error("This is not a file with exported passwords. The Passwords app makes one with File, Export All Passwords to File.");
  const entries = rows.flatMap((r) => {
    const get = (i: number) => (i < 0 ? "" : r[i] ?? "");
    let site = ""; try { site = readSite(get(url)); } catch { return []; }
    if (!get(user).trim() && !get(password)) return [];
    let setup = get(code).trim(); try { if (setup) oneTimeCode(setup); } catch { setup = ""; }
    const name = get(title).normalize("NFKC").replace(/[\p{Cc}\p{Cf}]/gu, " ").trim().slice(0, 60).trim() || new URL(site).host.slice(0, 60);
    return [{ name, site, user: get(user).trim(), password: get(password), code: setup }];
  });
  return { entries, left: rows.length - entries.length };
}
/** A name that no login has yet. */
export function freeName(name: string, taken: string[]): string { let n = name; for (let i = 2; taken.includes(n); i++) n = `${name} ${i}`; return n; }
