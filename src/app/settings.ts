// The settings window and the file behind it. Keys are encrypted with a key from the Keychain and never go back to a window.
import { openReport } from "./report.ts";
import { freeName, readExport, type Exported } from "../core/passwords.ts";
import { app, BrowserWindow, dialog, ipcMain, safeStorage, shell, type IpcMainInvokeEvent } from "electron";
import { copyFileSync, existsSync, readFileSync, renameSync, statfsSync, statSync, writeFileSync } from "node:fs";
import { homedir, totalmem } from "node:os";
import { basename, join } from "node:path";
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { edited, oneTimeCode, PARTS, readLogin, readSite, siteOf, type Login, type Part } from "../core/logins.ts";
import type { Extra } from "../core/job.ts";
import { readMode } from "../core/rules.ts";
import { readReceivers } from "../core/receivers.ts";
import { fitModels, granted, loginsIn, MOST_SPACES, readInstructions, readName, type Workspace } from "../core/workspaces.ts";
import { clearSignIns, forgetSignIns, hasSignIns, signIns } from "./sessions.ts";
import type { Caller } from "./bridge.ts";
import { allowAll, web } from "./mode.ts";
import { FRESH, priceKey, readCalls, readMoney, readPrice, readSaved, readWords, type More, type Stored } from "./saved.ts";
import { changedList, forBrowser, lists, lookTarget, MOST, mustBePublic, readReach, readTarget, readTargets, ruleFor, savedReach, widens, type Find, type Reach } from "../core/reach.ts";
import { OP, deleteKeychain, listOnePassword, openKeychain, openOnePassword, partOf, readOnePassword, saveKeychain, type Secret } from "../platform/logins-mac.ts";
import { present } from "../platform/presence-mac.ts";
import type { Place } from "../platform/place.ts";
import type { MachineDesk } from "./machines.ts";
import type { ComputerDesk, Entered } from "./computers.ts";
import type { Updates } from "./updates.ts";
import type { Model } from "../core/engine.ts";
import { readVoice, speaks, speechModels, wordsNote, type Apple } from "../core/voice.ts";
import { sizeOf, type SpeechStore } from "../core/speech-model.ts";
import { pathToFileURL } from "node:url";
import { fetchPair, installed, offerFor, PAIRS, size, verify, type Pair, type Want } from "../core/local.ts";
import { connect, goesBy, nameOf, programs } from "../platform/programs-mac.ts";
import { DEFAULTS, explain, findOut, isLocal, priceOf, sendsCost, listModels, readProvider, readSettings, readTyped, readUrl, sameServer, STYLES, suggest, tryModel, warnings, withNames, type Provider, type Role, type Settings } from "../core/models.ts";

let more: More = FRESH, place: Place;
const page = join(import.meta.dirname, "settings.html");
let settings: Settings = DEFAULTS, keys: Record<string, Stored> = {}, win: BrowserWindow | null = null, notice = "";
const file = () => join(app.getPath("userData"), "settings.json"), copied = () => existsSync(`${file()}.broken`);
/** Why sign-ins that nobody wants any more could not be deleted at the start. */
let unclean = "";

/** Reads the file. If something in it was damaged: a sentence for the person, once, as what is left is saved right away. The damaged file is kept beside it. Throws if the file is there and cannot be read just now; nothing is changed then. */
export function loadSettings(): string {
  let text: string; unclean = "";
  try { text = readFileSync(file(), "utf8"); } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; unclean = clearSignIns([]); try { renameSync(`${file()}.broken`, `${file()}.broken.${Date.now()}`); } catch { /* there is none; otherwise it would keep the next start from deleting what is left */ } return ""; }
  const got = readSaved(text); ({ settings, keys, more } = got);      // what was chosen stays chosen; a job says if a key is missing
  if (!got.lost.length) {
    // What belonged to something damaged stays as long as the damaged file.
    if (!copied()) unclean = clearSignIns([...(more.base.stay ? [""] : []), ...more.spaces.filter((w) => w.stay).map((w) => w.id)]);
    return "";
  }
  let safe = true; try { copyFileSync(file(), `${file()}.broken`); } catch { safe = false; }
  const said = `Reset or incomplete: ${got.lost.join(", ")}. Everything else was kept. Until you choose otherwise, jobs in the browser ask about every step.${more.browser.mode === "only" ? " The browser reaches only the targets listed for it under Machines." : ""} ${safe ? "The damaged file is kept as settings.json.broken." : "The damaged file could not be copied, so it stays only until a setting is changed."}`;
  if (safe) try { save(settings, keys, more); } catch { /* told again at the next start */ }
  notice = `The settings were damaged. ${said}`;
  return said;
}
/** At the start, before anything else needs the settings. Null: the person quits. */
export function startSettings(): string | null {
  const ask = (message: string, detail: string, ...more: string[]) => dialog.showMessageBoxSync({ type: "warning", message, detail, buttons: ["Try Again", "Quit", ...more], defaultId: 0, cancelId: 1 });
  for (;;) {
    let said = "", press: number;
    try { said = loadSettings(); if (!unclean) return said; press = ask("Old sign-ins could not be deleted", `Sign-ins that should no longer be kept are still in this folder:\n${join(app.getPath("userData"), "sessions")}\n\nIf you open HangarDive anyway, no job uses them.\n\n${unclean}`, "Open Anyway"); }
    catch (e) { press = ask("The settings cannot be read", `Nothing was changed. Try again, or quit and look at this file:\n${file()}\n\n${(e as Error).message}`); }
    if (press === 2) return said;
    if (press !== 0) return null;
  }
}
/** Told after every save, so that a recording for a choice that no longer counts ends. */
let saved = () => {};
/** When a website was taken off a list of those that may receive text, so that a running job does not get it back. */
const off = new Map<string, number>(); let offs = 0;
function save(next: Settings, nextKeys: Record<string, Stored>, nextMore = more) {
  nextMore = { ...nextMore, spaces: nextMore.spaces.map((w) => fitModels(w, next.providers)) };
  // Written next to it first, so that a crash leaves the old file whole.
  writeFileSync(`${file()}.new`, JSON.stringify({ settings: next, keys: nextKeys, more: nextMore }, null, 1), { mode: 0o600 });
  renameSync(`${file()}.new`, file());
  for (const [id, was, now] of [["", more.base, nextMore.base] as const, ...more.spaces.map((w) => [w.id, w, nextMore.spaces.find((n) => n.id === w.id)] as const)]) for (const s of was.receivers) if (!now?.receivers.includes(s)) off.set(`${id} ${s}`, ++offs);
  settings = next; keys = nextKeys; more = nextMore; notice = ""; changed();
  saved();
}
const hasKey = (p: Provider, by = keys) => !!by[p.id] && sameServer(by[p.id].url, p.url);
/** For calls from this process only. */
async function keyFor(p: Provider): Promise<string> {
  if (!hasKey(p)) return "";
  try { return (await safeStorage.decryptStringAsync(Buffer.from(keys[p.id].data, "base64"))).result; }
  catch { throw new Error(`The saved key of ${p.name} cannot be read any more. Enter it again in the settings.`); }
}
const usable = (p: Provider, by = keys) => hasKey(p, by) || isLocal(p.url);
/** Nothing can be chosen yet. */
const NONE = "Add a provider with its API key in the settings first.", nothing = () => !settings.providers.some((p) => usable(p) && p.models.length);
/** After a provider or its models changed: an empty role may be filled. What the person chose never goes away by itself; without its key a job says so. */
const filled = (s: Settings, by = keys) => { const f = suggest(s, (p) => usable(p, by)); return { ...s, acts: s.acts ?? f.acts, checks: s.checks ?? f.checks }; };
/** The workspace with this id as it is now. "" is "Default": what stands in the general settings. */
export const spaceOf = (id: string): Workspace | undefined => (id ? more.spaces.find((w) => w.id === id) : { id: "", name: "Default", browser: more.browser, mode: more.mode, words: [], ...more.base, logins: Object.fromEntries(more.logins.map((l) => [l.id, more.released.some((r) => r.id === l.id) ? "alone" as const : "ask" as const])), models: null, others: [] });
/** For other programs, by the name the person gave it. */
export const spaceNamed = (name: string) => more.spaces.find((w) => w.name.toLowerCase() === name.trim().toLowerCase());
/** The models of a job in this workspace. */
const rolesIn = (id: string): { acts: Role; checks: Role } => spaceOf(id)?.models ?? settings;
/** Every model that is chosen somewhere stays in the lists. */
const chosenOf = (provider: string) => [settings, ...more.spaces.flatMap((w) => (w.models ? [w.models] : []))].flatMap((r) => [r.acts, r.checks]).filter((r) => r?.provider === provider).map((r) => r!.model);
const NETS: Record<string, string> = { internet: "Public websites", all: "Public and internal websites" }, ASKS = { ask: ", asks about everything", usual: "", all: ", everything allowed" };
/** For the menu of the main window. */
export const spacesShown = () => more.spaces.map((w) => ({ id: w.id, name: w.name, mode: w.mode, about: `${NETS[w.browser.mode] ?? `Only ${w.browser.only.length} ${w.browser.only.length === 1 ? "address" : "addresses"}`}${ASKS[w.mode]}` }));
/** What the main window needs to choose the two models. */
export const choices = (now: { acts: Role; checks: Role } | null = null, space = "") => ({ warnings: warnings({ ...settings, ...(now ?? rolesIn(space)) }), acts: rolesIn(space).acts, checks: rolesIn(space).checks, providers: settings.providers.filter((p) => usable(p)).map(({ id, name, models, decides }) => ({ id, name, models, decides: decides ?? [] })) });

