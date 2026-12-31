// The window "Activity". It gets the lines it shows and nothing else, only while it is open. The one way out is a file the person saves.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { app, BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent } from "electron";
import { asText, look, readQuery, time, type ActivityFile } from "./activity.ts";
import { masked, type Listed } from "./history.ts";

const page = join(import.meta.dirname, "activity.html");
let win: BrowserWindow | null = null, first = "", telling: ReturnType<typeof setTimeout> | null = null;

/** `jobs`: all that are kept, the newest first. */
export function startActivity(jobs: () => Listed[], others: () => ActivityFile) {
  const handle = (name: string, f: (x: unknown) => unknown) => ipcMain.handle(`activity:${name}`, (e: IpcMainInvokeEvent, x: unknown) => { if (!win || e.sender !== win.webContents || e.senderFrame?.url !== pathToFileURL(page).href) throw new Error("not allowed"); return f(x); });
  handle("first", () => first);
  handle("get", (x) => { const all = jobs(); return { ...look(all, others().view(), readQuery(x)), jobs: all.map((j) => ({ id: j.id, title: masked(j.title).slice(0, 80), archived: !!j.archived })) }; });
  handle("save", async (id) => {
    const find = () => jobs().find((j) => j.id === id), at = find()?.times?.started, from = win; if (!from || !find()) return "This job is no longer kept.";
    const r = await dialog.showSaveDialog(from, { message: "The file is plain text and not encrypted. It can hold private things from the job.", defaultPath: join(app.getPath("downloads"), `HangarDive activity${at ? ` ${time(at).slice(0, 16).replace(":", "-")}` : ""}.txt`), filters: [{ name: "Text", extensions: ["txt"] }] });
    if (r.canceled || !r.filePath) return "";
    const j = find(); if (!j) return "This job is no longer kept. Nothing was saved.";      // deleted while the dialog was open
    try { writeFileSync(r.filePath, asText(j), { mode: 0o600 }); return "Saved."; } catch { return "The file could not be written."; }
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
  win = new BrowserWindow({ width: 860, height: 640, minWidth: 560, minHeight: 360, fullscreenable: false, show: false, title: "Activity", webPreferences: { preload: join(import.meta.dirname, "activity-preload.cjs"), sandbox: true, contextIsolation: true, nodeIntegration: false } });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" })); win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.on("closed", () => { win = null; }); win.once("ready-to-show", () => win?.show());
  void win.loadFile(page);
}
