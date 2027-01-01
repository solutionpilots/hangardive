// A job on a whole machine: the engine in loop.ts looks at the pictures and writes one step per line, and every step passes our check before it goes to the machine.
// Nothing in here knows Electron or the operating system.
import type { Input, Outcome, Screen } from "./guest.ts";
import type { Extra, Judge } from "./job.ts";
import { CUT, STALE, type Brain, type StartBrain } from "./loop.ts";
import { ANSWER, Silent, type HostInput, type Link, type Machine, type Picture, type ScreenSize } from "./machine.ts";
import { cell, COMPOSED, composes, differs, find, hasPassword, judgeStep, keepsPassword, look, MODIFIERS, nearly, numbered, placed, presses, readStep, settles, shows, SHOWS, switched, terminal, TYPES, WRITES, written, type Box, type Focus, type Looked, type Reader, type Seen, type Step } from "./screen.ts";
import { elsewhere, GRACE, keyed, KEYS, LOOKS, readControls, readKeyboard, tellControls, tooLate } from "./controls.ts";
import { RULE, typable, Work } from "./work.ts";
import { CONTINUE } from "./models.ts";

const MISSES = 5;                                          // steps in a row that could not happen. After that the person is asked for help
const PARTLY = "The screen size changed in the middle of it. Look in the picture what it did, and do only what is missing.";
/** Logins belong to websites, and nothing on a picture proves which one it shows. So the agent never gets one here. */
export const SIGN_IN = "The agent cannot sign in on a machine, so please take over and do that yourself.";
const RESIZED = "The screen size changed.";      // also the words of the helper program
const OUTSIDE = "The agent's step is outside the screen.";
/** Why every step on a connected computer is asked about, in the words of the question. */
export const REAL = "This is a real computer, and nothing here can be undone by HangarDive";
const US = /^[ -~\n\t]*$/;                                // what a US keyboard has
const ONLY_US = "a connected computer takes only the characters of a US keyboard";
/** A turn of the wheel in words. */
const turned = (dx: number, dy: number) => [dy && `${dy > 0 ? "down" : "up"} ${Math.abs(dy)}`, dx && `${dx > 0 ? "right" : "left"} ${Math.abs(dx)}`].filter(Boolean).join(", ") || "nowhere";
const LOOK = "The connection is back. This is how the screen looks now. Check it, then continue.";
const wait = (ms: number, signal?: AbortSignal) => new Promise<void>((r) => { const done = () => { clearTimeout(t); signal?.removeEventListener("abort", done); r(); }, t = setTimeout(done, ms); signal?.addEventListener("abort", done); });
const nobodyKnows = (did: string) => `Nobody knows whether this step arrived: ${did}. Please take over, check what it did, and give back.`;
const retry = (e: Error) => `${e.message} Continue tries again.`;
const short = (t: string, n = 80) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
/** How long each part of a step took, for whoever measures it: event "time". */
export type Times = { step: string; read: number; check: number; again: number; input: number };

function told(s: Step, l: Looked): string {
  const act = s.act!, name = l.facts.label ? `“${short(l.facts.label)}”` : s.at ? `the place ${s.at.join(", ")}` : "";
  switch (act.do) {
    case "type": return `Typed “${short(l.facts.secret ? "•••" : act.text, 60)}”${name ? ` into ${name}` : ""}`;
    case "enter": return "Pressed Enter";
    case "press": return `Pressed ${act.text}${name ? ` (${short(l.facts.label.split(";")[0].toLowerCase())})` : ""}`;
    case "scroll": return `Scrolled ${act.text}${name ? ` at ${name}` : ""}`;
    case "move": return `Moved the pointer to ${name}`;
    case "drag": return act.text ? `Dragged ${name} to “${short(act.text)}”` : `Held the mouse button on ${name}`;
    default: return `${s.button === "right" ? "Right-clicked" : ["", "Clicked", "Double-clicked", "Triple-clicked"][s.count ?? 1]} ${name}`;
  }
}

/** Could a part of this step already do something that cannot be taken back? Only asked where everything is allowed. */
function outside(s: Step, l: Looked) {
  const act = s.act!; if (act.do === "enter" || (s.count ?? 1) > 1) return true;
  return act.do === "type" ? act.text.includes("\n") || !!l.facts.dialog && !l.shows : !l.shows && !l.menu;
}

/** Events: "state" after every change, "screen" for every picture, "time" after every checked step. The same methods as a job in the browser. */
export class DesktopJob extends Work {
  private machine: Machine;
  private brain: Brain;
  private reader: Reader;
  private everyMs: number;
  private focus: Focus = { label: "", near: "", typed: "" };
  private point: [number, number] | null = null;           // where the step in question goes, for the picture
  private read: { seq: number; seen: Promise<Seen> } | null = null;
  private size = { width: 0, height: 0 };
  private refused = false;
  private misses = 0;
  private doing: Promise<unknown> = Promise.resolve();     // the step on its way
  private reading = false;
  private echo: ReturnType<typeof written> = [];           // where the text stood that was just sent with Enter. Its being there proves nothing
  private behind: Seen | null = null;                      // the last screen without a dialog
  private old: Seen | null = null;                         // what the last step saw before it went out. After a new look it does not matter any more
  private sent = 0;                                        // the number of the picture before the last step
  private stuck = "";
  private half = "";                                       // a step that matters went out only partly, or nobody knows whether one arrived: nothing goes on until the person has looked and given back
  private tapped = 0;                                      // when the last input went out
  private leaving = false;                                 // a step is on its way to the machine, or a part of it is out: nobody knows yet what it did
  private going = "";                                      // that step, in words for the person. "" for one that only moves the pointer or the view
  private ran = false;                                     // the last step sent a command in a terminal
  private mouseKeys: string[] = [];                        // modifiers sent with the mouse button
  /** The other computer takes characters, not only keys. */
  private get writes() { return !!this.machine.link?.writes?.(); }
  private async words(jpeg: Buffer): Promise<Seen> { const s = await this.reader.words(jpeg); return this.machine.link?.windows?.() ? { ...s, windows: true } : s; }
  private readonly real: boolean;                          // a connected computer: every step asks, and a lost connection pauses
  private offline = "";                                    // why its connection is gone
  private linking = false;
  private newest = 0;                                      // the number of its last picture
  private unseen: { step: number; seq: number; at: number; did: string }[] = [];      // the last steps there. If the connection breaks before a picture after them has come, or within two seconds, nobody knows what they did
  private nth = 0;                                         // of the step on its way. All that goes out for one step counts as one
  private flying = "";                                     // the step that is going out right now
  private cuts = 0;                                        // how often the connection was lost
  private backAt = -Infinity;                              // when the screen was shown again
  protected readonly lost: Promise<Error>;
  protected readonly gone: Promise<string>;

