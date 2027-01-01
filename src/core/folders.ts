// Folders of the Mac that the person opens for jobs: for the browser per workspace, for a machine on its page.
// What is written here only says what may be done with them. Nothing in here knows Electron or the operating system.
import { safeName } from "./files.ts";
import type { Placed } from "./log.ts";

/** "write" only adds new files: no name is seen, nothing is replaced or deleted. */
export type Use = "write" | "read" | "both";
/** `is`: the number of the folder that was chosen, so that another one in its place does not count. `downloads`: of the ones a browser job may write to, the one its downloads go into. */
export type Folder = { path: string; is: number; use: Use; downloads?: true };
export const MOST_FOLDERS = 20;
export const reads = (f: Folder) => f.use !== "write", writes = (f: Folder) => f.use !== "read";

/** A name that none of `taken` has. The disk of a Mac does not tell big letters from small ones. */
export function apart(name: string, taken: string[]): string {
  const end = /\.[^. ]{1,16}$/.exec(name)?.[0] ?? "", front = name.slice(0, name.length - end.length), low = new Set(taken.map((t) => t.toLowerCase()));
  let as = name; for (let n = 2; low.has(as.toLowerCase()); n++) as = `${front} ${n}${end}`;
  return as;
}
/** What each folder is called for the person, the agent and the machine: its own name, and never two the same. */
export function labels(folders: Pick<Folder, "path">[]): string[] {
  const out: string[] = []; for (const f of folders) out.push(apart(safeName(f.path.split("/").at(-1) ?? ""), out)); return out;
}
/** Whether a job could do more with `next` than with `old`: another folder, more with the same one, or downloads now go there. */
export const opens = (old: Folder[], next: Folder[]) => next.some((n) => { const o = old.find((o) => o.path === n.path && o.is === n.is); return !o || reads(n) && !reads(o) || writes(n) && !writes(o) || !!n.downloads && !o.downloads; });

/** From a file. What is unclear is left out, never opened wider, and `lose` hears of it. */
export function readFolders(x: unknown, lose: () => void): Folder[] {
  if (x === undefined) return [];
  if (!Array.isArray(x)) { lose(); return []; }
  const out: Folder[] = [];
  for (const f of x) {
    const good = typeof f?.path === "string" && f.path.startsWith("/") && Number.isInteger(f.is) && f.is > 0 && ["write", "read", "both"].includes(f.use) && !out.some((o) => o.path === f.path) && out.length < MOST_FOLDERS;
    if (!good) { lose(); continue; }
    const into = f.downloads === true && f.use !== "read" && !out.some((o) => o.downloads); if (f.downloads !== undefined && !into) lose();
    out.push({ path: f.path, is: f.is, use: f.use, ...(into ? { downloads: true as const } : {}) });
  }
  return out;
}
/** The downloads of a browser go into exactly one folder, if there is one to write to. */
function aimed(folders: Folder[]): Folder[] {
  const to = folders.find((f) => f.downloads && writes(f)) ?? folders.find(writes);
  return folders.map(({ downloads: _, ...f }) => (f.path === to?.path ? { ...f, downloads: true as const } : f));
}
/** A folder the person has just chosen in the dialog of the Mac. */
export function addFolder(now: Folder[], { path, is }: Pick<Folder, "path" | "is">, browser: boolean): Folder[] {
  if (now.some((f) => f.path === path)) throw new Error("This folder is in the list already.");
  if (now.length >= MOST_FOLDERS) throw new Error(`There can be at most ${MOST_FOLDERS} folders.`);
  const all: Folder[] = [...now, { path, is, use: "write" }]; return browser ? aimed(all) : all;
}
/** One change from a window. It knows folders by their path and cannot bring in another one. */
export function changeFolder(now: Folder[], x: { path?: unknown; use?: unknown; downloads?: unknown; drop?: unknown } | null, browser: boolean): Folder[] {
  if (!x || !now.some((f) => f.path === x.path)) throw new Error("This folder is no longer in the list.");
  if (x.use !== undefined && !["write", "read", "both"].includes(x.use as string)) throw new Error("There is no such choice for a folder.");
  const all = x.drop === true ? now.filter((f) => f.path !== x.path) : now.map(({ downloads, ...f }): Folder => {
    const mine = f.path === x.path, use = mine && x.use !== undefined ? x.use as Use : f.use;
    return { ...f, use, ...((x.downloads === true ? mine : downloads) ? { downloads: true } : {}) };
  });
  return browser ? aimed(all) : all;
}

