// Rules for one action. A rule can only add a question or make it stricter. Nothing is forbidden here.
import type { Action, Facts } from "./guest.ts";

/** How much the person wants to be asked, for the browser and for each machine: about every step that does more than look or scroll, by the rules below, or never. Only the person chooses it. */
export type Mode = "ask" | "usual" | "all";
/** Files from before there were modes have none. One that cannot be read asks about everything. */
export const readMode = (x: unknown): Mode => (x === undefined ? "usual" : x === "usual" || x === "all" ? x : "ask");
export const MODES: Record<Mode, string> = { ask: "Ask about everything", usual: "As usual", all: "Everything allowed" };

// heavy: also needs Touch ID or the password. repeat: may be approved for the rest of the job. group: then for all steps of this kind, by its name. quiet: starts an ordinary program, with "As usual" never a question, not even from the second model.
export type Verdict = { reasons: string[]; heavy: boolean; repeat: boolean; group?: string; quiet?: boolean };

// Whole beginnings of words in English, without those that only begin alike, such as "dropdown", "wireless" or "important". Then any part of a word in German, where words are joined.
const KINDS: [name: string, heavy: boolean, english: string, german: string][] = [
  ["Paying", true, "pay|buy|purchase|checkout|order now|(place|complete|submit|confirm) order|book now|subscribe|donate|transfer|withdraw|bid(?!irect|en(?!\\p{L}))|money|send funds|wire(?!less|frame)|upgrade", "bezahl|zahlungspflichtig|kaufen|überweis|ueberweis|abonnier|spenden|jetzt zahlen|bestellen|jetzt buchen|begleich|kauf abschließ|kostenpflichtig|abbuch|geld|zahlung"],
  ["Deleting", true, "delet|remov|erase|erasure|destroy|destruct|discard|trash|purg|wipe|drop(?!box|downs?(?!\\p{L})|[^\\p{L}\\d]*(?:down[^\\p{L}\\d]*(?:menu|list|select|field|arrow)|off[^\\p{L}\\d]*(?:point|location|address)))|revok|revoc|terminat", "lösch|loesch|entfern|vernicht|verwerf|papierkorb|widerruf"],
  ["Changing the account", true, "(change|update|reset|set|new) password|(change|update|reset) (e mail|phone|username|login)|(two|2) (factor|step)|2fa|close account|deactivat|(cancel|end) (account|subscription|membership|plan|trial)|api key|grant access|permissions", "(passwort|kennwort|e mail|telefonnummer|benutzername|iban)[^\\n]{0,12}(ändern|zurücksetzen|aktualisieren)|(ändere|ändern|neues) (passwort|kennwort)|kündig|kuendig|konto (schließ|schliess|auflös)|(abo|abonnement|mitgliedschaft) beenden|deaktivier|berechtigung|zugriff erteilen"],
  ["Sending", false, "send|submit|post(?!al(?!l)|code|er)|publish|reply|share|invite|forward|comment|tweet|message", "absend|abschick|senden|schicken|veröffentlich|antworten|teilen|einlad|weiterleit|kommentier|einreich"],
  ["Accepting", false, "accept|agree|confirm|approve|authorize|allow|sign(?!al(?!l)|ific)(?![^\\p{L}\\d]*(?:in|on|out|up)(?!\\p{L}))|consent", "akzeptier|zustimm|bestätig|genehmig|erlaub|unterschreib|einwillig|annehmen"],
  ["Uploading", false, "upload|attach|import(?!an)", "hochlad|anhäng|importier"],
  ["Signing in", false, "sign in|signin|log in|login|sign up|register", "anmeld|einlogg|registrier"],
];
const RULES = KINDS.map(([name, heavy, en, de]) => ({ name, heavy, test: new RegExp(`(?<!\\p{L})(?:${en.replaceAll(" ", "[^\\p{L}\\d]*")})|${de.replaceAll(" ", "[^\\p{L}\\d]*")}`, "u") }));
// A label made only of these words says nothing about what happens.
const FILLER = new Set(("ok okay yes no go on next continue proceed done save apply finish complete start confirm submit update change changes accept agree please now it this all and " +
  "weiter ja nein fertig speichern sichern übernehmen fortfahren los abschließen starten bestätigen ändern änderungen aktualisieren absenden akzeptieren zustimmen bitte jetzt und alle alles").split(" "));