  constructor(title: string, start: () => Machine, think: StartBrain, everyMs = 250, parkMs = 30 * 60000, second: Judge | null = null, reader: () => Reader, extra: Extra = {}) {
    super(title, parkMs, second, extra);
    this.everyMs = everyMs;
    this.machine = start(); this.reader = reader(); this.brain = think((line, on) => { const { takes } = this, p = this.step(line, on).catch((e) => this.unanswered(e, takes)); this.doing = p.catch(() => {}); return p; });   // all at once: the machine needs longest
    this.gone = this.machine.gone; this.real = !!this.machine.link;
    if (this.machine.link) {
      this.state.real = true; this.state.mode = "ask"; this.machine.link.dropped((why) => this.dropped(why));
      const { frame } = this.machine; this.machine = { ...this.machine, frame: async (o) => { const p = await frame(o); this.newest = Math.max(this.newest, p.seq); return p; } };
    }
    this.lost = this.gone.then((why) => new Error(why === "shutdown" ? "The machine was shut down." : why || "The machine ended."));
    void this.lost.then(() => this.ended.abort());
    this.finished = this.main();
  }
  /** A step for which a helper program gave no answer: the job pauses. If a part of it is out already, nobody knows what that did, and the person looks first. */
  private unanswered(e: Error, takes: number): string {
    if (!(e instanceof Silent) || this.offline || this.over) throw e;
    if (this.leaving && this.going && !this.half) {
      this.half = nobodyKnows(this.going); this.jot("step", `Nobody knows whether all of this happened: ${this.going}`, this.by);
      this.settle(this.forPerson(this.going)); void this.keepStep("");      // written down, too: the app may end before the person has looked
    }
    if (takes === this.takes) this.pause(retry(e)); return "stopped";
  }
  protected cut() { this.brain.end(); }
  protected end() { this.brain.end(); this.reader.end(); this.machine.end(); }
  /** Before anything else: what is planned and not done yet is gone, also when the hold itself has to wait for a click on its way. */
  protected letGo() { if (!this.waits) this.brain.halt(); }
  /** As after every pause: what was allowed for the rest of the job is asked for again. */
  protected waited() { this.allowed.clear(); this.listAllowed(); }
  /** Whatever was approved for the rest of the job was approved for the screen of that time. After a takeover, a pause or an instruction it is asked for again. */
  protected newTurn(why: string) { super.newTurn(why); this.brain.halt(); this.allowed.clear(); this.state.allowed = []; this.point = null; this.behind = null; this.began = null; this.fields = []; if (!this.acting) this.letLoose(); }
  private letLoose() { this.mouseKeys = []; this.focus = { label: "", near: "", typed: "" }; void this.machine.release().catch(() => {}); }

  /** Nothing may switch the questions off on a real computer. */
  setMode(mode: Parameters<Work["setMode"]>[0], why = "") { if (!this.real) super.setMode(mode, why); }
  /** The connection to a real computer is gone. The job waits, and nothing is sent again by itself: a step whose effect no picture has shown yet counts as unclear. */
  private dropped(why: string) {
    if (this.over) return; this.cuts++;
    if (this.offline) { this.offline = why; return; }      // while it was coming back
    this.offline = why; this.round++; if (this.state.status === "open") return this.stop("", "HangarDive, because the connection was lost");
    if (this.state.status === "starting") return;          // the next picture fails, and the job with it
    const { flying } = this, open = [...this.open().filter((u) => !flying || u.step !== this.nth).map((u) => u.did), ...(flying ? [flying] : [])], more = open.length - 5;
    if (open.length && !this.half) {
      this.half = nobodyKnows(this.going = `${more > 0 ? `${more} step${more > 1 ? "s" : ""} before, then: ` : ""}${open.slice(-5).join(", then: ")}`);
      this.settle(this.forPerson(this.going)); void this.keepStep("");      // written down, too: the app may end before the person has looked
    }
    const notice = `${why} The computer keeps running. Continue connects again.`;
    if (this.back) {
      if (this.waits) this.newTurn("the job was paused");    // a step that waits at a limit was planned for the screen of before
      this.typed = []; this.held = null; this.letGo(); this.jot("control", `Paused: ${notice}`); return this.set({ status: "paused", ask: null, help: "", notice, pause: ++this.pauses });
    }
    if (this.wanted === "takeover") this.wanted = null;    // there is nothing to take over any more
    this.pause(notice);
  }
  /** The steps that no newer picture has followed yet, or that are too fresh to say so. */
  private open() { return this.unseen.filter((u) => this.newest <= u.seq || performance.now() - u.at < 2000); }
  /** Connects again and shows the screen. The job stays paused: the person looks first. */
  private async reconnect(): Promise<boolean> {
    if (this.linking) return false;
    this.linking = true; this.set({ notice: "Connecting again…" });
    try {
      await this.machine.link!.again(); const { cuts } = this, p = await this.machine.frame(); if (this.over) return false;
      if (cuts !== this.cuts) throw new Error(this.offline);
      this.offline = ""; this.unseen = []; this.backAt = performance.now(); this.size = p; this.show(p, null); this.jot("control", "Connected again"); this.set({ notice: LOOK, pause: ++this.pauses }); return true;
    } catch (e) { this.offline = (e as Error).message; if (!this.over) this.set({ notice: `${this.offline} Continue tries again.` }); return false; }
    finally { this.linking = false; }
  }
  /** Until the screen is back, Continue only connects. A second click right after the first one is not meant for what is seen by then. */
  resume() {
    if (this.offline) { if (!this.over && this.state.status === "paused") void this.reconnect(); return; }
    if (this.state.notice !== LOOK || performance.now() - this.backAt > 1000) super.resume();
  }
  take() { if (!this.offline) return super.take(); if (!this.over && this.state.status === "paused") void this.reconnect().then((ok) => { if (ok && this.state.status === "paused") super.take(); }); }
  protected async letUp() { if (this.real) await this.machine.release().catch(() => {}); }      // what fails here has also lost the connection
  inputLost(notice?: string) { if (!this.offline) super.inputLost(notice); }

