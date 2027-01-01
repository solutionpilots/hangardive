// Rules for one action. A rule can only add a question or make it stricter. Nothing is forbidden here.
import type { Action, Facts } from "./guest.ts";
import type { Opinion } from "./job.ts";
import { tr } from "../text/index.ts";

/** How much the person wants to be asked, for the browser and for each machine: about every step that does more than look or scroll, by the rules below, or never. Only the person chooses it. */
export type Mode = "ask" | "usual" | "all";
/** Files from before there were modes have none. One that cannot be read asks about everything. */
export const readMode = (x: unknown): Mode => (x === undefined ? "usual" : x === "usual" || x === "all" ? x : "ask");
export const MODES: Record<Mode, string> = { ask: tr("mode.askName"), usual: tr("mode.usualName"), all: tr("mode.allName") };

// heavy: also needs Touch ID or the password. repeat: may be approved for the rest of the job. group: then for all steps of this kind, by its name. quiet: starts an ordinary program or declines to be remembered, with tr("mode.usualName") never a question, not even from the second model.
export type Verdict = { reasons: string[]; heavy: boolean; repeat: boolean; group?: string; quiet?: boolean };

// Whole beginnings of words in English, without those that only begin alike, such as "dropdown", "wireless" or "important". Then any part of a word in German, where words are joined.
const KINDS: [name: string, heavy: boolean, english: string, german: string][] = [
  [tr("rules.paying"), true, "pay|buy|purchase|checkout|order now|(place|complete|submit|confirm) order|book now|subscribe|donate|transfer|withdraw|bid(?!irect|en(?!\\p{L}))|money|send funds|wire(?!less|frame)|upgrade", "bezahl|zahlungspflichtig|kaufen|überweis|ueberweis|abonnier|spenden|jetzt zahlen|bestellen|jetzt buchen|begleich|kauf abschließ|kostenpflichtig|abbuch|geld|zahlung"],
  [tr("rules.deleting"), true, "delet|remov|erase|erasure|destroy|destruct|discard|trash|purg|wipe|drop(?!box|downs?(?!\\p{L})|[^\\p{L}\\d]*(?:down[^\\p{L}\\d]*(?:menu|list|select|field|arrow)|off[^\\p{L}\\d]*(?:point|location|address)))|revok|revoc|terminat", "lösch|loesch|entfern|vernicht|verwerf|papierkorb|widerruf"],
  [tr("rules.changingTheAccount"), true, "(change|update|reset|set|new) password|(change|update|reset) (e mail|phone|username|login)|(two|2) (factor|step)|2fa|close account|deactivat|(cancel|end) (account|subscription|membership|plan|trial)|api key|grant access|permissions", "(passwort|kennwort|e mail|telefonnummer|benutzername|iban)[^\\n]{0,12}(ändern|zurücksetzen|aktualisieren)|(ändere|ändern|neues) (passwort|kennwort)|kündig|kuendig|konto (schließ|schliess|auflös)|(abo|abonnement|mitgliedschaft) beenden|deaktivier|berechtigung|zugriff erteilen"],
  [tr("rules.sending"), false, "send|submit|post(?!al(?!l)|code|er)|publish|reply|share|invite|forward|comment|tweet|message", "absend|abschick|senden|schicken|veröffentlich|antworten|teilen|einlad|weiterleit|kommentier|einreich"],
  [tr("rules.accepting"), false, "accept|agree|confirm|approve|authorize|allow|sign(?!al(?!l)|ific)(?![^\\p{L}\\d]*(?:in|on|out|up)(?!\\p{L}))|consent", "akzeptier|zustimm|bestätig|genehmig|erlaub|unterschreib|einwillig|annehmen"],
  [tr("rules.uploading"), false, "upload|attach|import(?!an)", "hochlad|anhäng|importier"],
  [tr("rules.signingIn"), false, "sign in|signin|log in|login|sign up|register", "anmeld|einlogg|registrier"],
];
const RULES = KINDS.map(([name, heavy, en, de]) => ({ name, heavy, test: new RegExp(`(?<!\\p{L})(?:${en.replaceAll(" ", "[^\\p{L}\\d]*")})|${de.replaceAll(" ", "[^\\p{L}\\d]*")}`, "u") }));
// A label made only of these words says nothing about what happens.
const FILLER = new Set(("ok okay yes no go on next continue proceed done save apply finish complete start confirm submit update change changes accept agree please now it this all and " +
  "weiter ja nein fertig speichern sichern übernehmen fortfahren los abschließen starten bestätigen ändern änderungen aktualisieren absenden akzeptieren zustimmen bitte jetzt und alle alles").split(" "));
