// Workspaces: what a job in the browser may reach and use, how much it asks and what it is told first. Every job has exactly one, fixed when it starts.
// The one called "Default" always exists. Nothing in here knows Electron or the operating system.
import { opens, readFolders, type Folder } from "./folders.ts";
import type { Login } from "./logins.ts";
import { decidesOnly, type Provider, type Role } from "./models.ts";
import { readReach, widens, type Reach } from "./reach.ts";
import { readReceiver } from "./receivers.ts";
import type { Mode } from "./rules.ts";

/** How a job may use a login: after asking the person, or without them, unless the job asks about everything. A login that is not listed is switched off. */
export type Use = "ask" | "alone";
/** A connected program that may hand over jobs here, with the models, the reach and the folders the person agreed to. `agreed` is empty until they were asked. */
export type Grant = { id: string; agreed: string; reach: Reach; folders?: Folder[] };
/** `instructions`: what every job here is told first. It gives no rights. `stay`: sign-ins are kept for the next job. `remember`: the agent accepts when a website offers to stay signed in. `hide`: the models get no bank and card numbers that stand in the text of a page. `newSites`: jobs ask before text goes to a website that is not in `receivers`. `folders`: those of the Mac that jobs may use. `models`: other ones than the general choice; one that is missing has to be chosen before a job starts here. */
export type Workspace = { id: string; name: string; browser: Reach; mode: Mode; words: string[]; instructions: string; logins: Record<string, Use>; stay: boolean; remember: boolean; hide: boolean; newSites: boolean; receivers: string[]; folders: Folder[]; models: { acts: Role; checks: Role } | null; others: Grant[] };
export const MOST_SPACES = 50, LONGEST = 2000, FOLDERS = "folders that jobs may use";

export const readName = (x: unknown): string => {
  const t = typeof x === "string" ? x.normalize("NFKC").trim() : "";
  if (!t || t.length > 60 || /[\p{Cc}\p{Cf}]/u.test(t)) throw new Error("Enter a name with at most 60 characters.");
  // These name the place itself, for the person and for other programs.
  if (/^(browser|default)$/i.test(t)) throw new Error("This name is taken. Choose another one.");
  return t;
};
export const readInstructions = (x: unknown): string => {
  const t = (typeof x === "string" ? x : "").replace(/[^\P{Cc}\n\t]|\p{Cf}/gu, "").trim();
  if (t.length > LONGEST) throw new Error(`The instructions can have at most ${LONGEST.toLocaleString("en")} characters.`);
  return t;
};
const role = (r: any): Role => (typeof r?.provider === "string" && typeof r.model === "string" ? { provider: r.provider, model: r.model } : null);
/** The question before text goes to a new website, from the file. Damage switches it on and makes the list shorter. Files from before it was there have neither, and one without the other is damage. */
export function readNewSites(x: any, lose: (what: string) => void): Pick<Workspace, "newSites" | "receivers"> {
  const none = x?.newSites === undefined && x?.receivers === undefined, said = (v: unknown, good: boolean) => { if (!none && !good) lose("which websites may receive text"); };
  said(x?.newSites, typeof x?.newSites === "boolean"); said(x?.receivers, Array.isArray(x?.receivers));
  return { newSites: !none && (x.newSites !== false || x.receivers === undefined), receivers: [...new Set<string>((Array.isArray(x?.receivers) ? x.receivers : []).flatMap((s: unknown) => { try { return [readReceiver(s)]; } catch { said(s ?? null, false); return []; } }))] };
}
/** One saved workspace. What is unclear gets narrower, never wider. Where that is not possible, the whole is unusable: without its own words fewer steps would ask. Models that cannot be read have to be chosen again, or others would get to see the pages. `lose` hears what else was damaged. */
export function readWorkspace(x: any, lose: (what: string) => void = () => {}): Workspace {
  if (typeof x?.id !== "string" || !/^[\w-]{1,60}$/.test(x.id) || x.id === "default" || !Array.isArray(x.words) || !x.words.every((w: unknown) => typeof w === "string")) throw new Error("not valid");
  const uses = x.logins && typeof x.logins === "object" && !Array.isArray(x.logins) ? Object.entries(x.logins) : [];
  const w: Workspace = {
    id: x.id, name: readName(x.name), browser: readReach(x.browser), mode: x.mode === "usual" || x.mode === "all" ? x.mode : "ask",
    words: x.words, instructions: readInstructions(x.instructions),
    logins: Object.fromEntries(uses.filter((u): u is [string, Use] => u[1] === "ask" || u[1] === "alone")), stay: x.stay === true, remember: x.remember === true, hide: x.hide !== false, ...readNewSites(x, lose), folders: readFolders(x.folders, () => lose(FOLDERS)),
    models: x.models === null ? null : { acts: role(x.models?.acts), checks: role(x.models?.checks) },
    others: (Array.isArray(x.others) ? x.others : []).filter((g: any) => typeof g?.id === "string" && typeof g.agreed === "string").map((g: any) => ({ id: g.id, agreed: g.agreed, reach: readReach(g.reach), ...(g.folders === undefined ? {} : { folders: readFolders(g.folders, () => {}) }) })),
  };
  if (w.models && [[x.models?.acts, w.models.acts], [x.models?.checks, w.models.checks]].some(([was, is]) => was !== null && !is)) lose("the models of a workspace");
  if (typeof x.stay !== "boolean") lose("whether sign-ins are kept");
  return w;
}
/** A model that is gone or cannot do its part becomes empty, never another one. */
export function fitModels(w: Workspace, providers: Provider[]): Workspace {
  if (!w.models) return w;
  const { acts, checks } = w.models, has = (r: Role) => (providers.find((p) => p.id === r?.provider)?.models.includes(r!.model) ? r : null);
  return { ...w, models: { acts: acts && decidesOnly(providers, acts) ? null : has(acts), checks: has(checks) } };
}
/** The logins of a job: those that were on when it started and still are. */
export const loginsIn = (all: Login[], start: Workspace, now: Workspace | undefined) => all.filter((l) => Object.hasOwn(start.logins, l.id) && !!now && Object.hasOwn(now.logins, l.id));
/** Whether this program may still use the workspace as it is now. `agreed` null: with any models, for when none are chosen now. */
export const granted = (w: Workspace, id: string, agreed: string | null) => w.others.some((g) => g.id === id && (agreed === null ? !!g.agreed : g.agreed === agreed) && !widens(g.reach, w.browser, true) && !opens(g.folders ?? [], w.folders));
/** The job in words, as both models get it. The instructions are the person's, also when another program handed over the job. */
export const jobText = (what: string, w: Pick<Workspace, "instructions" | "remember"> | null, added: string[]) => [
  what,
  ...(w?.instructions ? [`From the person, for every job here: ${w.instructions}`] : []),
  ...(w?.remember ? ["From the person, for every job here: if a website offers to stay signed in, or to trust or remember this browser or device, accept that and do not skip it. Tick such a box before you sign in, too."] : []),
  ...added.map((t) => `Added later: ${t}`),
].join("\n");