/** What a list that just came in makes of a provider. */
function updated(now: Provider, got: Awaited<ReturnType<typeof listModels>>): Provider {
  // What Ollama passes on stays known until Ollama itself says otherwise.
  const cloud = { ...Object.fromEntries(Object.entries(now.cloud ?? {}).filter(([m]) => got.style !== "ollama" || !got.models.includes(m))), ...got.cloud };
  // One that was chosen to act stays able to, whatever the list says today: a choice must not go away by itself. If it really cannot act any more, the job says so.
  const kept = chosenOf(now.id), acting = [settings, ...more.spaces.map((w) => w.models)].flatMap((r) => (r?.acts?.provider === now.id ? [r.acts.model] : [])), decides = [...new Set([...(got.decides ?? []).filter((m) => !acting.includes(m)), ...(now.decides ?? []).filter((m) => kept.includes(m) || !got.decides?.length && got.models.includes(m))])];
  return readProvider(got.models.length ? { ...now, style: got.style ?? now.style, models: withNames(got.models, kept), decides, cloud, prices: got.prices, listed: true } : { ...now, cloud });
}
/** Asks one provider for its models. The answer changes only the list, and only if the provider is still the same. A chosen model stays in it. */
async function refresh(p: Provider, byItself = false): Promise<string> {
  const since = loads;
  let got: Awaited<ReturnType<typeof listModels>>, key = ""; const by = keys[p.id]?.data;
  try { key = await keyFor(p); got = await listModels(p, key); if (!got.models.length && !got.cloud) return "The provider named no usable models."; } catch (e) { return explain(e, key); }
  await inTurn(() => {
    const now = settings.providers.find((o) => o.id === p.id);
    if (!now || now.url !== p.url || now.style !== p.style || keys[p.id]?.data !== by) return;      // another account may have other models
    if (byItself && (loading || loads !== since)) return void (asked = 0);      // a download began meanwhile, also one that is over again: the next look asks anew
    const next = updated(now, got);
    if (JSON.stringify(next) !== JSON.stringify(now)) save(filled(readSettings({ ...settings, providers: settings.providers.map((o) => (o === now ? next : o)) })), keys);
  })();
  return got.models.length ? "" : "The provider named no usable models.";
}
/** Ollama tells by itself that it is there. The test page variable keeps the app's own tests away from the real one. */
const OLLAMA = process.env.HANGARDIVE_OLLAMA ?? (process.env.HANGARDIVE_TEST_PAGE ? "" : "http://127.0.0.1:11434");
async function findOllama() {
  if (!OLLAMA || !isLocal(OLLAMA)) return;
  const since = loads;
  const port = new URL(OLLAMA).port, there = () => settings.providers.find((p) => isLocal(p.url) && new URL(p.url).port === port);
  if (!there()) {
    const p: Provider = { id: "ollama", name: "Ollama on this Mac", style: "ollama", url: `${OLLAMA}/v1`, models: [] };
    const got = await listModels(p, "", 1500).catch(() => null);
    if (!got?.models.length) return;
    await inTurn(() => { if (!loading && loads === since && !there() && !settings.providers.some((o) => o.id === p.id)) save(readSettings({ ...settings, providers: [...settings.providers, { ...p, ...got, listed: true }] }), keys); })();
  } else await refresh(there()!, true);
}
let asked = 0, loads = 0;      // when the lists were asked for last, and how many downloads have begun
/** Local models may come and go at any time, the lists of the others are asked for now and then. */
export async function lookForModels(all = false) {
  if (loading) return;      // while local models are loaded, the next look is soon enough
  const due = all || Date.now() - asked > 6 * 3600000; if (due) asked = Date.now();
  await Promise.all([findOllama(), ...(due ? settings.providers.filter((p) => hasKey(p) || p.style === "ollama" || p.cloud).map((p) => refresh(p, true)) : [])]).catch(() => {});
}
/** Setting up local models. `key` stands for exactly the offer on the screen, `done` for how much of the download is there. */
type Local = { state: "idle" | "no" | "ollama" | "offer" | "busy" | "done" | "failed"; text: string; button: string; key?: string; done?: number };
const IDLE: Local = { state: "idle", text: "No key and no account needed. It uses Ollama, a free app. HangarDive first checks what this Mac can run.", button: "Set Up" };
let loading: { stop: AbortController; view: Local } | null = null, ended = IDLE, chose = 0;
/** Where Ollama keeps its models, unless the person moved them. */
const freeSpace = () => { const own = join(homedir(), ".ollama"), s = statfsSync(existsSync(own) ? own : homedir()); return s.bavail * s.bsize; };
async function lookLocal(): Promise<{ view: Local; pair?: Pair; missing?: Want[] }> {
  const no = (why: string) => ({ view: { state: "no" as const, text: why, button: PAIRS.length ? "Check Again" : "" } });      // without a pair another look says the same
  const first = offerFor(PAIRS, totalmem(), Infinity, []); if ("why" in first) return no(first.why);      // without asking anybody
  const found = OLLAMA && isLocal(OLLAMA) ? await installed(OLLAMA) : null;
  if (!found) return { view: { state: "ollama", text: "Ollama is not running. Get it, or open it if you have it. HangarDive then goes on by itself.", button: "Get Ollama" } };
  const o = offerFor(PAIRS, totalmem(), freeSpace(), found); if ("why" in o) return no(o.why);
  const { pair, missing, bytes, replaces } = o;
  const text = `${pair.acts.model} as Agent, ${pair.checks.model} for Checked by. ${bytes ? `Download: ${size(bytes)}.` : "Both are on this Mac already."} While a job runs, the models and the machine take about ${Math.round(pair.takes / 2 ** 30)} GB of memory.${replaces.length ? ` The download replaces your version of ${replaces.join(" and ")}.` : ""} Jobs that are still waiting with the models chosen above then have to be sent again.`;
  // The key holds what Ollama has of the two, so that whatever changes there makes a new offer.
  const there = [pair.acts, pair.checks].map((w) => found.find((f) => f.model === w.model)?.digest ?? null);
  return { pair, missing, view: { state: "offer", text, button: bytes ? "Download and Use" : "Use These", key: JSON.stringify([pair.acts, pair.checks, there]) } };
}
/** Stops a download. Nothing of it reaches the settings. */
export const stopLoading = () => loading?.stop.abort();
/** Loads the offer the person agreed to and sets both models. What they choose meanwhile stays.
 *  Provider, list and roles are written in one step at the very end: whatever ends it before leaves the settings as they were. */
