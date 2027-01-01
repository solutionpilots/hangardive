// The VM image: is it there, does it fit this version of the app, and building it once.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statfsSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { alive, inUse } from "./owner.ts";
import { scriptEnv, type Place } from "./place.ts";

const FILES = ["user-data", "report.py", "executor.py", "net.py", "fixture.html", "start.html"];
/** The same sum as in scripts/make-image.sh. */
const wanted = (p: Place) => { const h = createHash("sha256"); for (const f of FILES) h.update(readFileSync(join(p.root, "guest", f))); return h.digest("hex"); };
export function imageState(p: Place): "ready" | "missing" | "old" {
  if (!existsSync(join(p.work, "base.raw")) || !existsSync(join(p.work, "base.raw.efi"))) return "missing";
  try { return readFileSync(join(p.work, "version"), "utf8").trim() === wanted(p) ? "ready" : "old"; } catch { return "old"; }
}
/** The change from the old image to a new one was cut short: this does the rest. Before anything asks for the state. */
export function finishImage(p: Place) {
  if (!existsSync(join(p.work, "next"))) return;
  try { execFileSync("/bin/sh", ["scripts/swap-image.sh"], { cwd: p.root, env: scriptEnv(p), stdio: "ignore" }); } catch { /* tried again at the next start, and before the next build */ }
}
const DAY = 24 * 3600000, at = (file: string) => { try { return statSync(file).mtimeMs; } catch { return 0; } };
/** When the browser inside was loaded, 0 if there is no image. One from an older version has no date, but its file is as old. */
export function imageBuilt(p: Place): number {
  try { const t = Number(readFileSync(join(p.work, "built"), "utf8")) * 1000; if (t > 0 && t <= 8.64e15) return t; } catch { /* no date */ }
  return at(join(p.work, "version"));
}
/** Nothing in the VM updates itself, so after 30 days it is time for a new image. A date in the future says nothing. A try that failed waits a day, also over a restart of the app. */
export function imageDue(p: Place, now = Date.now()): boolean {
  if (imageState(p) !== "ready") return false;
  const age = now - imageBuilt(p), tried = now - at(join(p.work, "tried"));
  return (age > 30 * DAY || age < -DAY) && !(tried > -DAY && tried < DAY);
}
/** Makes it again beside the old one, which jobs use until the new one is whole. */
export async function renewImage(p: Place): Promise<void> {
  writeFileSync(join(p.work, "tried"), "");
  await buildImage(p, () => {});
}
/** Where a setup is, for the person. `step`: a short sentence. `part`: how much of this step is done, from 0 to 1, or null if nobody can tell. `more`: the same in words. */
export type Progress = { step: string; part: number | null; more: string };
export type Tell = (now: Progress) => void;
/** What the script prints, and the step for the person. */
const IMAGE: Record<string, string> = { "Downloading Debian": "Step 1 of 3: Downloading Debian", "Checking the download": "Step 2 of 3: Checking and unpacking", "Preparing the disk": "Step 2 of 3: Checking and unpacking", "Installing the browser": "Step 3 of 3: Installing the browser",
  "Preparing the disk again": "The first try did not work. Second try, step 2 of 3: Unpacking", "Installing the browser again": "Second try, step 3 of 3: Installing the browser" };
const DESKTOP: Record<string, string> = { "Downloading Debian": "Step 1 of 4: Downloading Debian", "Checking the download": "Step 2 of 4: Checking and unpacking", "Preparing the disk": "Step 2 of 4: Checking and unpacking", "Installing Xfce and applications": "Step 3 of 4: Installing the desktop and its programs", "Saving the desktop": "Step 4 of 4: Saving the desktop",
  "Preparing the disk again": "The first try did not work. Second try, step 2 of 4: Unpacking", "Installing Xfce and applications again": "Second try, step 3 of 4: Installing the desktop and its programs" };
