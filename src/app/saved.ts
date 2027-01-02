// What stands in settings.json, read so that damage never makes a job freer than the person chose.
import { readLogin, type Login } from "../core/logins.ts";
import { readFolders, type Folder } from "../core/folders.ts";
import { DEFAULTS, readProvider, readSettings, type Settings } from "../core/models.ts";
import { forBrowser, readReach, savedReach, type Reach } from "../core/reach.ts";
import { readMode, type Mode } from "../core/rules.ts";
import { CALLS } from "../core/work.ts";
import { fitModels, FOLDERS, readInstructions, readNewSites, readWorkspace, type Workspace } from "../core/workspaces.ts";
import { NO_VOICE, readVoice, type VoiceChoice } from "../core/voice.ts";
import { tr } from "../text/index.ts";

export type Stored = { url: string; data: string };     // a key belongs to one server and is not sent to another
/** Everything besides models. `token`: a service account of 1Password, encrypted, if the person uses one. `clients`: programs that may hand over jobs, each with the models, the reach of the browser and the folders the person agreed to; `all`: also where everything is allowed.
 *  `panel`: whether questions come up in a small window above other programs. `offer`: whether the start page may offer to connect Claude Code. `keep`: whether the page of an answer stays open while other jobs wait. `updates`: whether the app looks for new versions by itself. `mode`: how much jobs in the browser ask. `released`: logins the person has released for use without them; one from the Keychain with its parts, encrypted. `browser`: what the browser reaches, the public web unless they chose otherwise.
 *  `calls`: the limit of model calls of one job, the same in every workspace.
 *  `money`: the limit in USD of one job, null if there is none. `prices`: what the person entered for a model, see `priceKey`.
 *  All of these are the workspace "Default", together with `base`. `spaces`: the further ones. `opened`: like `released`, for the workspaces that use a login without asking. `voice`: where recordings become text. `links`: programs connected with the button, each known by a secret of its own, of which only the hash is kept; a client with an `id` is one of them. */
