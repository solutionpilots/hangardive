// "Report a Problem": a small window with exactly what would go out. The person opens the form on GitHub or saves a file; the app itself sends nothing.
import { execFileSync } from "node:child_process";
import { closeSync, openSync, readdirSync, readSync, statfsSync, statSync, writeFileSync } from "node:fs";
import { hostname, userInfo } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { app, BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from "electron";
import { desktopState, imageState } from "../platform/image-mac.ts";
import type { Place } from "../platform/place.ts";
import { makeReport, type Report } from "../core/report.ts";
import { tx } from "../text/index.ts";

const page = join(import.meta.dirname, "report.html"), WEEK = 7 * 24 * 3600000;
let win: BrowserWindow | null = null, now: Report | null = null, gather: () => Promise<Report>, shown = "";

const MOST = 1_000_000;
/** The end of a file, from the start of a line on, so that nothing is cut in two. */
function end(file: string): string {
  const size = statSync(file).size, from = Math.max(0, size - MOST), b = Buffer.alloc(size - from), f = openSync(file, "r");
  try { const text = b.toString("utf8", 0, readSync(f, b, 0, b.length, from)); return from ? text.slice(text.indexOf("\n") + 1) : text; } finally { closeSync(f); }
}
/** The newest log of something that went wrong, of the last seven days. None of them has the content of a page. */
function lastLog(work: string): { log: string; logName: string } {
  try {
    const all = readdirSync(work).filter((n) => /^((setup|desktop)-failed|frozen-\d+)\.log$/.test(n)).map((n) => ({ n, at: statSync(join(work, n)).mtimeMs })).filter((f) => Date.now() - f.at < WEEK).sort((a, b) => b.at - a.at);
    if (all[0]) return { log: end(join(work, all[0].n)), logName: all[0].n };
  } catch { /* no log */ }
  return { log: "", logName: "" };
}
const tried = <T>(f: () => T, or: T) => { try { return f(); } catch { return or; } };

/** `last`: the message to use when the person did not come from one. `machines`: names the person gave. */
export function startReport(place: Place, last: () => Promise<string> | string, machines: () => Promise<string[]>) {
  gather = async () => {
    const disk = tried(() => statfsSync(app.getPath("userData")), null), user = tried(() => userInfo().username, ""), host = hostname();
    return makeReport({ app: app.getVersion(), system: process.getSystemVersion(), model: tried(() => execFileSync("/usr/sbin/sysctl", ["-n", "hw.model"], { encoding: "utf8" }).trim(), "Mac"),
      space: disk ? `${Math.round(disk.bavail * disk.bsize / 1e9)} GB` : "unknown", vm: imageState(place), desktop: desktopState(place), problem: shown || await last(), ...lastLog(place.work) }, [user, host, host.split(".")[0]], await machines());
  };
  const handle = (name: string, f: () => unknown) => ipcMain.handle(`report:${name}`, (e: IpcMainInvokeEvent) => { if (!win || e.sender !== win.webContents || e.senderFrame?.url !== pathToFileURL(page).href) throw new Error("not allowed"); return f(); });
  handle("get", async () => { now = await gather(); return { short: now.short, more: now.whole.trim() !== now.short.trim() }; });
  // Only what was shown goes out.
  handle("open", async () => { if (now) await shell.openExternal(now.url); });
  handle("save", async () => {
    if (!win || !now) return false;
    const { whole } = now, from = win, r = await dialog.showSaveDialog(win, { defaultPath: join(app.getPath("downloads"), "HangarDive report.txt"), filters: [{ name: "Text", extensions: ["txt"] }] });
    if (r.canceled || !r.filePath || win !== from) return false;
    writeFileSync(r.filePath, whole); shell.showItemInFolder(r.filePath); return true;
  });
}
/** `problem`: the message beside the button that was pressed. */
export function openReport(problem = "") {
  if (win) { win.show(); win.focus(); if (problem && problem !== shown) { shown = problem; now = null; win.webContents.reload(); } return; }
  shown = problem;
  win = new BrowserWindow({ width: 620, height: 560, minWidth: 460, minHeight: 400, minimizable: false, fullscreenable: false, show: false, title: tx("report.reportAProblem"), webPreferences: { preload: join(import.meta.dirname, "report-preload.cjs"), sandbox: true, contextIsolation: true, nodeIntegration: false } });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" })); win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.on("closed", () => { win = null; now = null; }); win.once("ready-to-show", () => win?.show());
  void win.loadFile(page);
}