async function getLocal(key: unknown): Promise<Local> {
  if (loading) return loading.view;      // pressed again: what goes on is shown, with its Stop
  // From the press on, before anything is waited for, so that Stop and quitting always find it.
  loads++;
  const stop = new AbortController(), before = chose, run = (loading = { stop, view: { state: "busy" as const, text: "Asking Ollama once more.", button: "Stop", done: 0 } });
  const end = (v: Local) => { loading = null; tellSettings("local", v); return v; };
  tellSettings("local", run.view);
  try {
    const { view, pair, missing } = await lookLocal();
    stop.signal.throwIfAborted();
    if (!pair || view.key !== key) return end(view.state === "offer" ? { ...view, text: `Something changed since you looked. ${view.text}` } : view);
    run.view = { ...run.view, text: `Loading ${pair.acts.model} and ${pair.checks.model}. You can close this window.` }; tellSettings("local", run.view);
    await fetchPair(OLLAMA, pair, missing!, (done) => { run.view = { ...run.view, done }; tellSettings("local", run.view); }, stop.signal);
    // Only an Ollama provider at this address is used again. Its list is asked for anew, and the versions are looked at once more after it.
    // Only the very address that was checked: at another, [::1] behind "localhost" too, another server may listen with other versions.
    const at = new URL(OLLAMA).host, there = () => settings.providers.find((p) => p.style === "ollama" && new URL(p.url).host === at);
    const fresh: Provider = { id: settings.providers.some((o) => o.id === "ollama") ? randomUUID() : "ollama", name: "Ollama on this Mac", style: "ollama", url: `${OLLAMA}/v1`, models: [] };
    const got = await listModels(there() ?? fresh, "", 10000);
    await verify(OLLAMA, pair);
    if (got.style !== "ollama" || ![pair.acts, pair.checks].every((w) => got.models.includes(w.model))) throw new Error("The models are on this Mac, but Ollama’s list of them could not be read. Try again.");
    ended = await inTurn(() => {
      stop.signal.throwIfAborted();
      const old = there(), p = updated(old ?? fresh, got), own = chose !== before, role = (w: Want) => ({ provider: p.id, model: w.model });
      const next = readSettings({ ...settings, providers: old ? settings.providers.map((o) => (o === old ? p : o)) : [...settings.providers, p], ...(own ? {} : { acts: role(pair.acts), checks: role(pair.checks) }) });
      if (!own && (!next.acts || !next.checks)) throw new Error("The models are on this Mac, but HangarDive cannot set them. Choose them above.");
      save(next, keys);
      return { state: "done", text: own ? "The models are on this Mac. You chose others meanwhile, so choose them above if you want them." : `Done. ${pair.acts.model} is the Agent, ${pair.checks.model} is for Checked by.`, button: "Set Up" };
    })() as Local;
    return end(ended);
  } catch (e) { return end((ended = stop.signal.aborted ? IDLE : { state: "failed", text: (e as Error).message, button: "Try Again" })); }
}
/** One role at a time: a window may not know yet what was chosen in the other one. `own`: meant for the workspace's own models only, never for the general choice. */
export const chooseRole = (which: unknown, role: unknown, space = "", own = false) => inTurn(() => {
  if (which !== "acts" && which !== "checks") throw new Error("no such role");
  const next = readSettings({ ...settings, [which]: role }), at = space ? spaceOf(space) : null; if (space && !at) throw new Error("This workspace was deleted.");
  if (!next[which]) throw new Error("This model is not available any more. Choose another one.");      // the one before stays
  if (own && !at?.models) throw new Error("This workspace has no models of its own any more.");
  if (at?.models) save(settings, keys, withSpace({ ...at, models: { ...at.models, [which]: next[which] } })); else { save(next, keys); chose++; }
})();
const withSpace = (w: Workspace): More => ({ ...more, spaces: more.spaces.map((o) => (o.id === w.id ? w : o)) });
const token = async () => (more.token ? (await safeStorage.decryptStringAsync(Buffer.from(more.token, "base64"))).result : "");
/** The permissions to use a login without the person. Each time they give one it is a new entry. */
const releasedIn = (space: string) => (space ? more.opened : more.released);
/** What a job in this workspace gets: its logins, as far as they are still on at that moment, the person's own words, and sign-ins that were kept. */
export const extra = (space = "", at = spaceOf(space)!, given = releasedIn(space)): Extra => {
  // The permission from the start of the job. Taken away and given again, it counts from the next job on.
  const free = (id: string) => releasedIn(space).some((o) => o.id === id && given.includes(o)) && at.logins[id] === "alone" && spaceOf(space)?.logins[id] === "alone";
  const since = offs;
  /** Logins the person saved while this job waited for them. */
  const added = new Set<string>();
  return { calls: more.calls, money: more.money ?? undefined, logins: () => { const now = spaceOf(space); return more.logins.filter((l) => added.has(l.id) && !!now && Object.hasOwn(now.logins, l.id)).concat(loginsIn(more.logins, at, now)); }, add: {
  // One that is saved but switched off here stays off: that was the person's choice.
  may: (site) => !!spaceOf(space) && !more.logins.some((l) => l.sites.includes(site)),
  save: (site, x, still) => inTurn(async () => {
    if (!still()) throw new Error("The page has changed meanwhile. Nothing was saved.");
    if (space && !spaceOf(space)) throw new Error("This workspace was deleted. Nothing was saved.");
    if (more.logins.some((l) => l.sites.includes(site))) throw new Error("There is already a login for this website.");
    const host = new URL(site).host.replace(/^www\./, ""); let name = host; for (let n = 2; more.logins.some((l) => l.name === name); n++) name = `${host} ${n}`;
    const { login, secret } = await newKeychain({ ...x, name, sites: [site] }), w = space ? spaceOf(space) : undefined;
    try {
      if (!still()) throw new Error("The page has changed meanwhile. Nothing was saved.");
      save(settings, keys, { ...more, logins: [...more.logins, login], ...(w ? { spaces: more.spaces.map((o) => (o.id === w.id ? { ...o, logins: { ...o.logins, [login.id]: "ask" as const } } : o)) } : {}) });
    } catch (e) { await deleteKeychain(place, login.ref).catch(() => {}); throw e; }
    added.add(login.id); keep(login.id, secret); return login.id;
  })() as Promise<string> }, remember: at.remember, ...(at.hide ? { hide: { given: at.instructions } } : {}),
  // A website taken off the list is gone at once, also if it comes back. One that is added counts from the next job on.
  ...(at.newSites ? { receivers: { given: at.instructions, known: () => { const now = spaceOf(space)?.receivers ?? []; return at.receivers.filter((s) => now.includes(s) && (off.get(`${space} ${s}`) ?? 0) <= since); } } } : {}), ...(at.stay ? { kept: signIns(space, () => spaceOf(space)?.stay === true) } : {}), read: async (l, part, signal) => {
  const mine = opened?.id === l.id && Date.now() <= opened.until;
  if (l.source === "1password" && (!mine || part === "code" && !opened!.secret.code)) return readOnePassword(l, part, await token(), signal);
  if (!opened || opened.id !== l.id || Date.now() > opened.until) throw new Error("the login has to be confirmed again");
  return partOf(opened.secret, part);
}, words: [...more.words, ...at.words], released: (l) => free(l.id), release: async (l, signal) => {
  const r = given.find((o) => o.id === l.id), may = () => free(l.id); if (!r || !may()) return false;
  const secret: Secret = l.source === "1password" ? (await openOnePassword(l, await token(), signal)).secret : JSON.parse((await safeStorage.decryptStringAsync(Buffer.from(r.data, "base64"))).result);
  if (signal.aborted || !may()) return false;
  keep(l.id, secret); return true;
} }; };
const isClient = (who: Caller) => (c: More["clients"][number]) => c.name === who.name && (c.id ?? "") === who.id;
/** Whether this program may use "Everything allowed", in this workspace. */
export const mayAll = (who: Caller, agreed: string, space?: Workspace) => more.clients.some((c) => isClient(who)(c) && c.all === true && (space?.id ? granted(space, who.id, agreed) : c.agreed === agreed));
const hashed = (key: string) => createHash("sha256").update(key).digest("hex");
/** The program that was connected with this key. */
export function known(key: string): Caller | null { const h = Buffer.from(hashed(key)), l = more.links.find((o) => o.hash.length === h.length && timingSafeEqual(Buffer.from(o.hash), h)); return l ? { name: nameOf(l.program), id: l.id } : null; }
/** Somebody without a key who calls itself like a connected program. */
export const poses = (who: Caller) => !who.id && more.links.some((l) => goesBy(l.program, who.name));
/** "Everything allowed" for this program, wherever that is set. */
export const allOf = (who: Caller) => more.clients.some((c) => isClient(who)(c) && c.all === true);
/** The login the person has just opened. It is kept here for one sign-in, at most three minutes. */
let opened: { id: string; secret: Secret; until: number } | null = null, shut: ReturnType<typeof setTimeout> | undefined;
export function lock() { opened = null; clearTimeout(shut); }
/** The person confirms the use of a login. For the Keychain, the helper asks and reads in one go, so that nobody else can have it read an entry without asking. */
export async function unlock(name: string, page: string, reason: string, signal: AbortSignal): Promise<boolean> {
  lock();
  const l = more.logins.find((o) => o.name === name && o.sites.includes(siteOf(page))); if (!l) return false;
  let secret: Secret | null, has: Part[];
  if (l.source === "1password") {
    if (!(await present(place, reason, signal))) return false;
    // If 1Password refuses, the step itself asks it again and reports why.
    const got = await openOnePassword(l, await token(), signal).catch(() => null); if (!got) return !signal.aborted;
    ({ secret, has } = got);
  } else {
    secret = await openKeychain(place, l.ref, reason, signal); if (!secret) return false;
    has = held(secret);
  }
  if (signal.aborted) return false;
  if (JSON.stringify(l.has) !== JSON.stringify(has)) await inTurn(() => save(settings, keys, { ...more, logins: more.logins.map((o) => (o.id === l.id ? { ...o, has } : o)) }))();
  keep(l.id, secret);
  return true;
}
function keep(id: string, secret: Secret) { lock(); opened = { id, secret, until: Date.now() + 180000 }; shut = setTimeout(lock, 180000); }
const held = (s: Secret): Part[] => (["user", "password", "code"] as const).filter((p) => s[p]);
/** A program may hand over jobs with the models the person agreed to, as long as the browser reaches nothing it did not reach then. Without a note of that it was the public web. `agreed` null: with any models, for when none are chosen now. */
export const isAllowed = (who: Caller, agreed: string | null) => more.clients.some((c) => isClient(who)(c) && (agreed === null ? !!c.agreed : c.agreed === agreed) && !widens(c.reach === undefined ? savedReach({ more: {} }) : readReach(c.reach), more.browser, true));
/** `reach`: what the person was shown. */
export const allowClient = (who: Caller, agreed: string, reach: Reach) => inTurn(() => { if (!who.id || more.links.some((l) => l.id === who.id)) save(settings, keys, { ...more, clients: [...more.clients.filter((c) => !isClient(who)(c)), { name: who.name, ...(who.id ? { id: who.id } : {}), agreed, reach }] }); })();
/** The same for a workspace the person had opened to this program. */
export const allowIn = (space: string, who: Caller, agreed: string, reach: Reach) => inTurn(() => { const w = spaceOf(space); if (space && w?.others.some((g) => g.id === who.id)) save(settings, keys, withSpace({ ...w, others: w.others.map((g) => (g.id === who.id ? { id: g.id, agreed, reach } : g)) })); })();