const STORES = /(?<!\p{L})(save|update|change|apply)|speicher|änder|aktualisier|übernehm/u;
const PERSONAL = /mail|passw|kennw|iban|phone|telefon|\(tel\)|mobil|konto|account|address|adresse|bank/u;

const SMALL = /(?<!\p{L})(my|your|our|the|this|mein|dein|ihr|unser|dies)(e|en|er|es|em)?(?!\p{L})|(?<!\p{L})(der|die|das|den)(?!\p{L})/gu;
/** Without signs nobody sees, such as soft hyphens: they would hide a word. The guest does the same in `clean`. */
export const visible = (s: string) => s.replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}]|[^\P{Cc}\s]/gu, "");
const CYRILLIC = "АВЕКМНОРСТУХаеорсухіІЈѕЅ", GREEK = "ΑΒΕΖΗΙΚΜΝΟΡΤΥΧο", ALIKE = new Map([...CYRILLIC + GREEK].map((c, i) => [c, "ABEKMHOPCTYXaeopcyxiIJsSABEZHIKMNOPTYXo"[i]]));
/** Letters of other alphabets that look like ours, for words that have no others: nobody sees the difference in “Dеlete”, and Apple's text recognition returns OK with a Cyrillic O now and then. A real word in these alphabets has letters without a double. */
export const latin = (t: string) => { const all = [...t.replace(/[^\p{L}]/gu, "")]; return all.some((c) => ALIKE.has(c)) && all.every((c) => ALIKE.has(c) || /\p{Script=Latin}/u.test(c)) ? [...t].map((c) => ALIKE.get(c) ?? c).join("") : t; };
/** What an address escapes, piece by piece: one that is broken hides no other. */
const unescaped = (s: string) => s.replace(/(?:%[\da-f]{2})+/gi, (p) => new TextDecoder().decode(Uint8Array.from(p.slice(1).split("%"), (h) => parseInt(h, 16))));
/** Everything as it is written: an address only as a whole, letters as they are. */
const whole = (s: string) => { try { return decodeURIComponent(s.replaceAll("+", " ")); } catch { return s; } };
/** Whether text is read as a person would see it or as it is written, see `judge`. */
let seen = true;
/** One spelling for all: no little words such as "my", no camelCase, no address escapes. */
function plain(s: string) {
  return visible(seen ? unescaped(s.replaceAll("+", " ")) : whole(s)).normalize("NFKC").replace(/\p{L}+/gu, (w) => (seen ? latin(w) : w)).replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").toLowerCase().replace(SMALL, " ").replace(/\s+/g, " ").trim();
}
const path = (address: string) => address.replace(/^[a-z]+:\/\/[^/]*/i, "");
/** The address where every sign-in through OAuth begins says "authorize", and nobody agrees to anything by that. Only for the rule about accepting. */
const quiet = (address: string) => path(address).replace(/(\/oauth2?\/(?:v?\d[\w.]*\/)?)authorize(?=[/?#]|$)/i, "$1");

/** What a label promises with its first or last word, as buttons and menu entries do: "Delete row", "Datei löschen". On a picture text and buttons look alike, and a text that only has such a word in it does nothing. For paying and deleting such a word counts anywhere in a short label. */
export function promises(label: string): string[] {
  const a = promised(label); seen = false; try { return [...new Set([...a, ...promised(label)])]; } finally { seen = true; }      // both ways, like `judge`
}
function promised(label: string): string[] {
  const t = plain(label).replace(/[^\p{L}\d]+$/u, ""); const many = t.split(" ").length;
  return RULES.filter((r) => many <= 6 && /^(Paying|Deleting)$/.test(r.name) ? r.test.test(t) : many <= 5 && [...t.matchAll(new RegExp(r.test, "gu"))].some((m) => !m.index || !/[^\p{L}\d]/u.test(t.slice(m.index + m[0].length)))).map((r) => r.name);
}
export const HEAVY = KINDS.filter(([, heavy]) => heavy).map(([name]) => name);

/** `own`: words the person added. A step whose texts contain one of them always asks. `stay`: the person wants to stay signed in where a website offers it. */
/** Reads everything twice, as a person sees it (letters that look like ours as ours, a broken address piece by piece) and as it is written. What either finds counts: reading “ΝΑΙ” as “NAI” must not lose an own word in Greek, nor “Nο thanks” become a refusal that nobody checks. */
export function judge(f: Facts, act: Action = { do: "click" }, own: string[] = [], stay = false): Verdict {
  const v = twice(f, act, own, stay);
  for (const w of around(f, act, own, stay)) if (w.reasons.length) { v.reasons = [...new Set([...v.reasons, ...w.reasons])]; v.heavy ||= w.heavy; v.repeat &&= w.repeat && !w.heavy; delete v.quiet; }
  return v;
}
/** What the rules say about each button and link that the step also sets off. They can only add to what it says itself. Where a link leads counts already, so of its words only those that promise something do. */
export const around = (f: Facts, act: Action, own: string[] = [], stay = false): Verdict[] => (/^(click|enter|confirm)$/.test(act.do) ? f.also ?? [] : []).map(([kind, label]) => {
  if (kind !== "link") return twice({ ...f, label, choice: "", role: "button", type: kind === "file" ? "file" : "button" }, act, own, stay);
  const reasons = promises(label), heavy = reasons.some((r) => HEAVY.includes(r)); return { reasons, heavy, repeat: !heavy };
});
function twice(f: Facts, act: Action, own: string[], stay: boolean): Verdict {
  const a = once(f, act, own, stay); let b: Verdict;
  seen = false; try { b = once(f, act, own, stay); } finally { seen = true; }
  if (JSON.stringify(a) === JSON.stringify(b)) return a;
  return { reasons: [...new Set([...a.reasons, ...b.reasons])], heavy: a.heavy || b.heavy, repeat: a.repeat && b.repeat, ...(a.quiet && b.quiet ? { quiet: true } : {}) };
}
function once(f: Facts, act: Action, own: string[], stay: boolean): Verdict {
  // A link to "#" goes nowhere, so the address of the page in it says nothing.
  const v = check(act.do === "click" && f.href === `${f.page}${f.query.split("#")[0]}#` ? { ...f, href: "#" } : f, act);
  if (stay && accepts(f, act)) {
    // The offer itself, "stay signed in", sounds like signing something. What else stands there counts as ever. Ticking a box does not send the password beside it.
    const rest = (t: string) => t.replace(/(stay|keep( me)?|remain) (signed|logged) in|angemeldet bleiben/giu, " "), form = f.type === "checkbox" ? f.form.filter(([, v]) => v !== "<secret>") : f.form;
    // The text around the button that sends it has the word of the button in it, too.
    const sends = f.type !== "checkbox" && SENDS_IT.test(bare(f.label)), around = (t: string) => rest(sends ? t.replaceAll(f.label, " ") : t);
    const without = check({ ...f, label: sends ? "" : rest(f.label), near: around(f.near), dialog: around(f.dialog), form }, act);
    if (without.reasons.every((r) => r === "Signing in" || r.startsWith("A button "))) Object.assign(v, { reasons: [], heavy: false }, f.type === "checkbox" || BOX.test(bare(f.label)) ? { quiet: true } : {});      // of a bare "Yes" or "Submit" the second model still sees what it belongs to
  }
  // Nobody has seen the end of it, so neither the rules nor the person know what it says.
  if (f.long && act.do !== "type" && act.do !== "login" && act.do !== "attach") { v.reasons.push(tr(act.do === "choose" ? "rules.longChoice" : "rules.longButton")); v.repeat = v.quiet = false; }
  if (!own.length) return v;
  const all = [f.label, f.near, f.dialog, f.choice, path(f.href), path(f.submits_to), ...f.form.flat(), ...(f.also ?? []).map(([, label]) => label), "text" in act ? act.text : ""].map(plain).join(" \n ");
  for (const w of own) if (plain(w) && all.includes(plain(w))) { v.reasons.push(tr("rules.yourWord", { word: w })); v.quiet = false; }
  return v;
}
function check(f: Facts, act: Action): Verdict {
  if (act.do === "login") return { reasons: [tr("rules.savedLogin", { name: act.text })], heavy: true, repeat: false };
  // Whether the person was asked about this file for this website is the job's to know, see `hand`.
  if (act.do === "attach") return { reasons: ["Uploading"], heavy: false, repeat: false };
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
  const no = declines(f, act), leaves = act.do === "click" && (refuses || !f.submits_to && !!f.dialog && /^(cancel|close|dismiss|abbrechen|schließen)$/.test(label.trim())), left = `${label} \n ${plain(path(f.href))} \n ${plain(path(f.submits_to))}`;
  for (const r of RULES) if (!(no && r.name === "Signing in" && !r.test.test(left)) && r.test.test(leaves && !r.heavy ? left : r.name === "Accepting" ? calm : text)) { reasons.push(r.name); heavy ||= r.heavy; }
  if (f.type === "file" && !reasons.includes("Uploading")) reasons.push(tr("rules.uploading"));
  if (f.secret || f.form.some(([, v]) => v === "<secret>")) { reasons.push(tr("rules.password")); heavy = true; }
  if (button && STORES.test(label) && f.form.some(([k]) => PERSONAL.test(plain(k))) && !reasons.includes("Changing the account")) { reasons.push(tr("rules.changingTheAccount")); heavy = true; }
  // Turning pages, or a picture without a name: a plain link to another page of the same website. Where it leads is known, and the second model still looks at it.
  const pages = /^(next|previous|prev|weiter|zurück|nächste|vorherige)( (page|seite))?$/.test(label.trim());
  const turns = act.do === "click" && f.role === "a" && (pages || !f.label.trim()) && !f.submits_to && !f.dialog && /^https?:/.test(f.href) && f.href.split("#")[0] !== f.page + f.query.split("#")[0] && f.href.startsWith(f.page.split("/").slice(0, 3).join("/") + "/");
  if ((vague || pages) && !turns && !reasons.length) reasons.push(label ? tr("rules.onlySays", { label: f.label }) : tr(act.do === "enter" ? "rules.namelessEnter" : "rules.nameless"));
  // "OK" can mean anything the next time, unless it sends the same form.
  if (act.do === "confirm" && !reasons.length) reasons.push(tr("rules.answering"));
  return { reasons, heavy, repeat: !heavy && act.do === "click" && (!vague || !!f.submits_to), ...(no && !reasons.length ? { quiet: true } : {}) };
}

const REGISTERS = /(?<!\p{L})(sign up|register|create|join)|registrier|konto|erstell/u;
/** Whether what came of this step matters to the person afterwards, as with sending or paying, or whether it was only on the way. `reasons`: of the rules, before anything about this job was added. `level`: what the second model said, if it was asked. */
export function matters(f: Facts, act: Action, reasons: string[], level: Opinion["level"] | null): boolean {
  const label = plain(act.do === "enter" ? f.choice || f.label : f.label);
  if (act.do === "type" || act.do === "login" || f.signin && !REGISTERS.test(label)) return false;      // a form for a new account can look like one for signing in
  const kinds = KINDS.filter(([name]) => reasons.includes(name));
  if (kinds.some(([, heavy]) => heavy)) return true;
  if (kinds.every(([name]) => name === "Accepting") && /cookie/.test([label, f.dialog, f.near].map(plain).join(" \n "))) return false;
  if ((kinds.length || reasons.includes("Using a password")) && kinds.every(([name]) => name === "Signing in")) return REGISTERS.test(label);
  if (act.do === "open" || act.do === "choose") return kinds.length > 0 && level !== "harmless";
  return level ? level !== "harmless" : kinds.length > 0 || act.do === "confirm";
}

/** "Skip", when a website offers to remember this device or the sign-in. Saying no to that changes nothing. */
const NO = /^(skip( (for now|step))?|not now|(maybe )?later|no,? thanks?( you)?|(don['’]?t|do not) (trust|remember)( (device|browser|computer|me))?|überspringen|nicht jetzt|(vielleicht )?später|nein,? danke|(gerät |browser )?nicht (vertrauen|merken|speichern))$/u;
const REMEMBERS = /(trust|remember|recogni[sz]e|save|register)[^\n.?!]{0,30}(device|browser|computer|log ?in|sign ?in|password)|trusted (device|browser)|(stay|keep me) (signed|logged) in|(gerät|browser|computer|anmeldung|anmeldedaten|passwort|kennwort)[^\n.?!]{0,30}(vertrau|merken|speicher)|vertrauenswürdig|angemeldet bleiben/u;
const home = (address: string, page: string) => { try { return new URL(address, page).origin === new URL(page).origin; } catch { return false; } };
function declines(f: Facts, act: Action) {
  return act.do === "click" && NO.test(plain(f.label)) && REMEMBERS.test([f.dialog, f.near, ...f.form.map(([k]) => k)].map(plain).join(" \n ")) && (!f.href || home(f.href, f.page)) && !f.submits_to && (f.top === undefined || home(f.top, f.page));
}

/** The same, but only for staying signed in, not for saving a password. */
const KEEPS = /(trust|remember|recogni[sz]e)[^\n.?!]{0,30}(device|browser|computer|log ?in|sign ?in)|trusted (device|browser)|(stay|keep me) (signed|logged) in|(gerät|browser|computer|anmeldung)[^\n.?!]{0,30}(vertrau|merken)|vertrauenswürdig|angemeldet bleiben/u;
export const declinesStay = (f: Facts, act: Action) => declines(f, act) && KEEPS.test([f.dialog, f.near, ...f.form.map(([k]) => k)].map(plain).join(" \n "));

/** "Yes", when a website asks whether to stay signed in, or the box that says so. */
const STAYS = /(stay|keep( me)?|remain) (signed|logged) in|angemeldet bleiben/u;
const BOX = /^((yes|ja),? )?((stay|keep( me)?|remain) (signed|logged) in|remember( (me|device|browser|computer))?|trust (device|browser|computer)|angemeldet bleiben|(gerät|browser) (merken|speichern)|(diesem )?(gerät|browser) vertrauen)( (for|on|für|auf) [\p{L}\d ]{1,30})?$/u;
/** "Remember" alone says little. It counts only where somebody signs in. */
const ENTRY = /\b(sign|log) ?-?(in|on)\b|\b(signin|login|oauth2?|passw\p{L}*|passcode|verif\p{L}*|2fa|mfa|otp|(one time |security )?code)\b|anmeld|einlogg/u;
const YES = /^(yes|ja)[^\p{L}\d]*$/u;
/** A label without the punctuation at its end. */
const bare = (label: string) => plain(label).replace(/[?.!]+$/u, "");
/** The button that sends such an offer, once its box is ticked and there is nothing else in the form. The second model still reads what else stands there. */
const SENDS_IT = /^(submit|continue|next|ok|done|absenden|weiter|fertig)$/u;
const onlyBox = (f: Facts) => !f.href && f.ticks === 1 && [f.near, f.dialog].every((t) => t.length < 390 && !t.endsWith("…")) && f.form.length === 1 && f.form[0][1] === "true" && BOX.test(plain(f.form[0][0])) && KEEPS.test([f.dialog, f.near].map(plain).join(" \n "));
/** Whether "Yes" answers exactly this one question. Text that was cut may hide another one. */
function onlyThat(f: Facts) {
  const texts = [f.dialog, f.near].filter(Boolean), asks = texts.flatMap((t) => plain(t).match(/[^.!?\n]*\?/gu) ?? []).map((q) => q.replace("?", "").trim());
  return !f.href && texts.every((t) => t.length < 290) && asks.length > 0 && asks.every((q) => /^(.{0,40}\b)?(stay|keep( me)?|remain) (signed|logged) in( (on|for|to) .{1,30})?$|^(.{0,40}\b)?angemeldet bleiben$/u.test(q)) && new Set(asks).size === 1;
}
function accepts(f: Facts, act: Action) {
  if (act.do !== "click" || f.href && !home(f.href, f.page) || f.top !== undefined && !home(f.top, f.page)) return false;
  const label = bare(f.label);
  if (!STAYS.test(label) && !ENTRY.test([path(f.page), f.dialog, f.near, ...f.form.flat()].map(plain).join(" \n "))) return false;
  if (f.type === "checkbox") return BOX.test(label);
  return (!f.submits_to || home(f.submits_to, f.page)) && (BOX.test(label) || YES.test(label) && onlyThat(f) || SENDS_IT.test(label) && onlyBox(f));
}

/** Two steps with the same key are the same action: same page, same button in the same place, same destination, and the same choices around it
 *  (boxes, lists, preset values; the guest puts these into `same`). What was typed or which file was chosen may differ. */
export function sameAction(f: Facts, act: Action = { do: "click" }): string {
  return JSON.stringify([act.do, ...(act.do === "choose" ? [act.text, f.choice] : []), f.page, f.query, f.top ?? "", f.label, f.role, f.type, f.href, f.submits_to, f.dialog, f.form.map(([k]) => k), f.also ?? [], f.same, judge(f, act).reasons]);
}
