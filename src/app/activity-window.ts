// The window "Activity". It gets the lines it shows and nothing else, only while it is open. The one way out is a file the person saves.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { app, BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent } from "electron";
import { asText, look, readQuery, time, type ActivityFile } from "./activity.ts";
import { masked, type Listed } from "./history.ts";
import { tr, tx } from "../text/index.ts";

const page = join(import.meta.dirname, "activity.html");
let win: BrowserWindow | null = null, first = "", telling: ReturnType<typeof setTimeout> | null = null;

/** `jobs`: all that are kept, the newest first. */
export function startActivity(jobs: () => Listed[], others: () => ActivityFile) {
  const handle = (name: string, f: (x: unknown) => unknown) => ipcMain.handle(`activity:${name}`, (e: IpcMainInvokeEvent, x: unknown) => { if (!win || e.sender !== win.webContents || e.senderFrame?.url !== pathToFileURL(page).href) throw new Error("not allowed"); return f(x); });
  handle("first", () => first);
  handle("get", (x) => { const all = jobs(); return { ...look(all, others().view(), readQuery(x)), jobs: all.map((j) => ({ id: j.id, title: masked(j.title).slice(0, 80), archived: !!j.archived })) }; });
  handle("save", async (id) => {
    const find = () => jobs().find((j) => j.id === id), at = find()?.times?.started, from = win; if (!from || !find()) return tr("activity.notKept");
    const r = await dialog.showSaveDialog(from, { message: tx("activity.notEncrypted"), defaultPath: join(app.getPath("downloads"), `${tx("activity.fileName", { at: at ? ` ${time(at).slice(0, 16).replace(":", "-")}` : "" })}.txt`), filters: [{ name: tx("activity.plainText"), extensions: ["txt"] }] });
    if (r.canceled || !r.filePath) return "";
    const j = find(); if (!j) return tr("activity.notKeptNothing");      // deleted while the dialog was open
    try { writeFileSync(r.filePath, asText(j), { mode: 0o600 }); return tr("activity.saved"); } catch { return tr("activity.notWritten"); }
  });
}
/** Something changed. At most once a second, and nothing at all while the window is closed. `now`: a job was deleted, so its lines go at once, also while the person reads them. */
export function tellActivity(now = false) {
  if (now && win && !win.webContents.isDestroyed()) win.webContents.send("activity:changed", true);
  if (!win || telling) return;
  telling = setTimeout(() => { telling = null; if (win && !win.webContents.isDestroyed()) win.webContents.send("activity:changed"); }, 1000);
}
/** `job`: show only this one, "" for everything. */
export function openActivity(job = "") {
  first = job;
  if (win) { win.webContents.send("activity:job", job); win.show(); win.focus(); return; }
  win = new BrowserWindow({ width: 860, height: 640, minWidth: 560, minHeight: 360, fullscreenable: false, show: false, title: tx("activity.title"), webPreferences: { preload: join(import.meta.dirname, "activity-preload.cjs"), sandbox: true, contextIsolation: true, nodeIntegration: false } });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" })); win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.on("closed", () => { win = null; }); win.once("ready-to-show", () => win?.show());
  void win.loadFile(page);
}