  /** Up when something is written on the screen and stands still. A machine without any text is given to the agent after a while too. */
  protected async ready() {
    if (this.machine.link) return this.first(this.machine.link);
    await this.orLost(this.machine.frame());               // its disk may still be copied, which takes as long as it takes
    let last: Picture | null = null, still = Date.now();
    for (const until = Date.now() + 120000; Date.now() < until && !this.over;) {
      const asked = Date.now(), p: Picture = await this.orLost(this.machine.frame({ after: last?.seq, waitMs: 300 }));
      if (p.seq !== last?.seq) {
        this.show(p, null);
        const all = last ? (await this.reader.changed(last.jpeg, p.jpeg, { x: 0, y: 0, w: 1, h: 1 })).all : 1;
        if (all > 0.003) still = Date.now();               // a clock or a blinking caret does not count
      }
      last = p;
      const quiet = asked - still;                      // only up to then is it known how the screen was, however late the picture comes
      if (quiet > 1200 && quiet > settles((await this.text(p)).words.map((w) => w[0]).join(" "))) return;
      await wait(60, this.ended.signal);
    }
  }
  /** A connected computer runs already: its first picture is enough, once it is clear that it is not this Mac. */
  private async first({ checked }: Link) {
    const p = await this.orLost(this.machine.frame()); this.size = p; this.show(p, null); void this.text(p).catch(() => {});
    await this.orLost(checked);
  }
  private show(p: Picture, point: [number, number] | null) { this.emit("screen", { jpeg: p.jpeg.toString("base64"), point } satisfies Screen); }
  /** What is written on a picture. Read ahead for every new picture, so that a step rarely waits for it. */
  private text(p: Picture): Promise<Seen> {
    if (this.read?.seq !== p.seq) { this.reading = true; const seen = this.words(p.jpeg); this.read = { seq: p.seq, seen }; seen.then(() => true, () => false).then((ok) => { if (this.read?.seen !== seen) return; this.reading = false; if (!ok) this.read = null; }); }      // what failed is read again at the next look
    return this.read!.seen;
  }

  protected async work(): Promise<Outcome | null> {
    // Also a job that ends before the person has looked at a step that may have arrived, or went out only partly.
    const unclear = () => !!this.half || this.leaving && !!this.going;
    try { const end = await this.turns(); if (end || !unclear()) return end; } catch (e) { if (!unclear()) throw e; }
    return { result: "unknown", step: this.going };
  }
  private async turns(): Promise<Outcome | null> {
    let known = this.takes;
    while (!this.over) {
     try {
      if (this.wanted) this.hold(this.wanted, this.wantedWhy);
      while (this.back) await this.untilBack();            // they may take over again at once
      if (this.half) { await this.askForHelp(this.half); known = -1; continue; }      // an instruction or a pause does not answer it
      const again = known !== this.takes; known = this.takes; this.misses = 0; this.stuck = "";
      const p: Picture = await this.orLost(this.machine.frame()); this.size = p; this.brain.look(p);
      if (this.over) break; if (known !== this.takes) continue;
      const end = await this.orLost(this.brain.run([this.state.title, ...this.state.added.map((t) => `Added later: ${t}`)].join("\n"), again ? this.done() : []));
      await this.orLost(this.doing);                       // a click that has left is waited for
      if (this.over) break;
      if (this.refused) return { result: "refused" };
      if (this.wanted || known !== this.takes) continue;
      if (this.half) continue;                             // asked above
      if (this.stuck) { await this.askForHelp(this.stuck); known = -1; continue; }
      if (end.how === "halted") { known = -1; continue; }  // paused and gone on again while a step was on its way
      // The model could not be asked. The machine stays: the person goes on later, perhaps with another model.
      if (end.how === "unanswered") { this.pause(`${end.text} ${CONTINUE}`); known = -1; continue; }
      if (end.how === "done") { this.set({ answer: end.text.trim().slice(0, 4000) || "The agent says it is finished, but gave no answer." }); if (await this.stay()) continue; return { result: "done" }; }
      await this.askForHelp(end.how === "asked" ? /^\W*sign[ -]?in\W*$/i.test(end.text) ? SIGN_IN : end.text.slice(0, 300) || "The agent needs you." : short(`The agent stopped: ${end.text || "it does not know how to go on"}`, 300)); known = -1;
     } catch (e) {                                         // only the connection is gone, or an answer: paused. An answer that was missing before the person did something is no reason any more
      const silent = e instanceof Silent; if (!this.offline && !silent || this.over) throw e; await this.orLost(this.doing);
      if (!this.back && !this.wanted && (this.offline || known === this.takes)) this.pause(this.offline || retry(e as Error)); known = -1;
     }
    }
    return null;
  }
  /** What is done already, for a second start. It names what was read on the screen, so it never gets into the job. */
  private done() { return [...this.state.steps.filter((s) => s.kind !== "person").slice(-20).map((s) => (s.kind === "answer" ? `# you already answered: ${s.text.slice(0, 1500)}` : s.text)), "# the person may have changed something on the screen since, look at it first"]; }

  /** Also at what a step did that may have arrived, or went out only partly. */
  protected looked() { this.half = ""; this.leaving = false; this.unseen = []; }

  /** What the machine says about its controls, or null. It comes on top of the picture, so a machine that says nothing, or too late, holds nothing up: after three late answers in a row it is not asked again. `beside`: what is waited for anyway. */
  private async says(what: string, ms: number, beside: Promise<unknown> = Promise.resolve()): Promise<string | null> {
    if (!this.machine.controls || this.late > 2) return null;
    const t = performance.now(), over = beside.then(() => wait(GRACE), () => {}).then(() => "late" as const), said = await Promise.race([this.machine.controls(what, ms).catch(() => null), over]);
    if (said === undefined) { this.late = Infinity; return null; }      // not a machine that could say it
    const late = said === "late" || said === null && performance.now() - t >= ms - 20 || !!said && tooLate(said);
    if ((late || said === null) && !this.mute) { this.mute = true; this.jot("control", "The machine did not say which controls are on its screen. Then only the picture counts"); }
    this.late = late ? this.late + 1 : 0; return late ? null : said;
  }
  private late = 0; private mute = false;
  private keyboard(at: Focus["clicked"], beside?: Promise<unknown>) { return this.says(`keyboard${at ? ` ${at.join(" ")}` : ""}`, KEYS, beside).then(readKeyboard); }
  /** Where the keyboard is before `text` goes out, and why to ask because of that. */
  private async keyboardFor(text: string, { clicked, typed }: Pick<Focus, "clicked" | "typed"> = this.focus, keys = this.keyboard(clicked)) {
    let k = await keys; const why = () => (this.state.mode === "all" ? "" : elsewhere(k, clicked, typed, text));
    if (why()) { await wait(120); k = await this.keyboard(clicked) ?? k; }      // right after a click a program may still be on its way
    return { secret: k?.focus?.kind === "password", why: why(), at: JSON.stringify(k?.focus) };
  }

