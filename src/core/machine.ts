// A virtual machine as the rest of the app sees it: pictures out, mouse and keyboard in. See docs/development/machines.md.
import type { Reach } from "./reach.ts";

export type HostInput =
  | { t: "move"; x: number; y: number }
  | { t: "down" | "up"; x: number; y: number; button: "left" | "right" | "middle" }
  | { t: "wheel"; x: number; y: number; dx: number; dy: number }     // notches, positive is down and right
  | { t: "key"; down: boolean; key: string }                          // "a", "enter", "ctrl", "shift", "alt", "super", "f5", "left" …
  | { t: "text"; text: string }                                       // typed on a US layout, other characters are refused
  | { t: "pause"; ms: number };

export type Picture = { jpeg: Buffer; seq: number; width: number; height: number };
export type ScreenSize = Pick<Picture, "width" | "height">;
export interface Machine {
  frame(o?: { after?: number; waitMs?: number }): Promise<Picture>;
  input(events: HostInput[], size?: ScreenSize): Promise<void>;
  release(): Promise<void>;
  show(on: boolean): Promise<void>;
  shutdown(): Promise<void>;       // clean; needed for "keep" and "Set up"
  end(): void;                     // at once
  readonly gone: Promise<string>;  // why it ended
  readonly link?: Link;            // only for a connected computer: a real one, or a machine that somebody else runs
}
/** A computer that runs on without us, reached over the network. `end` only disconnects. A lost connection does not end the job, so `gone` stays open and everything else fails until `again` has worked. */
export interface Link {
  dropped(then: (why: string) => void): void;      // told before anything on its way fails
  again(): Promise<void>;                          // connects once more, with the same checks
  readonly checked: Promise<void>;                 // it is not the Mac this app runs on, as far as that can be told. No model gets a picture before
}

/** `net`: what it may reach, false for no network card at all. `seen` hears each target and whether it was allowed. */
export type MachineOptions = { disk: string; cpus: number; memoryMb: number; width: number; height: number; net: Reach | false; share: { path: string; write: boolean } | null; title?: string; show?: boolean; cdrom?: string; interactive?: boolean; keep?: boolean; seen?: (what: string, allowed: boolean) => void };
