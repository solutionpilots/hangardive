// Temporary probe: what ends the app when its settings are closed and opened again. Removed before the pull request is ready.
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { _electron } from "playwright-core";
import { fakeVm } from "./fake-vm.ts";

const mode = process.argv[2]!, rounds = 200, vm = fakeVm(), data = mkdtempSync(join(tmpdir(), "hangardive-"));
const reports = () => [join(homedir(), "Library/Logs/DiagnosticReports"), "/Library/Logs/DiagnosticReports"].flatMap((d) => { try { return readdirSync(d).filter((f) => /\.(ips|crash)$/.test(f)).map((f) => join(d, f)); } catch { return []; } });
const before = new Set(reports()), sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const app = await _electron.launch({ args: [".", "--background", "--use-mock-keychain", `--user-data-dir=${data}`], env: { ...process.env, ...vm.env, HANGARDIVE_TEST_PAGE: "1" } as Record<string, string> });
let err = "", ended: unknown = null;
let midEvent = 0, sample = "";
app.process().stderr!.on("data", (d) => { err = (err + d).slice(-4000); for (const m of String(d).match(/MID-EVENT .*/g) ?? []) { midEvent++; sample = m; } });
app.process().once("exit", (code, signal) => { ended = { code, signal }; });
await app.firstWindow(); app.context().setDefaultTimeout(5000);

const choose = ({ Menu }: any) => {
  const at = new Error().stack!; if (/\.emit \(/.test(at)) (process as any)._rawDebug("MID-EVENT " + at.split("\n").slice(1, 9).map((l) => l.trim()).join(" | "));
  Menu.getApplicationMenu()!.items[0].submenu!.items.find((i: any) => i.label === "Settings…")!.click();
};
// From a turn of the event loop, as a click of a person, and only once the window before is gone.
const chooseInTurn = ({ Menu, BrowserWindow }: any) => new Promise<void>((ok, fail) => {
  const go = () => {
    if (BrowserWindow.getAllWindows().some((w: any) => w.getTitle() === "Settings")) return void setTimeout(go, 20);
    try { Menu.getApplicationMenu()!.items[0].submenu!.items.find((i: any) => i.label === "Settings…")!.click(); ok(); } catch (e) { fail(e); }
  };
  setTimeout(go, 0);
});
// A person closes with the red button, and chooses the menu item while the window closes, over and over.
const storm = ({ Menu, BrowserWindow }: any) => new Promise<string[]>((ok) => {
  const said: string[] = []; let n = 0;
  setTimeout(() => { BrowserWindow.getAllWindows().find((w: any) => w.getTitle() === "Settings")?.close(); setImmediate(go); }, 0);
  const go = () => {
    try { Menu.getApplicationMenu()!.items[0].submenu!.items.find((i: any) => i.label === "Settings…")!.click(); } catch (e: any) { said.push(e.message); }
    if (++n < 30) setImmediate(go); else ok(said);
  };
});

let failed = 0, round = 0; const said = new Map<string, number>(), note = (s: string) => said.set(s, (said.get(s) ?? 0) + 1);
try {
  for (; round < rounds && !ended; round++) {
    const opened = app.waitForEvent("window", { timeout: 5000 }).catch(() => null);
    await app.evaluate(mode === "interrupt" ? choose : chooseInTurn).catch((e) => { if (ended || !/destroyed/.test(e.message)) throw e; note("evaluate: Object has been destroyed"); });
    const s = await opened;
    if (!s) { failed++; note("no window opened"); continue; }
    await s.waitForSelector("form");
    if (mode === "person") { for (const m of await app.evaluate(storm)) note(m.split("\n")[0]!); await sleep(300); for (const w of app.windows()) if (w.url().endsWith("/settings.html")) await w.close(); }
    else await s.close();
  }
} catch (e: any) { note("stopped: " + e.message.split("\n")[0]); }
await sleep(1000);
console.log(`${mode}: ${round} of ${rounds} rounds, ${failed} without a window, app ${ended ? "ENDED " + JSON.stringify(ended) : "still runs"}`);
for (const [s, n] of said) console.log(`${mode}: ${n}x ${s.slice(0, 300)}`);
if (mode === "interrupt") console.log(`${mode}: ${midEvent} clicks ran in the middle of an event of the app. Last: ${sample.slice(0, 900)}`);
if (ended) {
  console.log(err.split("\n").filter((l) => !/Debugger|DevTools|inspector/.test(l)).slice(-20).join("\n"));
  let fresh: string[] = [];
  for (let n = 0; n < 60 && !fresh.length; n++) { await sleep(2000); fresh = reports().filter((f) => !before.has(f)); }
  console.log(`${mode}: ${fresh.length} new crash reports`);
  await sleep(3000);
  for (const f of fresh.slice(0, 1)) {
    const text = readFileSync(f, "utf8");
    try {
      const r = JSON.parse(text.slice(text.indexOf("\n") + 1)), t = r.threads[r.faultingThread ?? 0];
      console.log(f.split("/").pop(), JSON.stringify(r.exception));
      for (const x of t.frames.filter((x: any) => /inspector|Interrupt|Window|WebContents|NativeWindow|electron::/.test(x.symbol ?? "")).slice(0, 30)) console.log(`  ${x.symbol}`);
    } catch (e: any) { console.log("report not readable:", e.message.slice(0, 200)); }
  }
}
await app.close().catch(() => {});
process.exit(0);
