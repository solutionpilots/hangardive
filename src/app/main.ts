// The desktop app. This process owns the job and every decision; the window only shows and sends clicks.
import "./packaged.ts";
import { app, autoUpdater, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, net, Notification, powerMonitor, powerSaveBlocker, safeStorage, session, shell, Tray, type IpcMainInvokeEvent } from "electron";
import { accessSync, constants, copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import { isLocal, isNew, passedTo, reaches, sees } from "../core/models.ts";
import { counted, judgeWith, planWith, type Log } from "../core/engine.ts";
import { DesktopJob } from "../core/desktop.ts";
import { Job, type Judge, type Planner, type State } from "../core/job.ts";
import { loopWith } from "../core/loop.ts";
import { CALLS, ENDED, UNANSWERED, usd, type Work } from "../core/work.ts";
import { dialFor, Relay } from "../core/relay.ts";
import { limits } from "../core/reach.ts";
import { Attention } from "./attention.ts";
import { Panel, type Click, type Shown } from "./panel.ts";
import { readInput } from "./input.ts";
import { BOTH, Bridge, Denied, mayAdd, type Caller } from "./bridge.ts";
import { Queue, wordsOf, type Waiting } from "./queue.ts";
import type { Check } from "../mcp/tools.ts";
import { granted, jobText, type Workspace } from "../core/workspaces.ts";
import { accountOf, allOf, allowClient, allowIn, answerOffer, autoUpdate, choices, computerChannels, chooseRole, extra, isAllowed, keyless, known, lock, lookForModels, keepPage, keepsPage, machineChannels, onLanguage, mayAll, offer, openSettings, panelWanted, poses, priced, spaceNamed, spaceOf, target, spacesShown, settingsWindow, tellSettings, unasked, unlock, modelFor, rolesChosen, rolesForJob, settingsChannels, startSettings, updateChannels, addRefused, offers, voiceChannels, voiceDeps, voiceWhere } from "./settings.ts";
import { refuseMedia, Voice } from "../core/voice.ts";
import { macVoice, recogniser } from "../platform/voice-mac.ts";
import { LOCAL_MODELS, localModels, SpeechStore } from "../core/speech-model.ts";
import { guardDialogs, onPrompt } from "../platform/prompts.ts";
import { Updates } from "./updates.ts";
import { jobList, newest, type Crypt, type Listed, type Origin } from "./history.ts";
import { activityFile } from "./activity.ts";
import { openActivity, startActivity, tellActivity } from "./activity-window.ts";
import { fileStore } from "./files.ts";
import { delivery } from "./outbox.ts";
import { attachments, type Attach } from "./attach.ts";
import { quarantine } from "../platform/quarantine.ts";
import { MOST_INTO, risky, safeName, type Attached, type JobFile } from "../core/files.ts";
import { savedLine, type Placed } from "../core/log.ts";
import { addsTo, forAgent } from "../core/folders.ts";
import { openReport, startReport } from "./report.ts";
import { templateList } from "./templates.ts";
import { scheduler, type Doors } from "./schedules.ts";
import { ANSWER, atMost, costSaid, mayDo, NO_ANSWER, notNow, Unanswered, type Schedule } from "../core/schedule.ts";
import { EXAMPLES, damaged, fields, fromJob, jobFor, missingIn, readTemplate, type Asks, type From, type Template } from "../core/templates.ts";
import { machineDesk, openLog, type MachineDesk } from "./machines.ts";
import { computerDesk, isComputer, isHere, type ComputerDesk } from "./computers.ts";
import { ownMac } from "./own-mac.ts";
import { connectTo } from "../platform/remote-mac.ts";
import { allowAll, reach, web } from "./mode.ts";
import { readMode, type Mode } from "../core/rules.ts";
import { startVm } from "../platform/vm-mac.ts";
import { buildImage, finishImage, imageBuilt, imageDue, imageState, isBuilding, renewImage, setupLog, stopBuilding, type Progress } from "../platform/image-mac.ts";
import { placeFor } from "../platform/place.ts";
import type { Action, Facts, Screen } from "../core/guest.ts";
import { later, type Lease, type MachineSpec, type Start } from "../platform/machines.ts";
import type { Machine, MachineOptions } from "../core/machine.ts";
import { startMachine } from "../platform/machine-mac.ts";
import { present } from "../platform/presence-mac.ts";
import { startReader } from "../platform/read-mac.ts";
import { joined, language, part as along, phrase, tx, tr, txShow } from "../text/index.ts";

const root = join(import.meta.dirname, "../..");
const place = placeFor(root, app.getPath("userData"));
const page = join(import.meta.dirname, "window.html");
const background = process.argv.includes("--background");
let win: BrowserWindow | null = null, tray: Tray, job: Work | null = null, past: Listed[] = [], note: Notification | null = null;
let desk: MachineDesk, computers: ComputerDesk, updates: Updates;
/** Which saved machine a job runs on, for the window. Jobs in the browser have none. */
const on = new WeakMap<Work, { spec: Lease["spec"]; name: string; keep: boolean; trouble: Lease["trouble"] }>();
/** Which connected computer a job controls. `local`: its address is on this Mac, so perhaps a tunnel. */
const linked = new WeakMap<Work, { id: string; name: string; local: boolean }>();
/** The workspace of a job in the browser, as it was when the job started. */
const within = new WeakMap<Work, Workspace>();
/** The two models of a job, as they are chosen right now. */
const chose = new WeakMap<Work, { roles: Roles }>();
const where = (j: Work) => { const m = on.get(j), c = linked.get(j); return c ? { name: c.name, keep: true, trouble: "" as const, real: c.local ? "local" as const : "open" as const } : m && { name: m.name, keep: m.keep, trouble: m.trouble(), adds: addsTo(m.spec.folders) }; };
/** Unclear jobs the person has looked at since the app started. */
const seen = new Set<string>();
const shown = () => (job ? { ...job.state, ...(seen.has(job.state.id) ? { checked: true } : {}), machine: where(job), space: spaceName(job), queued: fromQueue.has(job), offers: offered(job), missing: missingIn(job.state) } : null);
/** What the browser was refused and the person could add. The names come from pages: only the window sees them, no model and no other program. */
const REFUSED = " (blocked)", offered = (j: Work) => { const w = within.get(j); return w ? offers(w, j.state.hosts.filter((h) => h.endsWith(REFUSED)).map((h) => h.slice(0, -REFUSED.length))) : []; };
const spaceName = (j: Work) => { const w = within.get(j); return w?.id ? w.name : ""; };
/** The app's own tests put stand-ins in the place of the machine and of the job on it. */
async function part<T>(real: T, standIn: string | undefined): Promise<T> { return process.env.HANGARDIVE_TEST_PAGE && standIn ? import(pathToFileURL(standIn).href) : real; }
const driver = async () => { const m = await part({ startMachine }, process.env.HANGARDIVE_TEST_MACHINE); return (o: MachineOptions): Machine => m.startMachine(place, o); };

/** Test jobs without a model: pays the invoice on the local test page, unless it is paid. */
const planner: Planner = async (view, last) => {
  if (last?.result === "done" || view.elements.some((e) => /^Paid [1-9]/.test(e.label))) return null;
  return view.elements.find((e) => e.label === "Pay invoice") ?? null;
};
/** The same for a harmless step that repeats: uploads three invoices on the test page. */
const uploads: Planner = async (view) => {
  if (view.elements.some((e) => /^Uploaded ([3-9]|\d\d)/.test(e.label))) return null;
  return view.elements.find((e) => e.label === "Upload invoice") ?? null;
};

/** Downloads the report of the test page. Once it is listed it is on its way: another click would fetch it twice. */
const reports: Planner = async (view) => {
  if (view.files?.length) return view.files.some((f) => f.endsWith("(complete)")) ? { done: "The report is downloaded." } : { wait: true };
  return view.elements.find((e) => e.label === "Download report") ?? { wait: true };
};

function show() {
  if (!desk) return;                                         // the settings are not read yet
  if (!win) {
    win = new BrowserWindow({
      width: 1280, height: 820, minWidth: 940, minHeight: 560, show: false, title: "HangarDive", icon: join(root, "assets/icon.png"),
      ...(process.platform === "darwin" ? { titleBarStyle: "hiddenInset", trafficLightPosition: { x: 18, y: 18 }, vibrancy: "sidebar" } as const : {}),
      webPreferences: { preload: join(import.meta.dirname, "preload.cjs"), sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (e) => e.preventDefault());
    for (const e of ["focus", "blur", "show", "hide", "minimize", "restore"] as const) win.on(e as "focus", look);
    win.on("closed", () => { voice?.cancel(); copies?.letGo(); win = null; look(); });               // the job keeps running, Stop stays in the menu bar
    for (const e of ["render-process-gone", "did-start-loading"] as const) win.webContents.on(e as "did-start-loading", () => voice?.cancel());
    win.once("ready-to-show", () => (background ? win?.showInactive() : win?.show()));
    void win.loadFile(page);
  } else { win.show(); win.focus(); }
}
const HOME = "https://solutionpilots.com/";
/** The one recording there may be. It is thrown away when the field it was meant for goes away, when something new asks the person, and when the Mac or the app is on its way out. */
let voice: Voice | null = null, asked_ = "";      // `asked_`: the question there was at the last look
let info: BrowserWindow | null = null;
function about() {
  if (info) { info.show(); info.focus(); return; }
  info = new BrowserWindow({ width: 340, height: 350, resizable: false, minimizable: false, maximizable: false, fullscreenable: false, show: false, title: tx("main.aboutTitle"), titleBarStyle: "hiddenInset", webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  // Its one link opens in the person's own browser.
  info.webContents.setWindowOpenHandler(({ url }) => { if (url === HOME) void shell.openExternal(HOME); return { action: "deny" }; });
  info.webContents.on("will-navigate", (e) => e.preventDefault());
  info.on("closed", () => { info = null; }); info.once("ready-to-show", () => info?.show());
  sayAbout();
}
/** The page has no preload: it is told the language with its address, and loaded again after a change. It holds no input. */
function sayAbout() { void info?.loadFile(join(import.meta.dirname, "about.html"), { query: { version: app.getVersion(), lang: language() } }); }
const send = (channel: string, data: unknown) => { if (win && !win.webContents.isDestroyed()) win.webContents.send(channel, data); };
const busy = () => !!job && !ENDED.includes(job.state.status);

/** Where new versions are. Only a build made for release has this file; one from the source could not check them. */
const feed = () => { const f = join(root, "update-feed"); return process.env.HANGARDIVE_TEST_FEED ?? (app.isPackaged && existsSync(f) ? readFileSync(f, "utf8").trim() : ""); };
/** While a job runs, a machine is open or something is being built, nothing restarts the app. */
const occupied = () => busy() || preparing || queue.list.length > 0 || setup.state === "building" || renewing || !!desk?.pending();
const update = () => ({ phase: updates?.state.phase ?? "off", version: updates?.state.version ?? "", text: updates?.state.text ?? "", trouble: updates?.trouble ?? false, waits: occupied(), far: updates?.state.far, updated: updates?.updated ? app.getVersion() : "" });
function restart() { if (closing || updates.state.phase !== "ready") return; if (occupied()) throw new Error(tr("main.runningInstallsAtQuit")); shut(); updates.install(); }
/** From the moment the app is on its way out no new job begins, also none from another program, and nothing is recorded or sent. */
let closing = false;
function shut() { closing = true; voice?.cancel(); }

/** Sleep pauses the agent, and only that pause ends by itself. A person in control stays in control.
 *  A locked Mac does not: the job goes on, and what needs the person waits until they are back, as Touch ID and this window are out of reach. */
let away = false;
function leave() { if (busy() && !["paused", "takeover", "open"].includes(job!.state.status)) { away = true; job!.pause(tr("main.asleep")); } }
function comeBack() { if (away) { away = false; job?.resume(); } }
/** Nobody could answer while the Mac was locked: the question is asked again. */
function unlocked() { if (job?.state.status === "paused" && job.state.notice === UNANSWERED) job.resume(); }
/** The Mac does not fall asleep by itself while the agent works. Its display may. While a question waits, it may sleep. */
let awake = -1;
function keepAwake() {
  const works = busy() && ["starting", "running"].includes(job!.state.status);
  if (works && awake < 0) awake = powerSaveBlocker.start("prevent-app-suspension");
  else if (!works && awake >= 0) { powerSaveBlocker.stop(awake); awake = -1; }
}

const brief = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
/** What the Touch ID dialog says. On a machine the text or the shortcut is what matters, not the field. */
const doing = ({ act, facts: f }: { act: Action; facts: Facts }) => `${act.do} “${brief(f.screen !== undefined && !f.secret && (act.do === "type" || act.do === "press") ? act.text.trim() : f.label, 60)}”`;
let checking: { ask: string; end: AbortController; from: "window" | "panel" } | null = null;
/** An approval, for one click or for the rest of the job. For heavy steps the person first confirms with Touch ID or password; that dialog belongs to this one question. */
async function reply(ask: string, yes: boolean, forJob: boolean, from: "window" | "panel" = "window") {
  const open = job?.state.ask;
  if (!job || open?.id !== ask || locked) return false;
  // Looked at first. The 24 hours start again only with an answer that reaches the job, not with a click that still needs Touch ID.
  expire(); if (job.state.ask?.id !== ask) return false;
  if (!yes || !open.heavy) { answered++; return job.reply(ask, yes, false, forJob); }
  if (checking) return false;
  const mine = checking = { ask, end: new AbortController(), from }; look();
  try { return (await (open.act.do === "login" ? unlock(open.act.text, open.facts.page, tx("main.touchSignIn", { host: new URL(open.facts.page).host }), mine.end.signal) : present(place, doing(open), mine.end.signal))) && (expire(), !mine.end.signal.aborted) && !locked && (answered++, job.reply(ask, true, true)); }
  finally { checking = null; look(); }
}

/** What the list needs of a job. The words of the person are in the title and the steps already. */
const listed = (j: Work): Listed => { const r = chose.get(j)?.roles, named = (m: Roles["acts"]) => `${m.provider.name}: ${m.model}`; return { ...j.listed(), ...(seen.has(j.state.id) ? { checked: true } : {}), ask: null, added: [], hosts: [], page: "", machine: where(j), space: spaceName(j), ...(r ? { models: { acts: named(r.acts), checks: named(r.checks) } } : {}), ...origin(j) }; };
/** Kept with a job, so that a template from it takes the same place and models, by their ids. */
const ran = new WeakMap<Work, { place: string; using: { roles: Roles }; templated: boolean; schedule?: string }>();
const origin = (j: Work): { origin?: Origin } => { const r = ran.get(j), role = (m: Roles["acts"]) => ({ provider: m.provider.id, model: m.model }); return r ? { origin: { place: r.place, acts: role(r.using.roles.acts), checks: role(r.using.roles.checks), templated: r.templated } } : {}; };
/** The list outlives the app: written when a job gives an answer or ends, and when one is deleted. One write after the other, each with the list as it is by then. */
let disk: Promise<unknown> = Promise.resolve(), saving: Promise<unknown> | null = null, written = "", noted: unknown, spent: unknown, marked: unknown;
function inLine<T>(f: () => Promise<T>): Promise<T> { const p = disk.then(f), now: Promise<unknown> = p.catch(() => {}).then(() => { if (saving === now) saving = null; }); disk = saving = now; return p; }
/** Jobs that are being archived: they have no place among the 30 any more, also while that still waits to be written. */
const putting: unknown[] = [];
/** The earlier jobs that are held: with the job of the moment the last 30, and every archived one. A job that has dropped out never comes back, and no program reaches it again. */
const trim = (all: Listed[], taken = job ? 1 : 0) => { const kept = newest(all, taken, (j) => putting.includes(j.id)); for (const j of all) if (!kept.includes(j)) others().gone(j, "full"); return kept; };
/** `without`: a job that is being deleted. `away`: one that is being archived. */
const toKeep = (without: unknown = "", away: unknown = "") => { const s = job?.state; return newest([...(job && s && (!busy() || s.status === "open") ? [{ ...listed(job), status: s.status === "open" ? "done" as const : s.status }] : []), ...past].filter((j) => j.id !== without).map((j) => (j.id === away ? { ...j, archived: true } : j)), 0, (j) => putting.includes(j.id)); };
/** What the list has to say about itself: jobs that could not be read or saved, and once that they are kept at all. */
let unread = "", unsaved = "", slow = "", news = "", stuck = "";
/** Writes of the list and of the running job that are asked for and not done, and the job of which one of its own failed. */
let behind = 0, missing = "";
const aboutList = () => unsaved || slow || stuck || unread || news;
const tellKept = () => send("kept", aboutList());
const crypt: Crypt = { ready: () => safeStorage.isAsyncEncryptionAvailable(), seal: (text) => safeStorage.encryptStringAsync(text), open: async (sealed) => (await safeStorage.decryptStringAsync(sealed)).result };
const store = () => (stored ??= jobList(app.getPath("userData"), crypt)); let stored: ReturnType<typeof jobList> | undefined;
/** What "Activity" shows besides the jobs: calls of other programs, and jobs that are gone. It has its own line for writing, so that no step of a job waits for it. */
const others = () => (noticed ??= activityFile(app.getPath("userData"), crypt, tellActivity)); let noticed: ReturnType<typeof activityFile> | undefined;
/** The logs stay here: the window of the jobs does not need them, "Activity" asks for its lines itself. */
const pastShown = () => past.map(({ log, lost, ...j }) => ({ ...j, missing: missingIn(j) })), tellPast = () => { send("past", pastShown()); tellActivity(); };
/** What browser jobs downloaded, held until the person saves it. */
const files = () => (filed ??= fileStore(join(app.getPath("userData"), "files"), crypt, quarantine)); let filed: ReturnType<typeof fileStore> | undefined, loaded = false;
/** Copies of the files a person attached to jobs. */
const attached = () => (copies ??= attachments(join(app.getPath("userData"), "attached"), crypt)); let copies: Attach | undefined;
/** Copies that no job in the list has any more, or that are too old, go. Only once the list is read, and only by age while a part of it cannot be read. */
const tidy = () => {
  if (!loaded) return;
  files().sweep(unread ? null : new Set([...past, ...(job ? [job.state] : [])].flatMap((j) => j.files?.map((f) => f.id) ?? [])));
  // An entry whose file is not there any more is shown as gone.
  const lost = (f: JobFile) => !f.why && !f.saved && !!f.until && !files().has(f.id);
  if (!past.some((j) => j.files?.some(lost))) return;
  past = past.map((j) => (j.files?.some(lost) ? { ...j, files: j.files.map((f) => (lost(f) ? { ...f, until: 0 } : f)) } : j));
  send("past", pastShown());
};
/** Writes the list and gives back what is in it now. */
const saveList = async (without?: unknown, away?: unknown) => {
  const all = toKeep(without, away); await store().save(all, without === undefined ? false : String(without));
  const told = join(app.getPath("userData"), "told-jobs-kept");
  if (all.length && !existsSync(told)) { writeFileSync(told, ""); news = tr("main.jobsKept"); tellKept(); }
  // The list does not have a job that still runs: what could not be written of that one is still missing.
  if (unsaved && !(busy() && job!.state.status !== "open" && job!.state.id === missing)) { unsaved = missing = ""; tellKept(); }
  return all;
};
const notKept = (e: Error) => { unsaved = tr("main.notSaved", { why: along(e.message) }); tellKept(); };
/** What the list on disk has now, or null if it could not be written. */
const onDisk = () => owed(() => saveList()).then((all) => { tidy(); return all; }, (e: Error) => { notKept(e); return null; });
const keepList = () => { void onDisk(); };
/** True if it was written: false also for a job that is not running, as the list has that one. The job that runs is written down too, for the case that the app ends before it does, with the step that has no outcome yet. The job does not wait long for that, so the person is told when it takes long. */
function keepRunning(j: Work) {
  if (unbegun?.job === j) return unbegun.done;               // that one has not begun and takes the job as it is by then
  const done = owed(async () => { if (unbegun?.job === j) unbegun = null; if (j !== job || !busy() || j.state.status === "open") return false; await store().running(listed(j), j.openStep); return true; })
    .then((done) => { if (done && missing === j.state.id) { unsaved = missing = ""; tellKept(); } return done; }, (e) => { missing = j.state.id; notKept(e); return false; });
  unbegun = { job: j, done }; return done;
}
/** A write in line with the others. While one takes long the person is told, and until all that was asked for is written: also the end of a job whose VM is still going. */
function owed<T>(write: () => Promise<T>): Promise<T> {
  behind++; const late = setTimeout(() => { slow = tr("main.savingLong"); tellKept(); }, 2000);
  return inLine(write).finally(() => { clearTimeout(late); if (!--behind && slow && job?.state.status !== "stopping") { slow = ""; tellKept(); } });
}
let unbegun: { job: Work; done: Promise<boolean> } | null = null;
/** Electron names the entries of its own menus in English only, so for German they are named here. */
const entry = (role: any, k: string) => ({ role, label: tx(k) });
const editMenu = () => ({ label: tx("menu.edit"), submenu: [entry("undo", "menu.undo"), entry("redo", "menu.redo"), { type: "separator" as const }, entry("cut", "menu.cut"), entry("copy", "menu.copy"), entry("paste", "menu.paste"), entry("pasteAndMatchStyle", "menu.pasteMatch"), entry("delete", "menu.delete"), entry("selectAll", "menu.selectAll"),
  { type: "separator" as const }, { label: tx("menu.speech"), submenu: [entry("startSpeaking", "menu.startSpeaking"), entry("stopSpeaking", "menu.stopSpeaking")] }] });
const windowMenu = () => ({ role: "window" as const, label: tx("menu.window"), submenu: [entry("minimize", "menu.minimize"), entry("zoom", "menu.zoom"), { type: "separator" as const }, entry("front", "menu.front")] });
function menus() {
  const settings = { label: tx("main.settings"), accelerator: "CmdOrCtrl+,", click: openSettings };
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    process.platform === "darwin"
      ? { role: "appMenu", label: "HangarDive", submenu: [{ label: tx("main.aboutApp"), click: about }, { label: tx("main.checkUpdates"), click: () => { openSettings("updates"); void updates.look(true); } }, { type: "separator" }, settings, { type: "separator" }, { role: "hide", label: tx("main.hideApp") }, { role: "hideOthers", label: tx("menu.hideOthers") }, { role: "unhide", label: tx("menu.showAll") }, { type: "separator" }, { role: "quit", label: tx("main.quit") }] }
      : { label: tx("main.file"), submenu: [settings, { label: tx("main.aboutApp"), click: about }, { role: "quit" }] },
    ...(language() === "de" ? [editMenu(), windowMenu()] : [{ role: "editMenu" as const }, { role: "windowMenu" as const }]),
    { role: "help", label: tx("menu.help"), submenu: [{ label: tx("main.reportProblem"), click: () => openReport() }, { type: "separator" }, { label: tx("main.website"), click: () => void shell.openExternal(HOME) }] },
  ]));
}
function changed() {
  expire();
  // A scheduled run that waits behind another job may start late.
  if (busy() || preparing || queue.unclear.length) for (const q of queue.list) if (q.tpl?.schedule) schedules.behind(q.tpl.schedule);
  // A request may say late what it took, also after the job has ended.
  const s = job?.state;
  if (s && (!busy() || s.status === "open")) { const at = `${s.id} ${s.status} ${s.steps.length} ${(s.used?.acts.tokens ?? 0) + (s.used?.checks.tokens ?? 0)} ${job!.logged}`; if (at !== written) { written = at; keepList(); } }
  else if (s && (s.steps !== noted || s.used !== spent || job!.logged !== marked)) { noted = s.steps; spent = s.used; marked = job!.logged; written = ""; void keepRunning(job!); }      // at the start, after each step and request to a model, when the person was asked or took over, and when it goes on after an answer
  if (checking && job?.state.ask?.id !== checking.ask) checking.end.abort();              // the question is gone
  if (!busy() || job?.state.status === "open") lock();
  keepAwake();
  send("state", shown()); send("update", update()); tellActivity();
  tray.setTitle(program || job?.state.ask || job?.state.help || queue.waits && queue.unclear.length ? " 1" : "");
  void next();
  const mine = job, pause = job?.state.pause;                // an open menu stays with the job and the pause it was made for
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: tx("main.openApp"), click: show },
    { label: tx("main.settings"), click: openSettings },
    ...(update().phase === "ready" && !update().waits ? [{ label: tx("main.restartFor", { version: update().version }), click: () => { try { restart(); } catch { /* a job began meanwhile */ } } }] : []),
    { label: tx("main.takeOver"), enabled: ["running", "waiting", "paused", "open"].includes(job?.state.status ?? ""), click: () => { if (job === mine) { expire(); mine?.take(); } show(); } },
    // At a limit the window says what Continue allows, so the menu leads there.
    job?.atLimit ? { label: tx("main.reviewLimit"), click: show }
      : { label: tx("main.continue"), enabled: job?.state.status === "paused", click: () => { if (job === mine && mine?.state.real) show(); else if (job === mine) { answers(); mine?.goOn(pause); } } },
    { label: job?.state.status === "open" ? tx("main.finishJob") : tx("main.stopJob"), enabled: busy(), click: () => { if (job === mine) mine?.stop("", "you"); } },
    { type: "separator" },
    { label: tx("main.quit"), role: "quit" },
  ]));
  look();
}

