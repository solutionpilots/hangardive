// The VM image: is it there, does it fit this version of the app, and building it once.
import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statfsSync, statSync } from "node:fs";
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
/** What is being built right now. The browser's machine and the desktop do not wait for each other. */
const building = new Map<string, ChildProcess>();
/** Downloads Debian and sets it up, some minutes with a normal connection. `tell` gets a short sentence for the person. */
export function buildImage(p: Place, tell: (step: string) => void): Promise<void> {
  // Measured: up to 2.7 GB at the first setup, 2.1 GB afterwards. A later one keeps the old image until the new one works.
  return build(p, "scripts/make-image.sh", 8e9, "The VM needs 8 GB of free space while it is set up, and about 3 GB afterwards.", tell, "Downloading Debian", (out) => { if (/: OK/.test(out)) tell("Installing the browser in the VM"); });
}
/** The ready Linux desktop, which new machines are copied from. */
export const desktopImage = (p: Place) => join(p.work, "desktop.raw");
export const desktopBuilt = (p: Place) => existsSync(desktopImage(p)) && existsSync(`${desktopImage(p)}.efi`);
/** "old": built by another version of the script than this app has. Machines made from it stay as they are. */
export function desktopState(p: Place): "ready" | "missing" | "old" {
  if (!desktopBuilt(p)) return "missing";
  const script = join(p.root, "scripts/make-desktop.sh");
  if (!existsSync(script)) return "ready";
  try { return readFileSync(join(p.work, "desktop.version"), "utf8").trim() === createHash("sha256").update(readFileSync(script)).digest("hex") ? "ready" : "old"; } catch { return "old"; }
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
export function buildDesktop(p: Place, tell: (step: string) => void): Promise<void> {
  let step = "Downloading Debian";
  return build(p, "scripts/make-desktop.sh", 12e9, "The Linux desktop needs 12 GB of free space while it is built.", tell, step, (out) => {
    const next = out.split("\n").filter((line) => /^(Checking the download|Preparing the disk|Installing Xfce and applications|Saving the desktop)$/.test(line)).at(-1);
    if (next && next !== step) { step = next; tell(step); }
  });
}
function build(p: Place, script: string, room: number, tooFull: string, tell: (step: string) => void, first: string, seen: (out: string) => void): Promise<void> {
  if (building.has(script)) return Promise.reject(new Error("The VM is already being set up."));
  if (!existsSync(join(p.root, script))) return Promise.reject(new Error("This version cannot build it yet."));
  mkdirSync(p.work, { recursive: true });
  const disk = statfsSync(p.work);
  if (disk.bavail * disk.bsize < room) return Promise.reject(new Error(tooFull));
  tell(first);
  return new Promise((resolve, reject) => {
    const c = spawn("/bin/sh", [script], { cwd: p.root, env: { ...scriptEnv(p), HD_WORK: p.work }, stdio: ["ignore", "pipe", "pipe"], detached: true }); let last = ""; building.set(script, c);
    const read = (d: Buffer) => { last = (last + d).slice(-2000); seen(last); };
    c.stdout!.on("data", read); c.stderr!.on("data", read);
    c.on("error", (e) => { building.delete(script); reject(e); });
    c.on("close", (code) => {
      building.delete(script);
      if (code === 0) resolve();
      else if (code === null || code === 130) reject(new Error("The setup was stopped."));
      else reject(new Error(`The setup failed: ${last.trim().split("\n").at(-1)?.slice(0, 200) || "no reason given"}`));
    });
  });
}
/** The scripts and the VMs they started. */
export function stopBuilding() { for (const c of building.values()) if (c.pid) try { process.kill(-c.pid, "SIGTERM"); } catch { /* just ended */ } }
