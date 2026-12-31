// Is the connected computer this Mac after all, for example through a tunnel? A code comes up on every display of this Mac, and the picture of the other computer is searched for it.
// It is done before a model gets a picture. A code that is found proves that it is this Mac. One that is not found proves nothing: the display may be locked or covered.
import { randomInt } from "node:crypto";
import { BrowserWindow, screen } from "electron";
import type { Reader, Seen } from "../core/screen.ts";
import type { Guard } from "../platform/remote-mac.ts";

export const SELF = "This is the screen of the Mac that HangarDive runs on. It cannot control itself.";
/** Without the digits that text recognition mixes up with letters. */
export const newCode = () => Array.from({ length: 8 }, () => "234679"[randomInt(6)]).join("");
export const holds = (s: Seen, code: string) => s.words.map((w) => w[0]).join("").replace(/\D/g, "").includes(code);
const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function put(code: string): { up: Promise<unknown>; close: () => void } {
  const page = `data:text/html,${encodeURIComponent(`<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><body style="margin:0;background:#fff;color:#000;font:15px -apple-system;text-align:center;user-select:none"><p style="margin:14px 0 0">HangarDive checks that it does not connect to this Mac</p><b style="font:600 60px Menlo,monospace;letter-spacing:4px">${code}</b>`)}`;
  const all = screen.getAllDisplays().map(({ workArea: a }) => {
    const w = new BrowserWindow({ width: 460, height: 130, x: a.x + a.width - 480, y: a.y + 20, frame: false, focusable: false, resizable: false, skipTaskbar: true, show: false, alwaysOnTop: true, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false } });
    w.setAlwaysOnTop(true, "screen-saver"); w.setIgnoreMouseEvents(true); w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    return { w, up: w.loadURL(page).then(() => { if (!w.isDestroyed()) w.showInactive(); }) };
  });
  return { up: Promise.all(all.map((x) => x.up)), close: () => { for (const { w } of all) if (!w.isDestroyed()) w.destroy(); } };
}
/** `wait`: how long the other computer has to send the new picture. */
export function ownMac(reader: () => Reader, wait = 400): Guard {
  const code = newCode(), shown = put(code), eyes = reader(), ready = shown.up.then(() => pause(wait)); ready.catch(() => {});
  return {
    check: async (frame) => { await ready; const p = await frame(); return holds(await eyes.words(p.jpeg), code) ? SELF : ""; },
    end: () => { shown.close(); eyes.end(); },
  };
}
