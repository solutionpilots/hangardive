// The settings window and the file behind it. Keys are encrypted with a key from the Keychain and never go back to a window.
import { app, BrowserWindow, ipcMain, safeStorage, type IpcMainInvokeEvent } from "electron";
import { copyFileSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { readLogin, readSite, siteOf, type Login, type Part } from "../core/logins.ts";
import type { Extra } from "../core/job.ts";
import { readMode } from "../core/rules.ts";
import { allowAll, web } from "./mode.ts";
import { FRESH, readSaved, readWords, type More, type Stored } from "./saved.ts";
import { forBrowser, lookTarget, MOST, readReach, readTarget, readTargets, savedReach, widens, type Reach } from "../core/reach.ts";
import { deleteKeychain, listOnePassword, openKeychain, openOnePassword, partOf, readOnePassword, saveKeychain, type Secret } from "../platform/logins-mac.ts";
import { present } from "../platform/presence-mac.ts";
import type { Place } from "../platform/place.ts";
import type { MachineDesk } from "./machines.ts";
import type { Model } from "../core/engine.ts";
import { pathToFileURL } from "node:url";
import { DEFAULTS, explain, isLocal, listModels, readProvider, readSettings, STYLES, tryModel, warnings, type Provider, type Role, type Settings } from "../core/models.ts";

let more: More = FRESH, place: Place;
const page = join(import.meta.dirname, "settings.html");
let settings: Settings = DEFAULTS, keys: Record<string, Stored> = {}, win: BrowserWindow | null = null, notice = "";
const file = () => join(app.getPath("userData"), "settings.json");

/** Reads the file. If something in it was damaged: a sentence for the person, once, as what is left is saved right away. The damaged file is kept beside it. */
export function loadSettings(): string {
  if (!existsSync(file())) return "";
  let text = ""; try { text = readFileSync(file(), "utf8"); } catch { /* as damaged as can be */ }
  const got = readSaved(text); ({ settings, keys, more } = got);
  if (!got.lost.length) return "";
  const said = `Reset or incomplete: ${got.lost.join(", ")}. Everything else was kept. Until you choose otherwise, jobs in the browser ask about every step.${more.browser.mode === "only" ? " The browser reaches only the targets listed for it under Machines." : ""} The damaged file is kept as settings.json.broken.`;
  try { copyFileSync(file(), `${file()}.broken`); save(settings, keys, more); } catch { /* told again at the next start */ }
  notice = `The settings were damaged. ${said}`;
  return said;
}
function save(next: Settings, nextKeys: Record<string, Stored>, nextMore = more) {
  // Written next to it first, so that a crash leaves the old file whole.
  writeFileSync(`${file()}.new`, JSON.stringify({ settings: next, keys: nextKeys, more: nextMore }, null, 1), { mode: 0o600 });
  renameSync(`${file()}.new`, file());
  settings = next; keys = nextKeys; more = nextMore; notice = ""; changed();
}
const hasKey = (p: Provider) => keys[p.id]?.url === p.url;
/** For calls from this process only. */
async function keyFor(p: Provider): Promise<string> {
  if (!hasKey(p)) return "";
  try { return (await safeStorage.decryptStringAsync(Buffer.from(keys[p.id].data, "base64"))).result; }
  catch { throw new Error(`The saved key of ${p.name} cannot be read any more. Enter it again in the settings.`); }
}
const usable = (p: Provider) => hasKey(p) || isLocal(p.url);
/** What the main window needs to choose the two models. */
export const choices = (now: { acts: Role; checks: Role } | null = null) => ({ warnings: warnings(now ? { ...settings, ...now } : settings), acts: settings.acts, checks: settings.checks, providers: settings.providers.filter(usable).map(({ id, name, models, decides }) => ({ id, name, models, decides: decides ?? [] })) });

/** Asks one provider for its models. The answer changes only the list, and only if the provider is still the same. A chosen model stays in it. */
async function refresh(p: Provider): Promise<string> {
  let got: Awaited<ReturnType<typeof listModels>>, key = ""; const by = keys[p.id]?.data;
  try { key = await keyFor(p); got = await listModels(p, key); if (!got.models.length) return "The provider named no usable models."; } catch (e) { return explain(e, key); }
  await inTurn(() => {
    const now = settings.providers.find((o) => o.id === p.id);
    if (!now || now.url !== p.url || now.style !== p.style || keys[p.id]?.data !== by) return;      // another account may have other models
    const kept = [settings.acts, settings.checks].filter((r) => r?.provider === p.id).map((r) => r!.model), decides = [...new Set([...(got.decides ?? []), ...(now.decides ?? []).filter((m) => kept.includes(m))])];
    const next = readProvider({ ...now, style: got.style ?? now.style, models: [...new Set([...got.models, ...kept])], decides, listed: true });
    if (JSON.stringify(next) !== JSON.stringify(now)) save(readSettings({ ...settings, providers: settings.providers.map((o) => (o === now ? next : o)) }), keys);
  })();
  return "";
}
/** Ollama tells by itself that it is there. The test page variable keeps the app's own tests away from the real one. */
const OLLAMA = process.env.HANGARDIVE_OLLAMA ?? (process.env.HANGARDIVE_TEST_PAGE ? "" : "http://127.0.0.1:11434");
async function findOllama() {
  if (!OLLAMA || !isLocal(OLLAMA)) return;
  const port = new URL(OLLAMA).port, there = () => settings.providers.find((p) => isLocal(p.url) && new URL(p.url).port === port);
  if (!there()) {
    const p: Provider = { id: "ollama", name: "Ollama on this Mac", style: "ollama", url: `${OLLAMA}/v1`, models: [] };
    const got = await listModels(p, "", 1500).catch(() => null);
    if (!got?.models.length) return;
    await inTurn(() => { if (!there() && !settings.providers.some((o) => o.id === p.id)) save(readSettings({ ...settings, providers: [...settings.providers, { ...p, ...got, listed: true }] }), keys); })();
  } else await refresh(there()!);
}
let asked = 0;
/** Local models may come and go at any time, the lists of the others are asked for now and then. */
export async function lookForModels(all = false) {
  const due = all || Date.now() - asked > 6 * 3600000; if (due) asked = Date.now();
  await Promise.all([findOllama(), ...(due ? settings.providers.filter(hasKey).map(refresh) : [])]).catch(() => {});
}
/** One role at a time: a window may not know yet what was chosen in the other one. */
export const chooseRole = (which: unknown, role: unknown) => inTurn(() => { if (which !== "acts" && which !== "checks") throw new Error("no such role"); save(readSettings({ ...settings, [which]: role }), keys); })();
const token = async () => (more.token ? (await safeStorage.decryptStringAsync(Buffer.from(more.token, "base64"))).result : "");
/** What every job gets: the saved logins as they are at that moment, and the person's own words. */
export const extra = (): Extra => ({ logins: () => more.logins, read: async (l, part, signal) => {
  const mine = opened?.id === l.id && Date.now() <= opened.until;
  if (l.source === "1password" && (!mine || part === "code" && !opened!.secret.code)) return readOnePassword(l, part, await token(), signal);
  if (!opened || opened.id !== l.id || Date.now() > opened.until) throw new Error("the login has to be confirmed again");
  return partOf(opened.secret, part);
}, words: more.words, release: async (l, signal) => {
  const r = more.released.find((o) => o.id === l.id); if (!r) return false;
  const secret: Secret = l.source === "1password" ? (await openOnePassword(l, await token(), signal)).secret : JSON.parse((await safeStorage.decryptStringAsync(Buffer.from(r.data, "base64"))).result);
  if (signal.aborted || !more.released.includes(r)) return false;
  keep(l.id, secret); return true;
} });
/** How much a job in the browser asks, and whether this program may use "Everything allowed". */
export const browserMode = () => more.mode;
export const mayAll = (client: string, agreed: string) => more.clients.some((c) => c.name === client && c.agreed === agreed && c.all === true);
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
export const browserReach = (): Reach => more.browser;
/** A program may hand over jobs with the models the person agreed to, as long as the browser reaches nothing it did not reach then. Without a note of that it was the public web. */
export const isAllowed = (name: string, agreed: string) => more.clients.some((c) => c.name === name && c.agreed === agreed && !widens(c.reach === undefined ? savedReach({ more: {} }) : readReach(c.reach), more.browser, true));
/** `reach`: what the person was shown. */
export const allowClient = (name: string, agreed: string, reach: Reach) => inTurn(() => save(settings, keys, { ...more, clients: [...more.clients.filter((c) => c.name !== name), { name, agreed, reach }] }))();

/** Adds a login. The secrets of a Keychain login go straight into the Keychain and never into the settings file. */
async function addLogin(x: any) {
  const id = randomUUID(), mine = x?.source === "keychain", text = (v: unknown) => { const t = typeof v === "string" ? v : ""; if (t.length > 2000) throw new Error("This is too long for a login."); return t; };
  // 1Password keeps whatever address was typed. Those that cannot work here are left out.
  const sites = (Array.isArray(x?.sites) ? x.sites : []).flatMap((s: unknown) => { try { return [readSite(mine ? s : String(s).replace(/^http:\/\/(?!localhost|127\.)/i, "https://"))]; } catch (e) { if (mine) throw e; return []; } });
  let l = readLogin({ ...x, id, sites, ref: mine ? id : x?.ref, has: undefined });
  if (more.logins.some((o) => o.name === l.name)) throw new Error("There is already a login with this name.");
  if (mine) {
    const s = { user: text(x.user).trim(), password: text(x.password), code: text(x.code).trim() };
    if (!s.user && !s.password) throw new Error("Enter a user name or a password.");
    await saveKeychain(place, id, s); l = { ...l, has: held(s) };
  } else l = { ...l, has: (await openOnePassword(l, await token(), AbortSignal.timeout(90000))).has };      // only which parts there are
  save(settings, keys, { ...more, logins: [...more.logins, l] });
  return shown();
}
const mcp = () => join(place.root, "scripts/hangardive-mcp");
const shown = () => ({ logins: more.logins.map((l) => ({ ...l, released: more.released.some((r) => r.id === l.id) })), mode: more.mode, words: more.words, clients: more.clients.map((c) => ({ name: c.name, all: c.all === true })), token: !!more.token, mcp: mcp(), ...settings, styles: STYLES, warnings: warnings(settings), notice, keys: settings.providers.filter(hasKey).map((p) => p.id) });

/** Saves one provider. An empty key field keeps the saved key, as long as the address stays the same. */
async function saveProvider(x: unknown, key: unknown) {
  const p = readProvider(x), old = settings.providers.find((o) => o.id === p.id), all = settings.providers, next = { ...keys };
  if (typeof key === "string" && key.trim()) {
    if (key.length > 1000) throw new Error("The key is too long.");
    if (!(await safeStorage.isAsyncEncryptionAvailable())) throw new Error("The Keychain is not available, so the key was not saved.");
    next[p.id] = { url: p.url, data: (await safeStorage.encryptStringAsync(key.trim())).toString("base64") };
  }
  if (next[p.id] && next[p.id].url !== p.url) delete next[p.id];
  // The window sends no list if the provider has one. What it can do was learned from the provider and stays with the address.
  if (old?.url === p.url && old.listed && !p.models.length) Object.assign(p, { models: old.models, decides: old.decides, listed: true });
  save(readSettings({ ...settings, providers: all.some((o) => o.id === p.id) ? all.map((o) => (o.id === p.id ? p : o)) : [...all, p] }), next);
  return shown();
}

/** The two models of a job with their keys, or a sentence why it cannot start. */
/** One model with its key, or a sentence about what is missing. */
export async function modelFor(role: Role): Promise<Model> {
  const p = settings.providers.find((o) => o.id === role?.provider); if (!p || !role || !(p.models.includes(role.model) || p.decides?.includes(role.model))) throw new Error("Choose a model first.");
  const m = { provider: p, model: role.model, key: await keyFor(p) };
  if (!m.key && !isLocal(p.url)) throw new Error(`${p.name} has no API key yet. Add one in the settings, or choose another model.`);
  return m;
}
export async function rolesForJob(): Promise<{ acts: Model; checks: Model }> {
  const settled = settings, find = async (r: Role) => { const p = settings.providers.find((o) => o.id === r?.provider); return p && r ? { provider: p, model: r.model, key: await keyFor(p) } : null; };
  const acts = await find(settings.acts), checks = await find(settings.checks);
  if (settled !== settings) return rolesForJob();          // changed while the Keychain answered
  if (!acts || !checks) throw new Error("Choose both models first.");
  for (const m of [acts, checks]) if (!m.key && !isLocal(m.provider.url)) throw new Error(`${m.provider.name} has no API key yet. Add one in the settings, or choose another model.`);
  return { acts, checks };
}

export const settingsWindow = () => win;
export const tellSettings = (channel: string) => { if (win && !win.webContents.isDestroyed()) win.webContents.send(channel); };
/** `tab`: the page to open at, else where it was. */
export function openSettings(tab?: unknown) {
  const at = typeof tab === "string" ? tab : "";           // a menu hands over its own item
  if (win) { win.show(); win.focus(); if (at) win.webContents.send("tab", at); return; }
  win = new BrowserWindow({ width: 820, height: 640, minWidth: 700, minHeight: 440, show: false, title: "Settings", fullscreenable: false,
    ...(process.platform === "darwin" ? { titleBarStyle: "hiddenInset", trafficLightPosition: { x: 18, y: 18 }, vibrancy: "sidebar" } as const : {}),
    webPreferences: { preload: join(import.meta.dirname, "settings-preload.cjs"), sandbox: true, contextIsolation: true, nodeIntegration: false } });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.on("closed", () => { win = null; });
  win.once("ready-to-show", () => win?.show());
  if (at) win.webContents.once("did-finish-load", () => win?.webContents.send("tab", at));
  void win.loadFile(page);
}

/** One change after the other: a slow one must not bring back what a later one removed. */
let queue: Promise<unknown> = Promise.resolve();
const inTurn = (f: (...a: unknown[]) => unknown) => (...a: unknown[]) => { const r = queue.then(() => f(...a)); queue = r.catch(() => {}); return r; };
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
  handle("browser", inTurn(async (x: any) => {
    const next = { ...more.browser };
    if (x?.network !== undefined) { if (!forBrowser(x.network)) throw new Error("There is no such choice for the browser."); next.mode = x.network; }
    if (x?.targets !== undefined) { if (!Array.isArray(x.targets) || x.targets.length > MOST) throw new Error(`The browser can have at most ${MOST} targets.`); next.only = readTargets(x.targets.map(readTarget)); }
    if (more.mode === "all" && widens(more.browser, next, true) && !(await allowAll(place, win, "in the browser", web(next)))) return view();
    save(settings, keys, { ...more, browser: next });
    return view();
  }));
  for (const name of ["add", "update", "share", "setUp", "show", "restore", "eject", "attach", "reveal", "remove"] as const)
    handle(`machine-${name}`, async (...a) => { await (desk[name] as (...a: unknown[]) => unknown)(...a); return view(); });
}
let changed = () => {};
export function settingsChannels(where: Place, onChange: () => void) {
  changed = onChange; place = where;
  handle("vault", async () => listOnePassword(await token(), AbortSignal.timeout(90000)));
  handle("login", inTurn(addLogin));
  handle("logout", inTurn(async (id) => {
    const l = more.logins.find((o) => o.id === id);
    if (l?.source === "keychain") await deleteKeychain(place, l.ref);
    save(settings, keys, { ...more, logins: more.logins.filter((o) => o.id !== id), released: more.released.filter((r) => r.id !== id) });
    return shown();
  }));
  // Reading it once is the confirmation. Then it is kept like an API key, or, with 1Password, only the permission is.
  handle("release", async (id, on) => {
    const l = more.logins.find((o) => o.id === id); if (!l) throw new Error("There is no such login.");
    let data = "";
    if (on === true) {
      const why = `use “${l.name}” without you on ${l.sites.map((s) => new URL(s).host).join(", ")}`, signal = AbortSignal.timeout(120000);
      if (l.source === "1password") { if (!(await present(place, why, signal))) return shown(); }
      else { const s = await openKeychain(place, l.ref, why, signal); if (!s) return shown(); data = (await safeStorage.encryptStringAsync(JSON.stringify(s))).toString("base64"); }
    }
    return inTurn(() => { save(settings, keys, { ...more, released: [...more.released.filter((r) => r.id !== id), ...(on === true && more.logins.some((o) => o.id === id) ? [{ id: l.id, data }] : [])] }); return shown(); })();
  });
  handle("mode", async (m) => {
    const mode = readMode(m); if (mode === "all" && more.mode !== "all" && !(await allowAll(place, win, "in the browser", web(more.browser)))) return shown();
    return inTurn(() => { save(settings, keys, { ...more, mode }); return shown(); })();
  });
  handle("client-all", async (name, on) => {
    const at = more.clients.find((c) => c.name === name); if (!at) throw new Error("There is no such program.");
    if (on === true && !at.all && !(await allowAll(place, win, `for jobs from “${at.name}”`, "This counts in the browser and on machines where you allowed everything."))) return shown();
    return inTurn(() => { save(settings, keys, { ...more, clients: more.clients.map((c) => (c.name === at.name && c.agreed === at.agreed ? { ...c, all: on === true } : c)) }); return shown(); })();
  });
  handle("token", inTurn(async (t) => {
    const v = String(t ?? "").trim();
    if (v && !/^ops_[\w-]{20,5000}$/.test(v)) throw new Error("This is not a service account token. It begins with ops_.");
    save(settings, keys, { ...more, token: v ? (await safeStorage.encryptStringAsync(v)).toString("base64") : "" });
    return shown();
  }));
  handle("words", inTurn((w) => { save(settings, keys, { ...more, words: readWords(w) }); return shown(); }));
  handle("client", inTurn((name) => { save(settings, keys, { ...more, clients: more.clients.filter((c) => c.name !== name) }); return shown(); }));
  handle("get", shown);
  handle("save", async (x, key) => {
    await inTurn(saveProvider)(x, key);
    const p = settings.providers.find((o) => o.id === (x as Provider).id)!, problem = await refresh(p), now = settings.providers.find((o) => o.id === p.id);
    return { ...shown(), problem: now?.models.length ? "" : `The list of models could not be loaded: ${problem} You can enter names by hand.` };
  });
  handle("look", async () => { await lookForModels(true); return shown(); });
  handle("remove", inTurn((id) => {
    const { [String(id)]: _, ...rest } = keys;
    save(readSettings({ ...settings, providers: settings.providers.filter((p) => p.id !== id) }), rest);
    return shown();
  }));
  handle("role", async (which, role) => { await chooseRole(which, role); return shown(); });
  handle("test", async (id, model) => {
    const p = settings.providers.find((o) => o.id === id);
    if (!p || !p.models.includes(String(model))) throw new Error("Save this provider first.");
    return tryModel(p, await keyFor(p), String(model));
  });
}