export type Base = Pick<Workspace, "instructions" | "stay" | "remember" | "hide" | "newSites" | "receivers" | "folders">;
export type Link = { id: string; program: string; hash: string };
export type More = { browser: Reach; logins: Login[]; words: string[]; clients: { name: string; id?: string; agreed: string; reach?: Reach; folders?: Folder[]; all?: boolean }[]; token: string; mode: Mode; released: { id: string; data: string }[]; updates: boolean; offer: boolean; panel: boolean; keep: boolean; base: Base; spaces: Workspace[]; links: Link[]; opened: { id: string; data: string }[]; calls: number; money: number | null; prices: Record<string, [number, number]>; voice: VoiceChoice; language: Language };
/** "auto": as on this Mac. */
export type Language = "auto" | "en" | "de";
export const readLanguage = (x: unknown): Language => (x === "en" || x === "de" ? x : "auto");
export const readWords = (x: unknown) => [...new Set((Array.isArray(x) ? x : []).map((w) => String(w).normalize("NFKC").trim()).filter((w) => w && w.length <= 60))].slice(0, 100);
/** A limit in USD as the person can set it, else null. */
export const readMoney = (x: unknown): number | null => (typeof x === "number" && x >= 0.01 && x <= 10000 ? x : null);
export const priceKey = (provider: string, model: string) => `${provider}\n${model}`;
/** USD per million tokens, in and out. */
export const readPrice = (x: unknown): [number, number] | null => (Array.isArray(x) && x.length === 2 && x.every((n) => typeof n === "number" && n >= 0 && n < 1e6) ? [x[0], x[1]] : null);
/** A limit of model calls as the person can set it, else null. */
export const readCalls = (x: unknown): number | null => (Number.isInteger(x) && (x as number) >= 1 && (x as number) <= 100000 ? (x as number) : null);
export const FRESH: More = { browser: savedReach({ more: {} }), logins: [], words: [], clients: [], token: "", mode: "usual", released: [], updates: true, offer: true, panel: true, keep: false, base: { instructions: "", stay: false, remember: false, hide: true, newSites: false, receivers: [], folders: [] }, spaces: [], links: [], opened: [], calls: CALLS, money: null, prices: {}, voice: NO_VOICE, language: "auto" };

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
  /** Files from before 0.3 have none of these, later ones have all. */
  const newer = [m.base, m.spaces, m.links, m.opened].some((v) => v !== undefined);
  const later = <T>(list: unknown, what: string, read: (e: any) => T) => (list === undefined ? [] : each(list, what, read));
  const base = (b: any): Base => { let instructions = ""; try { instructions = readInstructions(b?.instructions); } catch { lost.add(tr("saved.instructions")); } if (newer && typeof b?.stay !== "boolean") lost.add(tr("saved.signIns")); return { instructions, stay: b?.stay === true, remember: b?.remember === true, hide: b?.hide !== false, ...readNewSites(b, (what) => lost.add(what)), folders: readFolders(b?.folders, () => lost.add(FOLDERS)) }; };
  const text1 = (...v: unknown[]) => { if (!v.every((t) => typeof t === "string")) throw new Error("not valid"); };
  let settings = DEFAULTS; try { settings = readSettings(x?.settings); } catch {
    lost.add(tr("saved.providers")); const seen = new Set<string>();
    // One bad provider takes neither the others with it nor what was chosen from them.
    const good = (Array.isArray(x?.settings?.providers) ? x.settings.providers : []).flatMap((p: unknown) => { try { const r = readProvider(p); return seen.has(r.id) || seen.size > 29 ? [] : (seen.add(r.id), [r]); } catch { return []; } });
    if (good.length) settings = readSettings({ ...x.settings, providers: good });
  }
  const keys = Object.fromEntries(each(x?.keys === undefined ? undefined : Object.entries(x.keys ?? {}), tr("saved.apiKeys"), ([id, k]) => { text1(k?.url, k?.data); return [id, k as Stored]; }));
  const more: More = {
    // Unreadable is narrow. Every version has saved this choice, so a missing one is damage, too.
    browser: readReach(m.browser),
    logins: each(m.logins, tr("saved.logins"), readLogin), words: readWords(each(m.words, tr("saved.words"), (w) => { text1(w); return w; })),
    clients: each(m.clients, tr("saved.programs"), (c) => { text1(c?.name, c?.agreed); return c; }), token: typeof m.token === "string" ? m.token : "", mode: readMode(m.mode),
    released: each(m.released, tr("saved.released"), (r) => { text1(r?.id, r?.data); return r; }),
    base: base(m.base), spaces: later(m.spaces, tr("saved.spaces"), (w) => fitModels(readWorkspace(w, (what) => lost.add(what)), settings.providers)).filter((w, i, all) => { const first = all.findIndex((o) => o.id === w.id || o.name.toLowerCase() === w.name.toLowerCase()) === i; if (!first) lost.add(tr("saved.spaces")); return first; }),
    links: later(m.links, tr("saved.connected"), (l) => { text1(l?.id, l?.program, l?.hash); return { id: l.id, program: l.program, hash: l.hash }; }),
    opened: later(m.opened, tr("saved.released"), (r) => { text1(r?.id, r?.data); return { id: r.id, data: r.data }; }),
    calls: readCalls(m.calls) ?? CALLS, money: readMoney(m.money),
    prices: Object.fromEntries(each(m.prices === undefined ? undefined : Array.isArray(m.prices) ? null : Object.entries(m.prices ?? {}), tr("saved.prices"), ([k, v]) => { const at = readPrice(v); if (!at) throw new Error("not a price"); return [k as string, at] as const; })),
    updates: m.updates !== false, offer: m.offer !== false, panel: m.panel !== false, keep: m.keep === true, voice: readVoice(m.voice), language: readLanguage(m.language),
  };
  if (newer && m.spaces === undefined) lost.add(tr("saved.spaces"));
  if (m.calls !== undefined && readCalls(m.calls) === null) lost.add(tr("saved.calls"));
  if (m.money !== undefined && m.money !== null && readMoney(m.money) === null) lost.add(tr("saved.money"));
  if (m.token === undefined ? cut : typeof m.token !== "string") lost.add(tr("saved.access"));
  if (!forBrowser(m.browser?.mode)) lost.add(tr("saved.reaches"));
  if (m.mode === undefined ? cut : m.mode !== more.mode) lost.add(tr("saved.mode"));
  if (newer && m.mode === undefined) lost.add(tr("saved.mode"));
  if (newer && m.words === undefined) lost.add(tr("saved.words"));
  if (cut) lost.add(tr("saved.tail"));
  if (m.updates !== undefined && typeof m.updates !== "boolean") lost.add(tr("saved.updates"));
  if (m.keep !== undefined && typeof m.keep !== "boolean") lost.add(tr("saved.keep"));
  if (lost.size) { more.mode = "ask"; for (const w of more.spaces) w.mode = "ask"; }
  return { settings, keys, more, lost: [...lost] };
}