const list = (names: string[]) => names.map((n) => `“${n}”`).join(", ");
const of = (folders: Folder[], which: (f: Folder) => boolean) => { const names = labels(folders); return list(names.filter((_, i) => which(folders[i]!))); };
/** Those a machine may only add to: its new files get there once it is closed. */
export const addsTo = (folders: Folder[]) => of(folders, (f) => f.use === "write");
/** What a job in the browser can do with them, in sentences. "" without any. */
export function inBrowser(folders: Folder[]): string {
  const read = of(folders, reads), into = of(folders, (f) => !!f.downloads);
  return [read && `Jobs can look at the names of the files in ${read}, which then go to your model provider. A website gets a file only after your yes.`, into && `Downloads are saved to ${into} without a question. Nothing there is replaced.`].filter(Boolean).join(" ");
}
/** The same for a machine. */
export function onMachine(folders: Folder[]): string {
  const both = of(folders, (f) => f.use === "both"), read = of(folders, (f) => f.use === "read"), write = addsTo(folders);
  return [both && `It can read, change and delete the files in ${both}.`, read && `It can read the files in ${read}.`, write && `It can add new files to ${write}.`].filter(Boolean).join(" ") || "It sees no folder of your Mac.";
}
/** For the agent on a machine. One folder is the shared one itself, several are folders in it. */
export function forAgent(folders: Folder[]): string {
  if (!folders.length) return "";
  const names = labels(folders), place = (i: number) => (folders.length === 1 ? "/home/user/Shared" : `/home/user/Shared/${names[i]}`);
  const says = { read: "you can read it, but not change it", both: "you can read it and change it", write: "it is empty and takes new files, which the person gets once the machine is closed" };
  return `The person shares ${folders.length === 1 ? "a folder" : "folders"} with this machine. Where nothing shows up there, it is not connected in this system. ${JSON.stringify(folders.map((f, i) => ({ folder: place(i), use: says[f.use] })))}${folders.some((f) => f.use === "write") ? " Save files the job asks for into the one that takes new files." : ""}`;
}

/** Files of the folders a job may read, for the file fields of websites. The agent only ever names one of a list it was given: `ref`. No path goes in or out. */
export type Shelf = { ref: string; name: string; size: number; folder: string };
export type Listing = { folder: string; files: { name: string; size: string }[]; more?: number; missing?: string };
export type Shelves = {
  /** The folders that can be read now. */
  names: () => string[];
  /** The newest files whose name has this in it. */
  list: (part: string) => Promise<Listing[]>;
  /** One of them as it is now, right before the person is asked. Throws a sentence if it is gone or was never listed. */
  look: (ref: string) => Promise<Shelf>;
  /** Whether the folder of this one may still be read. */
  open: (ref: string) => boolean;
  /** The content of exactly the file that was looked at last. */
  read: (ref: string, each: (part: Buffer) => Promise<void>) => Promise<unknown>;
};
/** Where the downloads of a job go by themselves. `put` returns the name the file got, or throws a sentence. It asks `may` before it writes. `done`: whoever keeps the job takes note of it; without it the job does itself. */
export type Into = { name: string; done?: (id: string, to: Placed) => void; put: (file: { id: string; name: string; size: number }, may: () => void) => Promise<string> };
