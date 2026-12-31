// The one way to "Everything allowed": a warning that says what can then happen without the person, and Touch ID or the password.
import { dialog, type BrowserWindow } from "electron";
import { basename } from "node:path";
import type { MachineSpec } from "../platform/machines.ts";
import { widens, type Reach as Web } from "../core/reach.ts";
import { present } from "../platform/presence-mac.ts";
import type { Place } from "../platform/place.ts";

type Net = Pick<MachineSpec, "network" | "targets">;
type Reach = Net & Pick<MachineSpec, "share" | "after">;
const some = (n: number) => (n === 1 ? "only the one target you listed" : `only the ${n} targets you listed`);
/** What a job on this machine can get at. */
export const reach = (m: Reach) => [
  { off: "The machine has no network.", only: `The machine reaches ${some(m.targets.length)}.`, internet: "The machine reaches the internet, but not your internal network.", all: "The machine reaches the internet and your internal network." }[m.network],
  m.share ? `It can ${m.share.write ? "read, change and delete" : "read"} the files in your folder “${basename(m.share.path)}”.` : "It sees no folder of your Mac.",
  m.after === "keep" ? "What a job changes stays on it." : "It is reset after each job.",
].join(" ");
/** `stay`: sign-ins are kept there. `asks`: they ask before text goes to a new website, which ends with this. */
export const web = (b: Web, stay = false, asks = false) => `The browser reaches ${b.mode === "only" ? some(b.only.length) : b.mode === "all" ? "every public website and those in your internal network. Any page it opens can then send requests to devices there" : "every public website"}. ${stay ? "Sign-ins from earlier jobs are kept, so a job can already be signed in." : "It is reset after each job."}${asks ? " Text then also goes to new websites without a question." : ""}`;
const further = (old: Net, next: Net) => widens({ mode: old.network, only: old.targets }, { mode: next.network, only: next.targets });
/** Whether `next` lets a job do more to the outside than `old`. */
export const wider = (old: Net & Partial<Reach>, next: Net & Partial<Reach>) => further(old, next) || (next.after === "keep" && old.after !== "keep") || (!!next.share && (next.share.path !== old.share?.path || next.share.write && !old.share.write));
let open = false;
/** `what`: ends the sentence "Allow everything …?" */
export async function allowAll(place: Place, w: BrowserWindow | null, what: string, can: string): Promise<boolean> {
  if (open) return false;
  open = true;
  const q = { type: "warning" as const, message: `Allow everything ${what}?`, buttons: ["Allow Everything…", "Cancel"], defaultId: 1, cancelId: 1,
    detail: `The agent then deletes, sends, pays, installs and accepts without asking you, also by mistake or because something on the screen talked it into it. No second model checks the steps, and your own words that always ask do not count. ${can}\n\nSaved logins still ask, except those set to sign in without asking. You can stop a job or make it ask again at any time.` };
  try { return (await (w ? dialog.showMessageBox(w, q) : dialog.showMessageBox(q))).response === 0 && await present(place, `allow everything ${what}`, AbortSignal.timeout(120000)); }
  finally { open = false; }
}