const text = (v: unknown) => { const t = typeof v === "string" ? v : ""; if (t.length > 2000) throw new Error("This is too long for a login."); return t; };
/** A new entry in the Keychain. It still has to be put into the settings. */
async function newKeychain(x: any): Promise<{ login: Login; secret: Secret }> {
  const id = randomUUID(), l = readLogin({ id, name: x?.name, sites: (Array.isArray(x?.sites) ? x.sites : []).map(readSite), source: "keychain", ref: id });
  if (more.logins.some((o) => o.name === l.name)) throw new Error("There is already a login with this name.");
  const secret = { user: text(x.user).trim(), password: text(x.password), code: text(x.code).trim() };
  if (!secret.user && !secret.password) throw new Error("Enter a user name or a password.");
  await saveKeychain(place, id, secret); return { login: { ...l, has: held(secret) }, secret };
}
/** Adds a login. The secrets of a Keychain login go straight into the Keychain and never into the settings file. */
async function addLogin(x: any) {
  if (x?.source === "keychain") { const { login } = await newKeychain(x); save(settings, keys, { ...more, logins: [...more.logins, login] }); return shown(); }
  // 1Password keeps whatever address was typed. Those that cannot work here are left out.
  const sites = (Array.isArray(x?.sites) ? x.sites : []).flatMap((s: unknown) => { try { return [readSite(String(s).replace(/^http:\/\/(?!localhost|127\.)/i, "https://"))]; } catch { return []; } });
  let l = readLogin({ ...x, id: randomUUID(), sites, has: undefined });
  if (more.logins.some((o) => o.name === l.name)) throw new Error("There is already a login with this name.");
  l = { ...l, has: (await openOnePassword(l, await token(), AbortSignal.timeout(90000))).has };      // only which parts there are
  save(settings, keys, { ...more, logins: [...more.logins, l] });
  return shown();
}
/** The file with exported passwords that the person chose. Its secrets stay here, the window gets names only, and after ten minutes or when they are done they are gone.
 *  Every answer of the window names the file it means by `id`. */
type Import = { id: string; file: string; mark: string; entries: (Exported | null)[]; end: NodeJS.Timeout };
let exported: Import | null = null;
const markOf = (file: string) => { const s = statSync(file); return [s.dev, s.ino, s.size, s.mtimeMs].join(" "); };
function endImport() { if (exported) { clearTimeout(exported.end); exported.entries.length = 0; } exported = null; }
const importOf = (id: unknown) => { if (!exported || exported.id !== id) throw new Error("Open the exported file again."); return exported; };
async function openExport() {
  const at = win, o = { title: "Choose the exported passwords", buttonLabel: "Open", properties: ["openFile" as const], filters: [{ name: "Exported passwords", extensions: ["csv"] }] };
  const r = await (at ? dialog.showOpenDialog(at, o) : dialog.showOpenDialog(o)), file = r.filePaths[0]; if (r.canceled || !file || at !== win) return null;
  if (statSync(file).size > 20e6) throw new Error("This file is too large for exported passwords.");
  const mark = markOf(file), { entries, left, codes } = readExport(readFileSync(file, "utf8")); endImport();
  const id = randomUUID(); exported = { id, file, mark, entries, end: setTimeout(() => { if (exported?.id === id) endImport(); }, 600000) };
  return { id, file: basename(file), left, codes, entries: entries.map((e, at) => ({ at, name: e.name, user: e.user, sites: [e.site] })) };
}
async function addExported(id: unknown, at: unknown) {
  const from = importOf(id), e = from.entries[Number(at)]; if (!e) throw new Error("Open the exported file again.");
  const { login } = await newKeychain({ ...e, name: freeName(e.name, more.logins.map((l) => l.name)), sites: [e.site] });
  try { importOf(id); save(settings, keys, { ...more, logins: [...more.logins, login] }); } catch (e) { await deleteKeychain(place, login.ref).catch(() => {}); throw e; }
  from.entries[Number(at)] = null; return shown();
}
/** The file holds every password in plain text, so the person is asked about it. Another file that has taken its place stays. */
async function finishImport(id: unknown, trash: unknown) {
  if (trash !== true) { if (exported?.id === id) endImport(); return shown(); }
  const still = "The file was not moved. Delete it yourself, it holds your passwords in plain text."; if (exported?.id !== id) throw new Error(still);
  const { file, mark } = exported!; endImport(); let same = false; try { same = markOf(file) === mark; } catch { /* gone or moved */ }
  if (!same) throw new Error(still); await shell.trashItem(file); return shown();
}
/** A website in a dialog of the Mac: complete, only the usual https:// is left out. */
const named = (site: string) => site.replace("https://", "");
/** Changes a login that is saved. Reading the old secrets is the confirmation for new ones; another website needs one, too, as the login then goes there. */
async function editLogin(id: string, x: any) {
  const drop = x?.dropCode === true; let did = false;
  await settle([`edit ${id}`], () => {
    const l = more.logins.find((o) => o.id === id); if (!l) throw new Error("There is no such login.");
    const next = readLogin({ ...l, name: x?.name, sites: x?.sites }); if (more.logins.some((o) => o.id !== id && o.name === next.name)) throw new Error("There is already a login with this name.");
    const typed = { user: text(x?.user).trim(), password: text(x?.password), code: text(x?.code).trim() }, secrets = l.source === "keychain" && (drop || PARTS.some((p) => typed[p])); if (secrets && typed.code) oneTimeCode(typed.code);
    const fresh = next.sites.filter((s) => !l.sites.includes(s)), alone = [...more.released, ...more.opened].some((r) => r.id === id);
    // The dialog of the Mac shows 200 characters. Every new website has to be among them.
    const parts = [typed.user && "user name", typed.password && "password", (typed.code || drop) && "setup key"].filter(Boolean);
    const why = `change ${secrets ? `the ${parts.join(", ")} of ` : ""}“${l.name}”${fresh.length ? ` and use it ${alone ? "without you " : ""}on ${fresh.map(named).join(", ")}` : ""}`; if (why.length > 200) throw new Error("These are too many new websites at once. Add them one after the other.");
    const about = `${why} ${JSON.stringify([l, next])}`, signal = () => AbortSignal.timeout(120000);
    return { asks: secrets ? [[about, () => openKeychain(place, l.ref, why, signal())]] : fresh.length ? [[about, () => present(place, why, signal())]] : [], save: async (got) => {
      const secret = secrets ? edited(got.get(about) as Secret, typed, drop) : null;
      // New secrets get an entry of their own. Until the settings name it, everything is as it was.
      const ref = secret ? randomUUID() : l.ref; if (secret) await saveKeychain(place, ref, secret);
      try {
      // The copy for use without the person has the old secrets.
      const again = async (list: More["released"]) => { const out: More["released"] = []; for (const r of list) out.push(secret && r.id === id ? { id, data: (await safeStorage.encryptStringAsync(JSON.stringify(secret))).toString("base64") } : r); return out; };
      const released = await again(more.released), open = await again(more.opened);
      if (opened?.id === id) lock();
      save(settings, keys, { ...more, released, opened: open, logins: more.logins.map((o) => (o.id === id ? { ...next, ref, ...(secret ? { has: held(secret) } : {}) } : o)) });
      } catch (e) { if (secret) await deleteKeychain(place, ref).catch(() => {}); throw e; }
      did = true; if (secret) await deleteKeychain(place, l.ref).catch(() => {});
    } };
  });
  if (!did) throw new Error("This was not confirmed. Nothing was changed.");
  return shown();
}
const mcp = () => join(place.root, "scripts/hangardive-mcp");
const ours = (program: string, key: string) => more.links.some((l) => l.program === program && l.hash === hashed(key));
const allPrograms = () => programs(mcp(), ours);
/** Connects a program with a key of its own, or takes it away together with everything it was allowed. */
async function link(program: string, on: boolean) {
  const key = randomBytes(24).toString("base64url"), old = more.links.find((l) => l.program === program);
  if (on && old && (await allPrograms()).find((p) => p.id === program)?.state === "connected") return;
  await connect(program, mcp(), on, key);
  const rest = more.links.filter((l) => l !== old);
  // What was allowed under its name alone goes, too: from now on anybody without the key could use that.
  const clients = more.clients.filter((c) => c.id ? on || c.id !== old?.id : !goesBy(program, c.name));
  if (on) save(settings, keys, { ...more, clients, links: [...rest, { id: old?.id ?? randomUUID(), program, hash: hashed(key) }] });
  else save(settings, keys, { ...more, links: rest, clients, spaces: more.spaces.map((w) => ({ ...w, others: w.others.filter((g) => g.id !== old?.id) })) });
}
/** For the start page, once: a program on this Mac that could hand over jobs. */
export async function offer() { if (!more.offer) return null; const all = await allPrograms(); return all.some((p) => p.state === "connected" || p.state === "plain") ? null : (all.find((p) => p.state === "none") ?? null); }
export async function answerOffer(id: unknown) { await inTurn(async () => { if (typeof id === "string") await link(id, true); save(settings, keys, { ...more, offer: false }); })(); }
/** The only addresses this window can open, by name. */
const LINKS: Record<string, string> = { "ollama-download": "https://ollama.com/download", computers: "https://github.com/solutionpilots/hangardive/blob/main/docs/guide/computers.md", "op-settings": "onepassword://settings/developers", "op-download": "https://app-updates.agilebits.com/product_history/CLI2", "op-more": "https://www.1password.dev/cli/get-started/", privacy: "x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders" };
const shown = () => ({ op: !!OP(), logins: more.logins.map((l) => ({ ...l, released: more.released.some((r) => r.id === l.id) })), mode: more.mode, panel: more.panel, words: more.words, calls: more.calls, money: more.money, prices: prices(), clients: more.clients.map((c) => ({ name: c.name, id: c.id ?? "", all: c.all === true })), base: { ...more.base, kept: hasSignIns("") }, spaces: more.spaces.map((w) => ({ ...w, kept: hasSignIns(w.id), others: more.links.map((l) => ({ id: l.id, name: nameOf(l.program), on: w.others.some((g) => g.id === l.id) })) })), token: !!more.token, mcp: mcp(), ...settings, styles: STYLES, warnings: warnings(settings), notice, keys: settings.providers.filter((p) => hasKey(p)).map((p) => p.id) });

