// The window of the panel: above other programs and their full screen, without taking the keyboard from what the person is doing.
import { BrowserWindow, ipcMain, screen, type IpcMainInvokeEvent } from "electron";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Screen } from "../core/guest.ts";
import type { Ask } from "../core/job.ts";
import type { Request } from "./attention.ts";
import { tx } from "../text/index.ts";

export type Shown = Request & { title?: string; text?: string; ask?: Ask; job?: string; client?: string; machine?: string; real?: true; space?: string; picture?: Screen | null };
export type Click = "yes" | "no" | "open" | "close";
const page = join(import.meta.dirname, "panel.html"), WIDTH = 372, EDGE = 14;
/** In the app's own tests it is there, but nobody sees it and it catches no clicks. */
const unseen = !!process.env.HANGARDIVE_TEST_PAGE && process.env.HANGARDIVE_TEST_PANEL !== "show";

export class Panel {
  private lost: (id: string) => void;
  private win: BrowserWindow | null = null; private now: Shown | null = null; private up = false; private height = 200; private loaded = false;
  private bin: string;
  constructor(bin: string, on: { drawn: (id: string) => void; click: (id: string, what: Click) => Promise<boolean>; lost: (id: string) => void }) {
    this.lost = on.lost; this.bin = bin;
    const handle = (name: string, f: (...a: unknown[]) => unknown) => ipcMain.handle(`panel:${name}`, (e: IpcMainInvokeEvent, ...a) => {
      if (!this.win || e.sender !== this.win.webContents || e.senderFrame?.url !== pathToFileURL(page).href) throw new Error("not allowed");
      return f(...a);
    });
    handle("get", () => { this.loaded = true; return this.now; });
    handle("drawn", (id, height) => {
      if (!this.win || this.now?.id !== id) return; this.height = Math.min(900, Math.max(80, Number(height) || 0)); this.place(!this.up);
      if (!this.up) { this.up = true; this.win.showInactive(); }
      on.drawn(String(id));
    });
    handle("answer", (id, what) => (["yes", "no", "open", "close"].includes(String(what)) ? on.click(String(id), what as Click) : false));
    for (const e of ["display-added", "display-removed", "display-metrics-changed"] as const) screen.on(e as "display-added", () => { if (this.up) this.place(true); });
  }
  show(r: Shown) {
    this.now = r; if (!this.win) this.make(); else if (this.loaded) this.send("ask", r);
  }
  picture(s: Screen) { if (this.now?.ask && this.up) this.send("picture", s); }
  /** Whether the person is about to click here. Should that bring the app to the front after all, the panel has to stay. */
  under() { if (unseen || !this.up || !this.win) return false; const p = screen.getCursorScreenPoint(), b = this.win.getBounds(); return p.x >= b.x && p.y >= b.y && p.x < b.x + b.width && p.y < b.y + b.height; }
  hide() { this.now = null; this.up = false; if (this.win) { this.win.hide(); this.send("ask", null); } }
  private send(what: string, data: unknown) { if (this.win && !this.win.webContents.isDestroyed()) this.win.webContents.send(`panel:${what}`, data); }
  /** At the top right of the display the person is using. `anew`: where it was moved to does not matter. */
  private place(anew: boolean) {
    const at = anew ? screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea : screen.getDisplayMatching(this.win!.getBounds()).workArea, old = this.win!.getBounds(), height = Math.min(this.height, at.height - 2 * EDGE);
    this.win!.setBounds({ width: WIDTH, height, x: anew ? at.x + at.width - WIDTH - EDGE : old.x, y: Math.min(anew ? at.y + EDGE : old.y, at.y + at.height - height - EDGE) });
  }
  private make() {
    this.loaded = false;
    const w = this.win = new BrowserWindow({
      width: WIDTH, height: this.height, show: false, frame: false, resizable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, focusable: false, acceptFirstMouse: true, title: tx("panel.needsYou"),
      ...(process.platform === "darwin" ? { type: "panel", vibrancy: "popover", visualEffectState: "active" } as const : {}),
      webPreferences: { preload: join(import.meta.dirname, "panel-preload.cjs"), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
    });
    w.setAlwaysOnTop(true, "floating"); w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    // Without this a click here would bring the whole app to the front, see Sources/panel.
    if (process.platform === "darwin") try { createRequire(import.meta.url)(join(this.bin, "hangardive-panel.node"))(w.getNativeWindowHandle()); } catch (e) { console.error("the panel comes with the app:", (e as Error).message); }
    if (unseen) { w.setOpacity(0); w.setIgnoreMouseEvents(true); }
    w.webContents.setWindowOpenHandler(() => ({ action: "deny" })); w.webContents.on("will-navigate", (e) => e.preventDefault());
    // Whatever ends it, the question stays open: a notification leads to it, and the next one gets a new window.
    w.webContents.on("render-process-gone", () => w.destroy()); w.on("closed", () => { if (this.win === w) { const { now } = this; this.win = null; this.up = false; if (now) this.lost(now.id); } });
    void w.loadFile(page);
  }
}