/** Another program waits for the person's word. `answer` counts once. */
let program: { id: string; title: string; text: string; answer: (yes: boolean) => void; box: AbortController | null } | null = null;
let locked = false, last: Screen | null = null;             // `last`: the newest picture of the running job
/** The one question that waits for the person now. */
function waiting(): Shown | null {
  if (program) return { id: program.id, kind: "program", title: program.title, text: program.text };
  if (!job) return null;
  const s = job.state, about = { job: s.title, client: s.client, machine: where(job)?.name, real: s.real, space: spaceName(job) };
  if (s.ask) return { id: s.ask.id, kind: "step", ask: s.ask, picture: last, ...about };
  if (s.help) return { id: `help ${s.id} ${s.help}`, kind: "help", title: tr("main.needsYou"), text: s.help, ...about };
  return s.status === "paused" && !away && s.notice ? { id: `paused ${s.id} ${s.pause} ${s.notice}`, kind: "paused", title: tr("main.jobPaused"), text: s.notice, ...about } : null;
}
let panel: Panel, reviewed = "";                             // `reviewed`: the question the person wanted to see in the main window
const attention = new Attention({
  panel: (r) => (r ? panel.show(waiting()!) : panel.hide()),
  // On a locked screen anybody can read it, so it says nothing about the job.
  note: (r) => {
    note?.close(); note = null; if (!r) return;
    note = new Notification({ title: r.kind === "paused" ? tx("main.jobPaused") : tx("main.approvalNeeded"), body: r.kind === "paused" ? tx("main.openToContinue") : tx("main.waitsForYou") });
    note.on("click", () => { attention.again(); show(); }); note.show();
  },
});
function look() {
  const open = waiting(); if (open && open.id !== asked_) voice?.cancel(); asked_ = open?.id ?? "";
  const front = !!win?.isFocused() && win.isVisible() && !win.isMinimized() && (open?.id === reviewed || !panel.under());
  attention.look(open, { front, locked, answering: checking?.from === "window", panel: panelWanted() });
  if (program && front && !locked) askHere();
}
/** The same question as a dialog of the main window, when the person is there. */
function askHere() {
  const p = program!; if (p.box) return; const box = p.box = new AbortController();
  void dialog.showMessageBox(win!, { type: "question", message: txShow(p.title), detail: txShow(p.text), buttons: [tx("main.allow"), tx("main.dontAllow")], defaultId: 1, cancelId: 1, signal: box.signal }).then((r) => { if (!box.signal.aborted && !locked) p.answer(r.response === 0); }, () => { p.box = null; });
}
/** A click in the panel. Approvals go the same way as in the window. */
async function clicked(id: string, what: Click): Promise<boolean> {
  const open = waiting(); if (open?.id !== id) return false;
  if (what === "close") { attention.close(id); look(); return true; }
  if (what === "open") { reviewed = id; show(); look(); return true; }
  if (locked || !attention.counts(id)) return false;
  const yes = what === "yes";
  if (open.kind === "program") { program!.answer(yes); return true; }
  if (open.kind === "step") return reply(id, yes, false, "panel");
  if (!yes) return false;
  if (open.kind === "help") { expire(); job!.take(); show(); } else if (open.real) show(); else { answers(); job!.goOn(); }      // on a real computer the person looks at its screen first. The question’s id names the pause, and was compared above
  return true;
}