/** Saves one provider. An empty key field keeps the saved key, as long as the address stays on the same server. */
async function saveProvider(x: unknown, key: unknown) {
  let p = readProvider(x); const old = settings.providers.find((o) => o.id === p.id); if (old?.url !== p.url) p = readTyped(x);
  const all = settings.providers, next = { ...keys };
  if (typeof key === "string" && key.trim()) {
    if (key.length > 1000) throw new Error("The key is too long.");
    if (!(await safeStorage.isAsyncEncryptionAvailable())) throw new Error("The Keychain is not available, so the key was not saved.");
    next[p.id] = { url: p.url, data: (await safeStorage.encryptStringAsync(key.trim())).toString("base64") };
  }
  if (next[p.id]) { if (sameServer(next[p.id].url, p.url)) next[p.id] = { ...next[p.id], url: p.url }; else delete next[p.id]; }
  // The window sends no list if the provider has one. What it can do was learned from the provider and stays with the address.
  if (old?.url === p.url && old.listed && (old.style === "systemone") === (p.style === "systemone") && !p.models.length) Object.assign(p, { models: old.models, decides: old.decides, cloud: old.cloud, prices: old.prices, listed: true });
  // Without a list yet: the chosen models stay, until the provider sends one. What was known to decide only, or to be in the cloud, is not forgotten.
  else if (old && sameServer(old.url, p.url)) {
    if (!p.models.length || p.listed) p.models = withNames(p.models, chosenOf(p.id));
    p = readProvider({ ...p, decides: [...(p.decides ?? []), ...(old.decides ?? [])], cloud: { ...old.cloud, ...p.cloud }, prices: old.prices });
  }
  save(filled(readSettings({ ...settings, providers: all.some((o) => o.id === p.id) ? all.map((o) => (o.id === p.id ? p : o)) : [...all, p] }), next), next);
  return shown();
}

/** The two models of a job with their keys, or a sentence why it cannot start. */
/** One model with its key, or a sentence about what is missing. */
export async function modelFor(role: Role): Promise<Model> {
  const p = settings.providers.find((o) => o.id === role?.provider); if (!p || !role || !(p.models.includes(role.model) || p.decides?.includes(role.model))) throw new Error(nothing() ? NONE : "Choose a model first.");
  const m = { provider: p, model: role.model, key: await keyFor(p) };
  if (!m.key && !isLocal(p.url)) throw new Error(`${p.name} has no API key yet. Add one in the settings, or choose another model.`);
  return m;
}
export async function rolesForJob(space = ""): Promise<{ acts: Model; checks: Model }> {
  const settled = settings, chosen = rolesIn(space), { acts, checks } = rolesChosen(space);
  const keyed = { acts: { ...acts, key: await keyFor(acts.provider) }, checks: { ...checks, key: await keyFor(checks.provider) } };
  if (settled !== settings || rolesIn(space) !== chosen) return rolesForJob(space);          // changed while the Keychain answered
  const no = keyless(keyed, (m) => !!m.key || isLocal(m.provider.url)); if (no) throw new Error(no);
  return keyed;
}
/** A sentence if one of these models has no key and needs one, else "". Without `has` it opens no key. */
export function keyless<M extends Omit<Model, "key">>({ acts, checks }: { acts: M; checks: M }, has = (m: M) => usable(m.provider)): string {
  const m = [acts, checks].find((m) => !has(m)); return m ? `${m.provider.name} has no API key yet. Add one in the settings, or choose another model.` : "";
}
/** The same models without their keys, for a look that opens none. */
export function rolesChosen(space = ""): { acts: Omit<Model, "key">; checks: Omit<Model, "key"> } {
  const chosen = rolesIn(space), find = (r: Role) => { const p = settings.providers.find((o) => o.id === r?.provider); return p && r ? { provider: p, model: r.model } : null; };
  const acts = find(chosen.acts), checks = find(chosen.checks);
  if (!acts || !checks) throw new Error(nothing() ? NONE : chosen === settings ? "Choose both models first." : `Choose the models of “${spaceOf(space)!.name}” again.`);
  return { acts, checks };
}

/** For voice input: what was chosen, and the provider it names. Never another one in its place. */
async function speechProvider(id: string) {
  const provider = settings.providers.find((p) => p.id === id); if (!provider || !speaks(provider)) throw new Error("Choose where speech becomes text under Settings, Models.");
  const key = await keyFor(provider); if (!key && !isLocal(provider.url)) throw new Error(`${provider.name} has no API key yet. Add one in the settings, or choose another one for voice.`);
  return { provider, key };
}
export const voiceDeps = () => ({ choice: () => more.voice, agree: async (agreed: string) => { await inTurn(() => save(settings, keys, { ...more, voice: { ...more.voice, agreed } }))(); }, provider: speechProvider,
  account: (id: string) => { const p = settings.providers.find((o) => o.id === id); return p ? JSON.stringify([p.url, p.style, keys[id]?.data]) : ""; } });
/** Where a recording would go, as the button says it. "": voice is off. */
export const voiceWhere = () => { const v = more.voice; return !v.kind ? "" : v.kind !== "provider" ? "This Mac" : settings.providers.find((p) => p.id === v.to && speaks(p))?.name ?? "Choose in Settings"; };
/** The "Voice" page. `stores`: the models the app knows for this Mac. `there`: whether this build can run one. */
export function voiceChannels(apple: Apple & { languages(): Promise<string[]> }, stores: SpeechStore[], there: (s: SpeechStore) => boolean, prepare: (s: SpeechStore) => Promise<unknown>, changed: () => void) {
  saved = changed;
  const view = async () => {
    const v = more.voice, os = await apple.status("").then((s) => s.os, () => false), at = stores.find((s) => s.model.id === v.local);
    return { ...v, note: wordsNote(v, settings.providers.find((p) => p.id === v.to), at?.model), providers: settings.providers.filter((p) => usable(p) && speaks(p)).map(({ id, name }) => ({ id, name })),
      apple: { os, languages: os && v.kind === "apple" ? await apple.languages().catch(() => []) : [] },
      models: stores.map((s) => ({ id: s.model.id, name: s.model.name, license: s.model.license, size: sizeOf(s.model), there: there(s), installed: s.installed, loading: s.loading, done: s.done, problem: s.problem })) };
  };
  const store = (id: unknown) => { const s = stores.find((o) => o.model.id === id); if (!s) throw new Error("There is no such model."); return s; };
  handle("voice", view);
  /** The person has seen the size. It loads on while the window is closed. */
  handle("voice-download", (id) => {
    const s = store(id); let shown = 0;
    // macOS prepares a new model on its first use, which takes a while. It is done now, not while the person waits for their words.
    void s.load((done) => { if (done - shown >= 1e6 || done < shown) tellSettings("voice-progress", (shown = done)); })
      .then(() => (s.installed ? prepare(s) : null)).catch(() => {}).finally(() => tellSettings("voice-changed"));
    return view();
  });
  handle("voice-cancel", (id) => { store(id).cancel(); return view(); });
  handle("voice-delete", (id) => { store(id).remove(); return view(); });
  handle("voice-models", async (id) => { let key = ""; try { const got = await speechProvider(String(id)); key = got.key; return await speechModels(got.provider, key); } catch (e) { throw new Error(explain(e, key)); } });
  handle("voice-set", async (x: any) => {
    await inTurn(() => {
      const voice = readVoice({ ...more.voice, ...(x?.to !== undefined && x.to !== more.voice.to ? { model: "" } : {}), ...x, agreed: more.voice.agreed });
      if (voice.kind === "model" && !stores.some((s) => s.model.id === voice.local)) voice.local = stores[0]?.model.id ?? "";
      if (voice.kind === "provider" && !settings.providers.some((p) => p.id === voice.to && speaks(p))) voice.to = settings.providers.find((p) => usable(p) && speaks(p))?.id ?? "";
      save(settings, keys, { ...more, voice });
    })();
    return view();
  });
  // Where a model comes from, in the person's own browser.
  handle("voice-about", (id) => shell.openExternal(store(id).model.about));
}

