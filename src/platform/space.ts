// What the machines take on the disk, and what of it can be removed. Only looks, never changes anything.
import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { isPoint } from "./machines.ts";
import { copies, type Copy, type Swept } from "./copies.ts";

/** `path`: the person may look at this in the Finder, and delete it where `about` says so. */
export type Use = { id: string; title: string; about: string; bytes: number; path?: string };

const entries = (dir: string): string[] => { try { return readdirSync(dir); } catch { return []; } };
/** What a file or a folder takes. An empty part of a disk takes nothing. What a copy shares with its original counts for both. */
export function taken(path: string): number {
  try {
    const s = lstatSync(path);
    return s.blocks * 512 + (s.isDirectory() ? entries(path).reduce((sum, f) => sum + taken(join(path, f)), 0) : 0);
  } catch { return 0; }
}
const sum = (paths: string[]) => paths.reduce((all, p) => all + taken(p), 0);
/** The browser's image and what its setup leaves or uses again, see scripts/make-image.sh. */
const IMAGE = ["base.raw", "base.raw.efi", "version", "built", "next", "next.part", "dl", "seed", "seed.iso", "setup"];
const LEFT = {
  more: "Nothing seems to use it, but there is something in it that HangarDive did not put there, so it does not delete it. Look at that before you delete anything.",
  unclear: "HangarDive cannot tell whether something still uses it, so it does not delete it. To delete it yourself, restart your Mac first.",
  stuck: "HangarDive could not delete it. To delete it yourself, restart your Mac first.",
  free: "What made it is gone. At its next start HangarDive deletes it, if nothing uses it any more.",
};

/** `work`: the folder of the images and of copies for browser jobs. `machines`: the folder of the saved ones, `named` those that can be read, `used` while they run.
 *  `swept`: what the last look at the copies found. `busy`: a desktop may be being built or copied. What is needed right now is never offered. */
export function spaceUsed(work: string, machines: string, named: { id: string; name: string; used: string }[], { swept, busy }: { swept: Pick<Swept, "stuck" | "unclear">; busy: boolean }): Use[] {
  const all: Use[] = [];
  let browser: Copy[] = [], unread = false;
  try { browser = copies(work); } catch { unread = true; }
  const add = (id: string, title: string, bytes: number, about: string, path?: string, always = false) => { if (bytes || always) all.push({ id, title, about, bytes, ...(path ? { path } : {}) }); };
  const inUse = (c: Copy) => c.held === "used" || (c.held === "young" && !swept.stuck.includes(c.name));
  add("browser", "Browser machine", sum(IMAGE.map((f) => join(work, f))), "Every job in the browser starts from a copy of it. Keep it.");
  add("copies", "Copies for jobs and new machines", sum([...browser.filter(inUse).map((c) => c.path), ...entries(machines).filter((f) => f === ".jobs" || f.startsWith(".new-")).map((f) => join(machines, f))]),
    "Made for what runs right now. HangarDive deletes each when it is done. Leave them.");
  if (unread) add("unread", "Copies for jobs", 0, "HangarDive cannot look into the folder where they are, so it cannot say what is left there.", work, true);
  for (const c of browser) if (!inUse(c)) {
    const is = c.held === "more" ? "more" : swept.stuck.includes(c.name) ? "stuck" : c.held === "unclear" || swept.unclear.includes(c.name) ? "unclear" : "free";
    add(`copy:${c.name}`, `Left-over copy of the browser machine (${c.name})`, taken(c.path), LEFT[is], is === "free" ? undefined : c.path, true);
  }
  if (taken(join(work, "desktop.raw"))) add("desktop", "Linux desktop for new machines", sum(["desktop.raw", "desktop.raw.efi", "desktop.version"].map((f) => join(work, f))),
    busy ? "Needed for the step that runs right now." : "Safe to delete while no new desktop is being prepared: your machines stay as they are. The next new one builds it again, which needs a download.", busy ? undefined : join(work, "desktop.raw"));
  add("building", "Unfinished Linux desktop", sum(entries(work).filter((f) => f.startsWith("tmp-desktop.")).map((f) => join(work, f))),
    "Being built, or left from a build that was cut short. HangarDive deletes it once nothing uses it.");
  for (const { id, name, used } of named) {
    const dir = join(machines, id), points = join(dir, "restore"), other = entries(points).some((f) => f !== ".DS_Store" && !isPoint(join(points, f)));
    add(`machine:${id}`, `Machine “${name}”`, sum(entries(dir).filter((f) => f !== "restore").map((f) => join(dir, f))), "Your files and programs are in it. If you no longer need it, delete it above.");
    add(`points:${id}`, `Restore points of “${name}”`, taken(points),
      used ? "Your way back to earlier states, at most three. The machine is in use, leave them until it is done." : other ? "Your way back to earlier states. There is also something else in this folder. Look at it before you delete anything." : "Your way back to earlier states, at most three. If the machine is as you want it and you will not go back, you can delete them, but not files of your own that you put there. The machine stays.", used ? undefined : points);
  }
  for (const id of entries(machines)) if (!id.startsWith(".") && !named.some((m) => m.id === id))
    add(`other:${id}`, "A machine that cannot be read", taken(join(machines, id)), "Its files are still there.");
  return all;
}