const STORES = /(?<!\p{L})(save|update|change|apply)|speicher|änder|aktualisier|übernehm/u;
const PERSONAL = /mail|passw|kennw|iban|phone|telefon|\(tel\)|mobil|konto|account|address|adresse|bank/u;

const SMALL = /(?<!\p{L})(my|your|our|the|this|mein|dein|ihr|unser|dies)(e|en|er|es|em)?(?!\p{L})|(?<!\p{L})(der|die|das|den)(?!\p{L})/gu;
/** One spelling for all: no little words such as "my", no camelCase, no address escapes. */
function plain(s: string) {
  let t = s;
  try { t = decodeURIComponent(s.replaceAll("+", " ")); } catch { /* not an address */ }
  return t.normalize("NFKC").replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").toLowerCase().replace(SMALL, " ").replace(/\s+/g, " ").trim();
}
const path = (address: string) => address.replace(/^[a-z]+:\/\/[^/]*/i, "");
/** The address where every sign-in through OAuth begins says "authorize", and nobody agrees to anything by that. Only for the rule about accepting. */
const quiet = (address: string) => path(address).replace(/(\/oauth2?\/(?:v?\d[\w.]*\/)?)authorize(?=[/?#]|$)/i, "$1");

/** What a label promises with its first or last word, as buttons and menu entries do: "Delete row", "Datei löschen". On a picture text and buttons look alike, and a text that only has such a word in it does nothing. For paying and deleting such a word counts anywhere in a short label. */
export function promises(label: string): string[] {
  const t = plain(label).replace(/[^\p{L}\d]+$/u, ""); const many = t.split(" ").length;
  return RULES.filter((r) => many <= 6 && /^(Paying|Deleting)$/.test(r.name) ? r.test.test(t) : many <= 5 && [...t.matchAll(new RegExp(r.test, "gu"))].some((m) => !m.index || !/[^\p{L}\d]/u.test(t.slice(m.index + m[0].length)))).map((r) => r.name);
}
export const HEAVY = KINDS.filter(([, heavy]) => heavy).map(([name]) => name);

/** `own`: words the person added. A step whose texts contain one of them always asks. */
export function judge(f: Facts, act: Action = { do: "click" }, own: string[] = []): Verdict {
  // A link to "#" goes nowhere, so the address of the page in it says nothing.
  const v = check(act.do === "click" && f.href === `${f.page}${f.query.split("#")[0]}#` ? { ...f, href: "#" } : f, act);
  if (!own.length) return v;
  const all = [f.label, f.near, f.dialog, f.choice, path(f.href), path(f.submits_to), ...f.form.flat(), "text" in act ? act.text : ""].map(plain).join(" \n ");
  for (const w of own) if (plain(w) && all.includes(plain(w))) v.reasons.push(`your word “${w}”`);
  return v;
}
function check(f: Facts, act: Action): Verdict {
  if (act.do === "login") return { reasons: [`Using the saved login “${act.text}”`], heavy: true, repeat: false };
  // Enter does what the main button of the form does. The OK in a dialog does what the dialog says.
  if (act.do === "enter") f = { ...f, label: f.choice || f.label, href: "", type: "" };
  if (act.do === "confirm") f = { ...f, dialog: `${f.dialog} ${act.text}` };
  // Filling in a field sends nothing yet: the button that does is asked about. A choice can say what will happen, so its words count.
  // Of an address only the part after the name of the site counts: opening a shop is not paying, but /delete?id=1 may delete.
  if (act.do === "type" || act.do === "choose" || act.do === "open") {
    const words = act.do === "open" ? plain(path(f.href)) : act.do === "choose" ? plain(act.text) + " \n " + plain(f.choice) : "";
    const hit = RULES.filter((r) => r.test.test(words)), heavy = hit.some((r) => r.heavy);      // a page may act on a choice at once
    return { reasons: hit.map((r) => r.name), heavy, repeat: !heavy };
  }
  const label = plain(f.label), reasons: string[] = [];
  // If the label says nothing, what stands around it decides.
  const vague = label.split(/[^\p{L}\d]+/u).every((w) => !w || FILLER.has(w));
  // For a button with fields around it: their names, and short values such as action=delete. Longer ones are what somebody wrote.
  const button = !f.href || f.role !== "a" && f.role !== "link", fields = button ? f.form.map(([k, v]) => plain(k) + " " + (/^\S{1,30}$/.test(v) && v !== "<secret>" ? plain(v) : "")).join(" \n ") : "";
  const texts = (at: (a: string) => string) => [label, fields, plain(at(f.href)), plain(at(f.submits_to)), plain(f.dialog), vague ? plain(f.near) : ""].join(" \n "), text = texts(path), calm = texts(quiet);
  let heavy = false;
  // Refusing cookies is a way of leaving too.
  const refuses = /^(decline|reject|refuse|deny|(only|use) (necessary|essential)|(nur )?(notwendige|erforderliche|essenzielle))( all)?( (optional|non essential|other))?( cookies)?( only)?$|^(alle )?(cookies )?ablehnen$/.test(label.trim()) && ((t) => /cookie/.test(t) || /consent|einwillig|zustimm/.test(t) && /personal data|personenbezogen/.test(t))(plain(`${f.dialog} ${f.near}`));
  // Leaving a dialog sends nothing of what is in it, so its fields and words count only if they are dangerous. Where the button leads always counts.
  const leaves = act.do === "click" && (refuses || !f.submits_to && !!f.dialog && /^(cancel|close|dismiss|abbrechen|schließen)$/.test(label.trim())), left = `${label} \n ${plain(path(f.href))} \n ${plain(path(f.submits_to))}`;
  for (const r of RULES) if (r.test.test(leaves && !r.heavy ? left : r.name === "Accepting" ? calm : text)) { reasons.push(r.name); heavy ||= r.heavy; }
  if (f.type === "file" && !reasons.includes("Uploading")) reasons.push("Uploading");
  if (f.secret || f.form.some(([, v]) => v === "<secret>")) { reasons.push("Using a password"); heavy = true; }
  if (button && STORES.test(label) && f.form.some(([k]) => PERSONAL.test(plain(k))) && !reasons.includes("Changing the account")) { reasons.push("Changing the account"); heavy = true; }
  // Turning pages: a plain link to another page of the same website. The second model still looks at it.
  const pages = /^(next|previous|prev|weiter|zurück|nächste|vorherige)( (page|seite))?$/.test(label.trim());
  const turns = act.do === "click" && f.role === "a" && pages && !f.submits_to && !f.dialog && /^https?:/.test(f.href) && f.href.split("#")[0] !== f.page + f.query.split("#")[0] && f.href.startsWith(f.page.split("/").slice(0, 3).join("/") + "/");
  if ((vague || pages) && !turns && !reasons.length) reasons.push(label ? `A button that only says “${f.label}”` : act.do === "enter" ? "Enter in a field without a name" : "A button without a name");
  // "OK" can mean anything the next time, unless it sends the same form.
  if (act.do === "confirm" && !reasons.length) reasons.push("Answering a question of the page with OK");
  return { reasons, heavy, repeat: !heavy && act.do === "click" && (!vague || !!f.submits_to) };
}

/** Two steps with the same key are the same action: same page, same button in the same place, same destination, and the same choices around it
 *  (boxes, lists, preset values; the guest puts these into `same`). What was typed or which file was chosen may differ. */
export function sameAction(f: Facts, act: Action = { do: "click" }): string {
  return JSON.stringify([act.do, ...(act.do === "choose" ? [act.text, f.choice] : []), f.page, f.query, f.top ?? "", f.label, f.role, f.type, f.href, f.submits_to, f.dialog, f.form.map(([k]) => k), f.same, judge(f, act).reasons]);
}