/** Jobs of the person that wait for the one before them. */
const queue = new Queue();
/** `starting`: a job is on its way to the one slot, whoever it comes from. `moving`: the next one from the queue is. */
let loggingOut = false, moving = false, starting = 0;
const fromQueue = new WeakSet<Work>();
const queueShown = () => ({ jobs: queue.list.map(({ id, what, on, problem, tpl, files }) => ({ id, title: what, on, problem, ...(files ? { files: files.length } : {}), ...(tpl ? { template: { name: tpl.t.name, fields: fields(tpl.t.text), values: tpl.values }, scheduled: !!tpl.schedule } : {}) })), paused: queue.paused, keep: keepsPage(), unclear: queue.unclear.map(({ id, title, step }) => ({ id, title, step })) });
const tellQueue = () => { send("queue", queueShown()); send("update", update()); };
/** Has the job of the moment not made room for the next one of the person yet? With its answer it does, unless they want its page to stay. */
const working = () => busy() && (job!.state.status !== "open" || keepsPage());
/** Does a job work, or is one about to start? */
const taken = () => preparing || moving || starting > 0 || working();
/** After every change of the queue by the person. */
const requeued = () => { changed(); tellQueue(); };
/** Takes a job out of the queue and gives back its words and where it was meant to run. `change`: the person changes it, so its files go back into the field, too. */
function unqueue(id: unknown, change?: unknown) {
  const q = queue.take(id); if (!q) return null;
  if (q.tpl?.schedule) void schedules.dropped(q.tpl.schedule).catch(() => {});
  if (q.files) { if (change === true) attached().back(q.files); else attached().drop(q.files.map((f) => f.id)); }
  requeued(); return { what: q.what, on: q.on, place: q.machine ?? (q.space ? `space:${q.space}` : ""), ...(change === true && q.files ? { files: q.files } : {}) };
}
/** Nothing is wrong with the job: it is just not its turn any more. */
class Later extends Error {}
/** The run of a schedule is not to start any more: it leaves the line. */
class Gone extends Error {}
let begins = false;                                         // the job that is being made right now comes from the queue
/** A scheduled run never takes away a page that can still be asked about: it waits until the person is done with it. */
const heldByPage = (q: Waiting) => !!q.tpl?.schedule && job?.state.status === "open";
async function next() {
  if (closing || loggingOut || taken() || !queue.first || heldByPage(queue.first)) return;
  moving = true; let n: Waiting | null = null;
  try {
    // The machine of the job before is given back first.
    if (job && !busy()) { await job.finished.catch(() => {}); await dropped; }
    n = queue.first; if (!n || heldByPage(n)) return;        // paused or taken out meanwhile
    const run = n.tpl?.schedule;
    if (run) {
      // Paused, changed or deleted meanwhile: there is no run any more.
      if (!(await schedules.begins(run, n.tpl!.run!))) { queue.take(n.id); return; }
      const s = schedules.now(run); if (s) await prepareRun(s, n.tpl!.day);      // still what the person confirmed
    }
    const roles = await rolesOf(n.space, n.tpl?.t); if (n.agreed !== terms(roles)) throw new Error(tr("main.modelsChangedSince"));
    await startOn(wordsOf(n), roles, null, n.machine, n.space, undefined, n, n.to, n.tpl); queue.take(n.id);
  } catch (e) {
    const run = n?.tpl?.schedule, its = n && !(e instanceof Later) && !closing && !loggingOut && !working();      // else paused, moved down, or the page is needed after all: it waits on
    // A scheduled run does not stay in line with a problem: its schedule stops with the reason.
    if (e instanceof Gone) queue.take(n!.id);
    else if (run) { if (its) { queue.take(n!.id); void schedules.failed(run, (e as Error).message).catch(() => {}); } else void schedules.back(run).catch(() => {}); }
    else if (its) n!.problem = (e as Error).message;
  }
  finally { moving = false; tellQueue(); send("state", shown()); setImmediate(() => void next()); }
}

