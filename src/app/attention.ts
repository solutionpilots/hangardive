// Where a question to the person appears. One question at a time, whoever it comes from; the answers go back through one door.
// Nothing in here knows Electron, so that every case can be tried.

export type Request = { id: string; kind: "step" | "help" | "paused" | "program" };
/** `front`: the person is looking at the main window. `answering`: they are confirming in the main window right now, in a dialog of macOS. */
export type Scene = { front: boolean; locked: boolean; answering: boolean; panel: boolean };
export type Place = "nowhere" | "panel" | "note";

/** A click that was already on its way when the panel appeared must not count. */
export const SETTLE = 600;

export class Attention {
  private open: Request | null = null; private closed = ""; private noted = ""; private since = 0; private place: Place = "nowhere";
  private out: { panel: (r: Request | null) => void; note: (r: Request | null) => void; now: () => number };
  constructor(out: { panel: (r: Request | null) => void; note: (r: Request | null) => void; now?: () => number }) { this.out = { now: Date.now, ...out }; }

  /** Called after every change. Shows each question in one place, and nothing of a question that is gone. */
  look(open: Request | null, scene: Scene) {
    const other = open?.id !== this.open?.id, was = this.place;
    if (other) { this.since = 0; this.closed = ""; }
    this.open = open;
    const where: Place = !open || scene.front && !scene.locked || scene.answering ? "nowhere" : scene.locked || !scene.panel || this.closed === open.id ? "note" : "panel";
    this.place = where;
    if (where !== was || other) {
      if (where !== "panel") this.since = 0;
      if (where === "panel" || was === "panel") this.out.panel(where === "panel" ? open : null);
    }
    // One notification for each question and reason to send one. It goes away together with the question.
    const note = where === "note" ? `${open!.id} ${scene.locked}` : "";
    if (note !== this.noted) { if (this.noted) this.out.note(null); this.noted = note; if (note) this.out.note(open); }
  }
  /** The panel has drawn this question and the person can see it from now on. */
  drawn(id: string) { if (this.place === "panel" && this.open?.id === id && !this.since) this.since = this.out.now(); }
  /** Whether an answer from the panel counts: for the question it shows, and only once the person could have read it. */
  counts(id: string) { return this.place === "panel" && this.open?.id === id && this.since > 0 && this.out.now() - this.since >= SETTLE; }
  /** The person closed the panel. The question stays open, a notification leads back to it. */
  close(id: string) { if (this.open?.id === id) this.closed = id; }
  /** They want to see it after all. */
  again() { this.closed = ""; }
}