/** The last percentage curl printed. */
export function loaded(out: string): number | null { const all = [...out.matchAll(/(\d{1,3}(?:\.\d)?)%/g)], n = Number(all.at(-1)?.[1]); return all.length && n <= 100 ? n / 100 : null; }
/** How far the package manager in the VM is, from its log. Each package is loaded, unpacked and set up. A first small round only brings the system up to date. */
export function installed(log: string): { part: number; more: string } | null {
  if (/^(HANGARDIVE-PROVISIONED-OK|DESKTOP-READY)/m.test(log)) return { part: 1, more: "Installed, the virtual machine is shutting down" };
  const rounds = [...log.matchAll(/^(\d+) upgraded, (\d+) newly installed/gm)], last = rounds.at(-1); if (!last) return null;
  const all = Number(last[1]) + Number(last[2]), rest = log.slice(last.index), count = (r: RegExp) => Math.min(all, rest.match(r)?.length ?? 0); if (all < 20) return null;
  const got = count(/^Get:\d+ /gm), out = count(/^Unpacking /gm), set = count(/^Setting up /gm);
  return { part: (got + out + set) / (3 * all), more: set ? `${set} of ${all} packages set up` : out ? `${out} of ${all} packages unpacked` : `${got} of ${all} packages loaded` };
}
/** From how fast it went so far. Nothing while that says little. */
export function left(part: number, ms: number): string {
  if (ms < 5000 || part < 0.02 || part >= 1) return "";
  const min = Math.ceil(ms / part * (1 - part) / 60000); return min <= 1 ? "less than a minute left" : `about ${min} minutes left`;
}
/** What is being built right now. The browser's machine and the desktop do not wait for each other. */
const building = new Map<string, ChildProcess>();
/** When the last setup began, for each log of a failure. */
const tried = new Map<string, number>();
/** The log of an earlier try says nothing about this one, also if it cannot be deleted. */
function begin(p: Place, script: string, log: string) {
  if (building.has(script)) return;
  tried.set(log, Date.now()); try { rmSync(join(p.work, log), { force: true }); } catch { /* too old for failedLog */ }
}
const failedLog = (p: Place, name: string) => { const log = join(p.work, name); try { return statSync(log).mtimeMs >= (tried.get(name) ?? 0) ? log : ""; } catch { return ""; } };
/** Downloads Debian and sets it up, some minutes with a normal connection. `tell` hears how far it is. */
export function buildImage(p: Place, tell: Tell): Promise<void> {
  begin(p, "scripts/make-image.sh", "setup-failed.log");
  // Measured: up to 2.7 GB at the first setup, 2.1 GB afterwards. A later one keeps the old image until the new one works.
  return build(p, "scripts/make-image.sh", 8e9, "The VM needs 8 GB of free space while it is set up, and about 3 GB afterwards.", tell, IMAGE, () => join(p.work, "setup/console.log")).finally(() => finishImage(p));
}
/** What the VM wrote during the last setup of the browser, if that failed, else "". */
export const setupLog = (p: Place) => failedLog(p, "setup-failed.log");
/** The same for the Linux desktop. */
export const desktopLog = (p: Place) => failedLog(p, "desktop-failed.log");
/** The ready Linux desktop, which new machines are copied from. */
export const desktopImage = (p: Place) => join(p.work, "desktop.raw");
export const desktopBuilt = (p: Place) => existsSync(desktopImage(p)) && existsSync(`${desktopImage(p)}.efi`);
/** "old": built by another version of the script, or of the reader for controls that it puts in, than this app has. Machines made from it stay as they are. */
export function desktopState(p: Place): "ready" | "missing" | "old" {
  if (!desktopBuilt(p)) return "missing";
  const script = join(p.root, "scripts/make-desktop.sh");
  if (!existsSync(script)) return "ready";
  try { return readFileSync(join(p.work, "desktop.version"), "utf8").trim() === createHash("sha256").update(readFileSync(script)).update(readFileSync(join(p.root, "guest/controls.py"))).digest("hex") ? "ready" : "old"; } catch { return "old"; }
}
/** A build that was killed leaves its folder behind. It goes once its script and its VM are gone. True: some are still there. */
export function sweepBuilds(p: Place): boolean {
  let left = false;
  for (const name of existsSync(p.work) ? readdirSync(p.work) : []) {
    if (!/^tmp-desktop\.\w{6}$/.test(name)) continue;      // only the name the script gives its temporary folder
    const dir = join(p.work, name);
    try {
      if (!statSync(dir).isDirectory()) continue;
      let owner = "";
      try { owner = readFileSync(join(dir, "owner"), "utf8").trim(); } catch { if (Date.now() - statSync(dir).mtimeMs < 60000) { left = true; continue; } }
      if (alive(owner) || inUse(dir)) left = true; else rmSync(dir, { recursive: true, force: true });
    } catch { left ||= existsSync(dir); }
  }
  return left;
}
export function buildDesktop(p: Place, tell: Tell): Promise<void> {
  begin(p, "scripts/make-desktop.sh", "desktop-failed.log");
  const newest = () => readdirSync(p.work).filter((n) => /^tmp-desktop\.\w{6}$/.test(n)).map((n) => join(p.work, n, "console.log")).sort((a, b) => at(b) - at(a))[0] ?? "";
  return build(p, "scripts/make-desktop.sh", 12e9, "The Linux desktop needs 12 GB of free space while it is built.", tell, DESKTOP, newest);
}
function build(p: Place, script: string, room: number, tooFull: string, tell: Tell, steps: Record<string, string>, log: () => string): Promise<void> {
  if (building.has(script)) return Promise.reject(new Error("The VM is already being set up."));
  if (!existsSync(join(p.root, script))) return Promise.reject(new Error("This version cannot build it yet."));
  mkdirSync(p.work, { recursive: true });
  const disk = statfsSync(p.work);
  if (disk.bavail * disk.bsize < room) return Promise.reject(new Error(tooFull));
  let step = Object.keys(steps)[0], since = Date.now(), began = since, shown = "", out = "", tail = "";
  const look = () => {
    let part: number | null = null, more = "";
    if (step.startsWith("Downloading")) { part = loaded(out); if (part !== null) more = [`${Math.floor(part * 100)} %`, left(part, Date.now() - since)].filter(Boolean).join(", "); }
    // Only the log of this build: one from a try before is older.
    else if (step.startsWith("Installing")) try { const file = log(); if (file && at(file) >= began) { const i = installed(readFileSync(file, "utf8")); if (i) ({ part, more } = i); else more = "Starting the virtual machine and looking for updates"; } } catch { /* not there yet */ }
    const now = { step: steps[step], part, more }, text = JSON.stringify(now); if (text !== shown) { shown = text; tell(now); }
  };
  look();
  return new Promise((resolve, reject) => {
    const c = spawn("/bin/sh", [script], { cwd: p.root, env: { ...scriptEnv(p), HD_WORK: p.work }, stdio: ["ignore", "pipe", "pipe"], detached: true }); building.set(script, c);
    const timer = setInterval(look, 500);
    const read = (d: Buffer) => {
      const text = tail + d, lines = text.split(/[\r\n]+/); tail = lines.at(-1)!.slice(-300); out = (out + d).slice(-2000);
      const next = lines.slice(0, -1).filter((l) => Object.hasOwn(steps, l)).at(-1); if (next && next !== step) { step = next; since = Date.now(); out = ""; look(); }
    };
    c.stdout!.on("data", read); c.stderr!.on("data", read);
    c.on("error", (e) => { clearInterval(timer); building.delete(script); reject(e); });
    c.on("close", (code) => {
      clearInterval(timer);
      building.delete(script);
      if (code === 0) resolve();
      else if (code === null || code === 130) reject(new Error("The setup was stopped."));
      else reject(new Error(`The setup failed: ${out.split(/[\r\n]+/).map((l) => l.trim()).filter((l) => l && !/^[#=O\- ]*(\d{1,3}\.\d%)?$/.test(l)).at(-1)?.slice(0, 200) || "no reason given"}`));
    });
  });
}
export const isBuilding = () => building.size > 0;
/** Ends the scripts and the VMs they started. Done once they are gone, so that the next start does not meet them. */
export async function stopBuilding(): Promise<void> {
  await Promise.all([...building.values()].map((c) => new Promise<void>((gone) => {
    const kill = (s: NodeJS.Signals) => { try { process.kill(-c.pid!, s); } catch { /* just ended */ } };
    if (!c.pid || c.exitCode !== null || c.signalCode) return gone();
    const hard = setTimeout(() => kill("SIGKILL"), 8000); c.once("close", () => { clearTimeout(hard); gone(); }); kill("SIGTERM");
  })));
}