  /** Several steps for one line, each with a check of its own. */
  private async each(lines: string[], gone: () => boolean) {
    for (const [i, l] of lines.entries()) {
      if (gone()) return "stopped";
      const why = await this.step(l); if (why) return i && why.startsWith(STALE) ? `${CUT}: ${i} of its ${lines.length} keys went out${why.slice(STALE.length)}` : why;
    }
    return "";
  }
  /** One line of the engine. The next one comes only after this one has an answer. `on`: the picture its place is meant for, if that may be an older one. */
  private async step(line: string, on?: Picture): Promise<string> {
    const takes = this.takes, gone = () => this.over || takes !== this.takes || !!this.wanted || this.state.status !== "running";
    if (gone()) return "stopped";
    this.recalled = this.leaving = false; this.going = this.by = "";
    this.nth++; const several = presses(line); if (several) return this.each(several, gone);
    let s = readStep(line, this.writes);
    if (typeof s === "string") return this.miss(s);
    if (this.real && s.events.filter((e) => e.t === "key" && e.down && !MODIFIERS.includes(e.key)).length > 1) return this.miss("Only one key at a time can be pressed here, with ctrl, alt, shift or super.");
    // On a real computer each Enter and each Tab is a step of its own: it can send something, or lead to another field.
    if (this.real && s.act?.do === "type" && /[\n\t]/.test(s.act.text)) { const c = this.writes ? null : COMPOSED.exec(s.act.text); return c ? this.miss(`“${c[0]}” cannot be typed here: ${ONLY_US}.`) : this.each(s.act.text.split(/([\n\t])/).filter(Boolean).map((t) => (t === "\n" ? "press enter" : t === "\t" ? "press tab" : `type "${t.replace(/["\\]/g, "\\$&")}"`)), gone); }
    if (s.ms) await this.rest(s.ms, gone);
    if (s.look) { this.old = null; const p = await this.rest(800, gone, 250), read = this.text(p), [words, said] = await Promise.all([read, this.says("look", LOOKS, read)]); this.brain.look(p, words, tellControls(readControls(said), words)); }
    if (s.expect) {
      const text = s.expect, old = this.old, limit = s.limit, almost = async (p: Picture) => !limit && !!old && nearly(old, await this.text(p), text), there = async (p: Picture) => shows(await this.text(p), text, this.echo), was = s.limit || !old ? 0 : written(old, text).length;
      const more = async (p: Picture) => await there(p) && (!was || written(await this.text(p), text).length > was) || await almost(p), p = await this.rest(s.limit ?? (was ? 1500 : 12000), gone, 120, more);
      if (gone()) return "stopped"; if (!await more(p)) return `${STALE}: “${short(text)}” ${await there(p) ? "was on the screen before the last step already, so it proves nothing" : "did not appear"}`;
    }
    if (s.away) {
      const text = s.away, left = async (p: Picture) => !shows(await this.text(p), text), p = await this.rest(2500, gone, 120, left);
      if (gone()) return "stopped"; if (!await left(p)) return `${STALE}: “${short(text)}” is still on the screen`;
    }
    // On a real computer also what only moves the pointer or the view is a step of its own that asks.
    if (this.real && !s.act && s.events[0] && "x" in s.events[0]) { const e = s.events[0]; s = { ...s, act: e.t === "wheel" ? { do: "scroll", text: turned(e.dx, e.dy) } : { do: "move", text: "" }, at: [e.x, e.y], button: "left", count: 1 }; }
    if (!s.act) { const e = s.events[0]; if (gone()) return "stopped"; if (e && "x" in e && !this.inside([e.x, e.y])) return this.miss(OUTSIDE); if (e && !await this.out(s.events, this.size)) { this.size = await this.machine.frame(); return this.unsent("Moved the pointer or the wheel", false); } if (gone()) this.letLoose(); return ""; }

    const t0 = performance.now(), writing = s.act.do === "type", idle = async (p: Picture) => { const t = terminal(await this.text(p)); return !t?.line || t.secret; };
    // Right after a key the picture may still show how it was before: a check needs to see where the text goes.
    // Right after a command its program may ask for a password: what comes next waits until the terminal shows what it is for.
    const before = this.ran && writing ? await this.rest(1500, gone, 60, idle) : performance.now() - this.tapped < 250 && !SHOWS.test(s.keys ?? "") ? await this.rest(250, gone, 60) : await this.machine.frame(), text = keyed(s), read = this.text(before), keys = text === null ? null : this.keyboard(this.focus.clicked, read), seen = await read; let byPlace = !!s.at; this.size = before;
    const way = s.name && s.count === 1 && s.button === "left" ? cell(seen, s.name) : null; if (way) return this.each(way, gone);
    if (s.name) { const at = find(seen, s.name, s.at), place = typeof at === "string" ? s.at : at; if (!place) return this.stale(String(at)); byPlace = typeof at === "string"; s = placed(s, place); }      // with both, the words come first and the place helps out
    if (on && byPlace && s.at && on.seq !== before.seq && (await this.reader.changed(on.jpeg, before.jpeg, { x: s.at[0] - 60, y: s.at[1] - 18, w: 120, h: 36 })).columns > 4) return this.stale("this place looks different by now");
    const l = look(s, seen, this.focus, this.behind); if (!l.facts.dialog) this.behind = seen; l.busy = this.ran && writing && !await idle(before); const at = keys && await this.keyboardFor(text!, this.focus, keys), fills = l.writes || text !== null && s.act!.do !== "enter" && !/^((ctrl|shift|alt)\+)*enter$/.test(s.keys ?? ""), t1 = performance.now();
    if (gone()) return "stopped";
    if (![s.at, s.to].every((p) => !p || this.inside(p))) return this.miss(OUTSIDE);
    if (l.writes && l.facts.secret || fills && at?.secret) { this.stuck = SIGN_IN; this.brain.halt(); return "stopped"; }
    const missing = s.act?.do === "type" && !this.writes ? COMPOSED.exec(s.act.text) : null, refuses = missing && (this.real ? ONLY_US : composes(seen)); if (refuses) return this.miss(`“${missing[0]}” cannot be typed here: ${refuses}.`);
    const free = l.free && !this.real && (this.state.mode !== "ask" || /^page(up|down)$/.test(s.keys!));
    this.by = free ? RULE : ""; let onDisk = false;          // the step is written down as on its way
    try {
      if (!free) {
        // While a question waits there are no new pictures: this one shows the place it is about.
        if (s.at) this.show(before, this.point = [s.at[0] / before.width, s.at[1] / before.height]);
        if (s.at && !l.facts.label) l.facts.cut = await this.reader.cut(before.jpeg, near(s.at, before));
        const verdict = judgeStep(l, s, this.extra.words, [this.state.title, ...this.state.added].join("\n")); for (const why of [this.real && REAL, at?.why]) if (why) { verdict.reasons.push(why); verdict.repeat = verdict.quiet = false; delete verdict.group; }
        const yes = await this.approve(l.facts, s.act!, takes, verdict, { here: l.menu || l.shows, plain: s.act!.do === "scroll" || s.act!.do === "move" }).catch((e) => { if (gone()) return false; throw e; });
        this.point = null;
        if (this.over || takes !== this.takes) return "stopped";
        if (!yes) { this.refused = true; this.brain.halt(); return "refused"; }
      }
      const t2 = performance.now(), risky = !free && (this.needed || this.state.mode === "all" && outside(s, l)), unsent = () => this.unsent(told(s, l), risky);
      this.acting = true;                                  // from here on a takeover waits until it is out
      // Written down before the screen is looked at once more, so that nothing comes between that look and the step.
      if (!free && (this.needed || this.level !== "harmless")) { onDisk = true; await this.keepStep(told(s, l)); }
      if (!free) {
        // The check can take long, and the person longer.
        const then = at && await this.keyboardFor(text!);
        if (fills && then?.secret && !gone()) { this.stuck = SIGN_IN; this.brain.halt(); return "stopped"; }
        if (then?.why && !(at?.why && then.at === at.at)) return this.miss(`The screen changed after the check. ${then.why}.`);
        const now = await this.machine.frame();
        if (now.width !== before.width || now.height !== before.height) return this.miss(RESIZED);
        const other = await this.other(before, seen, now, s); if (other) return this.miss(`The screen changed after the check: ${other}.`);
        if (now.seq !== before.seq && await this.changed(before, now, s, l.box)) return this.miss("The screen keeps changing while the agent works.");
      }
      if (this.over || takes !== this.takes || this.wanted) return "stopped";
      if (this.recalled) return this.miss("The approvals keep changing.");      // one was taken back: it is asked for again
      const t3 = performance.now(); this.sent = before.seq; this.old = seen;
      if (s.act!.do === "type") { this.going = told(s, l); const why = await this.write(s.act!.text, before, seen, s, gone, !!l.term, unsent, risky); if (why) return why; }
      else {
        let events = s.events;
        if ((s.count ?? 1) > 1) {                          // several clicks in a row: the pointer goes first, and if that opens something, none follows
          if (this.real) this.going = `Began: ${told(s, l)}`;
          if (!await this.out([events[0]], before)) return unsent(); events = events.slice(1);
          const other = await this.other(before, seen, await this.machine.frame(), s);
          if (gone()) return "stopped"; if (other) return this.miss(`The screen changed before the click: ${other}.`);
          if (this.recalled) return this.miss("The approvals keep changing.");
        }
        this.going = told(s, l); if (!await this.out(events, before)) return unsent();
        this.echo = s.act!.do === "enter" && this.focus.typed ? written(seen, this.focus.typed) : [];
      }
      this.misses = 0; this.focus = l.focus; this.ran = !!l.term && (s.act!.do === "enter" || s.act!.do === "type" && s.act!.text.endsWith("\n")); onDisk = false; this.settle(); this.note(told(s, l), { by: this.by });
      this.emit("time", { step: line, read: t1 - t0, check: t2 - t1, again: t3 - t2, input: performance.now() - t3 } satisfies Times);
      return "";
    } finally {
      if (onDisk && !this.leaving && !this.half) await this.keepStep("");      // it did not go out after all
      this.acting = false;
      if (this.wanted) this.hold(this.wanted, this.wantedWhy);
      else if (takes !== this.takes) this.letLoose();      // changed by an instruction meanwhile
    }
  }
  /** A line end is the Enter key, and a program can answer it, or the text before it, with a window. So the screen is looked at again before every Enter, and before the text after it. */
  private async write(text: string, before: Picture, seen: Seen, s: Step, gone: () => boolean, term: boolean, unsent: () => string, risky: boolean): Promise<string> {
    let sent = "", last = before, i = 0;
    const stop = (why: string) => { if (!this.over) this.leaving = false; if (sent) { const n = sent.split("\n").length - 1; this.note(`Typed “${short(sent, 60)}”${n ? `, with Enter${n > 1 ? ` ${n} times` : ""}` : ""}, and not the rest`, { by: this.by }); this.focus = { ...this.focus, typed: sent.slice(sent.lastIndexOf("\n") + 1) }; } return why; };
    const cut = (why: string) => stop(this.miss(`“${short(sent, 60)}” was typed, and not the rest. ${why}`, CUT));
    const parts = text.split(/(\n)/).filter(Boolean);
    for (const part of parts) {
      if (i) {                                             // a field that completes words also swallows an Enter that comes too fast
        await wait(i === parts.length - 1 ? 150 : 60);
        const fresh = async (p: Picture) => { const t = terminal(await this.text(p)); return !!t && (t.secret || t.line === ""); }, now = term && part !== "\n" ? await this.rest(1500, gone, 60, fresh) : await this.machine.frame(), much = now.seq !== last.seq && (await this.reader.changed(last.jpeg, now.jpeg, { x: 0, y: 0, w: 1, h: 1 })).all > 0.002;       // less than any window
        const other = term && part !== "\n" ? await fresh(now) ? "" : "the command is still running" : much || term || i === parts.length - 1 ? await this.other(before, seen, now, { ...s, at: undefined, to: undefined }, sent) : ""; last = now;
        const enter = part === "\n" && i === parts.length - 1, words = term || enter ? await this.text(now) : null;
        if (gone()) return stop("stopped"); if (term && words && terminal(words)?.secret) { this.stuck = SIGN_IN; this.brain.halt(); return stop("stopped"); }
        if (this.recalled) return cut("The approvals keep changing.");
        if (other) return cut(`The screen changed: ${other}.`);
        if (enter && words) this.echo = written(words, parts[i - 1].trim());
      }
      for (const [n, run] of (this.writes ? [part] : runs(part)).flatMap((r) => (this.machine.controls && this.late < 3 ? r.split(/(?<=\t)/) : [r])).entries()) {
        // After an Enter or a Tab the rest can go somewhere else, and a field can send the keyboard on by itself before the Enter. Only the machine knows.
        if (sent && (run === "\n" || /[\n\t]$/.test(sent)) && this.machine.controls && this.late < 3) {
          if (sent.endsWith("\t")) await wait(60);
          const { secret, why } = await this.keyboardFor(run === "\n" ? "" : run, { clicked: /[\n\t]/.test(sent) ? undefined : this.focus.clicked, typed: run === "\n" ? /[^\n\t]*$/.exec(sent)![0] : "" });
          if (gone()) return stop("stopped"); if (run !== "\n" && secret) { this.stuck = SIGN_IN; this.brain.halt(); return stop("stopped"); }
          if (why) return cut(`${why}.`);
        }
        if (n && gone()) return stop("stopped"); if (n && this.recalled) return cut("The approvals keep changing.");
        if (!this.writes && COMPOSED.test(run)) {
          const { why, sent: some } = await this.compose(run, async (e) => { const ok = await this.out(e, before); if (ok) this.leaving = true; return ok; }, () => gone() || this.recalled, gone, before), says = `“${run}” cannot be typed here: ${why}.`; if (!this.over) this.leaving = false;
          if (why && some && !this.over) {                 // the letter is known to be out only in part
            this.note(`Began to type “${run}”, and did not finish it`, { by: this.by });
            if (risky) { this.half = `Only a part of a step went out: ${this.going}. It stopped in the middle of “${run}”, and a marked u or its number may stand there: Escape removes it. Please take over, check what the step did, and give back.`; this.brain.halt(); return stop("stopped"); }
          }
          if (why && (gone() || this.over)) return stop("stopped"); if (why === "stopped") return sent ? cut("The approvals keep changing.") : this.miss("The approvals keep changing.");
          if (why) return sent ? cut(says) : this.miss(says, some ? CUT : STALE);
        }
        else if (!await this.out(run === "\n" ? tap("enter") : [{ t: "text", text: run }], before)) return sent && !this.partly ? cut(RESIZED) : unsent();
        sent += run; this.leaving = sent.length < text.length;      // lost or stopped before the rest: a part of it is out
      }
      i++;
    }
    if (!text.endsWith("\n")) this.echo = [];
    return "";
  }
  /** More than a caret looks different, or the screen has another size. */
  private async moved(a: Picture, b: Picture) { return a.seq !== b.seq && (a.width !== b.width || a.height !== b.height || (await this.reader.changed(a.jpeg, b.jpeg, { x: 0, y: 0, w: a.width, h: a.height })).columns > 4); }
  /** The first picture that differs from this one, or null. */
  private async differing(p: Picture, ms: number, off: () => boolean): Promise<Picture | null> {
    for (let now = p, until = performance.now() + ms; performance.now() < until && !off();) {
      now = await this.machine.frame({ after: now.seq, waitMs: 100 }); if (await this.moved(p, now)) return now;
      await wait(10);
    }
    return null;
  }
  /** The screen once it stands still, with all in it that was typed just before, or null if it does not within `ms`. `quiet`: without any input for so long nothing is waited for. */
  private async still(ms = 1500, quiet = 60): Promise<Picture | null> {
    let asked = performance.now(), p = await this.machine.frame(), since = Math.max(this.tapped, asked - quiet);      // a picture shows the screen for sure only as it was when it was asked for
    for (const until = performance.now() + ms; asked - since < 120;) {
      if (asked > until || this.over) return null;       // one look that was asked for after the time still counts: a busy Mac does not make a screen move
      asked = performance.now();
      const next = await this.machine.frame({ after: p.seq, waitMs: Math.max(0, Math.min(40, Math.ceil(since + 120 - asked))) }); if (await this.moved(p, next)) since = performance.now();
      p = next; await wait(10);
    }
    return p;
  }
  /** Types one character that a US keyboard lacks: Ctrl+Shift+U, its number and Space. A program that does not know these keys would take the number for text or shortcuts, and Space for a click. So the number goes out only once the u is on the screen, and Space once the number is there behind it, and neither after another window has opened.
   *  Says why not, or "". `sent`: some of the keys went out. `off`: it is no longer wanted. `left`: also not the rest of it, once the first keys are out. `size`: of the screen the text is meant for. The helper program only looks at it for the pointer. */
  private async compose(c: string, put: (events: HostInput[]) => Promise<boolean>, off: () => boolean, left = off, size?: ScreenSize): Promise<{ why: string; sent: boolean }> {
    const no = (why: string, sent = false) => ({ why, sent }), p = await this.still(); if (!p) return no("the screen does not stand still, so nobody can see whether it arrives");
    const { width, height } = size ?? p, same = async () => { const now = await this.machine.frame(); return now.width === width && now.height === height; }; if (!await same() || p.width !== width || p.height !== height) return no(RESIZED);
    const seen = await this.text(p), why = composes(seen); if (why) return no(why);
    if (off()) return no("stopped");
    if (!await put(["ctrl", "shift"].reduceRight((inner, key) => [{ t: "key", down: true, key }, ...inner, { t: "key", down: false, key }], tap("u")))) return no(RESIZED);
    const number = c.codePointAt(0)!.toString(16), after = ". If a marked u is there or comes up later, Escape removes it"; let last = p, marked = p, first: Seen | null = null, near = false;
    for (let until = performance.now() + 2500; ;) {
      const now = await this.differing(last, Math.min(until - performance.now(), first && !near ? 300 : Infinity), left); if (left()) return no("stopped", true);
      if (!now && first && !near && performance.now() < until) { near = true; if (await this.closer(marked, last, number) && !await this.moved(last, await this.machine.frame())) break; continue; }      // a window may have opened meanwhile
      if (!now) return no(`the program does not show that it takes it${first ? `, and “${number}” may stand somewhere else now` : ""}${after}`, true);
      // It may be something else that is new: a window that has just opened would get what follows.
      const read = await this.text(now), moved = async (box: Box) => (await this.reader.changed(p.jpeg, now.jpeg, box)).columns > 4;
      const other = await this.other(p, seen, now, { events: [] }, "u", false) || (await switched(seen, read, moved) ? "another window is there" : "") || composes(read); if (other) return no(other + after, true);
      if (left()) return no("stopped", true);
      last = now; near = false;
      if (first) { const u = marked; if (await numbered(read, number, [seen, first], async (box) => (await this.reader.changed(u.jpeg, now.jpeg, box)).columns > 1)) break; continue; }      // the digits come up one by one
      const fits = await same(); if (left()) return no("stopped", true);
      if (!fits || !await put([{ t: "text", text: number }])) return no(`the screen size changed${after}`, true);
      first = read; marked = now; until = performance.now() + 2500;
    }
    const fits = await same(); if (left()) return no("stopped", true);
    return fits && await put(tap("space")) ? no("", true) : no(`the screen size changed${after}`, true);
  }
  /** Looks for the number once more, only at the places that have changed since the u: on the whole picture the text recognition leaves out a word now and then. */
  private async closer(u: Picture, d: Picture, number: string): Promise<boolean> {
    const moved = async (box: Box) => (await this.reader.changed(u.jpeg, d.jpeg, box)).columns > 1, size = 32;
    for (let y = 24, places = 0; y < d.height && places < 3 && !this.over; y += size) {
      if (!await moved({ x: 0, y, w: d.width, h: size })) continue;
      let x = 0; while (x < d.width && !await moved({ x, y, w: size, h: size })) x += size;
      const left = Math.max(0, x - 120), top = Math.max(0, y - 40), box = { x: left, y: top, w: Math.min(320, d.width - left), h: Math.min(120, d.height - top) }; places++;
      const [was, is] = await Promise.all([u, d].map(async (p) => this.words(Buffer.from(await this.reader.cut(p.jpeg, box), "base64"))));
      if (await numbered(is, number, [was], (b) => moved({ ...b, x: b.x + left, y: b.y + top }))) return true;
    }
    return false;
  }
  /** What is different by now of the screen a step was judged on, or "". A caret costs nothing: the new picture is read only if more than that has moved. */
  private async other(a: Picture, seen: Seen, b: Picture, s: Step, typed = "", named = true): Promise<string> {
    const moved = async (box: Box) => (await this.reader.changed(a.jpeg, b.jpeg, box)).columns > 4;
    if (a.width !== b.width || a.height !== b.height) return "it has another size";
    if (a.seq === b.seq || !await moved({ x: 0, y: 0, w: a.width, h: a.height })) return "";
    return differs(seen, await this.text(b), [s.at, s.to].filter((p) => !!p), typed, moved, named);
  }
  /** Every input goes out here, for a screen of the size it was meant for. False: the guest has changed that by now, and nothing was pressed, or only a part of it: `partly`. */
  private partly = false;
  private async out(events: HostInput[], on: ScreenSize) {
    this.leaving = true; if (this.real) this.flying = this.going;
    // Any other error means that nobody knows whether it arrived: `leaving` stays. The job ends with that, or the person looks first. An instruction does not answer it.
    try { await this.machine.input(events, on); if (this.real && this.going) this.unseen = [...this.open().filter((u) => u.step !== this.nth), { step: this.nth, seq: this.newest, at: performance.now(), did: this.going }]; this.leaving = false; this.tapped = performance.now(); return true; }
    catch (e) { this.partly = !!(e as { partial?: boolean }).partial; if (!this.partly && (e as Error).message !== RESIZED) { if (this.going && !(this.real && this.half)) this.half = nobodyKnows(this.going); throw e; } this.leaving = false; this.letLoose(); return false; }
    finally { this.flying = ""; }
  }
  private inside([x, y]: [number, number]) { return x >= 0 && y >= 0 && x < this.size.width && y < this.size.height; }
  /** With `there` it waits for that, as long as something moves: a big program may take ten seconds, and a screen that has reacted and then stands still for two, or for three without any reaction, will not change by itself.
   *  Otherwise the model guesses how long something takes. Up to two seconds end early, once the screen has reacted to the last step and stood still for half a second. */
  private async rest(ms: number, gone: () => boolean, quiet = 500, there?: (p: Picture) => Promise<boolean>): Promise<Picture> {
    if (ms > 2000 && !there) { await wait(ms, AbortSignal.any([this.ended.signal, this.turn.signal])); return this.machine.frame(); }
    const until = performance.now() + ms; let asked = performance.now(), last = await this.machine.frame(), known = last.at ?? asked, still = performance.now(), moved = !!there || last.seq !== this.sent;
    // While a newer picture of a connected computer is on its way, nobody knows how its screen looks. So that one is waited for, also after the time is over.
    const behind = () => last.at !== undefined && last.at < until;
    // The rest is over, but at the last look a newer picture was on its way: first the screen of that moment, or a later one, has to be known.
    let need = 0; const caught = () => { const ok = known >= (need || asked); need = ok ? 0 : need || asked; return ok; };
    while (!gone() && (performance.now() < until || behind()) && !(there && known - still > (last.seq === this.sent ? 3000 : 2000) && caught()) && !(moved && known - still >= quiet && caught() && (!there || await there(last)))) {
      const pending = known < asked, left = moved && known - still < quiet ? Math.max(pending ? 30 : 0, still + quiet - performance.now()) : 100;      // the last look is asked for when the quiet time is over
      asked = performance.now();
      const waitMs = Math.max(0, Math.ceil(Math.min(100, left, asked < until ? until - asked : pending ? 100 : 0))); const p = await this.machine.frame({ after: last.seq, waitMs });
      if (p.seq !== last.seq && (await this.reader.changed(last.jpeg, p.jpeg, { x: 0, y: 0, w: 1, h: 1 })).all > 0.003) { still = performance.now(); moved = true; need = 0; }
      last = p; known = p.at ?? asked; if (asked - known > ANSWER) throw new Silent("The new screen of this computer did not arrive within half a minute.");
      await wait(10);
    }
    return last;
  }
  /** The place of the step or an open dialog looks different. Without either, a large part of the screen does. A caret is a line of its own and does not count. */
  private async changed(a: Picture, b: Picture, s: Step, box: Box | null) {
    const c = await this.reader.changed(a.jpeg, b.jpeg, box ?? { x: 0, y: 0, w: 1, h: 1 });
    if (box ? c.columns > 4 : c.all > 0.04) return true;
    return !!s.to && (await this.reader.changed(a.jpeg, b.jpeg, { x: s.to[0] - 60, y: s.to[1] - 18, w: 120, h: 36 })).columns > 4;
  }
  /** After `out` said no. A part that went out may have sent, bought or deleted something, so with a `risky` step the person looks first. */
  private unsent(did: string, risky: boolean) {
    if (!this.partly) return this.miss(RESIZED);
    this.partly = false; this.note(`Only partly: ${did}. The screen size changed in the middle of it`, { by: this.by });
    if (!risky) return this.miss(PARTLY, CUT);
    this.half = `The screen size changed in the middle of a step, and only a part of it went out: ${did}. Please take over, check what it did, and give back.`;
    this.brain.halt(); return "stopped";
  }
  /** The same as `miss`, but the engine may go on without it, so it does not count. */
  private stale(why: string) { this.jot("step", `A step was not carried out: ${why}`); return `${STALE}: ${why}`; }
  /** It did not happen, or with `CUT` only partly, and the engine should look again. The reason follows after a colon, for an engine that can use it. */
  private miss(why: string, word = STALE) {
    if (word !== CUT) this.jot("step", `A step was not carried out: ${why}`);
    // Its answer goes out first: the engine only counts a picture that is newer.
    if (++this.misses < MISSES) { setTimeout(() => void this.machine.frame().then((p) => this.brain.look(p)).catch(() => {}), 30); return `${word}: ${why}`; }
    this.stuck = why; this.brain.halt(); return "stopped";
  }

