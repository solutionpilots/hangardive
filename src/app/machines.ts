// What the two windows can do with the machines. The store keeps the files; the person is asked here. Nothing in here is reachable for other programs.
import { app, dialog, shell, type BrowserWindow, type MessageBoxOptions, type OpenDialogOptions } from "electron";
import { basename, extname, join } from "node:path";
import { sweepCopies, type Swept } from "../platform/copies.ts";
import { buildDesktop, desktopImage, desktopLog, desktopState, stopBuilding, sweepBuilds, type Progress } from "../platform/image-mac.ts";
import { sweepHelpers } from "../platform/machine-mac.ts";
import { spaceUsed } from "../platform/space.ts";
import { LIMITS, Machines, type Change, type Deliver, type Lost, type Source, type Start } from "../platform/machines.ts";
import { allowAll, reach, wider } from "./mode.ts";
import { foldersShown, ownPlaces, settle } from "./settings.ts";
import { onMachine, opens } from "../core/folders.ts";
import { quarantineAll } from "../platform/quarantine.ts";
import type { Machine } from "../core/machine.ts";
import type { Mode } from "../core/reach.ts";
import type { Place } from "../platform/place.ts";

const NAME = "Linux desktop";
const day = (at: number) => new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" }).format(at);
/** The network while a machine is set up, in the question before it opens. */
const REACHES: Record<string, string> = { off: "It has no network meanwhile.", only: "Meanwhile it reaches only the targets listed for it.", internet: "Meanwhile it reaches the internet, but not your internal network.", all: "Meanwhile it reaches the internet and your internal network." };
const many = (n: number, what: string) => (n ? [`${n} ${what}${n > 1 ? "s" : ""}`] : []);
function loses({ setups, jobs, last, unsure, blank }: Lost) {
  const what = [...many(setups, "Set Up"), ...many(jobs, "job")].join(" and ");
  const lost = unsure ? `Work done on it since then may be lost${what ? `: ${what}, and perhaps more` : ""}.`
    : what ? `Everything changed on it since then is lost: ${what}, the last on ${day(last)}.` : "Nothing done on it would be lost.";
  return `${lost}${blank ? " No system was installed yet at that time." : ""} How it is now is kept as a restore point, so you can go back to it.`;
}

