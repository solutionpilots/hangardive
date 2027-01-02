// The one way to "Everything allowed": a warning that says what can then happen without the person, and Touch ID or the password.
import { dialog, type BrowserWindow } from "electron";
import type { MachineSpec } from "../platform/machines.ts";
import { inBrowser, onMachine, opens, type Folder } from "../core/folders.ts";
import { widens, type Reach as Web } from "../core/reach.ts";
import { present } from "../platform/presence-mac.ts";
import { joined, part, tr, tx } from "../text/index.ts";
import type { Place } from "../platform/place.ts";

type Net = Pick<MachineSpec, "network" | "targets">;
type Reach = Net & Pick<MachineSpec, "folders" | "after">;
const some = (n: number) => part(tr("mode.targets", { n }));
/** What a job on this machine can get at. */
export const reach = (m: Reach) => joined([
  m.network === "only" ? tr("mode.only", { some: some(m.targets.length) }) : tr({ off: "mode.off", internet: "mode.internet", all: "mode.all" }[m.network]),
  onMachine(m.folders),
  tr(m.after === "keep" ? "mode.stays" : "mode.resets"),
].filter(Boolean));
/** `stay`: sign-ins are kept there. `asks`: they ask before text goes to a new website, which ends with this. `folders`: those that jobs there may use. */
export const web = (b: Web, stay = false, asks = false, folders: Folder[] = []) => joined([tr("mode.browser", { what: b.mode === "only" ? some(b.only.length) : part(tr(b.mode === "all" ? "mode.everyAndInternal" : "mode.every")) }),
  tr(stay ? "mode.signInsKept" : "mode.resets"), ...(asks ? [tr("mode.textToo")] : []), ...(folders.length ? [inBrowser(folders)] : [])]);
const further = (old: Net, next: Net) => widens({ mode: old.network, only: old.targets }, { mode: next.network, only: next.targets });
/** Whether `next` lets a job do more to the outside than `old`. */
export const wider = (old: Net & Partial<Reach>, next: Net & Partial<Reach>) => further(old, next) || (next.after === "keep" && old.after !== "keep") || (!!next.folders && opens(old.folders ?? [], next.folders));
let open = false;
/** `what`: ends the sentence "Allow everything …?", and `can` says what that reaches: both in English, as the app has written them. */
export async function allowAll(place: Place, w: BrowserWindow | null, what: string, can: string): Promise<boolean> {
  if (open) return false;
  open = true;
  const q = { type: "warning" as const, message: tx("mode.question", { what: part(what) }), buttons: [tx("mode.allow"), tx("mode.cancel")], defaultId: 1, cancelId: 1, detail: tx("mode.detail", { can: part(can) }) };
  try { return (await (w ? dialog.showMessageBox(w, q) : dialog.showMessageBox(q))).response === 0 && await present(place, tx("mode.touch", { what: part(what) }), AbortSignal.timeout(120000)); }
  finally { open = false; }
}
