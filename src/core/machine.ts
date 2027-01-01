// A virtual machine as the rest of the app sees it: pictures out, mouse and keyboard in. See docs/development/machines.md.
import type { Reach } from "./reach.ts";

export type HostInput =
  | { t: "move"; x: number; y: number }
  | { t: "down" | "up"; x: number; y: number; button: "left" | "right" | "middle" }
  | { t: "wheel"; x: number; y: number; dx: number; dy: number }     // notches, positive is down and right
  | { t: "key"; down: boolean; key: string }                          // "a", "enter", "ctrl", "shift", "alt", "super", "f5", "left" …
  | { t: "text"; text: string }                                       // typed on a US layout, other characters are refused
  | { t: "pause"; ms: number };

/** `at`: up to when the screen is known to look like this, as `performance.now()` counts. Only a connected computer says it, as a newer picture may be on its way. Without it the picture is as new as the request. */
export type Picture = { jpeg: Buffer; seq: number; width: number; height: number; at?: number };
export type ScreenSize = Pick<Picture, "width" | "height">;
/** A helper program gave no answer. The job pauses, and Continue tries again. */
export class Silent extends Error {}
/** So long one picture may take, in ms. */
export const ANSWER = 30000;
/** Waits for an answer, but not for ever. A second longer than `ms`: after the Mac has slept the time is over before an answer that is already there was read. */
export async function answered<T>(answer: Promise<T>, why: string, ms = ANSWER): Promise<T> {
  let t: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, no) => { t = setTimeout(() => { t = setTimeout(() => no(new Silent(why)), 1000); }, ms); });
  try { return await Promise.race([answer, late]); } finally { clearTimeout(t); }
}
export interface Machine {
  frame(o?: { after?: number; waitMs?: number }): Promise<Picture>;
  input(events: HostInput[], size?: ScreenSize): Promise<void>;
  release(): Promise<void>;
  show(on: boolean): Promise<void>;
  controls?(ask: string, ms: number): Promise<string | null | undefined>;      // what the machine says about its controls, see core/controls.ts. Null: nobody there says anything, or not in time. Undefined: this machine is not asked
  shutdown(): Promise<void>;       // clean; needed for "keep" and "Set up"
  end(): void;                     // at once
  readonly gone: Promise<string>;  // why it ended
  readonly link?: Link;            // only for a connected computer: a real one, or a machine that somebody else runs
}
/** A computer that runs on without us, reached over the network. `end` only disconnects. A lost connection does not end the job, so `gone` stays open and everything else fails until `again` has worked. */
export interface Link {
  dropped(then: (why: string) => void): void;      // told before anything on its way fails
  again(): Promise<void>;                          // connects once more, with the same checks
  writes?(): boolean;                              // it takes any character as text, so no keyboard limits what can be typed
  windows?(): boolean;                             // the rules for Windows count for what is on its screen
  readonly checked: Promise<void>;                 // it is not the Mac this app runs on, as far as that can be told. No model gets a picture before
}

/** A folder of the Mac in the machine. `name`: of the folder it is in there, "" if it is the only one and so the shared one itself. */
export type Mounted = { name: string; path: string; write: boolean };
/** `net`: what it may reach, false for no network card at all. `seen` hears each target and whether it was allowed. */
export type MachineOptions = { disk: string; cpus: number; memoryMb: number; width: number; height: number; net: Reach | false; folders: Mounted[]; title?: string; show?: boolean; cdrom?: string; interactive?: boolean; keep?: boolean; controls?: boolean; seen?: (what: string, allowed: boolean) => void };