/** What a job needs to count the cost of a model. The price is read each time: the person may enter it while the job waits. */
export const priced = ({ provider, model }: { provider: Provider; model: string }) => ({ name: model, sends: sendsCost(provider), price: () => priceOf(settings.providers.find((p) => p.id === provider.id) ?? provider, model, more.prices[priceKey(provider.id, model)]) });
/** A line for each model that is chosen somewhere. */
function prices() {
  const all = [settings, ...more.spaces.flatMap((w) => (w.models ? [w.models] : []))].flatMap((r) => [r.acts, r.checks]);
  return [...new Set(all.flatMap((r) => (r ? [priceKey(r.provider, r.model)] : [])))].flatMap((key) => {
    const [id, model] = key.split("\n"), p = settings.providers.find((o) => o.id === id); if (!p) return [];
    const at = priceOf(p, model);
    return [{ provider: id, model, name: p.name, own: more.prices[key] ?? null, else: sendsCost(p) ? "sends" : at ? [at.input, at.output] : null }];
  });
}
export const settingsWindow = () => win;
export const tellSettings = (channel: string, data?: unknown) => { if (win && !win.webContents.isDestroyed()) win.webContents.send(channel, data); };
/** `tab`: the page to open at, else where it was. */
export function openSettings(tab?: unknown) {
  const at = typeof tab === "string" ? tab : "";           // a menu hands over its own item
  if (win) { win.show(); win.focus(); if (at) win.webContents.send("tab", at); return; }
  win = new BrowserWindow({ width: 820, height: 640, minWidth: 700, minHeight: 440, show: false, title: "Settings", fullscreenable: false,
    ...(process.platform === "darwin" ? { titleBarStyle: "hiddenInset", trafficLightPosition: { x: 18, y: 18 }, vibrancy: "sidebar" } as const : {}),
    webPreferences: { preload: join(import.meta.dirname, "settings-preload.cjs"), sandbox: true, contextIsolation: true, nodeIntegration: false } });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.on("closed", () => { win = null; endImport(); });
  win.once("ready-to-show", () => win?.show());
  if (at) win.webContents.once("did-finish-load", () => win?.webContents.send("tab", at));
  void win.loadFile(page);
}

