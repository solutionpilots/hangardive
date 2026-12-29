// What stands in settings.json, read so that damage never makes a job freer than the person chose.
import { readLogin, type Login } from "../core/logins.ts";
import { DEFAULTS, readSettings, type Settings } from "../core/models.ts";
import { readReach, savedReach, type Reach } from "../core/reach.ts";
import { readMode, type Mode } from "../core/rules.ts";

export type Stored = { url: string; data: string };     // a key belongs to one address and is not sent to another
/** Everything besides models. `token`: a service account of 1Password, encrypted, if the person uses one. `clients`: programs that may hand over jobs, each with the models and the reach of the browser the person agreed to; `all`: also where everything is allowed.
 *  `mode`: how much jobs in the browser ask. `released`: logins the person has released for use without them; one from the Keychain with its parts, encrypted. `browser`: what the browser reaches, the public web unless they chose otherwise. */
export type More = { browser: Reach; logins: Login[]; words: string[]; clients: { name: string; agreed: string; reach?: Reach; all?: boolean }[]; token: string; mode: Mode; released: { id: string; data: string }[] };
export const readWords = (x: unknown) => [...new Set((Array.isArray(x) ? x : []).map((w) => String(w).normalize("NFKC").trim()).filter((w) => w && w.length <= 60))].slice(0, 100);
export const FRESH: More = { browser: savedReach({ more: {} }), logins: [], words: [], clients: [], token: "", mode: "usual", released: [] };

/** A file that was cut off, up to its last whole value. */
function mend(text: string): any {
  const open: string[] = []; let quoted = false, best = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === "\\") i++; else if (c === '"') quoted = false; continue; }
    if (c === '"') quoted = true; else if (c === "{" || c === "[") open.push(c === "{" ? "}" : "]");
    else if (c === "}" || c === "]") { open.pop(); best = text.slice(0, i + 1) + [...open].reverse().join(""); }
    else if (c === ",") best = text.slice(0, i) + [...open].reverse().join("");
  }
  try { return JSON.parse(best); } catch { return null; }
}
/** Everything that can be read. `lost`: what could not, in words for the person. Then jobs in the browser ask about every step, until the person chooses again. */
export function readSaved(text: string): { settings: Settings; keys: Record<string, Stored>; more: More; lost: string[] } {
  let x: any, cut = false; const lost = new Set<string>();
  try { x = JSON.parse(text); } catch { x = mend(text); cut = true; }
  const m = x?.more && typeof x.more === "object" && !Array.isArray(x.more) ? x.more : {}; cut ||= m !== x?.more;
  /** One by one, so that a single bad entry takes no other with it. */
  const each = <T>(list: unknown, what: string, read: (e: any) => T): T[] => {
    if (list === undefined ? cut : !Array.isArray(list)) lost.add(what);
    return (Array.isArray(list) ? list : []).flatMap((e) => { try { return [read(e)]; } catch { lost.add(what); return []; } });
  };
  const text1 = (...v: unknown[]) => { if (!v.every((t) => typeof t === "string")) throw new Error("not valid"); };
  let settings = DEFAULTS; try { settings = readSettings(x?.settings); } catch { lost.add("the providers and the chosen models"); }
  const keys = Object.fromEntries(each(x?.keys === undefined ? undefined : Object.entries(x.keys ?? {}), "saved API keys", ([id, k]) => { text1(k?.url, k?.data); return [id, k as Stored]; }));
  const more: More = {
    // Unreadable is narrow, see savedReach. In a file that was cut off a missing choice is an unreadable one.
    browser: cut && m.browser === undefined ? readReach(null) : savedReach(x),
    logins: each(m.logins, "saved logins", readLogin), words: readWords(each(m.words, "your own words that always ask", (w) => { text1(w); return w; })),
    clients: each(m.clients, "programs that may hand over jobs", (c) => { text1(c?.name, c?.agreed); return c; }), token: typeof m.token === "string" ? m.token : "", mode: readMode(m.mode),
    released: each(m.released, "which logins are released", (r) => { text1(r?.id, r?.data); return r; }),
  };
  if (m.token === undefined ? cut : typeof m.token !== "string") lost.add("the access to 1Password");
  if (cut && m.browser === undefined) lost.add("what the browser reaches");
  if (m.mode === undefined ? cut : m.mode !== more.mode) lost.add("how much jobs ask");
  if (cut) lost.add("whatever stood at the end of the file");
  if (lost.size) more.mode = "ask";
  return { settings, keys, more, lost: [...lost] };
}