let bridge: Bridge | null = null;
/** Takes a job that has ended out of the list, with its steps and its answer. */
async function remove(id: unknown) {
  if (job?.state.id === id && busy()) throw new Error(tr("main.stillRunsStop"));
  // First on disk, then in the list: what is no longer shown is really gone, also if the app is closed at once.
  const was = job?.state.id === id ? listed(job!) : past.find((p) => p.id === id);
  await inLine(async () => {
    try { await saveList(id); } catch (e) { throw new Error(tr("main.notDeleted", { why: along((e as Error).message) })); }
    const had = (job?.state.id === id ? job!.state : past.find((p) => p.id === id))?.files ?? [];
    if (job?.state.id === id) { job = null; last = null; } past = past.filter((p) => p.id !== id); bridge?.forget(String(id));
    if (was) { others().gone(was, "deleted"); void others().flush(); }      // at once: its files may take a while
    // First the entry, then its files. They go also when a part of the list cannot be read and no file is swept by it.
    if ((await Promise.all(had.map((f) => files().drop(f.id)))).includes(false)) { stuck = tr("main.fileNotRemoved"); tellKept(); }
  });
  tellActivity(true); tidy(); tellPast(); changed();
}
/** `to`: the app itself has put it there. */
async function savedFile(id: unknown, file: string, to?: Placed) {
  let running: Promise<boolean> | undefined;
  if (job?.state.id === id) { job!.savedFile(file, to); running = keepRunning(job!); } else past = past.map((p) => (p.id === id ? { ...p, files: p.files?.map((f) => (f.id === file ? { ...f, saved: true, ...to } : f)), ...(p.log ? { log: [...p.log, savedLine(p.files?.find((f) => f.id === file)?.name, to)] } : {}) } : p));
  tellPast();
  // First the entry, then the file: if the app ends in between, the list still says what is true.
  const kept = await running, list = await onDisk(); if (list && (kept || list.some((j) => j.id === id))) void files().drop(file);
}
const ONLY_BROWSER = tr("main.onlyBrowserFiles");
/** Lists the files at these places for the field `draft`, for the job that is being written, and begins to copy them. `held`: the ones in the field already. */
function attachFiles(paths: unknown, held: unknown, draft: unknown) {
  const list = (Array.isArray(paths) ? paths : []).slice(0, 100), real = list.filter((p): p is string => typeof p === "string" && isAbsolute(p));
  const out = attached().choose(real, (Array.isArray(held) ? held : []).map(String), String(draft ?? ""));
  if (real.length < list.length) out.no.push(tr("main.onlyMacFiles"));
  if (!win) attached().letGo();                             // the window was closed meanwhile: nobody sees them
  return out;
}
let picking = false;
async function pickFiles(held: unknown, draft: unknown) {
  if (picking || !win) return { files: [], no: [] };
  picking = true;
  try {
    const from = await dialog.showOpenDialog(win, { buttonLabel: tx("main.attach"), message: tx("main.attachCopies"), properties: ["openFile", "multiSelections", "noResolveAliases"] });
    return from.canceled ? { files: [], no: [] } : attachFiles(from.filePaths, held, draft);
  } finally { picking = false; }
}
let handing = false;                                        // one question about files at a time
/** Saves files of a job into a folder the person chooses: nothing there is replaced, and nothing is opened. Returns what to tell them, or "". */
async function saveFiles(id: unknown, one: unknown): Promise<string> {
  if (handing || !win) return "";
  const all = ((job?.state.id === id ? job!.state : past.find((p) => p.id === id))?.files ?? []).filter((f) => !f.why && !f.saved && (one === undefined || f.id === one));
  if (!all.length) throw new Error(tr("main.nothingToSave"));
  handing = true;
  try {
    const odd = all.filter((f) => risky(safeName(f.name)));        // by the name the file gets
    if (odd.length && (await dialog.showMessageBox(win, { type: "warning", message: odd.length === 1 ? tx("main.isProgram", { name: odd[0]!.name }) : tx("main.arePrograms", { n: odd.length }), detail: tx("main.siteChose"), buttons: [tx("main.cancel"), tx("main.saveAnyway")], defaultId: 0, cancelId: 0 })).response !== 1) return "";
    const to = await dialog.showOpenDialog(win, { buttonLabel: tx("main.saveHere"), message: all.length === 1 ? tx("main.saveOneTo", { name: all[0]!.name }) : tx("main.saveFilesTo", { n: all.length }), properties: ["openDirectory", "createDirectory"] }), folder = to.filePaths[0];
    if (to.canceled || !folder) return "";
    const told: string[] = []; let n = 0;
    for (const f of all) try {
      const as = await files().save(f.id, folder, f.name, f.size); n++; await savedFile(id, f.id);
      if (as !== f.name) told.push(tr("main.thereAs", { name: f.name, as }));
    } catch (e) { told.push(tr("main.notSavedFile", { name: f.name, why: along((e as Error).message) })); }
    return joined([...(n ? [n === 1 ? tr("main.savedTo", { folder: basename(folder) }) : tr("main.filesSavedTo", { n, folder: basename(folder) })] : []), ...told]);
  } finally { handing = false; }
}
/** Moves a job that has ended from the list to the archive, where it stays until it is deleted. */
async function archive(id: unknown) {
  if (job?.state.id === id && busy()) throw new Error(tr("main.stillRunsFinish"));
  // As with deleting: first on disk, then in the list, so that what is shown as archived stays archived.
  putting.push(id);
  try {
    await inLine(async () => {
      let all: Listed[];
      try { all = await saveList(undefined, id); } catch (e) { throw new Error(tr("main.notArchived", { why: along((e as Error).message) })); }
      // It worked only if the job is in what was written: it can have been deleted meanwhile, or have dropped out before this was asked.
      if (!all.some((j) => j.id === id && j.archived)) throw new Error(tr("main.notInList"));
      if (job?.state.id === id) { past = [listed(job!), ...past]; job = null; last = null; }
      past = past.map((p) => (p.id === id ? { ...p, archived: true } : p));
    });
  } finally { putting.splice(putting.indexOf(id), 1); past = trim(past); tellPast(); changed(); }
}
let preparing = false;      // the one job slot is taken while the machine of a job is still being prepared
const free = () => { if (closing) throw new Error(tr("main.closing")); if (busy() || preparing) throw new Error(tr("main.anotherRuns")); };
/** The program that started a job. */
const from = new WeakMap<Work, Caller>();
/** A request that was broken off may say what it took when the next job has already begun. It counts in the entry of its own job, unless that one was deleted. */
function tookLate(j: Work) {
  const { id, used } = j.state; if (!past.some((p) => p.id === id && p.used !== used)) return;
  past = past.map((p) => (p.id === id ? { ...p, used } : p)); tellPast(); keepList();
}
/** The one job of the moment takes its place; `make` creates it. */
function begin(make: () => Work): Work {
  free();
  const now = make();                                       // if this fails, the list stays as it is
  past = trim(job ? [listed(job), ...past] : past, 1);      // the new job takes a place
  job = now; if (begins) fromQueue.add(now);
  now.on("state", () => { if (now.state.status === "unclear") { const l = now.listed(); queue.ended({ id: l.id, title: l.title, step: l.unclear ?? "", by: from.get(now) ?? null }); tellQueue(); } if (job !== now) tookLate(now); if (ENDED.includes(now.state.status)) runEnded(now); changed(); });
  last = null; now.on("screen", (s) => { if (job === now) { last = s; panel.picture(s); } send("screen", s); });
  // It runs from here on. If a window cannot be told, that must not look as if no job had started: a program would start it again.
  try { tellPast(); changed(); } catch (e) { console.error("a window was not told about the new job:", (e as Error).message); }
  return now;
}
const noImage = () => (!renewing && imageState(place) !== "ready" ? tr("main.vmNotSetUp") : "");
/** Why no job of another program can start now, or "". A job that has given its answer makes room, but the page of the person's own job is not taken away. */
function full(client: Caller): string {
  if (closing) return "HangarDive is closing."; if (loggingOut) return "The Mac is shutting down.";
  const no = queue.refuses(client); if (no) return no;
  if (moving || starting) return "Another job is still running.";
  if (job?.state.status === "open") return job.state.client ? "" : "The person still has the page of their last job open. Try again in a few minutes.";
  return busy() || preparing ? "Another job is still running." : "";
}
/** Jobs in words begin with an empty page and may use the network. The two test jobs, and jobs in the app's own tests, stay on the test page without any. */
/** `unattended`: from a schedule. The question stays for the 24 hours it may take, and after the answer the job ends. */
function start(title: string, plan: Planner, second: Judge | null = null, online = false, client = "", mode: Mode = "usual", space = spaceOf("")!, unattended = false, held?: Attached[], connected = false): Work {
  free(); const missing = noImage(); if (missing) throw new Error(missing);
  const dial = dialFor(space.browser);                      // as it is now, for the whole job
  const to = target(space.id, space);
  return begin(() => {
    const made: Job = new Job(title, () => startVm(place, online ? new Relay((h, ok, port) => made.contacted(ok ? h : `${h.includes(":") ? `[${h}]` : h}:${port}`, ok), dial) : undefined), plan, undefined, unattended ? 2 * ANSWER : undefined, second, online, { ...extra(space.id, space), client, connected, mode, linger: unattended ? 0 : linger(), noAll: unattended, still: expire, keepStep: () => keepRunning(made), files: to ? files().passing : files(), ...(to ? { most: MOST_INTO, into: { name: to.name, put: (f, may) => files().save(f.id, to.folder, f.name, f.size, async () => { may(); await to.still(); may(); }), done: (file, at) => void savedFile(made.state.id, file, at) } } : {}), ...(held?.length ? { attached: attached().of(held) } : {}) }); within.set(made, space);
    // A frozen VM is rare and hard to provoke. Its kernel's last words are kept; pages are never in there.
    made.on("frozen", () => { try { copyFileSync(join(place.work, "console.log"), join(place.work, `frozen-${Date.now()}.log`)); } catch { /* no log */ } });
    return made;
  });
}
/** What a job on a saved machine needs, made ready before it starts: the driver, and a copy of the disk or the original itself. */
type Desktop = { parts: typeof PARTS; start: Start; spec: MachineSpec; lease: Promise<Lease>; stop: AbortController };
/** The same for a connected computer: nothing is copied, and nothing is given back. */
type Far = { parts: typeof PARTS; computer: ReturnType<ComputerDesk["get"]> };
/** The first text recognition after an update takes half a minute, macOS prepares it then. Better now than in the first job. */
let warmed = false;
function warm() {
  if (warmed || process.env.HANGARDIVE_TEST_DESKTOP) return; warmed = true;
  const reader = startReader(place); void reader.words(nativeImage.createFromPath(join(root, "assets/icon.png")).resize({ width: 200 }).toJPEG(80)).catch(() => { warmed = false; }).finally(() => reader.end());
}
const PARTS = { DesktopJob, loopWith, startReader };
/** `to`: the address when the person wrote the job. */
const agreedOn = (id: string, to: string) => { const computer = computers.get(id); if (to && to !== computers.address(id)) throw new Error(tr("main.addressChanged", { name: computer.name })); return computer; };
const reachFar = async (id: string, to: string): Promise<Far> => { const parts = await part(PARTS, process.env.HANGARDIVE_TEST_DESKTOP); return { parts, computer: agreedOn(id, to) }; };
const prepare = (id: string): Promise<Desktop> => desk.store.track(async (quit) => {
  const parts = await part(PARTS, process.env.HANGARDIVE_TEST_DESKTOP), start = await driver();
  const spec = desk.store.get(id), stop = new AbortController(), lease = desk.store.lease(id, stop.signal);
  quit.addEventListener("abort", () => stop.abort());
  // What is wrong right away is told where the job is started. A copy that takes longer belongs to the job, which can be stopped.
  await Promise.race([lease, new Promise((r) => setTimeout(r, 300))]);
  return { parts, start, spec, lease, stop };
});
/** After an answer the page stays for questions about it. */
const linger = () => (process.env.HANGARDIVE_TEST_PAGE ? Number(process.env.HANGARDIVE_LINGER ?? 0) : 15 * 60000);
/** The machine of the last job has been given back. */
let dropped: Promise<unknown> = Promise.resolve();
const CHANGED = tr("main.modelsOrPermission");
/** The one way a job in words starts, whoever it comes from. The slot is taken before anything is prepared. `waited`: its place in the queue. `to`: the address of a connected computer, as the person agreed to it. */
async function startOn(what: string, roles: Roles, client: Caller | null, machine?: string, space = "", still?: (at: Workspace) => boolean, waited?: Waiting, to = "", tpl?: From, held = waited?.files): Promise<Work> {
  const no = client ? full(client) : ""; if (no) throw new Error(no);
  starting++; try { return await startNow(what, roles, client, machine, space, still, waited, to, tpl, held); } finally { starting--; setImmediate(() => void next()); }
}
async function startNow(what: string, roles: Roles, client: Caller | null, machine: string | undefined, space: string, still: (at: Workspace) => boolean = () => true, waited?: Waiting, to = "", tpl?: From, held?: Attached[]): Promise<Work> {
  /** The person may have paused the queue, changed its order or taken this job out meanwhile. Asked before the page of the last job goes away, and again right before the start. */
  const turn = () => { if (waited && queue.first !== waited) throw new Later(); };
  turn(); if (waited && (working() || heldByPage(waited))) throw new Later();
  if (client && isComputer(machine)) throw new Denied("Other programs cannot use a connected computer.");
  if (isComputer(machine)) agreedOn(machine, to);           // before the last job has to make room for one that cannot start
  // A job that has given its answer makes room.
  if (job?.state.status === "open") {
    const last = job; last.stop("", tr("main.nextJob")); await last.finished; await dropped;
  }
  const at = spaceOf(space); if (!at) throw new Denied(tr("main.spaceDeleted"));       // never another one instead
  free(); turn(); let desktop: Desktop | undefined, far: Far | undefined;
  if (isComputer(machine)) { preparing = true; try { far = await reachFar(machine, to); } finally { preparing = false; } }
  else if (machine) { preparing = true; try { desktop = await prepare(machine); } finally { preparing = false; } }
  // Making room and preparing take a moment. What another program was allowed must still be so, and the models must still be the chosen ones, at the same addresses.
  // Reading the keys does, too: a provider that is removed or gets another key meanwhile is not used any more.
  const stored = () => JSON.stringify([roles.acts, roles.checks].map((m) => accountOf(m.provider.id))), were = stored();
  try {
    const chosen = await rolesOf(space, tpl?.t), now = spaceOf(space); if (client && (!now || !still(now))) throw new Denied(CHANGED); if (!now || !still(now) || terms(chosen) !== terms(roles)) throw new Error(CHANGED);
    // Compared after the last wait: nothing comes between this and the job, which takes its words from the workspace as it is now.
    if (tpl && tpl.added !== addedBy(space, machine)) throw new Error(tr("main.spaceAddsChanged"));
    if (loggingOut) throw new Error(tr("main.macShuttingDown")); turn(); const no = client ? queue.refuses(client) : ""; if (no) throw new Error(no);
    if (stored() !== were) throw new Error(tr("main.providerChanged"));
    // The last look at a scheduled run: nothing is awaited between it and the job.
    if (tpl?.schedule) { const look = schedules.lastLook(tpl.schedule, tpl.run!, agreedFor({ tpl, space, roles: chosen })); if (look) throw look === "changed" ? new Error(CHANGED_SCHEDULE) : look === "wait" ? new Later() : new Gone(); }
    begins = !!waited; try { return startWords(what, chosen, client, now, desktop, far, tpl, held); } finally { begins = false; }
  } catch (e) { desktop?.stop.abort(); await desktop?.lease.then((l) => l.drop(), () => {}); throw e; }      // given back before another job may ask for the same machine
}
const asksAt = (space: string, machine?: string): Asks => (machine ? { mode: desk.store.get(machine).mode, newSites: false } : { mode: spaceOf(space)!.mode, newSites: spaceOf(space)!.newSites });
/** What the workspace puts below the words of every job, as both models get it. */
const addedBy = (space: string, machine?: string) => (machine ? "" : jobText("", spaceOf(space)!, []).trim());
/** Of the mode and the question about new websites: a change since never makes the job ask less, it may make it ask more.
 *  The websites that may receive text and the words that always ask count as they are when the job starts, as for every job. */
const stricter = (a: Asks, b: Asks): Asks => { const order: Mode[] = ["ask", "usual", "all"]; return { mode: order[Math.min(order.indexOf(a.mode), order.indexOf(b.mode))]!, newSites: a.newSites || b.newSites }; };
const rolesOf = async (space: string, t?: Template): Promise<Roles> => (t ? { acts: await modelFor(t.acts), checks: await modelFor(t.checks) } : rolesForJob(space));
/** Starts a job of the person now, or lines it up behind the others: true. */
/** `replaces`: a waiting job that was filled in again. It keeps its turn. */
async function launch(what: string, roles: Roles, machine: string | undefined, space: string, tpl?: From, replaces?: string, to = "", held?: Attached[]): Promise<boolean> {
  const waiting = () => ({ what, agreed: terms(roles), tpl, machine, space, to, ...(held?.length ? { files: held } : {}), on: machine ? (isComputer(machine) ? computers : desk.store).get(machine).name : space ? spaceOf(space)!.name : "" });
  if (replaces) {
    if (!queue.list.some((q) => q.id === replaces)) throw new Error(tr("main.jobStarted"));
    const run = queue.list.find((q) => q.id === replaces)!.tpl?.schedule;      // filled in again, it is a job of the person
    queue.list = queue.list.map((q) => (q.id === replaces ? { ...waiting(), id: q.id, problem: "" } : q)); if (run) void schedules.dropped(run).catch(() => {}); requeued(); return true;
  }
  // A scheduled run that waits for the page does not hold up the person.
  if (!taken() && !queue.list.some((q) => !q.problem && !heldByPage(q)) && !queue.stopped) { await startOn(what, roles, null, machine, space, undefined, undefined, to, tpl, held); return false; }
  queue.add(waiting()); requeued(); return true;
}

