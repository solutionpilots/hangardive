// What the machines take on the disk, and what of it can be removed. Only looks, never changes anything.
import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { isPoint } from "./machines.ts";
import { copies, type Copy, type Swept } from "./copies.ts";
import { tr } from "../text/index.ts";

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
  more: tr("space.more"),
  unclear: tr("space.unclear"),
  stuck: tr("space.stuck"),
  free: tr("space.free"),
};

/** `work`: the folder of the images and of copies for browser jobs. `machines`: the folder of the saved ones, `named` those that can be read, `used` while they run.
 *  `swept`: what the last look at the copies found. `busy`: a desktop may be being built or copied. What is needed right now is never offered. */
export function spaceUsed(work: string, machines: string, named: { id: string; name: string; used: string }[], { swept, busy }: { swept: Pick<Swept, "stuck" | "unclear">; busy: boolean }): Use[] {
  const all: Use[] = [];
  let browser: Copy[] = [], unread = false;
  try { browser = copies(work); } catch { unread = true; }
  const add = (id: string, title: string, bytes: number, about: string, path?: string, always = false) => { if (bytes || always) all.push({ id, title, about, bytes, ...(path ? { path } : {}) }); };
  const inUse = (c: Copy) => c.held === "used" || (c.held === "young" && !swept.stuck.includes(c.name));
  add("browser", tr("space.browser"), sum(IMAGE.map((f) => join(work, f))), tr("space.browserAbout"));
  add("copies", tr("space.copies"), sum([...browser.filter(inUse).map((c) => c.path), ...entries(machines).filter((f) => f === ".jobs" || f.startsWith(".new-")).map((f) => join(machines, f))]),
    tr("space.copiesAbout"));
  if (unread) add("unread", tr("space.unread"), 0, tr("space.unreadAbout"), work, true);
  for (const c of browser) if (!inUse(c)) {
    const is = c.held === "more" ? "more" : swept.stuck.includes(c.name) ? "stuck" : c.held === "unclear" || swept.unclear.includes(c.name) ? "unclear" : "free";
    add(`copy:${c.name}`, tr("space.leftCopy", { name: c.name }), taken(c.path), LEFT[is], is === "free" ? undefined : c.path, true);
  }
  if (taken(join(work, "desktop.raw"))) add("desktop", tr("space.desktop"), sum(["desktop.raw", "desktop.raw.efi", "desktop.version"].map((f) => join(work, f))),
    busy ? tr("space.needed") : tr("space.desktopSafe"), busy ? undefined : join(work, "desktop.raw"));
  add("building", tr("space.building"), sum(entries(work).filter((f) => f.startsWith("tmp-desktop.")).map((f) => join(work, f))),
    tr("space.buildingAbout"));
  for (const { id, name, used } of named) {
    const dir = join(machines, id), points = join(dir, "restore"), other = entries(points).some((f) => f !== ".DS_Store" && !isPoint(join(points, f)));
    add(`machine:${id}`, tr("space.machine", { name }), sum(entries(dir).filter((f) => f !== "restore").map((f) => join(dir, f))), tr("space.yours"));
    add(`points:${id}`, tr("space.points", { name }), taken(points),
      used ? tr("space.pointsUsed") : other ? tr("space.pointsOther") : tr("space.pointsFree"), used ? undefined : points);
  }
  for (const id of entries(machines)) if (!id.startsWith(".") && !named.some((m) => m.id === id))
    add(`other:${id}`, tr("space.otherMachine"), taken(join(machines, id)), tr("space.otherAbout"));
  return all;
}