/** One change after the other: a slow one must not bring back what a later one removed. */
let queue: Promise<unknown> = Promise.resolve();
const inTurn = (f: (...a: unknown[]) => unknown) => (...a: unknown[]) => { const r = queue.then(() => f(...a)); queue = r.catch(() => {}); return r; };
type Ask = [about: string, ask: () => Promise<unknown>];
/** The newest change of each setting. An older one that still waits for an answer no longer counts. */
const newest = new Map<string, object>();
/** Changes something the person may have to confirm. They are asked outside the queue, so that an open dialog holds up nothing else. `plan` then looks again at what is there now, and what it would ask differently is asked again. `about`: exactly what the person confirms. */
export async function settle(what: string[], plan: () => { asks: Ask[]; save: (got: Map<string, unknown>) => unknown }) {
  const mine = {}, got = new Map<string, unknown>(); for (const k of what) newest.set(k, mine);
  for (;;) {
    const open = await inTurn(async () => { if (what.some((k) => newest.get(k) !== mine)) return; const p = plan(), next = p.asks.find(([about]) => !got.has(about)); if (!next) await p.save(got); return next; })() as Ask | undefined;
    if (!open) return;
    const r = await open[1](); if (r === false || r === null) return;
    got.set(open[0], r);
  }
}
const allBrowser = (b: Reach, stay: boolean): Ask => [`all ${JSON.stringify([b, stay])}`, () => allowAll(place, win, "in the browser", web(b, stay, more.base.newSites))];
/** What a job in the browser was refused, as far as the person can add it to the workspace of the job, and whether it is there by now. `start`: the workspace as the job got it. */
export function offers(start: Workspace, refused: string[]): { what: string; added: boolean }[] {
  const now = spaceOf(start.id)?.browser; if (now?.mode !== "only") return [];
  return refused.flatMap((what) => { const t = ruleFor(what, start.browser); return t ? [{ what, added: lists(now.only, t.to, +t.ports) }] : []; });
}
/** What such a rule means for the programs that may hand over jobs there. The person is asked about them again, unless they allowed them as much before. */
function programsWith(w: Workspace, next: Reach): string {
  const all = w.id ? w.others.flatMap((g) => { const l = more.links.find((o) => o.id === g.id); return l ? [{ name: nameOf(l.program), again: !g.agreed || widens(g.reach, next, true) }] : []; })
    : more.clients.map((c) => ({ name: poses({ name: c.name, id: c.id ?? "" }) ? `${c.name} (not the connected one)` : c.name, again: widens(c.reach === undefined ? savedReach({ more: {} }) : readReach(c.reach), next, true) }));
  const names = (again: boolean) => all.filter((p) => p.again === again).map((p) => `“${p.name}”`).join(", "), free = names(false), asked = names(true);
  return [free && `These programs could reach it too: ${free}. You allowed them as much before, so HangarDive does not ask you again because of this.`, asked && `These programs could reach it too, but HangarDive asks for your approval first: ${asked}.`].filter(Boolean).join("\n") || "No other program may hand over jobs here.";
}
/** The person wants to add something a job was refused. They see the exact rule first. Only then is the name looked up: a page made it up, and it could carry something out. That comes last, and again after every other question, so that the answer is fresh. */
export async function addRefused(start: Workspace, what: string, over: BrowserWindow | null, find?: Find): Promise<void> {
  const rule = ruleFor(what, start.browser), id = start.id; let questions = 0; if (!rule) throw new Error("This address can only be entered in the settings.");
  await settle([`${id} add ${what}`], () => {
    const w = spaceOf(id); if (!w) throw new Error("This workspace was deleted. Nothing was added.");
    if (w.browser.mode !== "only") throw new Error(`The network of “${w.name}” is no longer set to Only these. Nothing was added.`);
    if (lists(w.browser.only, rule.to, +rule.ports)) return { asks: [], save: () => {} };
    if (w.browser.only.length >= MOST) throw new Error(`There can be at most ${MOST} targets. Nothing was added.`);
    const next: Reach = { ...w.browser, only: [...w.browser.only, rule] };
    const q = { type: "question" as const, message: `Add ${rule.to}:${rule.ports} to “${w.name}”?`, buttons: ["Add", "Cancel"], defaultId: 1, cancelId: 1,
      detail: `Jobs in this workspace can then reach ${rule.to} on port ${rule.ports}. This counts from the next job on.\n\n${programsWith(w, next)}\n\nWebsites often call addresses that nobody needs, for example for advertising or tracking. Add this one only if you know what it is for.` };
    const asks: Ask[] = [[`add ${JSON.stringify([q.message, q.detail])}`, async () => { questions++; return (await (over ? dialog.showMessageBox(over, q) : dialog.showMessageBox(q))).response === 0; }]];
    if (w.mode === "all") asks.push([`all ${JSON.stringify([w.name, next, w.stay])}`, () => { questions++; return allowAll(place, over, id ? `in “${w.name}”` : "in the browser", web(next, w.stay, w.newSites)); }]);
    asks.push([`public ${questions}`, async () => { await mustBePublic(rule, find); return true; }]);
    return { asks, save: () => { save(settings, keys, id ? withSpace({ ...w, browser: next }) : { ...more, browser: next }); tellSettings(id ? "spaces" : "machines"); } };
  });
}
/** Only the settings window may use these. Problems come back as text, because errors would arrive with technical words around them. */
const handle = (name: string, f: (...a: unknown[]) => unknown) => ipcMain.handle(`settings:${name}`, async (e: IpcMainInvokeEvent, ...a) => {
  if (!win || e.sender !== win.webContents || e.senderFrame?.url !== pathToFileURL(page).href) throw new Error("not allowed");
  try { return { ok: await f(...a) }; } catch (x) { return { error: (x as Error).message }; }
});
/** The "Machines" page. Every action answers with what there is now. */
export function machineChannels(desk: MachineDesk) {
  const view = () => ({ ...desk.view(), browser: more.browser });
  handle("machines", view);
  handle("target", (typed) => lookTarget(typed));
  handle("storage", () => desk.space());
  handle("browser", async (x: any) => { await settle(Object.keys(x ?? {}).map((k) => `browser ${k}`), () => {
    const next = { ...more.browser };
    if (x?.network !== undefined) { if (!forBrowser(x.network)) throw new Error("There is no such choice for the browser."); next.mode = x.network; }
    if (x?.targets !== undefined) { if (!Array.isArray(x.targets) || x.targets.length > MOST) throw new Error(`The browser can have at most ${MOST} targets.`); next.only = changedList(next.only, x.seen, readTargets(x.targets.map(readTarget))); }
    return { asks: more.mode === "all" && widens(more.browser, next, true) ? [allBrowser(next, more.base.stay)] : [], save: () => save(settings, keys, { ...more, browser: next }) };
  }); return view(); });
  for (const name of ["add", "update", "share", "setUp", "show", "restore", "eject", "attach", "reveal", "showSpace", "log", "remove"] as const)
    handle(`machine-${name}`, async (...a) => { await (desk[name] as (...a: unknown[]) => unknown)(...a); return view(); });
}
/** The connected computers on the same page. */
export function computerChannels(desk: ComputerDesk) {
  handle("computers", () => desk.view());
  handle("computer-test", (x) => desk.test((x ?? {}) as Entered));
  handle("computer-save", async (x) => { await desk.save((x ?? {}) as Entered); return desk.view(); });
  handle("computer-remove", async (id) => { await desk.remove(id); return desk.view(); });
}
/** The "Updates" page. `restart` says why not, if something still runs. `browser`: how old the browser's machine is. */
export function updateChannels(u: Updates, restart: () => void, browser: () => string) {
  const view = () => ({ ...u.state, current: app.getVersion(), auto: more.updates, browser: browser() });
  handle("updates", view);
  handle("update-look", () => { void u.look(true); return view(); });
  handle("update-load", (version) => { void u.load(version); return view(); });
  handle("update-skip", (version) => { u.skip(version); return view(); });
  handle("update-restart", () => { restart(); return view(); });
  handle("update-auto", inTurn((on) => { save(settings, keys, { ...more, updates: on === true }); u.tick(); return view(); }));
}
export const autoUpdate = () => more.updates;
/** Whether questions come up above other programs. Without it there is only a notification. */
export const panelWanted = () => more.panel;
/** Whether the page of an answer stays open while other jobs wait. Chosen beside the list of these jobs. */
export const keepsPage = () => more.keep;
export const keepPage = inTurn((on) => save(settings, keys, { ...more, keep: on === true }));
/** What a confirmation is about: the login exactly as it is now. After a change it counts no more. */
const asLogin = ({ id, name, sites, ref }: Login) => `login ${JSON.stringify([id, name, sites, ref])}`;
/** Reading it once is the confirmation. What is kept then, encrypted: the parts of a Keychain login, with 1Password only the permission. Null: not confirmed. */
async function freed(l: Login): Promise<string | null> {
  const why = `use “${l.name}” without you on ${l.sites.map(named).join(", ")}`, signal = AbortSignal.timeout(120000);
  if (why.length > 200) throw new Error("This login has too many websites to show them all in the question. Split it into two logins.");
  if (l.source === "1password") return (await present(place, why, signal)) ? "" : null;
  const s = await openKeychain(place, l.ref, why, signal); return s ? (await safeStorage.encryptStringAsync(JSON.stringify(s))).toString("base64") : null;
}
/** The "Workspaces" page. A change counts from the next job on; switching something off counts at once. */
function spaceChannels() {
  const at = (id: unknown) => { const w = spaceOf(String(id)); if (typeof id !== "string" || !w) throw new Error("This workspace was deleted."); return w; };
  const free = (name: string, but = "") => { if (more.spaces.some((w) => w.id !== but && w.name.toLowerCase() === name.toLowerCase())) throw new Error("There is already a workspace with this name."); return name; };
  const store = (w: Workspace, opened: More["opened"]) => { const next = withSpace(w), alone = new Set(next.spaces.flatMap((o) => Object.keys(o.logins).filter((l) => o.logins[l] === "alone"))); save(settings, keys, { ...next, opened: opened.filter((o) => alone.has(o.id)) }); };
  handle("space-add", inTurn((name) => {
    if (more.spaces.length >= MOST_SPACES) throw new Error(`There can be at most ${MOST_SPACES} workspaces.`);
    const w: Workspace = { id: randomUUID(), name: free(readName(name)), browser: savedReach({ more: {} }), mode: "usual", words: [], instructions: "", logins: Object.fromEntries(more.logins.map((l) => [l.id, "ask" as const])), stay: false, remember: false, hide: true, newSites: false, receivers: [], models: null, others: [] };
    save(settings, keys, { ...more, spaces: [...more.spaces, w] }); return { ...shown(), added: w.id };
  }));
  handle("space-remove", async (id) => { await settle([`${id} remove`], () => {
    const w = at(id); if (!w.id) throw new Error("“Default” always stays.");
    const q = { type: "warning" as const, message: `Delete the workspace “${w.name}”?`, detail: "Its settings and the sign-ins kept there are deleted. Saved logins stay.", buttons: ["Delete", "Cancel"], defaultId: 1, cancelId: 1 };
    return { asks: [[`delete ${w.name}`, async () => (await (win ? dialog.showMessageBox(win, q) : dialog.showMessageBox(q))).response === 0]], save: () => { forgetSignIns(w.id); const rest = more.spaces.filter((o) => o.id !== w.id); save(settings, keys, { ...more, spaces: rest, opened: more.opened.filter((o) => rest.some((r) => r.logins[o.id] === "alone")) }); } };
  }); return shown(); });
  handle("space-forget", inTurn((id) => { forgetSignIns(at(id).id); return shown(); }));
  handle("space-update", async (id, x: any) => { await settle(Object.keys(x ?? {}).map((k) => `${id} ${k} ${x.login ?? x.other ?? ""}`), () => {
    const w = at(id), next = { ...w }, asks: Ask[] = []; let forget = false;
    if (x?.instructions !== undefined) next.instructions = readInstructions(x.instructions);
    if (x?.remember !== undefined) next.remember = x.remember === true;
    if (x?.hide !== undefined) next.hide = x.hide !== false;
    if (x?.newSites !== undefined) next.newSites = x.newSites !== false;
    if (x?.receivers !== undefined) next.receivers = readReceivers(x.receivers);
    if (x?.stay !== undefined) {
      next.stay = x.stay === true;
      // From then on jobs can be signed in without a question, like with a released login.
      const why = `keep sign-ins in ${w.id ? `“${w.name}”` : "the browser"} for the next jobs`;
      if (next.stay && !w.stay) asks.push([why, () => present(place, why, AbortSignal.timeout(120000))]);
      // What is left from damaged settings counts again, what should have been deleted does not.
      forget ||= !next.stay || !w.stay && (!!unclean || !copied());
    }
    if (!w.id) return { asks, save: () => { if (forget) forgetSignIns(w.id); save(settings, keys, { ...more, base: { instructions: next.instructions, stay: next.stay, remember: next.remember, hide: next.hide, newSites: next.newSites, receivers: next.receivers } }); } };
    if (x?.name !== undefined) next.name = free(readName(x.name), w.id);
    if (x?.words !== undefined) next.words = readWords(x.words);
    if (x?.network !== undefined) { if (!forBrowser(x.network)) throw new Error("There is no such choice for the browser."); next.browser = { ...next.browser, mode: x.network }; }
    if (x?.targets !== undefined) { if (!Array.isArray(x.targets) || x.targets.length > MOST) throw new Error(`A workspace can have at most ${MOST} targets.`); next.browser = { ...next.browser, only: changedList(next.browser.only, x.seen, readTargets(x.targets.map(readTarget))) }; }
    if (x?.mode !== undefined) next.mode = readMode(x.mode);
    if (next.mode === "all" && (w.mode !== "all" || widens(w.browser, next.browser, true))) asks.push([`all ${JSON.stringify([w.name, next.browser, next.stay])}`, () => allowAll(place, win, `in “${w.name}”`, web(next.browser, next.stay, next.newSites))]);
    if (x?.own !== undefined) next.models = x.own === true ? w.models ?? { acts: settings.acts, checks: settings.checks } : null;
    if (next.models && !w.models && !(next.models.acts && next.models.checks)) throw new Error("Choose both models under Models first.");
    if (x?.other !== undefined) {
      const l = more.links.find((o) => o.id === x.other); if (!l) throw new Error("This program is no longer connected.");
      next.others = [...w.others.filter((g) => g.id !== l.id), ...(x.on === true ? [{ id: l.id, agreed: "", reach: readReach(null) }] : [])];
    }
    if (x?.login !== undefined) {
      const l = more.logins.find((o) => o.id === x.login), { [String(x.login)]: _, ...rest } = w.logins; if (!l || !["off", "ask", "alone"].includes(x.use)) throw new Error("There is no such login.");
      if (x.use === "alone") asks.push([asLogin(l), () => freed(l)]);
      forget ||= x.use === "off";
      next.logins = x.use === "off" ? rest : { ...rest, [l.id]: x.use };
    }
    return { asks, save: (got) => {
      if (forget) forgetSignIns(w.id);
      const l = more.logins.find((o) => o.id === x.login), data = l && got.get(asLogin(l)); store(next, typeof data === "string" ? [...more.opened.filter((o) => o.id !== x.login), { id: x.login, data }] : more.opened);
    } };
  }); return shown(); });
}
let changed = () => {};
export function settingsChannels(where: Place, onChange: () => void) {
  changed = onChange; place = where;
  handle("vault", async () => listOnePassword(await token(), AbortSignal.timeout(90000)));
  handle("report", (text) => openReport(String(text ?? "").slice(0, 5000)));
  handle("open", async (name) => { const to = Object.hasOwn(LINKS, String(name)) ? LINKS[String(name)] : ""; if (!to) throw new Error("There is no such link."); await shell.openExternal(to).catch(() => { throw new Error(name === "op-settings" ? "The 1Password app did not open. Is it installed?" : "This did not open."); }); });
  handle("login", inTurn(addLogin));
  handle("import", openExport); handle("import-add", inTurn(addExported)); handle("import-end", finishImport);      // not in turn: an entry that is being added right now no longer counts
  handle("login-edit", (id, x) => editLogin(String(id), x));
  handle("logout", inTurn(async (id) => {
    const l = more.logins.find((o) => o.id === id);
    if (l?.source === "keychain") await deleteKeychain(place, l.ref);
    if (l) for (const w of [spaceOf("")!, ...more.spaces]) if (Object.hasOwn(w.logins, l.id)) forgetSignIns(w.id);
    save(settings, keys, { ...more, logins: more.logins.filter((o) => o.id !== id), released: more.released.filter((r) => r.id !== id), opened: more.opened.filter((r) => r.id !== id), spaces: more.spaces.map((w) => ({ ...w, logins: Object.fromEntries(Object.entries(w.logins).filter(([k]) => k !== id)) })) });
    return shown();
  }));
  // Reading it once is the confirmation. Then it is kept like an API key, or, with 1Password, only the permission is.
  handle("release", async (id, on) => { await settle([`release ${id}`], () => {
    const l = more.logins.find((o) => o.id === id), about = l ? asLogin(l) : ""; if (!l) throw new Error("There is no such login.");
    return { asks: on === true ? [[about, () => freed(l)]] : [], save: (got) => save(settings, keys, { ...more, released: [...more.released.filter((r) => r.id !== id), ...(on === true ? [{ id: l.id, data: String(got.get(about)) }] : [])] }) };
  }); return shown(); });
  handle("mode", async (m) => {
    const mode = readMode(m); await settle(["mode"], () => ({ asks: mode === "all" && more.mode !== "all" ? [allBrowser(more.browser, more.base.stay)] : [], save: () => save(settings, keys, { ...more, mode }) }));
    return shown();
  });
  handle("client-all", async (name, on, id) => {
    const who = { name: String(name), id: String(id ?? "") }; let first: More["clients"][number] | undefined;
    await settle([`all ${JSON.stringify([who.name, who.id])}`], () => {
      const at = more.clients.find(isClient(who)); if (!at) throw new Error("There is no such program.");
      if (at !== (first ??= at)) throw new Error("What this program may do changed meanwhile. Try again.");       // removed and let in anew, or for other models
      const ask: Ask = ["all", () => allowAll(place, win, `for jobs from “${at.name}”`, "This counts in the browser, in workspaces and on machines, wherever you allowed everything and this program may hand over jobs.")];
      return { asks: on === true && !at.all ? [ask] : [], save: () => save(settings, keys, { ...more, clients: more.clients.map((c) => (c === at ? { ...c, all: on === true } : c)) }) };
    }); return shown();
  });
  handle("token", inTurn(async (t) => {
    const v = String(t ?? "").trim();
    if (v && !/^ops_[\w-]{20,5000}$/.test(v)) throw new Error("This is not a service account token. It begins with ops_.");
    save(settings, keys, { ...more, token: v ? (await safeStorage.encryptStringAsync(v)).toString("base64") : "" });
    return shown();
  }));
  handle("panel", inTurn((on) => { save(settings, keys, { ...more, panel: on === true }); return shown(); }));
  handle("words", inTurn((w) => { save(settings, keys, { ...more, words: readWords(w) }); return shown(); }));
  handle("calls", inTurn((n) => { const calls = readCalls(n); if (calls === null) throw new Error("Enter a whole number from 1 to 100000."); save(settings, keys, { ...more, calls }); return shown(); }));
  handle("money", inTurn((n) => { const money = n === null ? null : readMoney(n); if (n !== null && money === null) throw new Error("Enter an amount from 0.01 to 10000, or nothing."); save(settings, keys, { ...more, money }); return shown(); }));
  handle("price", inTurn((provider, model, x) => {
    const key = priceKey(String(provider), String(model)), at = x === null ? null : readPrice(x), { [key]: _, ...rest } = more.prices;
    if (x !== null && !at) throw new Error("Enter both prices per million tokens, or neither.");
    save(settings, keys, { ...more, prices: at ? { ...rest, [key]: at } : rest }); return shown();
  }));
  handle("client", inTurn((name, id) => { const gone = isClient({ name: String(name), id: String(id ?? "") }); save(settings, keys, { ...more, clients: more.clients.filter((c) => !gone(c)), spaces: more.spaces.map((w) => ({ ...w, others: w.others.filter((g) => !id || g.id !== id) })) }); return shown(); }));
  handle("programs", allPrograms);
  handle("connect", async (id, on) => { await inTurn(() => link(String(id), on === true))(); return allPrograms(); });
  spaceChannels();
  handle("get", shown);
  /** Tries what stands in the form. Nothing is saved. The saved key is used only on its own server. */
  handle("try", async (x: any, typed) => {
    const id = String(x?.id), url = readTyped({ id: "x", name: "x", style: "chat", url: x?.url, models: [] }).url, given = typeof typed === "string" ? typed.trim() : "";
    if (given.length > 1000) throw new Error("The key is too long.");
    const old = settings.providers.find((o) => o.id === id), key = given || (old && keys[id] && sameServer(keys[id].url, url) ? await keyFor(old) : "");
    if (!key && !isLocal(url)) throw new Error("Enter the API key first.");
    const names = (Array.isArray(x.models) ? x.models : []).filter((m: unknown): m is string => typeof m === "string"), chosen = chosenOf(id);
    const found = await findOut({ id, name: String(x.name ?? "").trim(), url: x.url, style: Object.hasOwn(STYLES, x.style) ? x.style : "auto", models: names, ...(old && sameServer(old.url, url) ? { decides: old.decides, saved: old.url === readUrl(x.url) } : {}) }, key, names.length ? names : chosen);
    if (!found.ok || !("provider" in found)) return { ok: false, text: found.text };
    const { provider: p, model, text } = found, lines = [`${model}: ${text}`]; let ok = true;
    for (const m of new Set(chosen)) if (m !== model && p.models.includes(m)) { const r = await tryModel(p, key, m); ok &&= r.ok; lines.push(`${m}: ${r.text}`); }
    return { ok, text: lines.join(" "), style: p.style, url: p.url, models: p.models, decides: p.decides ?? [], cloud: p.cloud ?? {}, listed: !!p.listed };
  });
  handle("save", async (x, key) => {
    if ((x as any)?.style === "auto") throw new Error("Test first, so that HangarDive finds the API style. Or choose one.");
    await inTurn(saveProvider)(x, key);
    const p = settings.providers.find((o) => o.id === (x as Provider).id)!, problem = await refresh(p), now = settings.providers.find((o) => o.id === p.id);
    return { ...shown(), problem: now?.models.length ? "" : `The list of models could not be loaded: ${problem} You can enter names by hand.` };
  });
  handle("look", async () => { await lookForModels(true); return shown(); });
  handle("local", async (now) => { const seen = now === true ? (await lookLocal()).view : ended; return loading?.view ?? seen; });
  handle("local-get", getLocal);
  handle("local-stop", () => { loading?.stop.abort(); return loading?.view ?? ended; });
  handle("remove", inTurn((id) => {
    const { [String(id)]: _, ...rest } = keys;
    save(readSettings({ ...settings, providers: settings.providers.filter((p) => p.id !== id) }), rest);
    return shown();
  }));
  handle("role", async (which, role, space) => { const id = typeof space === "string" ? space : ""; await chooseRole(which, role, id, !!id); return shown(); });
}