let templates: ReturnType<typeof templateList>;
const templateById = async (id: unknown): Promise<Template> => {
  const held = queue.list.find((q) => q.id === id)?.tpl; if (held) return held.t;      // a waiting job keeps its template
  if (String(id).startsWith("next ")) throw new Error(tr("main.jobStarted"));
  const own = (await templates.all()).find((t) => t.id === id); if (own) return own;
  const e = EXAMPLES.find((t) => t.id === id); if (!e) throw new Error(tr("main.templateDeleted"));
  const now = choices(null, ""); return { ...e, place: "", placeName: "Browser", acts: now.acts, checks: now.checks };
};
const NOT_THERE = tr("main.noComputerTemplate");
/** Why a template cannot start as it is, or "". Another place or model is never taken instead. It opens no key.
 *  `saving`: without what to do about it, as the person is doing that. */
function lacks(t: Template, saving = false): string {
  const said = (what: string, how: string) => (saving ? what : joined([what, how]));
  if (damaged(t)) return saving ? tr("main.templateDamaged") : damaged(t);
  const space = spaceIn(t.place), choose = tr("main.changeAndChoose");
  if (space && !spaceOf(space)) return said(tr("main.spaceWasDeleted", { name: t.placeName }), choose);
  if (isComputer(t.place)) return said(NOT_THERE, choose);
  if (t.place && !space) { try { desk.store.get(t.place); } catch { return said(tr("main.machineNotThere", { name: t.placeName }), choose); } }
  if (t.place && !space && t.columns.length) return said(tr("main.tableBrowserOnly"), tr("main.changeTemplate"));
  const { providers } = choices(null, ""), has = (r: Template["acts"], deciding: boolean) => !!r && providers.some((p) => p.id === r.provider && (p.models.includes(r.model) || p.decides.includes(r.model)) && (deciding || !p.decides.includes(r.model)));
  const gone = [[t.acts, false, tr("main.modelActs")], [t.checks, true, tr("main.modelChecks")]].find(([r, d]) => !has(r as Template["acts"], d as boolean));
  return gone ? said(tr("main.modelNotThere", { which: along(gone[2] as string), model: gone[0] ? ` (${(gone[0] as NonNullable<Template["acts"]>).model})` : "" }), tr("main.changeAndChooseOne")) : "";
}
/** Where it runs, with which models, how much it asks and who gets to see what. */
function seenBy(p: Awaited<ReturnType<typeof prepareTemplate>>, mode: Mode): string {
  const { newSites } = p.tpl.asks, { acts, checks } = p.tpl.t;
  const where = p.machine ? desk.store.get(p.machine).name : p.space ? spaceOf(p.space)!.name : "Browser";
  const asks = mode === "all" ? tr("main.asksAll") : joined([mode === "ask" ? tr("main.asksEvery") : tr("main.asksAuto"), ...(newSites ? [tr("main.asksNewSites")] : [])]);
  return joined([tr("main.runsIn", { where, acts: p.roles.acts.model, checks: p.roles.checks.model, asks: along(asks) }), sees(p.roles.acts, p.roles.checks), ...choices({ acts: acts!, checks: checks! }).warnings, ...(p.tpl.added ? [tr("main.addedBySpace", { added: p.tpl.added.replaceAll("From the person, for every job here: ", "") })] : [])]);
}
/** A job from a template, ready to start: its words, its place and its models. It needs no window. `day`: the date the job is told. */
async function prepareTemplate(id: unknown, values: Record<string, unknown>, day?: Date) {
  const t = await templateById(id), no = lacks(t); if (no) throw new Error(no);
  const what = jobFor(t, values ?? {}, day), space = spaceIn(t.place), machine = t.place && !space ? t.place : undefined, roles = await rolesOf(space, t);
  // A waiting job that is filled in again keeps the stricter mode and question about new websites.
  const held = queue.list.find((q) => q.id === id)?.tpl, now = asksAt(space, machine);
  const tpl: From = { t, values: values ?? {}, asks: held ? stricter(held.asks, now) : now, added: addedBy(space, machine), ...(day ? { day } : {}) };
  /** Everything the person sees before Start. */
  const seen = JSON.stringify([what, space, machine, terms(roles), tpl.asks, tpl.added]);
  return { what, space, machine, roles, tpl, seen };
}
/** Starts it, or lines it up: true. `shown`: what the person saw before, if they were there. */
async function startTemplate(id: unknown, values: Record<string, unknown>, shown?: string, day?: Date, replaces?: string): Promise<boolean> {
  const p = await prepareTemplate(id, values, day);
  if (shown !== undefined && shown !== p.seen) throw new Error(tr("main.templateChanged"));
  return launch(p.what, p.roles, p.machine, p.space, p.tpl, replaces);
}
function templateChannels() {
  handle("templates", async () => {
    const own = await templates.all(), examples = await Promise.all(EXAMPLES.map((e) => templateById(e.id)));
    const list = [...own.map((t) => ({ ...t, example: false })), ...examples.map((t) => ({ ...t, example: true }))].map((t) => ({ ...t, fields: fields(t.text), why: lacks(t) }));
    const { providers, acts, checks } = choices(null, "");
    return { list, providers, chosen: { acts, checks }, places: [{ id: "", name: "Browser" }, ...spacesShown().map((w) => ({ id: `space:${w.id}`, name: w.name })), ...desk.store.list().map((m) => ({ id: m.id, name: m.name }))] };
  });
  /** A new one, a changed one or a copy. The name of its place is kept for when it is gone. */
  handle("template-save", async (x: any) => {
    if (isComputer(x?.place)) throw new Error(joined([NOT_THERE, tr("main.chooseAnotherPlace")]));
    const place = String(x?.place ?? ""), space = spaceIn(place), name = space ? spaceOf(space)?.name : place ? desk.store.list().find((m) => m.id === place)?.name : "Browser";
    if (name === undefined) throw new Error(tr("main.chooseWhere"));
    const t = readTemplate({ ...x, id: typeof x?.id === "string" && x.id && !x.id.startsWith("example-") ? x.id : randomUUID(), place, placeName: name });
    const no = lacks(t, true); if (no) throw new Error(no);
    await schedules.recheck(t.id, () => templates.save(t));
  });
  handle("template-remove", (id: unknown) => schedules.recheck(String(id), () => templates.remove(String(id))));
  /** What a new template from an ended job begins with. Place and models are taken by their ids; what the job does not say or what is gone, the person chooses. */
  handle("template-from", (id: unknown) => {
    const s = (job?.state.id === id ? listed(job!) : past.find((p) => p.id === id)) as Listed | undefined; if (!s) throw new Error(tr("main.jobGone"));
    const o = s.origin, there = !!o && (o.place === "" || (spaceIn(o.place) ? !!spaceOf(spaceIn(o.place)) : desk.store.list().some((m) => m.id === o.place)));
    return { id: "", name: s.title.split("\n")[0]!.slice(0, 60), ...fromJob(s.title, !!o?.templated), place: there ? o!.place : null, acts: o?.acts ?? null, checks: o?.checks ?? null };
  });
  /** The finished text, and who receives what the agent sees. Shown before the start. */
  handle("template-preview", async (id: unknown, values: any) => {
    const p = await prepareTemplate(id, values);
    return { text: p.what, sees: seenBy(p, p.tpl.asks.mode), shown: p.seen };
  });
  handle("template-start", (id: unknown, values: any, shown: unknown, replaces: unknown) => startTemplate(id, values, String(shown), undefined, typeof replaces === "string" ? replaces : undefined));
}

