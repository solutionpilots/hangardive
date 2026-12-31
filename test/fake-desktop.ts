// A stand-in for src/core/desktop.ts, loop.ts and src/platform/read-mac.ts, for the app's tests: a job on a machine with no models behind it.
// It looks at the machine, types the job into it, and ends when the person adds the instruction "finish" or "unclear". "answer" gives an answer and stays open.
import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import type { Extra, State } from "../src/core/job.ts";
import type { Machine } from "../src/core/machine.ts";

export const loopWith = () => () => {};
export const startReader = () => ({});
export class DesktopJob extends EventEmitter {
  readonly state: State;
  readonly finished: Promise<void>;
  /** What the list of jobs keeps on disk. */
  listed() { return structuredClone(this.state); }
  private machine: Machine;
  private end!: (status: State["status"]) => void;

  // (title, start, engine, everyMs, parkMs, second, reader, extra), as the real one.
  constructor(title: string, start: () => Machine, ...rest: unknown[]) {
    super();
    const extra = (rest[5] ?? {}) as Extra;
    this.state = { id: randomUUID(), title, status: "starting", page: "", ask: null, help: "", notice: "", why: "", allowed: [], hosts: [], answer: "", client: extra.client ?? "", added: [], mode: extra.mode ?? "usual", steps: [] };
    this.machine = start(); if (this.machine.link) Object.assign(this.state, { real: true, mode: "ask" });
    if (title.includes("no reader")) throw new Error("The text recognition did not start.");     // as a part may, after the machine
    this.finished = this.main(new Promise((ok) => (this.end = ok)));
  }
  private set(change: Partial<State>) { Object.assign(this.state, change); this.emit("state", this.state); }
  private async main(ended: Promise<State["status"]>) {
    await Promise.resolve();                                // whoever made the job listens first
    await this.machine.link?.checked;
    const picture = await this.machine.frame();
    await this.machine.input([{ t: "text", text: this.state.title }]);
    this.set({ status: "running", steps: [{ text: "Typed the job into the machine", kind: "step" }] });
    this.emit("screen", { jpeg: picture.jpeg.toString("base64"), point: null });
    const status = await ended;
    this.set({ status: "stopping" });
    this.machine.end();
    await this.machine.gone;
    this.set({ status, answer: status === "done" ? "Done on the machine." : "" });
  }
  instruct(text: string) { this.set({ steps: [...this.state.steps, { text, kind: "person" }], added: [...this.state.added, text] });
    if (text === "finish") this.end("done"); else if (text === "unclear") { this.set({ unclear: "Clicked “Send”" }); this.end("unclear"); }
    else if (text === "answer") this.set({ status: "open", answer: "An answer" }); else if (this.state.status === "open") this.set({ status: "running", answer: "" });
    return true;
  }
  stop() { this.end(this.state.status === "open" ? "done" : "stopped"); }
  take() { this.set({ status: "takeover" }); }
  give() { this.set({ status: "running" }); }
  pause(why: string) { this.set({ status: "paused", notice: why }); }
  resume() { this.set({ status: "running", notice: "" }); }
  jot() {}
  input() {}
  inputLost() {}
  reply() { return false; }
  forget() {}
  setMode(mode: State["mode"]) { if (!this.state.real) this.set({ mode }); }
  contacted(what: string, ok: boolean) { this.set({ hosts: [...this.state.hosts, ok ? what : `${what} (blocked)`] }); }
}