  protected async watch() {
    let after: number | undefined, shown = 0;
    while (!this.over) {
      try {
        if (!["running", "takeover", "open"].includes(this.state.status)) {
          await wait(100, this.ended.signal);
          continue;
        }
        const p = await this.machine.frame({ after, waitMs: 500 });
        if (p.seq !== after) { after = p.seq; this.brain.look(p); if (this.state.status === "running" && !this.reading) void this.text(p); }
        if (Date.now() - shown >= (this.back ? 40 : this.everyMs) && !this.over) { shown = Date.now(); this.show(p, this.point); }
      } catch { /* a lost machine ends the job elsewhere */ }
      await wait(this.back ? 30 : 60, this.ended.signal);
    }
  }

  protected unpastable(text: string) { if (this.real && !this.writes) return US.test(text) ? "" : `Nothing was pasted: ${ONLY_US}.`; return (this.writes ? WRITES : TYPES).test(text) ? "" : "This text has characters that cannot be typed on a machine, so nothing was pasted."; }
  /** The Finder writes “ü” as two characters. */
  async paste(clipboard: string, lines: () => Promise<"keep" | "join" | null>) { const text = clipboard.normalize("NFC"); if (this.unpasted) { this.unpasted = false; this.missed = 0; } return super.paste(text, lines); }
  private unpasted = false;                                // the notice is only about a text that did not go out at all: the next Paste answers it
  private asks = new WeakSet<Input>();                     // where a pasted text begins that has such a character: can all of it be typed here?
  protected pasted(all: Input[]) { if (!this.writes && all.some(special)) this.asks.add(all[0]); }
  protected breaks = 0;
  private began: { picture: Picture; seen?: Promise<Seen> } | null = null;      // the screen before the person began to type into this field: its name may stand in the field itself, and be gone after the first letter
  private fields: NonNullable<DesktopJob["began"]>[] = [];      // the last of these, as a click or Tab may lead back into a field
  private async secret(now: Seen) {
    if (this.began && hasPassword(await this.fieldBefore(this.began))) return "there is a password field on the screen";
    for (const f of this.fields) if (keepsPassword(await this.fieldBefore(f), now)) return "there is a password field on this page";
    return "";
  }
  private fieldBefore(b: NonNullable<DesktopJob["began"]>) { return (b.seen ??= this.words(b.picture.jpeg)); }
  /** The person's mouse and keys. The place of a key on their keyboard does not matter, only what it writes. */
  protected async pass(events: Input[]) {
    // What came before a pasted text goes out in any case.
    const from = events.findLastIndex((e) => this.asks.has(e)); if (from > 0) { const lost = this.missed; await this.pass(events.slice(0, from)); if (!this.back || lost !== this.missed) return; events = events.slice(from); }
    const picture = await this.machine.frame(), { width, height } = picture, on = this.real ? picture : { width, height }, out: HostInput[] = [];
    const put = async (list: HostInput[]) => { if (this.over) { this.letLoose(); return false; } if (list.length) await this.machine.input(list, on); this.tapped = performance.now(); return true; };
    // Keys and clicks after which the text may go somewhere else.
    const leaves = (e: Input) => e.t === "down" || e.t === "key" && e.down && ((e.mods & 1) > 0 || (e.mods & 2 ? !WITH_CTRL.test(e.key) : !(e.text >= " ") && !STAYS.test(e.key)));
    try {
      if (from >= 0) {
        const why = await this.secret(await this.text(picture)) || composes(await this.text(picture));
        if (why) { this.unpasted = !this.missed; this.held = null; this.letLoose(); return this.inputLost(`Nothing was pasted. The text has a character a US keyboard does not have: ${why}.`); }
      }
      for (const [i, e] of events.entries()) {
        const held = [[2, "ctrl"], [1, "alt"], [8, "shift"]].filter(([bit]) => e.mods & (bit as number)).map(([, k]) => k as string), hold = (down: boolean) => held.forEach((key) => out.push({ t: "key", down, key }));
        if (e.t === "key") {
          if (!e.down) continue;
          if ([...e.text].length === 1 && e.text >= " " && !held.some((k) => k !== "shift")) {
            if (this.real && !this.writes && !US.test(e.text)) { await put(out.splice(0)); this.held = null; this.letLoose(); return this.inputLost(`This character was not typed, and nothing after it: ${ONLY_US}. Please check what arrived before you give back.`); }
            // An Enter or a click just before may have opened the field.
            if (!this.began && !this.real) {
              const rest = [...events.slice(i), ...this.typed], matters = rest.some(special) || !rest.some(leaves);      // in a long text only where a character without a key can follow
              if (out.length) await put(out.splice(0)); this.began = { picture: matters ? await this.still(400, 120) ?? await this.machine.frame() : picture }; this.fields = [...this.fields, this.began].slice(-8);
            }
            if (this.writes || !COMPOSED.test(e.text)) { out.push({ t: "text", text: e.text }); continue; }
            await put(out.splice(0));
            const why = await this.secret(await this.fieldBefore(this.began!)) || (await this.compose(e.text, put, () => this.over)).why;
            if (!why) continue;
            this.held = null; this.unpasted = false; this.letLoose();
            return this.inputLost(`A character a US keyboard does not have was not typed, and nothing after it: ${why}. Please check what arrived before you give back.`);
          }
          const key = PERSON[e.key] ?? (/^F\d+$/.test(e.key) || e.key.length === 1 ? e.key.toLowerCase() : ""); if (!key) continue;
          if (leaves(e)) this.began = null;
          hold(true); out.push({ t: "key", down: true, key }, { t: "key", down: false, key }); hold(false); continue;
        }
        const x = Math.min(width - 1, Math.floor(e.x * width)), y = Math.min(height - 1, Math.floor(e.y * height));
        if (e.t === "wheel") out.push({ t: "wheel", x, y, dx: e.dx / 100, dy: e.dy / 100 });
        else if (e.t === "move") out.push({ t: "move", x, y });
        else {
          if (e.t === "down") { this.began = null; hold(true); this.mouseKeys = [...new Set([...this.mouseKeys, ...held])]; }
          out.push({ t: e.t, x, y, button: (["left", "middle", "right"] as const)[e.button] ?? "left" });
          if (e.t === "up" && !e.buttons) {
            for (const key of this.mouseKeys) out.push({ t: "key", down: false, key });
            this.mouseKeys = [];
          }
        }
      }
      await put(out);
    } catch (e) {
      this.held = null;
      this.letLoose();                                    // a rejected batch may include the mouse up
      if (!(e instanceof Error) || e.message !== "Text needs a US keyboard character.") throw e;
      this.inputLost("This character cannot be typed on a machine. Please check what arrived before you give back.");
    }
  }
}
const special = (e: Input) => e.t === "key" && COMPOSED.test(e.text);
const tap = (key: string): HostInput[] => [true, false].map((down) => ({ t: "key", down, key }));
/** A text in pieces: what the keyboard has at once, every other character by itself. */
const runs = (text: string) => text.split(new RegExp(`(${COMPOSED.source})`)).filter(Boolean);
/** Keys that stay in the field: they delete, select, copy, take back or move the caret. */
const STAYS = /^(Backspace|Delete|ArrowLeft|ArrowRight|Home|End|Shift|Control)$/, WITH_CTRL = /^([acvxyz]|Backspace|Delete|ArrowLeft|ArrowRight|Home|End|Shift|Control)$/i;
const PERSON: Record<string, string> = { Enter: "enter", Backspace: "backspace", Tab: "tab", Escape: "escape", Delete: "delete", Home: "home", End: "end", PageUp: "pageup", PageDown: "pagedown", ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down", " ": "space" };
const near = ([x, y]: [number, number], p: Picture): Box => ({ x: Math.max(0, Math.min(p.width - 240, x - 120)), y: Math.max(0, Math.min(p.height - 160, y - 80)), w: 240, h: 160 });
