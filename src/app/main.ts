// The desktop app. This process owns the job and every decision; the window only shows and sends clicks.
import "./packaged.ts";
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, Notification, powerMonitor, powerSaveBlocker, shell, Tray, type IpcMainInvokeEvent } from "electron";
import { copyFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { isLocal } from "../core/models.ts";
import { judgeWith, planWith, type Log } from "../core/engine.ts";
import { DesktopJob } from "../core/desktop.ts";
import { Job, type Judge, type Planner, type State } from "../core/job.ts";
import { loopWith } from "../core/loop.ts";
import { UNANSWERED, type Work } from "../core/work.ts";
import { dialFor, Relay } from "../core/relay.ts";
import { limits } from "../core/reach.ts";
import { readInput } from "./input.ts";
import { Bridge } from "./bridge.ts";
import { allowClient, browserMode, browserReach, choices, chooseRole, extra, isAllowed, loadSettings, lock, lookForModels, machineChannels, mayAll, openSettings, settingsWindow, tellSettings, unlock, modelFor, rolesForJob, settingsChannels } from "./settings.ts";
import { machineDesk, type MachineDesk } from "./machines.ts";
import { allowAll, reach, web } from "./mode.ts";
import { readMode, type Mode } from "../core/rules.ts";
import { startVm } from "../platform/vm-mac.ts";
import { buildImage, imageState, stopBuilding } from "../platform/image-mac.ts";
import { placeFor } from "../platform/place.ts";
import type { Action, Facts } from "../core/guest.ts";
import { later, type Lease, type MachineSpec, type Start } from "../platform/machines.ts";
import type { Machine, MachineOptions } from "../core/machine.ts";
import { startMachine } from "../platform/machine-mac.ts";
import { present } from "../platform/presence-mac.ts";
import { startReader } from "../platform/read-mac.ts";

const root = join(import.meta.dirname, "../..");
const place = placeFor(root, app.getPath("userData"));
const page = join(import.meta.dirname, "window.html");
const background = process.argv.includes("--background");
let win: BrowserWindow | null = null, tray: Tray, job: Work | null = null, past: State[] = [], asked = "", note: Notification | null = null;
let desk: MachineDesk;
/** Which saved machine a job runs on, for the window. Jobs in the browser have none. */
const on = new WeakMap<Work, { spec: Lease["spec"]; name: string; keep: boolean; trouble: Lease["trouble"] }>();
/** What a job in the browser reaches: the choice when it started. */
const reached = new WeakMap<Work, ReturnType<typeof browserReach>>();
const where = (j: Work) => { const m = on.get(j); return m && { name: m.name, keep: m.keep, trouble: m.trouble() }; };
const shown = () => (job ? { ...job.state, machine: where(job) } : null);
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

function show() {
  if (!win) {
    win = new BrowserWindow({
      width: 1280, height: 820, minWidth: 940, minHeight: 560, show: false, title: "HangarDive", icon: join(root, "assets/icon.png"),
      ...(process.platform === "darwin" ? { titleBarStyle: "hiddenInset", trafficLightPosition: { x: 18, y: 18 }, vibrancy: "sidebar" } as const : {}),
      webPreferences: { preload: join(import.meta.dirname, "preload.cjs"), sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (e) => e.preventDefault());
    win.on("closed", () => { win = null; });               // the job keeps running, Stop stays in the menu bar
    win.once("ready-to-show", () => (background ? win?.showInactive() : win?.show()));
    void win.loadFile(page);
  } else { win.show(); win.focus(); }
}
const HOME = "https://solutionpilots.com/";
let info: BrowserWindow | null = null;
function about() {
  if (info) { info.show(); info.focus(); return; }
  info = new BrowserWindow({ width: 340, height: 350, resizable: false, minimizable: false, maximizable: false, fullscreenable: false, show: false, title: "About HangarDive", titleBarStyle: "hiddenInset", webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  // Its one link opens in the person's own browser.
  info.webContents.setWindowOpenHandler(({ url }) => { if (url === HOME) void shell.openExternal(HOME); return { action: "deny" }; });
  info.webContents.on("will-navigate", (e) => e.preventDefault());
  info.on("closed", () => { info = null; }); info.once("ready-to-show", () => info?.show());
  void info.loadFile(join(import.meta.dirname, "about.html"), { query: { version: app.getVersion() } });
}
const send = (channel: string, data: unknown) => { if (win && !win.webContents.isDestroyed()) win.webContents.send(channel, data); };
const busy = () => !!job && !["done", "stopped", "failed"].includes(job.state.status);

/** Sleep pauses the agent, and only that pause ends by itself. A person in control stays in control.
 *  A locked Mac does not: the job goes on, and what needs the person waits until they are back, as Touch ID and this window are out of reach. */
let away = false;
function leave() { if (busy() && !["paused", "takeover"].includes(job!.state.status)) { away = true; job!.pause("The Mac is asleep."); } }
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

const brief = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t), hostOf = (a: string) => { try { return new URL(a).host; } catch { return a; } };
/** What the Touch ID dialog says. On a machine the text or the shortcut is what matters, not the field. */
const doing = ({ act, facts: f }: { act: Action; facts: Facts }) => `${act.do} “${brief(f.screen !== undefined && !f.secret && (act.do === "type" || act.do === "press") ? act.text.trim() : f.label, 60)}”`;
let checking: { ask: string; end: AbortController } | null = null;
/** An approval, for one click or for the rest of the job. For heavy steps the person first confirms with Touch ID or password; that dialog belongs to this one question. */
async function reply(ask: string, yes: boolean, forJob: boolean) {
  const open = job?.state.ask;
  if (!job || open?.id !== ask) return false;
  if (!yes || !open.heavy) return job.reply(ask, yes, false, forJob);
  if (checking) return false;
  checking = { ask, end: new AbortController() };
  try { return (await (open.act.do === "login" ? unlock(open.act.text, open.facts.page, `sign in to ${new URL(open.facts.page).host}`, checking.end.signal) : present(place, doing(open), checking.end.signal))) && job.reply(ask, true, true); }
  finally { checking = null; }
}

function changed() {
  if (checking && job?.state.ask?.id !== checking.ask) checking.end.abort();              // the question is gone
  if (!busy()) lock();
  keepAwake();
  send("state", shown());
  tray.setTitle(job?.state.ask || job?.state.help ? " 1" : "");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Open HangarDive", click: show },
    { label: "Settings…", click: openSettings },
    { label: "Take Over", enabled: ["running", "waiting", "paused"].includes(job?.state.status ?? ""), click: () => { job?.take(); show(); } },
    { label: "Continue", enabled: job?.state.status === "paused", click: () => job?.resume() },
    { label: "Stop Job", enabled: busy(), click: () => job?.stop() },
    { type: "separator" },
    { label: "Quit HangarDive", role: "quit" },
  ]));
  const ask = job?.state.ask, help = job?.state.help, parked = job?.state.status === "paused" && !away ? job.state.notice : "", open = ask?.id || help || parked;
  if (open === asked) return;
  note?.close(); note = null; asked = open;
  if (!open) return;
  // Opens the request. Approving happens in the window, where the details are visible.
  note = new Notification({ title: ask ? (ask.act.do === "login" ? `Sign in to ${hostOf(ask.facts.page)}?` : ask.act.do === "enter" ? `Press Enter in “${ask.facts.label}”?` : ask.act.do === "click" || ask.act.do === "confirm" ? `Click “${ask.facts.label}”?` : ask.act.do === "open" ? `Open “${ask.facts.label}”?` : ask.act.do === "press" ? `Press ${ask.act.text}?` : ask.act.do === "drag" ? `Drag “${ask.facts.label}”?` : ask.facts.screen !== undefined ? "Type this text?" : `Fill in “${ask.facts.label}”?`) : parked ? "The job is paused" : "The agent needs you", body: brief(help || parked || (job && on.get(job)?.name) || hostOf(ask!.facts.page), 140) });
  note.on("click", show);
  note.show();
}

let preparing = false;      // the one job slot is taken while the machine of a job is still being prepared
const free = () => { if (busy() || preparing) throw new Error("Another job is still running."); };
/** The one job of the moment takes its place; `make` creates it. */
function begin(make: () => Work): Work {
  free();
  const now = make();                                       // if this fails, the list stays as it is
  // Only what the list shows. The words of the person are in the title and the steps already.
  if (job) { past = [structuredClone({ ...job.state, ask: null, added: [], hosts: [], page: "", machine: where(job) }), ...past].slice(0, 30); send("past", past); }
  job = now;
  now.on("state", changed);
  now.on("screen", (s) => send("screen", s));
  changed();
  return now;
}
/** Jobs in words begin with an empty page and may use the network. The two test jobs, and jobs in the app's own tests, stay on the test page without any. */
function start(title: string, plan: Planner, second: Judge | null = null, online = false, client = "", mode: Mode = "usual"): Work {
  free();
  if (imageState(place) !== "ready") throw new Error("The VM is not set up yet. The person can do this in the app.");
  const reach = browserReach(), dial = dialFor(reach);     // as it is now, for the whole job
  return begin(() => {
    const made: Job = new Job(title, () => startVm(place, online ? new Relay((h, ok) => made.contacted(h, ok), dial) : undefined), plan, undefined, undefined, second, online, { ...extra(), client, mode }); reached.set(made, reach);
    // A frozen VM is rare and hard to provoke. Its kernel's last words are kept; pages are never in there.
    made.on("frozen", () => { try { copyFileSync(join(place.work, "console.log"), join(place.work, `frozen-${Date.now()}.log`)); } catch { /* no log */ } });
    return made;
  });
}
/** What a job on a saved machine needs, made ready before it starts: the driver, and a copy of the disk or the original itself. */
type Desktop = { parts: typeof PARTS; start: Start; spec: MachineSpec; lease: Promise<Lease>; stop: AbortController };
/** The first text recognition after an update takes half a minute, macOS prepares it then. Better now than in the first job. */
let warmed = false;
function warm() {
  if (warmed || process.env.HANGARDIVE_TEST_DESKTOP) return; warmed = true;
  const reader = startReader(place); void reader.words(nativeImage.createFromPath(join(root, "assets/icon.png")).resize({ width: 200 }).toJPEG(80)).catch(() => { warmed = false; }).finally(() => reader.end());
}
const PARTS = { DesktopJob, loopWith, startReader };
const prepare = (id: string): Promise<Desktop> => desk.store.track(async (quit) => {
  const parts = await part(PARTS, process.env.HANGARDIVE_TEST_DESKTOP), start = await driver();
  const spec = desk.store.get(id), stop = new AbortController(), lease = desk.store.lease(id, stop.signal);
  quit.addEventListener("abort", () => stop.abort());
  // What is wrong right away is told where the job is started. A copy that takes longer belongs to the job, which can be stopped.
  await Promise.race([lease, new Promise((r) => setTimeout(r, 300))]);
  return { parts, start, spec, lease, stop };
});
/** The one way a job in words starts. The slot is taken before anything is prepared. */
async function startOn(what: string, roles: Roles, client: string, machine?: string): Promise<Work> {
  free(); let desktop: Desktop | undefined;
  if (machine) { preparing = true; try { desktop = await prepare(machine); } finally { preparing = false; } }
  return startWords(what, roles, client, desktop);
}
/** The models of the running job. The person can choose others in the window meanwhile; they count from the next step on. */
let current: { job: Work; using: { roles: Roles } } | null = null;
const active = () => (current && current.job === job && busy() ? current.using.roles : null);
/** A job in words for these two models. What the person or the program adds later belongs to the job from then on. */
function startWords(what: string, roles: Roles, client = "", desktop?: Desktop): Work {
  // Another program gets "Everything allowed" only if the person said so for it, too.
  const chosen = desktop ? desktop.spec.mode : browserMode(), mode = chosen === "all" && client && !mayAll(client, terms(roles)) ? "usual" : chosen;
  const log: Log = []; let now: Work | null = null; const using = { roles };
  const words = () => [what, ...(now?.state.added ?? []).map((t) => `Added later: ${t}`)].join("\n");
  const plan = planWith(() => using.roles.acts, words, log), second: Judge = (f, signal, act) => judgeWith(using.roles.checks, words, desktop ? () => now?.state.steps.map((s) => s.text) ?? [] : log)(f, signal, act);
  if (desktop) {
    const { lease, parts, spec, stop } = desktop;
    let machine: Machine | undefined, refused = false, got: Lease | undefined; void lease.then((l) => { got = l; }, () => {});
    const run: Start = (o) => desktop.start({ ...o, seen: (target, ok) => { refused ||= !ok; now?.contacted(target, ok); } });
    try { now = begin(() => { const made = new parts.DesktopJob(what, () => (machine = later(lease.then((l) => { if (stop.signal.aborted) { l.drop(); throw new Error("stopped"); } return l.start(run); }), () => stop.abort())), parts.loopWith(() => using.roles.acts, () => limits(spec.network, refused)), undefined, undefined, second, () => parts.startReader(place), { words: extra().words, client, mode }); on.set(made, { spec, name: spec.name, keep: spec.after === "keep", trouble: () => got?.trouble() ?? "" }); return made; }); }
    catch (e) { machine?.end(); stop.abort(); void lease.then((l) => l.drop(), () => {}); throw e; }
    void now.finished.then(() => lease.then((l) => l.drop(), () => {}));                // a job that never started its machine
  } else now = start(what, plan, second, !process.env.HANGARDIVE_TEST_PAGE, client, mode);
  current = { job: now, using };
  return now;
}

let asking: Promise<boolean> | null = null;
/** Other programs may only hand over jobs after the person said yes, for this program name and these two models. */
async function allowed(client: string): Promise<string | null> {
  const roles = await rolesForJob(), agreed = terms(roles);
  if (isAllowed(client, agreed)) return agreed;
  while (asking) await asking.catch(() => {});
  if (isAllowed(client, agreed)) return agreed;
  asking = (async () => {
    show(); const reach = browserReach();
    const r = await dialog.showMessageBox(win!, { type: "question", message: `Let “${client}” hand over jobs?`, detail: `It can start and stop jobs in the browser, and on a machine only if you allow that for the machine. It can add instructions and read the results. Approvals stay with you.\n\n${web(reach)} ${who(roles)}`, buttons: ["Allow", "Don’t Allow"], defaultId: 1, cancelId: 1 });
    if (r.response === 0) await allowClient(client, agreed, reach);
    return r.response === 0;
  })();
  try { return (await asking) ? agreed : null; } finally { asking = null; }
}

/** What the window shows about the VM image, and the one time it is made. */
type Setup = { state: ReturnType<typeof imageState> | "building"; text: string };
let setup: Setup = { state: "ready", text: "" };
function setUp() {
  if (setup.state === "building") return;
  const tell = (state: Setup["state"], text: string) => { setup = { state, text }; send("image", setup); };
  tell("building", "Preparing");
  buildImage(place, (t) => tell("building", t)).then(() => { const now = imageState(place); tell(now, now === "ready" ? "" : "The app changed meanwhile. Set it up again."); }, (e) => tell(imageState(place), (e as Error).message));
}

/** Who will receive the content of the pages. The person sees this sentence before a job starts. */
type Roles = Awaited<ReturnType<typeof rolesForJob>>;
const who = ({ acts, checks }: Roles) => {
  const away = [...new Set([acts, checks].filter((m) => !isLocal(m.provider.url)).map((m) => `${m.provider.name} (${new URL(m.provider.url).host})`))];
  return away.length ? `What the agent sees goes to ${away.join(" and ")}.` : "Both models run on this Mac. What the agent sees goes to no model provider.";
};
/** Exactly these two models at these addresses. The window gives it back when a job starts. */
const terms = ({ acts, checks }: Roles) => JSON.stringify([acts, checks].map((m) => [m.model, m.provider.id, m.provider.style, m.provider.url]));

/** Only our own page in our own window may ask for anything. */
const handle = (name: string, f: (...a: any[]) => unknown) => ipcMain.handle(name, (e: IpcMainInvokeEvent, ...a) => {
  if (!win || e.sender !== win.webContents || e.senderFrame?.url !== pathToFileURL(page).href) throw new Error("not allowed");
  return f(...a);
});

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", show);
  app.on("activate", show);
  app.on("window-all-closed", () => {});
  let quitting = false, done = false, leaving = false;
  // The person can call off a logout. If the app is then still here, Quit stops and waits for things again.
  const stayed = () => { leaving = false; };
  app.on("browser-window-focus", stayed);
  let bridge: Bridge | null = null;
  app.on("will-quit", () => { stopBuilding(); bridge?.close(); });
  app.on("before-quit", (e) => {
    if (leaving || done || (!quitting && !busy() && !desk?.pending())) return;
    e.preventDefault();
    if (quitting) return;                                    // asked again: it still waits
    quitting = true;
    const running = busy() ? job : null;
    running?.stop();
    void Promise.all([running?.finished, desk.close()]).finally(() => { done = true; app.quit(); });
  });
  void app.whenReady().then(() => {
    const drawn = nativeImage.createFromPath(join(root, "assets/menuTemplate.png")); drawn.setTemplateImage(true);     // black on clear, macOS colours it
    tray = new Tray(drawn); tray.setToolTip("HangarDive");
    app.dock?.setIcon(join(root, "assets/icon.png"));
    const damaged = loadSettings();
    settingsChannels(place, () => send("models", null));
    desk = machineDesk(place, app.getPath("userData"), { driver, window: () => settingsWindow() ?? win, changed: () => { send("machines", null); tellSettings("machines"); } });
    machineChannels(desk);
    handle("machines", () => desk.view());
    handle("get-desktop", async () => { const r = await desk.desktop(); warm(); return r; });
    setTimeout(async () => { if ((await desk.view()).machines.length) warm(); }, 5000);
    void lookForModels();
    const settings = { label: "Settings…", accelerator: "CmdOrCtrl+,", click: openSettings };
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      process.platform === "darwin"
        ? { role: "appMenu", label: "HangarDive", submenu: [{ label: "About HangarDive", click: about }, { type: "separator" }, settings, { type: "separator" }, { role: "hide", label: "Hide HangarDive" }, { role: "hideOthers" }, { role: "unhide" }, { type: "separator" }, { role: "quit", label: "Quit HangarDive" }] }
        : { label: "File", submenu: [settings, { label: "About HangarDive", click: about }, { role: "quit" }] },
      { role: "editMenu" }, { role: "windowMenu" },
      { role: "help", submenu: [{ label: "Solution Pilots Website", click: () => void shell.openExternal(HOME) }] },
    ]));
    handle("state", shown);
    handle("past", () => past);
    // Jobs without a model, for the app's own tests.
    if (process.env.HANGARDIVE_TEST_PAGE) handle("start", (kind: unknown) => { kind === "upload" ? start("Upload three invoices on the test page", uploads) : start("Pay the invoice on the test page", planner); });
    setup.state = imageState(place);
    handle("image", () => setup);
    handle("build", setUp);
    /** Who will receive the content of the pages, or what is missing. Shown before a job starts. */
    handle("models", async () => {
      try { const r = active() ?? (await rolesForJob()), as = (m: Roles["acts"]) => ({ provider: m.provider.id, model: m.model });
        const all = choices({ acts: as(r.acts), checks: as(r.checks) });
        return { ...all, acts: as(r.acts), checks: as(r.checks), mode: browserMode(), agreed: terms(r), text: [who(r), ...all.warnings].join(" ") }; }
      catch (e) { return { ...choices(), missing: true, mode: browserMode(), agreed: "", text: (e as Error).message }; }
    });
    handle("job", async (text: unknown, agreed: unknown, machine: unknown) => {
      const what = String(text).trim().slice(0, 4000);
      if (!what) throw new Error("no job");
      const roles = await rolesForJob();
      if (agreed !== terms(roles)) throw new Error("the models changed");          // the person agreed to others
      await startOn(what, roles, "", machine ? String(machine) : undefined);
    });
    handle("role", async (which: unknown, role: unknown) => {
      const running = active(), at = current;
      if (running && at) {
        const m = await modelFor(role as any), next = { ...at.using.roles, [which === "checks" ? "checks" : "acts"]: m };
        // Somebody new would receive what the agent sees, also what was handed over by another program: the person says yes to exactly that.
        const known = [running.acts, running.checks].some((o) => o.provider.url === m.provider.url);
        if (!known && !isLocal(m.provider.url)) {
          const r = await dialog.showMessageBox(win!, { type: "question", message: `Continue this job with ${m.provider.name}?`, detail: `From the next step on: ${who(next)}`, buttons: ["Continue", "Cancel"], defaultId: 1, cancelId: 1 });
          if (r.response !== 0) return;
        }
        if (current !== at || !active() || at.using.roles !== running) throw new Error("The job or its models changed meanwhile. Try again.");
        at.using.roles = next;
      }
      await chooseRole(which, role);
    });
    handle("look", () => lookForModels());
    handle("settings", openSettings);
    handle("stop", () => job?.stop());
    powerMonitor.on("suspend", leave); powerMonitor.on("resume", comeBack);
    powerMonitor.on("shutdown", () => { leaving = true; job?.stop(); setTimeout(stayed, 60000); });      // logging out: a machine that keeps its disk is shut down by its own program, macOS waits for that
    powerMonitor.on("unlock-screen", unlocked);
    handle("resume", () => job?.resume());
    handle("take", () => job?.take());
    handle("give", () => job?.give());
    handle("input", (events: unknown) => {
      let list;
      try { list = readInput(events); } catch { return job?.inputLost(); }
      job?.input(list);
    });
    handle("reply", (ask: unknown, yes: unknown, forJob: unknown) => reply(String(ask), yes === true, forJob === true));
    // Fewer questions in a running job: the person confirms that, and for "Everything allowed" after the warning.
    handle("mode", async (m: unknown, id: unknown) => {
      const at = job, mode = readMode(m), order = ["ask", "usual", "all"]; if (!at || at.state.id !== id || !busy()) return;
      const machine = on.get(at), now = at.state.mode;
      const yes = order.indexOf(mode) <= order.indexOf(now) || (mode === "all" ? await allowAll(place, win, "for the rest of this job", machine ? reach(machine.spec) : web(reached.get(at) ?? browserReach())) : await present(place, "be asked less in this job", AbortSignal.timeout(120000)));
      if (yes && job === at && at.state.mode === now) at.setMode(mode);
    });
    handle("forget", () => job?.forget());
    handle("instruct", (text: unknown, id: unknown) => job?.state.id === id && job!.instruct(String(text)));
    if (process.platform === "darwin") bridge = new Bridge(join(app.getPath("userData"), "mcp"), { allowed, mayAll, start: async (task, client, agreed, machine) => {
      const roles = await rolesForJob();
      if (terms(roles) !== agreed || !isAllowed(client, agreed)) throw new Error("The models or the permission changed meanwhile. Try again.");
      // By name only. "Browser" is the engine that needs no machine. A machine takes jobs from other programs only if the person said so for it.
      const wanted = !!machine && machine.toLowerCase() !== "browser", own = wanted ? desk.store.named(machine!) : null;
      if (wanted && !own?.others) throw new Error("There is no machine with this name that other programs may use. The person can allow one in the app, under Settings, Machines.");
      return startOn(task, roles, client, own?.id);
    } });
    changed();
    show();
    // Started in the background, the window opens later: the person reads it then.
    const tell = () => void dialog.showMessageBox(win!, { type: "warning", message: "The settings were damaged", detail: damaged, buttons: ["OK"] });
    if (damaged) { if (win!.isVisible()) tell(); else win!.once("show", tell); }
  });
}
