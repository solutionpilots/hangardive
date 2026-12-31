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
}

/** `net`: what it may reach, false for no network card at all. `seen` hears each target and whether it was allowed. */
export type MachineOptions = { disk: string; cpus: number; memoryMb: number; width: number; height: number; net: Reach | false; share: { path: string; write: boolean } | null; title?: string; show?: boolean; cdrom?: string; interactive?: boolean; keep?: boolean; seen?: (what: string, allowed: boolean) => void };