let schedules: ReturnType<typeof scheduler>;
/** The app's own tests move this clock on. */
const clock = () => Date.now() + (process.env.HANGARDIVE_TEST_PAGE ? Number((globalThis as { ahead?: number }).ahead ?? 0) : 0);
/** A scheduled run waits 24 hours for the person, then it ends. `answered`: how often the person has answered anything. */
const unanswered = new WeakMap<Work, Unanswered>(); let answered = 0;
function expire() {
  const j = job; if (!j || !busy() || !ran.get(j)?.schedule) return;
  const u = unanswered.get(j) ?? new Unanswered(); unanswered.set(j, u);
  if (u.look(j.state, answered, clock())) j.stop(NO_ANSWER);
}
/** The person does something for the job. It counts only if the 24 hours are not over. */
const answers = () => { expire(); answered++; };
/** The job of a scheduled run is over. */
function runEnded(j: Work) {
  if (!ran.get(j)?.schedule) return;
  const { id, title, status, why, answer, unclear } = j.listed();
  void schedules.ended({ id, title, status, why, answer, unclear }, (x) => past.find((p) => p.id === x), closing).catch(() => {});
}
const BROWSER_ONLY = tr("main.scheduleBrowserOnly"), CHANGED_SCHEDULE = tr("main.scheduleChanged");
/** What a run of this would do without asking. The person confirms it, and every run is compared with it. */
const agreedFor = (p: { tpl: From; space: string; roles: Chosen }) => { const { logins, words } = unasked(p.space); return mayDo(p.tpl.t, p.tpl.values, terms(p.roles), spaceOf(p.space)!, logins, words); };
/** A run of a schedule, ready to start: only what the person confirmed. `day`: the date the job is told. */
async function prepareRun(s: Schedule, day?: Date) {
  const p = await prepareTemplate(s.template, s.values, day);
  if (p.machine) throw new Error(BROWSER_ONLY);
  if (agreedFor(p) !== s.agreed) throw new Error(CHANGED_SCHEDULE);
  return p;
}
let told: Notification | null = null;
const doors: Doors = {
  /** Behind what waits already, like a job of the person. */
  lineUp: async (s, day) => {
    const p = await prepareRun(s, new Date(day));
    queue.add({ what: p.what, agreed: terms(p.roles), tpl: { ...p.tpl, schedule: s.id, run: s.run!.at }, space: p.space, to: "", on: p.space ? spaceOf(p.space)!.name : "" });
    requeued();
  },
  check: (s) => prepareRun(s).then(() => "", (e) => (e as Error).message),
  unqueue: (id) => { const its = queue.list.filter((q) => q.tpl?.schedule === id); for (const q of its) queue.take(q.id); if (its.length) requeued(); },
  notNow: () => notNow({ closing: closing || loggingOut, updating: updates?.state.phase === "installing", building: setup.state === "building", unclear: queue.unclear.length + (unchecked() ? 1 : 0), unread: !loaded, lost: gap, waiting: queue.list.length }),
  // On a locked screen anybody can read it, so it says nothing about the job.
  alert: (title) => { told = new Notification({ title: txShow(title), body: tx("main.openToSee") }); told.on("click", show); told.show(); },
  changed: () => send("schedules", null),
};
/** Some earlier jobs could not be read at this start, and the person has not said that they looked. */
let gap = false;
/** An unclear job in the list that nobody has looked at, also one from before the app was started. */
const unchecked = () => [...(job && !busy() ? [listed(job)] : []), ...past].some((j) => j.status === "unclear" && !j.checked);
/** The person has looked at what an unclear job did. Kept with the job, so that it also counts after a restart. */
function looked(id: string) {
  seen.add(id); queue.checked(id); past = past.map((p) => (p.id === id && p.status === "unclear" ? { ...p, checked: true } : p));
  keepList(); send("past", pastShown()); send("state", shown()); requeued(); void schedules.checked(id).catch(() => {});
}
/** What a run may cost, as far as the app knows. */
function aboutCost(roles: Roles, space: string): string {
  const { calls = CALLS, money } = extra(space);
  return costSaid([priced(roles.acts), priced(roles.checks)], calls, money === undefined ? undefined : usd(money));
}
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
function scheduleChannels() {
  /** What the window sends, and what a run of it would be like. The person confirms this once, when they save. */
  async function preview(x: any) {
    const day = Number(x?.day), time = String(x?.time ?? "");
    if (!DAYS[day] || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error(tr("main.chooseDayTime"));
    const values = Object.fromEntries(Object.entries(x?.values ?? {}).map(([k, v]) => [k, String(v)])), p = await prepareTemplate(x?.template, values);
    if (p.machine) throw new Error(BROWSER_ONLY);
    const w = spaceOf(p.space)!, { logins } = unasked(p.space), entry = { id: typeof x?.id === "string" && x.id ? x.id : undefined, template: p.tpl.t.id, title: p.tpl.t.name, values, day, time };
    const text = joined([tr("main.everyWeek", { day: along(DAYS[day]!), time }), seenBy(p, atMost(p.tpl.asks.mode)), web(w.browser, w.stay, false, w.folders),
      aboutCost(p.roles, p.space),
      logins.length ? tr("main.signsInAlone", { logins: logins.map((l) => `${l.name} (${l.sites.map((s) => new URL(s).host).join(", ")})`).join(", ") }) : "",
      tr("main.waitsDay")].filter(Boolean));
    return { entry, job: p.what, text, agreed: agreedFor(p), unasked: logins.length > 0 || w.stay, shown: JSON.stringify([entry, text, agreedFor(p)]) };
  }
  handle("schedules", async () => {
    try { return { list: (await schedules.all()).map(({ agreed: _, ...s }) => s), problem: "", lost: gap }; }
    catch (e) { return { list: [], problem: (e as Error).message }; }
  });
  handle("schedule-preview", async (x: unknown) => { const { job, text, shown } = await preview(x); return { job, text, shown }; });
  handle("schedule-save", (x: unknown, shown: unknown) => schedules.track((async () => {
    const p = await preview(x);
    if (p.shown !== shown) throw new Error(tr("main.scheduleMeanwhile"));
    if (p.unasked && !(await present(place, tx("main.touchSchedule"), AbortSignal.timeout(120000)))) throw new Error(tr("main.notConfirmed"));
    await schedules.save(p.entry, p.agreed);
  })()));
  handle("schedule-pause", (id: unknown, on: unknown) => schedules.pause(String(id), on === true));
  handle("schedule-remove", (id: unknown) => schedules.remove(String(id)));
  handle("schedule-run", (id: unknown) => schedules.runNow(String(id)));
  handle("schedule-seen", () => { gap = false; send("schedules", null); });
  handle("schedule-checked", async (id: unknown) => { const hold = schedules.now(String(id))?.hold; await schedules.checked(String(id)); if (hold?.job) looked(hold.job); });
}

/** The models of the running job. The person can choose others in the window meanwhile; they count from the next step on. */
let current: { job: Work; using: { roles: Roles } } | null = null;
const active = () => (current && current.job === job && busy() ? current.using.roles : null);
const modelsOf = (r: Roles) => { const named = (m: Roles["acts"]) => `${m.provider.name}: ${m.model}`; return tr("main.modelsOf", { acts: named(r.acts), checks: named(r.checks) }); };
/** For the agent, with the job on a connected computer. */
const ON_REAL = "This is a real computer that belongs to the person, not a machine that can be reset. The person confirms each of your steps one by one, also moving the pointer and scrolling. So take the shortest way and no step that is not needed. Each Enter and each Tab in a text is asked about on its own. Press one key at a time, with ctrl, alt, shift or super where needed. Only the characters of a US keyboard can be typed.";
/** A job in words for these two models. What the person or the program adds later belongs to the job from then on. */
function startWords(what: string, roles: Roles, by: Caller | null, at_: Workspace, desktop?: Desktop, far?: Far, tpl?: From, held?: Attached[]): Work {
  const space = tpl && !desktop ? { ...at_, ...stricter(tpl.asks, { mode: at_.mode, newSites: at_.newSites }) } : at_;
  const client = by ? titled(by) : "";
  // Another program gets "Everything allowed" only if the person said so for it, too.
  const machine = desktop ?? far, chosen = far ? "ask" : desktop ? (tpl ? stricter(tpl.asks, { mode: desktop.spec.mode, newSites: false }).mode : desktop.spec.mode) : space.mode, mode = chosen === "all" && by && !mayAll(by, deal(roles, desktop ? spaceOf("")! : space), desktop ? undefined : space) ? "usual" : chosen;
  const log: Log = []; let now: Work | null = null; const using = { roles };
  const words = () => jobText(what, machine ? null : space, now?.state.added ?? []), hide = <T>(x: T): T => (now ? now.hide(x) : x);
  // Every request to either model counts for the job's limit.
  const counts = (which: "acts" | "checks") => counted(() => using.roles[which], priced, (of) => now!.spend(which, of));
  const plan = planWith(() => counts("acts"), words, log, undefined, hide), second: Judge = (f, signal, act) => judgeWith(counts("checks"), words, machine ? () => now?.state.steps.filter((s) => s.kind !== "answer").map((s) => s.text) ?? [] : log, undefined, hide)(f, signal, act);
  if (far) {
    const { parts, computer } = far;
    now = begin(() => { const made: DesktopJob = new parts.DesktopJob(what, () => computers.open(computer), parts.loopWith(() => counts("acts"), () => ON_REAL), undefined, undefined, second, () => parts.startReader(place), { words: extra().words, calls: extra().calls, money: extra().money, client, mode: "ask", linger: linger(), keepStep: () => keepRunning(made) }); linked.set(made, { id: computer.id, name: computer.name, local: isHere(computer.host) }); return made; });
    dropped = now.finished.then(() => {}, () => {}).then(() => { send("machines", null); tellSettings("machines"); }); send("machines", null); tellSettings("machines");
  } else if (desktop) {
    const { lease, parts, spec, stop } = desktop;
    let machine: Machine | undefined, refused = false, got: Lease | undefined; void lease.then((l) => { got = l; }, () => {});
    const run: Start = (o) => desktop.start({ ...o, seen: (target, ok) => { refused ||= !ok; now?.contacted(target, ok); } });
    try { now = begin(() => { const made = new parts.DesktopJob(what, () => (machine = later(lease.then((l) => { if (stop.signal.aborted) { l.drop(); throw new Error("stopped"); } return l.start(run, { hold: files().passing, begins: () => now?.jot("control", tr("main.bringingFiles")), done: (d) => { if (!now) return false; now.delivered(d); return keepRunning(now); } }); }), () => stop.abort())), parts.loopWith(() => counts("acts"), () => [limits(spec.network, refused), forAgent(spec.folders)].filter(Boolean).join("\n")), undefined, undefined, second, () => parts.startReader(place), { words: extra().words, calls: extra().calls, money: extra().money, client, connected: !!by?.id, mode, linger: linger(), keepStep: () => keepRunning(made) }); on.set(made, { spec, name: spec.name, keep: spec.after === "keep", trouble: () => got?.trouble() ?? "" }); return made; }); }
    catch (e) { machine?.end(); stop.abort(); void lease.then((l) => l.drop(), () => {}); throw e; }
    dropped = now.finished.then(() => lease.then((l) => l.drop(), () => {})).then(keepList);                // a job that never started its machine. Then whether the copy is gone is written down
  } else now = start(what, plan, second, !process.env.HANGARDIVE_TEST_PAGE, client, tpl?.schedule ? atMost(mode) : mode, space, !!tpl?.schedule, held, !!by?.id);      // nobody is there: never "Everything allowed"
  const runsOn = far ? tr("main.onReal", { name: far.computer.name }) : desktop ? tr("main.onNamed", { name: desktop.spec.name }) : space.id ? tr("main.inBrowserSpace", { space: space.name }) : tr("main.inBrowser");
  now.jot("control", tr("main.runs", { on: along(runsOn) })); now.jot("model", modelsOf(roles));
  if (tpl) now.jot("control", tr("main.writtenWith", { name: tpl.t.name }));
  current = { job: now, using }; chose.set(now, using); if (by) from.set(now, by);
  ran.set(now, { place: desktop ? desktop.spec.id : far ? far.computer.id : space.id ? `space:${space.id}` : "", using, templated: !!tpl, schedule: tpl?.schedule });
  if (tpl?.schedule) void schedules.started(tpl.schedule, now.state.id).catch(() => {});
  return now;
}

let asking: Promise<boolean> | null = null, asked = 0;
/** Asks wherever the person is. The first answer counts, and the question then goes away everywhere. */
const askProgram = (title: string, text: string, gone: AbortSignal) => new Promise<boolean>((done) => {
  if (gone.aborted) return done(false);
  const p: NonNullable<typeof program> = program = { id: `program ${++asked}`, title, text, box: null, answer: (yes) => { if (program !== p) return; program = null; gone.removeEventListener("abort", left); p.box?.abort(); changed(); done(yes); } }, left = () => p.answer(false);
  gone.addEventListener("abort", left); changed();
});
/** Other programs may only hand over jobs after the person said yes, for this program name and these two models. */
const allowed = (who: Caller, gone: AbortSignal) => permitted(who, "", gone);
/** The name for the person. A program that only says it is the connected one is told apart. */
const titled = (who: Caller) => (poses(who) ? tr("main.notConnectedOne", { name: who.name }) : who.name);
/** What a program was allowed: these models, and whether it may come into sign-ins that are kept. */
const deal = (roles: Chosen, space: Workspace) => terms(roles) + (space.stay ? " with kept sign-ins" : "");
/** For "Default" the question that lets a program in at all, for another workspace one more. */
async function permitted(who: Caller, id: string, gone: AbortSignal): Promise<string | null> {
  const roles = await rolesForJob(id), at = spaceOf(id); if (!at) throw new Error(tr("main.spaceDeleted"));
  const agreed = deal(roles, at), client = titled(who), yet = () => (id ? !!spaceOf(id) && granted(spaceOf(id)!, who.id, agreed) : isAllowed(who, agreed));
  if (yet()) return agreed;
  while (asking) await asking.catch(() => {});
  if (gone.aborted) return null;
  if (yet()) return agreed;
  asking = (async () => {
    const reach = at.browser, folders = at.folders, then = along(joined([web(reach, at.stay, false, folders), sees(roles.acts, roles.checks)]));
    const yes = id ? await askProgram(tr("main.letInSpace", { client, space: at.name }), tr("main.spaceSettings", { approve: along(at.mode === "all" && allOf(who) ? tr("main.runsWithoutAsking") : tr("main.approvalsStay")), then }), gone)
      : await askProgram(tr("main.letHandOver", { client }), tr("main.handOverWhat", { then }), gone);
    if (yes) await (id ? allowIn(id, who, agreed, reach, folders) : allowClient(who, agreed, reach, folders));
    return yes;
  })();
  try { return (await asking) && yet() ? agreed : null; } finally { asking = null; }
}

/** The machine or the workspace another program named, as an id. Neither is the browser with the settings of Default. A name it may not use sounds like one that does not exist. */
function named(client: Caller, machine: string, space: string): { machine?: string; space: string } {
  if (space && space.toLowerCase() !== "default") {
    const w = spaceNamed(space), open = client.id ? spacesShown().filter((s) => spaceOf(s.id)!.others.some((g) => g.id === client.id)).map((s) => `“${s.name}”`) : [];
    if (!w?.others.some((g) => client.id && g.id === client.id)) throw new Denied(`There is no workspace with this name that you may use. ${open.length ? `You may use ${open.join(", ")}.` : client.id ? "The person can allow one in the app, under Settings, Workspaces." : "For that, the person connects your program with the button in the app, under Settings, Other programs."}`);
    return { space: w.id };
  }
  // By name only. "Browser" is the engine that needs no machine. A machine takes jobs from other programs only if the person said so for it.
  if (!machine || machine.toLowerCase() === "browser") return { space: "" };
  const own = desk.store.shared(machine); if (!own) throw new Denied("There is no machine with this name that other programs may use. The person can allow one in the app, under Settings, Machines.");
  return { machine: own, space: "" };
}
/** Whether a job of this program could start now, in the order in which `start` finds out. It only looks: no question, no key, no machine. Who is not allowed yet learns that and nothing else. */
function check(client: Caller, machine: string, space: string): Check {
  const no = (reason: Check["reason"], why: string): Check => ({ can_start: false, reason, why });
  const may = (id: string, where: string) => {
    const at = spaceOf(id)!, ok = (agreed: string | null) => (id ? granted(at, client.id, agreed) : isAllowed(client, agreed)), ask = no("needs_permission", `The person has to allow this program to hand over jobs${where} in the app. start_job is the way to ask them.`);
    // Without two models nobody can say whether they are the ones the program was allowed. That it was allowed at all is enough then, and the sentence names none.
    let roles: Chosen; try { roles = rolesChosen(id); } catch (e) { return ok(null) ? no("no_model", (e as Error).message) : ask; }
    const missing = keyless(roles); return !ok(deal(roles, at)) ? ask : missing ? no("no_model", missing) : null;
  };
  const first = may("", ""); if (first) return first;
  if (machine && space) throw new Error(BOTH);
  let at: ReturnType<typeof named>; try { at = named(client, machine, space); } catch (e) { return no("unknown_name", (e as Error).message); }
  const there = at.space ? may(at.space, " in this workspace") : null; if (there) return there;
  const why = full(client); if (why) return no("busy", why);
  const missing = at.machine ? desk.store.hinders(at.machine, job?.state.status === "open" && on.get(job)?.spec.id === at.machine) : { busy: false, why: noImage() };
  if (missing?.why) return no(missing.busy ? "busy" : "not_ready", missing.why);
  return { can_start: true, reason: "ready", why: "A job could start now. start_job checks everything again." };
}

/** What the window shows about the VM image, and the one time it is made. */
type Setup = { state: ReturnType<typeof imageState> | "building"; text: string; far?: Progress; log?: boolean };        // log: the setup failed and there is a log to look at
let setup: Setup = { state: "ready", text: "" };
function setUp() {
  if (closing || setup.state === "building") return;
  const tell = (state: Setup["state"], text: string, far?: Progress, log = false) => { const same = setup.state === state && setup.text === text; setup = { state, text, ...(far ? { far } : {}), ...(log ? { log } : {}) }; if (same) { send("far", far); return tellSettings("browser-far", far); } send("image", setup); send("update", update()); tellSettings("updates"); };
  tell("building", tr("main.preparing"));
  buildImage(place, (now) => tell("building", now.step, now)).then(() => { const now = imageState(place); tell(now, now === "ready" ? "" : tr("main.appChanged")); }, (e) => tell(imageState(place), (e as Error).message, undefined, !!setupLog(place)));
}

/** A browser that is too old is made again by itself while nothing else runs. The one from before works until then, so a job may begin meanwhile. */
let renewing = false, failed = "";
function renew() {
  if (closing || occupied() || !imageDue(place)) return;
  const tell = () => { send("update", update()); tellSettings("updates"); };
  renewing = true; failed = ""; tell();
  void renewImage(place).catch((e) => { failed = tr("main.lastTryFailed", { why: along((e as Error).message) }); }).finally(() => { renewing = false; tell(); });
}
/** For the settings. */
function browserAge(): string {
  if (renewing) return tr("main.remaking");
  if (setup.state === "building") return tr("main.beingSetUp", { what: along(setup.text) });
  if (imageState(place) !== "ready") return tr("main.notSetUp");
  return tr("main.madeOn", { date: { date: +imageBuilt(place) }, failed: along(failed) });
}

type Roles = Awaited<ReturnType<typeof rolesForJob>>;
/** The same without the keys. */
type Chosen = ReturnType<typeof rolesChosen>;
/** Exactly these two models at these addresses. Of an address on this Mac also what was said about it: that the app cannot see further, or where Ollama passes it on. An older yes, to "goes to no model provider", does not count for either. The window gives it back when a job starts. */
const terms = ({ acts, checks }: Chosen) => JSON.stringify([acts, checks].map((m) => [m.model, m.provider.id, m.provider.style, m.provider.url, ...(isLocal(m.provider.url) ? [passedTo(m.provider, m.model) || "unseen"] : [])]));

/** The place the window names: "" the browser with "Default", "space:…" another workspace, else a machine. */
const spaceIn = (place: unknown) => (typeof place === "string" && place.startsWith("space:") ? place.slice(6) : "");

/** Only our own page in our own window may ask for anything. */
const handle = (name: string, f: (...a: any[]) => unknown) => ipcMain.handle(name, (e: IpcMainInvokeEvent, ...a) => {
  if (!win || e.sender !== win.webContents || e.senderFrame?.url !== pathToFileURL(page).href) throw new Error("not allowed");
  return f(...a);
});

// A window asks at once, while it draws: in which language, and how to show a sentence of the app.
ipcMain.on?.("text:language", (e) => { e.returnValue = language(); });
ipcMain.on?.("text:phrase", (e, sentence) => { e.returnValue = (typeof sentence === "string" && phrase(sentence)) || null; });

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", show);
  app.on("session-created", refuseMedia);
  app.on("activate", show);
  app.on("window-all-closed", () => {});
  let quitting = false, done = false, leaving = false;
  /** Quitting loses the jobs that wait, so the person is asked first. Never while the Mac logs out or shuts down: that would hold it up. */
  let quits: AbortController | null = null;
  async function sureToQuit() {
    if (quits) return; const mine = quits = new AbortController(), n = queue.list.length;
    if (win?.isMinimized()) win.restore(); show(); if (!win!.isVisible()) await new Promise<void>((ok) => { win!.once("show", ok); win!.once("closed", ok); });
    const r = mine.signal.aborted || !win ? null : await dialog.showMessageBox(win, { type: "question", message: n === 1 ? tx("main.quitWaiting") : tx("main.quitWaitingMany", { n }), detail: tx("main.goneAfter", { they: n === 1 ? tx("main.itIs") : tx("main.theyAre"), running: busy() ? tx("main.runningStopped") : "" }), buttons: [tx("main.quitButton"), tx("main.cancel")], defaultId: 1, cancelId: 1, signal: mine.signal }).catch(() => null);
    quits = null; if (r?.response === 0 && !mine.signal.aborted) { shut(); app.quit(); }
  }
  // The person can call off a logout. If the app is then still here, Quit stops and waits for things again.
  const stayed = () => { leaving = false; if (loggingOut) { loggingOut = false; void next(); } };
  app.on("browser-window-focus", stayed);
  app.on("will-quit", () => { void stopBuilding(); bridge?.close(); try { copies?.clear(); } catch { /* at the next start */ } });      // no job lives longer than the app
  /** Also what is asked for while it waits. The lines about other programs are not tried again and again if they cannot be written. */
  const written = async () => { do await Promise.all([saving, schedules.idle(), others().flush()]); while (saving || schedules.writing() || others().open() && !others().view().trouble); };
  app.on("before-quit", (e) => {
    voice?.cancel();      // nothing is sent once the app is on its way out
    if (!leaving && !closing && queue.list.length) { e.preventDefault(); void sureToQuit(); return; }
    if (!leaving) shut();
    if (leaving || done || (!quitting && !busy() && !desk?.pending() && !isBuilding() && !saving && !schedules.writing() && !others().open())) return;
    e.preventDefault();
    if (quitting) return;                                    // asked again: it still waits
    quitting = true;
    const running = busy() ? job : null;
    running?.stop("", tr("main.appQuit")); computers?.close();
    void Promise.all([running?.finished, desk.close(), stopBuilding()]).then(() => Promise.race([written(), new Promise((r) => setTimeout(r, 3000))])).finally(() => { done = true; app.quit(); });
  });
  void app.whenReady().then(() => {
    const drawn = nativeImage.createFromPath(join(root, "assets/menuTemplate.png")); drawn.setTemplateImage(true);     // black on clear, macOS colours it
    tray = new Tray(drawn); tray.setToolTip("HangarDive");
    app.dock?.setIcon(join(root, "assets/icon.png"));
    refuseMedia(session.defaultSession);
    guardDialogs(dialog); onPrompt(() => voice?.interrupt());      // before any dialog of the app
    const damaged = startSettings(); if (damaged === null) return app.quit();
    try { files().recover(); } catch (e) { console.error("old copies of files were not removed:", (e as Error).message); }
    try { attached().clear(); } catch (e) { console.error("copies of attached files were not removed:", (e as Error).message); }
    void inLine(() => store().load()).then(({ jobs: l, lost, out }) => { for (const j of out ?? []) others().gone(j, "full"); past = trim([...past, ...l.filter((j) => !past.some((p) => p.id === j.id))]); tellPast(); if (lost) { gap = true; send("schedules", null); unread = tr("main.someUnread"); tellKept(); } loaded = true; tidy(); setInterval(tidy, 3600000).unref(); void schedules.settle((id) => past.find((p) => p.id === id)).catch(() => {}); }).catch(() => {});
    void others().load(); startActivity(() => [...(job ? [listed(job)] : []), ...past], others);
    panel = new Panel(place.bin, { drawn: (id) => attention.drawn(id), click: clicked, lost: (id) => { attention.close(id); look(); } }); locked = powerMonitor.getSystemIdleState(3600) === "locked";
    settingsChannels(place, () => { send("models", null); send("machines", null); if (job) send("state", shown()); look(); });
    desk = machineDesk(place, app.getPath("userData"), { deliver: delivery({ add: (...a) => files().add(...a) }, quarantine, app.getPath("userData")), driver, window: () => settingsWindow() ?? win, changed: () => { send("machines", null); send("update", update()); tellSettings("machines"); }, progress: (now) => { send("far", now); tellSettings("far", now); } });
    machineChannels(desk);
    computers = computerDesk(join(app.getPath("userData"), "computers.json"), {
      crypt: { ready: () => safeStorage.isAsyncEncryptionAvailable(), seal: async (text) => (await safeStorage.encryptStringAsync(text)).toString("base64"), open: async (sealed) => (await safeStorage.decryptStringAsync(Buffer.from(sealed, "base64"))).result },
      connect: (to, guard) => connectTo(place, to, guard), guard: () => ownMac(() => startReader(place)),
      ask: (q) => { const w = settingsWindow() ?? win; return w ? dialog.showMessageBox(w, q) : dialog.showMessageBox(q); },
      used: () => (job && busy() ? linked.get(job)?.id ?? "" : ""), changed: () => { send("machines", null); tellSettings("machines"); },
    });
    computerChannels(computers);
    const mac = macVoice(place, process.env.HANGARDIVE_VOICE_FILE), test = process.env.HANGARDIVE_SPEECH_MODEL;
    const stores = (test ? [JSON.parse(readFileSync(test, "utf8"))] : LOCAL_MODELS).map((m) => new SpeechStore(join(app.getPath("userData"), "speech"), m, (url, signal) => net.fetch(url, { signal, credentials: "omit", cache: "no-store" })));
    const programOf = (s: SpeechStore) => process.env.HANGARDIVE_RECOGNIZER ?? join(place.bin, s.model.program), runs = (s: SpeechStore) => existsSync(programOf(s));
    const local = localModels(stores, runs, (s, pcm, words, signal) => recogniser(programOf(s)).transcribe(pcm, s.folder, words, signal));
    voice = new Voice({ ...voiceDeps(), record: mac.record, apple: mac.apple, local, ask: async (message, detail, yes) => (await dialog.showMessageBox(win!, { type: "question", message, detail, buttons: [yes, tx("main.cancel")], defaultId: 1, cancelId: 1 })).response === 0 });
    voiceChannels(mac.apple, stores, runs, async (s) => { if (runs(s)) await local.transcribe(s.model.id, Buffer.alloc(32000), []); }, () => voice?.check());
    handle("voice", async () => { if (closing || loggingOut) return { text: "" }; try { return { text: await voice!.listen((s) => send("voice", s)) }; } catch (e) { return { error: (e as Error).message }; } });
    handle("voice-stop", () => voice!.stop()); handle("voice-cancel", () => voice!.cancel());
    handle("machines", async () => ({ ...(await desk.view()), spaces: spacesShown(), computers: computers.places() }));
    handle("get-desktop", async () => { const r = await desk.desktop(); warm(); return r; });
    setTimeout(async () => { if ((await desk.view()).machines.length || computers.places().length) warm(); }, 5000);
    void lookForModels();
    updates = new Updates({ version: app.getVersion(), system: process.getSystemVersion(), feed: feed(), updater: autoUpdater, wanted: autoUpdate, file: join(app.getPath("userData"), "last-look"), skip: join(app.getPath("userData"), "skipped-version"), movable: () => app.isPackaged && !app.isInApplicationsFolder(),
      get: async (url, signal) => { const r = await net.fetch(url, { cache: "no-store", credentials: "omit", signal: AbortSignal.any([AbortSignal.timeout(30000), ...(signal ? [signal] : [])]) }); if (!r.ok) throw new Error(tr("main.serverAnswered", { status: r.status })); return r.json(); },
      dir: join(app.getPath("userData"), "update"), seen: join(app.getPath("userData"), "last-version"), before: existsSync(join(app.getPath("userData"), "mcp")),      // every version makes this folder at its first start, further below
      load: (url, signal) => net.fetch(url, { signal, credentials: "omit", cache: "no-store" }),
      fixed: () => { try { accessSync(process.execPath, constants.W_OK); return false; } catch (e) { return (e as NodeJS.ErrnoException).code === "EROFS"; } },
      // Not `changed`: that would build the menu anew twice a second, also while it is open.
      far: () => { send("update", update()); tellSettings("updates"); }, tell: () => { changed(); tellSettings("updates"); } });
    updateChannels(updates, restart, browserAge, () => (setup.state === "building" ? setup.far ?? null : undefined));
    handle("update", update); handle("update-load", (v) => { void updates.load(v); }); handle("update-cancel", () => updates.cancel()); handle("update-seen", () => { updates.updated = false; send("update", update()); }); handle("update-skip", (v) => updates.skip(v)); handle("update-look", () => { void updates.look(true); }); handle("restart", () => { try { restart(); } catch { send("update", update()); } });
    updates.stuck = () => { closing = false; show(); };      // the windows are closed by then
    if (!process.env.HANGARDIVE_TEST_FEED) { setTimeout(() => updates.tick(), 15000); setInterval(() => updates.tick(), 600000); }
    if (app.isPackaged) { setTimeout(renew, 60000); setInterval(renew, 600000); }      // while developing, the image is the developer's
    menus();
    onLanguage(() => { menus(); changed(); sayAbout(); });      // a window takes its title from its page
    handle("state", shown); handle("queue", queueShown); handle("unqueue", unqueue);
    handle("queue-move", (id: unknown, up: unknown) => { queue.move(id, up === true); requeued(); }); handle("queue-pause", (on: unknown) => { queue.paused = on === true; requeued(); });
    handle("queue-checked", (id: unknown) => looked(String(id))); handle("queue-keep", async (on: unknown) => { try { await keepPage(on); } finally { requeued(); } });
    templates = templateList(app.getPath("userData"), { ready: () => safeStorage.isAsyncEncryptionAvailable(), seal: (text) => safeStorage.encryptStringAsync(text), open: async (sealed) => (await safeStorage.decryptStringAsync(sealed)).result });
    templateChannels();
    schedules = scheduler(app.getPath("userData"), crypt, doors, clock); scheduleChannels();
    // What was due while the app was closed is only shown. Then twice a minute, which costs a job nothing.
    void schedules.tick(); setInterval(() => { expire(); void schedules.tick(); }, 30000).unref();
    handle("activity", (id: unknown) => openActivity(typeof id === "string" ? id : "")); handle("past", pastShown); handle("kept", aboutList); handle("remove", remove); handle("archive", archive); handle("save-files", saveFiles);
    // Jobs without a model, for the app's own tests.
    if (process.env.HANGARDIVE_TEST_PAGE) handle("start", (kind: unknown) => { kind === "upload" ? start("Upload three invoices on the test page", uploads) : kind === "report" ? start("Fetch the report on the test page", reports) : start("Pay the invoice on the test page", planner); });
    finishImage(place); setup.state = imageState(place);
    // An update may come with another browser VM. It is made again without asking, as the person has set one up before.
    if (setup.state === "old" && feed() && app.isPackaged) setUp();
    handle("image", () => setup);
    handle("build", setUp);
    startReport(place, async () => (setup.state === "building" ? "" : setup.text) || (await desk.view()).problem || failed.trim(), async () => [...(await desk.view()).machines.map((m) => m.name), ...computers.words()]);
    handle("setup-log", () => openLog(setupLog(place)));
    handle("report", () => openReport(setup.state === "building" ? "" : setup.text));
    /** Who will receive the content of the pages, or what is missing. Shown before a job starts. */
    handle("models", async (fresh: unknown, place: unknown) => {                // fresh: for the next job, also while the last one is still open
      const space = spaceIn(place), at = spaceOf(space) ?? spaceOf("")!;
      try { const r = (fresh === true ? null : active()) ?? (await rolesForJob(space)), as = (m: Roles["acts"]) => ({ provider: m.provider.id, model: m.model });
        const all = choices({ acts: as(r.acts), checks: as(r.checks) });
        return { ...all, voice: voiceWhere(), acts: as(r.acts), checks: as(r.checks), mode: at.mode, newSites: at.newSites, agreed: terms(r), text: joined([sees(r.acts, r.checks), ...all.warnings]) }; }
      catch (e) { return { ...choices(null, space), voice: voiceWhere(), missing: true, mode: at.mode, newSites: at.newSites, agreed: "", text: (e as Error).message }; }
    });
    handle("job", async (text: unknown, agreed: unknown, machine: unknown, ids?: unknown) => {
      const space = spaceIn(machine), to = isComputer(machine) ? computers.address(machine) : "";      // a connected computer: the one it is now
      const what = String(text).trim().slice(0, 4000);
      if (!what) throw new Error("no job");
      if (space && !spaceOf(space)) throw new Error(tr("main.spaceDeleted"));
      const roles = await rolesForJob(space);
      if (agreed !== terms(roles)) throw new Error("the models changed");          // the person agreed to others
      const on = machine && !space ? String(machine) : undefined;
      if (on && Array.isArray(ids) && ids.length) throw new Error(ONLY_BROWSER);
      const held = attached().take(ids);
      try { return await launch(what, roles, on, space, undefined, undefined, to, held); } catch (e) { attached().back(held); throw e; }      // the job did not start: the files stay in the field
    });
    handle("attach-pick", pickFiles); handle("attach-drop", attachFiles); handle("attach-remove", (id: unknown) => attached().remove(id)); handle("attach-copied", (id: unknown) => attached().copied(String(id)));
    handle("role", async (which: unknown, role: unknown, fresh: unknown, place: unknown) => {
      const running = fresh === true ? null : active(), at = current;
      if (running && at) {
        const m = await modelFor(role as any), next = { ...at.using.roles, [which === "checks" ? "checks" : "acts"]: m };
        // Somebody new would receive what the agent sees, also what was handed over by another program: the person says yes to exactly that.
        // An address on this Mac counts, too: what answers there may pass everything on.
        if (isNew(m, [running.acts, running.checks])) {
          const r = await dialog.showMessageBox(win!, { type: "question", message: tx("main.continueWith", { who: txShow(reaches(m)) }), detail: tx("main.fromNextSees", { sees: txShow(sees(next.acts, next.checks)) }), buttons: [tx("main.continue"), tx("main.cancel")], defaultId: 1, cancelId: 1 });
          if (r.response !== 0) return;
        }
        if (current !== at || !active() || at.using.roles !== running) throw new Error(tr("main.modelsMeanwhile"));
        at.using.roles = next; at.job.jot("model", tr("main.otherModels", { models: along(modelsOf(next)) })); changed();
      }
      const home = running && at ? within.get(at.job)?.id ?? "" : spaceIn(place); if (!running || spaceOf(home)) await chooseRole(which, role, home);      // of a deleted workspace only the job goes on
    });
    handle("look", () => lookForModels());
    handle("settings", openSettings);
    handle("offer", offer);
    handle("answer-offer", async (id: unknown) => { try { await answerOffer(id); return ""; } catch (e) { return (e as Error).message; } });
    handle("stop", (id: unknown) => { if (id === undefined || job?.state.id === id) job?.stop("", "you"); });      // a late press never ends the job after it
    powerMonitor.on("suspend", () => { schedules.sleep(); voice?.cancel(); leave(); }); powerMonitor.on("resume", () => { schedules.wake(); expire(); comeBack(); void schedules.tick(); });      // 24 hours are looked at before the job goes on
    powerMonitor.on("shutdown", () => { voice?.cancel(); leaving = loggingOut = true; quits?.abort(); job?.stop("", tr("main.macShutdownStop")); setTimeout(stayed, 60000); });      // logging out: a machine that keeps its disk is shut down by its own program, macOS waits for that
    powerMonitor.on("lock-screen", () => { voice?.cancel(); locked = true; checking?.end.abort(); if (program?.box) { program.box.abort(); program.box = null; } look(); });
    powerMonitor.on("unlock-screen", () => { locked = false; attention.again(); expire(); unlocked(); look(); void schedules.tick(); });
    handle("resume", (id: unknown, pause: unknown) => { if (job && job.state.id === id) { answers(); job.goOn(Number(pause)); } });
    handle("take", () => { expire(); job?.take(); });
    handle("give", () => { answers(); job?.give(); });
    handle("add-login", async (id: unknown, site: unknown, x: any) => {
      const j = job; if (!(j instanceof Job) || j.state.id !== id) throw new Error(tr("main.endedNothingSaved"));
      answers();
      try { await j.addLogin(String(site), { user: x?.user, password: x?.password, code: x?.code }); return ""; } catch (e) { return (e as Error).message; }
    });
    handle("add-refused", async (id: unknown, what: unknown) => {
      const w = job?.state.id === id ? within.get(job!) : undefined; if (!w || !job!.state.hosts.includes(`${what}${REFUSED}`)) return tr("main.goneNothingAdded");
      try { await addRefused(w, String(what), win); return ""; } catch (e) { return (e as Error).message; }
    });
    handle("input", (events: unknown) => {
      let list;
      try { list = readInput(events); } catch { return job?.inputLost(); }
      job?.input(list);
    });
    let pasting = false;
    handle("paste", async () => {
      const j = job; if (pasting || j?.state.status !== "takeover") return;
      pasting = true;
      try {
        await j.paste(await clipboard.readText(), async () => {
          const { response } = await dialog.showMessageBox(win!, { message: tx("main.pasteBreaks"), detail: tx("main.pasteWhy"), buttons: [tx("main.pasteOne"), tx("main.pasteKeep"), tx("main.cancel")], defaultId: 0, cancelId: 2 });
          return response === 0 ? "join" : response === 1 ? "keep" : null;
        });
      } finally { pasting = false; }
    });
    handle("reply", (ask: unknown, yes: unknown, forJob: unknown) => reply(String(ask), yes === true, forJob === true));
    // Fewer questions in a running job: the person confirms that, and for "Everything allowed" after the warning. A newer choice counts, also the one that is set already. An instruction added meanwhile is not what they confirmed.
    let choice = 0;
    handle("mode", async (m: unknown, id: unknown) => {
      const at = job, mode = readMode(m), order = ["ask", "usual", "all"]; if (!at || at.state.id !== id || !busy() || at.state.real || mode === "all" && at.state.noAll) return;      // a real computer always asks, a scheduled job never allows everything
      const mine = ++choice, added = at.state.added.length;
      const machine = on.get(at), now = at.state.mode;
      const yes = order.indexOf(mode) <= order.indexOf(now) || (mode === "all" ? await allowAll(place, win, tr("mode.restOfJob"), machine ? reach(machine.spec) : ((w) => web(w.browser, w.stay, w.newSites, w.folders))(within.get(at) ?? spaceOf("")!)) : await present(place, tx("main.touchAskLess"), AbortSignal.timeout(120000)));
      if (yes && mine === choice && job === at && at.state.mode === now && at.state.added.length === added) { answers(); at.setMode(mode); }
    });
    handle("forget", () => job?.forget());
    handle("instruct", (text: unknown, id: unknown) => { if (job?.state.id !== id) return false; answers(); return job!.instruct(String(text)); });
    if (process.platform === "darwin") bridge = new Bridge(join(app.getPath("userData"), "mcp"), { allowed, known, check, called: (who, tool, how, at) => others().called(titled(who), !!who.id, tool, how, at),
      kept: (id) => job?.state.id === id || past.some((p) => p.id === id),
      mayAdd: (who, j) => mayAdd(who, on.get(j)?.spec.id, within.get(j)?.id, desk.store, spaceOf),
      mayAll: (who, agreed, j) => { const w = within.get(j), now = w?.id ? spaceOf(w.id) : undefined; return w?.id ? !!now && now.others.some((g) => g.id === who.id && mayAll(who, g.agreed, now)) : mayAll(who, agreed); }, start: async (task, client, agreed, machine, space, gone) => {
      const roles = await rolesForJob(), changed = CHANGED;
      if (!isAllowed(client, agreed)) throw new Denied(changed); if (deal(roles, spaceOf("")!) !== agreed) throw new Error(changed);
      const to = named(client, machine, space);
      if (to.space) {
        const yes = await permitted(client, to.space, gone); if (gone.aborted) throw new Error("The program is gone."); if (!yes) throw new Denied("The person did not allow this program to use this workspace.");
        const mine = await rolesForJob(to.space), now = spaceOf(to.space); if (!now || !granted(now, client.id, yes)) throw new Denied(changed); if (deal(mine, now) !== yes) throw new Error(changed);
        return startOn(task, mine, client, undefined, to.space, (at) => granted(at, client.id, yes) && deal(mine, at) === yes);
      }
      return startOn(task, roles, client, to.machine, "", (at) => isAllowed(client, agreed) && deal(roles, at) === agreed && (!to.machine || desk.store.shared(machine) === to.machine));
    } });
    changed();
    show();
    // Started in the background, the window opens later: the person reads it then.
    const tell = () => void dialog.showMessageBox(win!, { type: "warning", message: tx("main.settingsDamaged"), detail: txShow(damaged), buttons: [tx("win.ok")] });
    if (damaged) { if (win!.isVisible()) tell(); else win!.once("show", tell); }
  });
}
