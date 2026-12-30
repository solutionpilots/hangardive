// "Report a Problem": a small window with exactly what would go out. The person opens the form on GitHub or saves a file; the app itself sends nothing.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statfsSync, statSync, writeFileSync } from "node:fs";
import { hostname, userInfo } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { app, BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from "electron";
import { desktopState, imageState } from "../platform/image-mac.ts";
import type { Place } from "../platform/place.ts";
import { makeReport, type Report } from "../core/report.ts";

const page = join(import.meta.dirname, "report.html"), WEEK = 7 * 24 * 3600000;
let win: BrowserWindow | null = null, now: Report | null = null, gather: () => Promise<Report>;

/** The newest log of something that went wrong, of the last seven days. None of them has the content of a page. */
function lastLog(work: string): { log: string; logName: string } {
  try {
    const all = readdirSync(work).filter((n) => /^((setup|desktop)-failed|frozen-\d+)\.log$/.test(n)).map((n) => ({ n, at: statSync(join(work, n)).mtimeMs })).filter((f) => Date.now() - f.at < WEEK).sort((a, b) => b.at - a.at);
    if (all[0]) return { log: readFileSync(join(work, all[0].n), "utf8").slice(-1_000_000), logName: all[0].n };
  } catch { /* no log */ }
  return { log: "", logName: "" };
}
const tried = <T>(f: () => T, or: T) => { try { return f(); } catch { return or; } };

/** `problem`: the message about a setup that is on show right now, or "". */
export function startReport(place: Place, problem: () => Promise<string> | string) {
  gather = async () => {
    const disk = tried(() => statfsSync(app.getPath("userData")), null), user = tried(() => userInfo().username, ""), host = hostname();
    return makeReport({ app: app.getVersion(), system: process.getSystemVersion(), model: tried(() => execFileSync("/usr/sbin/sysctl", ["-n", "hw.model"], { encoding: "utf8" }).trim(), "Mac"),
      space: disk ? `${Math.round(disk.bavail * disk.bsize / 1e9)} GB` : "unknown", vm: imageState(place), desktop: desktopState(place), problem: await problem(), ...lastLog(place.work) }, [user, host, host.split(".")[0]]);
  };
  const handle = (name: string, f: () => unknown) => ipcMain.handle(`report:${name}`, (e: IpcMainInvokeEvent) => { if (!win || e.sender !== win.webContents || e.senderFrame?.url !== pathToFileURL(page).href) throw new Error("not allowed"); return f(); });
  handle("get", async () => { now = await gather(); return { short: now.short, more: now.whole.trim() !== now.short.trim() }; });
  // Only what was shown goes out.
  handle("open", async () => { if (now) await shell.openExternal(now.url); });
  handle("save", async () => {
    if (!win || !now) return false;
    const { whole } = now, r = await dialog.showSaveDialog(win, { defaultPath: join(app.getPath("downloads"), "HangarDive report.txt"), filters: [{ name: "Text", extensions: ["txt"] }] });
    if (r.canceled || !r.filePath) return false;
    writeFileSync(r.filePath, whole); shell.showItemInFolder(r.filePath); return true;
  });
}
export function openReport() {
  if (win) { win.show(); win.focus(); win.webContents.reload(); return; }
  win = new BrowserWindow({ width: 620, height: 560, minWidth: 460, minHeight: 400, minimizable: false, fullscreenable: false, show: false, title: "Report a Problem", webPreferences: { preload: join(import.meta.dirname, "report-preload.cjs"), sandbox: true, contextIsolation: true, nodeIntegration: false } });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" })); win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.on("closed", () => { win = null; now = null; }); win.once("ready-to-show", () => win?.show());
  void win.loadFile(page);
}