/** Opens in the Mac's program for logs. If there is none, the Finder shows the file. */
export const openLog = async (path: string) => { if (path && await shell.openPath(path)) shell.showItemInFolder(path); };
/** `driver` starts the real machine. `window` is where questions appear. `changed`: something the windows show is different now. */
export function machineDesk(place: Place, userData: string, o: { driver: () => Promise<Start>; window: () => BrowserWindow | null; changed: () => void; progress?: (now: Progress) => void; deliver: Deliver }) {
  let swept: Swept = { left: false, stuck: [], unclear: [], more: [] };        // the copies for browser jobs, at the last look
  const sweep = () => { const builds = sweepBuilds(place), helpers = sweepHelpers(), copies = swept = sweepCopies(place.work); return builds || helpers || copies.left; };
  const store = new Machines(join(userData, "machines"), { own: ownPlaces(place), deliver: o.deliver, sweep, trash: (path) => shell.trashItem(path), changed: () => o.changed() });
  store.recover();
  const open = new Map<string, { machine: Machine; done: Promise<unknown> }>();     // machines in a "Set up" window
  let working = "", far: Progress | null = null, problem = "", log = "", closing = false;          // a sentence while something takes long, or why it failed and the log about it

  const view = () => ({
    machines: store.list().map((m) => ({ ...m, folders: foldersShown(m.folders), dates: m.points.map((at) => ({ at, text: day(at) })) })),
    damaged: store.damaged().map((path) => basename(path)), spare: store.spare().map(({ id, name }) => ({ id, name })), left: store.left().map(({ id, name }) => ({ id, name })), desktop: desktopState(place),
    working, far, problem, log: !!log, limits: LIMITS,
  });
  const used = () => {
    try { return spaceUsed(place.work, store.folder, store.list(), { swept, busy: !!working }); }
    catch { throw new Error("HangarDive cannot read what takes space right now."); }       // the reason would name a path
  };
  const ask = (q: MessageBoxOptions) => { const w = o.window(); return w ? dialog.showMessageBox(w, q) : dialog.showMessageBox(q); };
  const choose = async (q: OpenDialogOptions) => { const w = o.window(), r = await (w ? dialog.showOpenDialog(w, q) : dialog.showOpenDialog(q)); return r.canceled ? "" : r.filePaths[0] ?? ""; };

  /** One long thing at a time, with a sentence about it in both windows. */
  async function long(what: string, f: () => Promise<unknown>) {
    if (working) throw new Error("Wait until the other step is done.");
    working = what; problem = log = ""; o.changed();
    try { await store.track(async (signal) => { signal.addEventListener("abort", stopBuilding); await f(); }); } catch (e) { problem = (e as Error).message; throw e; } finally { working = ""; far = null; o.changed(); }
  }
  const add = (name: string, source: Source) => store.create(store.freeName(name.slice(0, 50).trim() || "Machine"), source);
  /** A new machine from the ready desktop, which is built first if there is none or a newer one. */
  const desktop = () => long("Preparing the Linux desktop", async () => {
    if (desktopState(place) !== "ready") await buildDesktop(place, (now) => { const next = `${now.step}. This takes some minutes, you can keep using your Mac`, other = next !== working; far = now; working = next; if (other) o.changed(); else o.progress?.(now); }).catch((e) => { log = desktopLog(place); throw e; });
    far = null; working = "Preparing the Linux desktop"; o.changed();
    await add(NAME, { ready: desktopImage(place) });
  });

  /** "Everything allowed", and everything that lets such a machine reach more, needs the warning and Touch ID. */
  const change = (id: string, x: Change) => settle(Object.keys(x).map((k) => `machine ${id} ${k} ${k === "folder" ? x.folder?.path : k === "share" ? x.share : ""}`), () => {
    const old = store.get(id), folders = store.folders(id, x), next = { ...old, ...x, folders }, asks: [string, () => Promise<unknown>][] = [];
    // Programs were let in when the machine saw less of the Mac. The person says whether this is for them, too.
    const more = old.others && next.others && opens(old.folders, folders) ? `others ${JSON.stringify([old.name, folders])}` : "";
    if (more) asks.push([more, async () => {
      const r = await ask({ type: "question", message: `May other programs still hand over jobs for “${old.name}”?`, detail: `Then this counts for their jobs, too: ${onMachine(folders)}`, buttons: ["Only My Own Jobs", "Other Programs, Too", "Cancel"], defaultId: 0, cancelId: 2 });
      return r.response === 2 ? null : r.response === 1 ? "yes" : "no";
    }]);
    if (next.mode === "all" && (old.mode !== "all" || wider(old, next))) asks.push([JSON.stringify([old.name, next.network, next.targets, next.folders, next.after]), () => allowAll(place, o.window(), `on “${old.name}”`, reach(next))]);
    return { asks, save: (got) => { store.update(id, { ...x, ...(more && got.get(more) === "no" ? { others: false } : {}) }); } };
  });
  async function setUp(id: string, net: string) {
    if (!Object.hasOwn(REACHES, net)) throw new Error("There is no such choice for the network.");
    const m = store.get(id), start = await o.driver();
    const r = await ask({ type: "question", message: `Set up “${m.name}”?`, buttons: ["Set Up", "Cancel"], defaultId: 0, cancelId: 1,
      detail: `It opens in a window of its own and takes your mouse and keyboard. ${m.installing ? "It starts from the installation disk: install the system there." : "What you change there is the new state for every job."} ${REACHES[net]} Shut the system down when you are done.` });
    if (r.response !== 0) return;
    const now = await store.setUp(id, net as Mode, start);
    open.set(id, now); o.changed();
    void now.done.finally(() => { if (open.get(id) === now) open.delete(id); o.changed(); }).then(async ({ clean, why, point, told }) => { if (closing) return; if (told.length) { problem = `${told.join(". ")}.`; log = ""; o.changed(); } await after(id, clean, why, point); }).catch((e) => { problem = (e as Error).message; log = ""; o.changed(); });
  }
  /** What is left to say or ask after "Set up". `point`: how it was before, null if nothing was touched. */
  async function after(id: string, clean: boolean, why: string, point: number | null) {
    const m = store.get(id);
    if (!clean && point === null) await ask({ type: "warning", message: `Nothing was changed on “${m.name}”`, detail: `It did not run: ${why}.` });
    else if (!clean) {
      const loss = loses(store.lost(id, point!));
      const r = await ask({ type: "warning", message: `“${m.name}” was not shut down cleanly`, detail: `${why}. You can go back to how it was on ${day(point!)}, before you set it up. ${loss}`, buttons: ["Go Back", "Keep as It Is"], defaultId: 1, cancelId: 1 });
      if (r.response === 0) await goBack(id, point!, loss);
    } else if (m.installing) {
      const r = await ask({ type: "question", message: `Is the system on “${m.name}” installed?`, detail: "Then the installation disk is taken out.", buttons: ["Take It Out", "Not Yet"], defaultId: 0, cancelId: 1 });
      if (r.response === 0) store.eject(id);
    }
  }
  /** Goes back once the person has been told what is lost: `told`, or asked now, and again if it changed while the question was open. */
  async function goBack(id: string, point: number, told = "") {
    for (;;) {
      const m = store.get(id), loss = loses(store.lost(id, point));
      if (loss === told) break;
      const r = await ask({ type: "warning", message: `Go back to ${day(point)}?`, detail: `“${m.name}”: ${loss}`, buttons: ["Go Back", "Cancel"], defaultId: 1, cancelId: 1 });
      if (r.response !== 0) return;
      told = loss;
    }
    await long("Going back", () => store.restore(id, point));
  }

  return {
    store, view, desktop,
    /** What takes space. The window gets no paths, only whether something can be shown. */
    space: () => used().map(({ path, ...row }) => ({ ...row, show: !!path })),
    /** Shows one of these rows in the Finder. */
    showSpace: (id: unknown) => { const path = used().find((r) => r.id === id)?.path; if (path) shell.showItemInFolder(path); },
    setUp: async (id: unknown, net: unknown = "off") => { await setUp(String(id), String(net)); },
    /** Brings the window of a machine that is being set up to the front. */
    show: async (id: unknown) => { await open.get(String(id))?.machine.show(true); },
    add: async (kind: unknown) => {
      if (kind === "ready") return desktop();
      const iso = kind === "iso";
      const file = await choose(iso ? { title: "Choose an installation ISO for ARM64", properties: ["openFile"], filters: [{ name: "Installation ISO", extensions: ["iso"] }] } : { title: "Choose a raw or qcow2 disk image", properties: ["openFile"] });
      if (file) await long("Copying", () => add(basename(file, extname(file)), iso ? { iso: file } : { image: file }));
    },
    update: async (id: unknown, changes: any) => {
      // A folder to share is only ever chosen in the dialog of the Mac. The window can remove it or change what may be done with it.
      const { share: _, folders: __, ...x } = changes ?? {};
      await change(String(id), x);
    },
    share: async (id: unknown) => {
      const path = await choose({ buttonLabel: "Share", message: "Choose a folder for this machine. It can only add new files there until you choose otherwise.", properties: ["openDirectory", "createDirectory"] });
      if (path) await change(String(id), { share: path });
    },
    restore: (id: unknown, at: unknown) => goBack(String(id), Number(at)),
    eject: async (id: unknown) => {
      const m = store.get(String(id));
      const r = await ask({ type: "warning", message: `Take the installation disk out of “${m.name}”?`, detail: "Do this only once the system is installed. Jobs then start from the machine’s own disk.", buttons: ["Take It Out", "Cancel"], defaultId: 1, cancelId: 1 });
      if (r.response === 0) store.eject(m.id);
    },
    attach: async (id: unknown) => {
      const m = store.get(String(id)), file = await choose({ title: "Choose an installation ISO for ARM64", properties: ["openFile"], filters: [{ name: "Installation ISO", extensions: ["iso"] }] });
      if (file) await long("Copying", () => store.attach(m.id, file));
    },
    /** Shows the folder of a machine that cannot be read, what lies unused in a machine's folder, or new files that did not get to a folder of the person. */
    reveal: async (id: unknown) => {
      const left = store.left().find((s) => s.id === id)?.path, path = store.damaged().find((p) => basename(p) === id) ?? store.spare().find((s) => s.id === id)?.path ?? left;
      // Not everything in there has been looked at. Before the person can open it, it all counts as downloaded.
      if (left) await quarantineAll(left).catch(() => { throw new Error("These files could not be marked as downloaded, so HangarDive does not show them. Choose the folder again, or try again later."); });
      if (path) shell.showItemInFolder(path);
    },
    log: () => openLog(log),
    remove: async (id: unknown) => {
      const m = store.get(String(id));
      const r = await ask({ type: "question", message: `Move “${m.name}” to the Trash?`, detail: "Its disk and restore points go with it. The space is free once you empty the Trash.", buttons: ["Move to Trash", "Cancel"], defaultId: 1, cancelId: 1 });
      if (r.response === 0) await store.remove(m.id);
    },
    /** What Quit has to wait for: open windows, and whatever is being copied, saved or prepared. */
    pending: () => open.size + store.pending(),
    /** Before the app quits: what is being copied or built stops and cleans up, and the open machines shut down properly. */
    close: async () => {
      closing = true;
      await store.cancel();
      await Promise.all([...open.values()].map(({ machine, done }) => {
        const t = setTimeout(() => machine.end(), 30000);
        machine.shutdown().catch(() => machine.end());
        return done.finally(() => clearTimeout(t));
      }));
    },
  };
}
export type MachineDesk = ReturnType<typeof machineDesk>;
