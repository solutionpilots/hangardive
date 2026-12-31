// Which website gets what the agent enters, for the question before text goes to one the person has not allowed.
// Only what the app can see counts: where a field is, where its form sends, and the address that is opened. Where scripts or redirects send it nobody can tell from outside.
import type { Action, Facts } from "./guest.ts";
import { readSite } from "./logins.ts";

export const MOST_RECEIVERS = 200;
/** A website as the person types it: https, a name and perhaps a port. Each subdomain is one of its own. */
export function readReceiver(x: unknown): string {
  const typed = typeof x === "string" ? x.trim().slice(0, 300) : ""; let site = "";
  try { site = readSite(typed); } catch { /* said below */ }
  if (!site.startsWith("https://") || /[*]/.test(site)) throw new Error(`“${typed}” cannot be used. Enter websites such as example.com, each subdomain by itself. Only https:// works.`);
  return site;
}
export const readReceivers = (x: unknown): string[] => {
  const all = [...new Set((Array.isArray(x) ? x : []).filter((s) => String(s).trim()).map(readReceiver))];
  if (all.length > MOST_RECEIVERS) throw new Error(`There can be at most ${MOST_RECEIVERS} websites.`);
  return all;
};
/** Whether it can be allowed for longer than one step: without https, or without a name, nobody knows who it is the next time. */
export const lasting = (site: string) => { try { return readReceiver(site) === site; } catch { return false; } };

/** The website of an address, or the address itself if it leads to none, such as "mailto:". That one is never known. */
const site = (address: string) => { try { const u = new URL(address); if (/^https?:$/.test(u.protocol)) return u.origin; } catch { /* no address */ } return address || "an unknown address"; };
/** Who gets text by this step. Empty: nobody. */
export function receivers(f: Facts, act: Action): string[] {
  if (act.do === "open") return [site(f.href)];
  // An entry of a list can have a value without showing a name.
  // A file has its own question, with the website.
  if (act.do === "attach" || act.do === "login" || act.do === "type" && !act.text || act.do === "choose" && !act.text && !f.choice) return [];
  const enters = act.do === "type" || act.do === "choose", to = enters ? f.goes : f.goes ?? f.submits_to;
  if (!enters) {
    if (!to) return [];
    // A form in which nothing was entered sends no text of the job, unless it carries something on to another website. An answer that is missing counts as text.
    const carries = site(to) !== site(f.page) && f.form.some(([, v]) => v && v !== "false");
    if (f.texts && !f.texts.length && !carries) return [];
  }
  return [...new Set([f.page, ...(to === undefined ? [""] : to && !/^javascript:/i.test(to) ? [to] : [])].map(site))];
}

/** The addresses in a text of the person, each exactly as it stands there, also without https:// in front. A sentence may go on right behind one. */
export function written(texts: string[]): Set<string> {
  const out = new Set<string>();
  const add = (t: string) => { try { const u = new URL(/^https?:\/\//i.test(t) ? t : /^[\p{L}\d-]+(\.[\p{L}\d-]+)+(?![^:/?#])/u.test(t) ? `https://${t}` : ""); if (!u.username && !u.password) out.add(u.href); } catch { /* another word */ } };
  for (const word of texts.join("\n").split(/[\s<>"“”„«»]+/u))
    for (let t = word.replace(/^[('‘‚[{]+/u, ""), was = ""; t && t !== was; ) { add(t); was = t; t = t.replace(/[.,;:!?)\]}'’…]$/u, ""); }
  return out;
}
