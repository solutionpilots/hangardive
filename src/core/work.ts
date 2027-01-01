// What every kind of job has in common: its state, the questions to the person and their answers, taking over, pausing, later instructions and the end.
// Nothing in here knows what the job works on, Electron or the operating system.
import { EventEmitter } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import type { Action, Facts, Input, Outcome } from "./guest.ts";
import type { Ask, Extra, Judge, Opinion, State, Status, Tally } from "./job.ts";
import type { JobFile } from "./files.ts";
import { JobLog, savedLine, type Entry, type Kind, type Logged, type Placed } from "./log.ts";
import type { Usage } from "./models.ts";
import { Veil } from "./logins.ts";
import type { Proof } from "./proof.ts";
import { Numbers } from "./numbers.ts";
import { MODES, sameAction, type Mode, type Verdict } from "./rules.ts";
import { joined, part, tr } from "../text/index.ts";

export const UNANSWERED = tr("work.unanswered");
export const TAKEN = tr("work.taken");
export const INSTRUCTION_LIMIT = 4000;
/** So many requests to models a job may make, both models together, before the person is asked, if they set nothing else. */
export const CALLS = 500;
const atLimit = (limit: number, more: number) => tr("work.atLimit", { n: limit, more });
/** What a job needs to know about a model to count its cost. `price`: USD per million tokens, asked each time, as the person may have entered it meanwhile. Null: nobody knows it. `read` and `write`: of tokens from and into a cache, where known.
 *  `sends`: the provider says the cost of each request. `id`: provider, address and name together, as one name can stand for another model elsewhere. `now`: the model that takes this one's role by now, as the person may have chosen another. */
export type Priced = { name: string; price: () => { input: number; output: number; read?: number; write?: number } | null; sends?: boolean; id?: string; now?: () => Priced };
const UNPRICED: Priced = { name: tr("work.thisModel"), price: () => null };
export const usd = (x: number) => tr("text.usd", { amount: { usd: x } });
const atMoney = (limit: number, cost: number, more: number) => tr("work.atMoney", { limit: { usd: limit }, cost: { usd: cost }, more: { usd: more } });
const noPrice = (name: string, limit: number) => tr("work.noPrice", { name: part(name), limit: { usd: limit } });
/** "unclear": nobody knows whether the last step happened. It is not "failed", which reads as if nothing had happened. */
export const ENDED: Status[] = ["done", "stopped", "failed", "unclear"];
const MOST = 50;                                           // then an approval for the job is asked for again

/** Of several moves in a row only the last one matters. Turns of the wheel add up if they go the same way at the same place. */
export function together(events: Input[]): Input[] {
  const out: Input[] = [];
  for (const e of events) {
    const last = out.at(-1);
    if (e.t === "move" && last?.t === "move") out[out.length - 1] = e;
    else if (e.t === "wheel" && last?.t === "wheel" && e.mods === last.mods && Math.hypot(e.x - last.x, e.y - last.y) < 0.01 && e.dx * last.dx >= 0 && e.dy * last.dy >= 0 && Math.abs(last.dx + e.dx) + Math.abs(last.dy + e.dy) < 5000) out[out.length - 1] = { ...e, dx: last.dx + e.dx, dy: last.dy + e.dy };
    else out.push(e);
  }
  return out;
}

export const PASTE_LIMIT = 4000;
/** Text from the clipboard of the Mac as it can be typed: a tab would leave the field, and a line break at the end would only send something. */
export const typable = (text: string) => text.replace(/\r\n?|[\u2028\u2029]/g, "\n").replace(/\t/g, " ").replace(/[^\P{Cc}\n]/gu, "").replace(/\n+$/, "");
const key = (key: string, code: string, vk: number, text: string, mods = 0): Input[] => [true, false].map((down) => ({ t: "key", down, key, code, vk, text: down ? text : "", repeat: false, mods }));

export const RULE = tr("work.rule");
const ASKS: Record<Action["do"], string> = { click: "work.click", type: "work.type", choose: "work.choose", enter: "work.enter", confirm: "work.confirm", open: "work.open", login: "work.login", attach: "work.attach", press: "work.press", drag: "work.drag", scroll: "work.scroll", move: "work.move" };
const cutTo = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
/** Which buttons a step presses besides what it names: the one that Enter sends a form with, and what else is set off. Nothing of it is cut. */
export function presses(act: Action, f: Partial<Pick<Facts, "choice" | "also" | "own">>): string {
  if (!/^(click|enter|confirm)$/.test(act.do)) return "";
  const names = (f.also ?? []).map(([, t]) => part(tr("text.quoted", { t }))), also = { join: names, by: part(tr("text.and")) }, choice = act.do !== "enter" ? "" : f.own?.includes("choice") ? part(f.choice!) : f.choice;
  return choice ? tr(names.length ? "work.pressesAlso" : "work.presses", { choice, also }) : names.length ? tr("work.alsoPresses", { also }) : "";
}
/** What the Touch ID dialog says. On a machine the text or the shortcut is what matters, not the field. */
const TOUCH: Record<Action["do"], string> = { click: "touch.click", type: "touch.type", choose: "touch.choose", enter: "touch.enter", confirm: "touch.confirm", open: "touch.open", login: "touch.login", attach: "touch.attach", press: "touch.press", drag: "touch.drag", scroll: "touch.scroll", move: "touch.move" };
export function touchReason(act: Action, f: Facts): string {
  const typed = f.screen !== undefined && !f.secret && (act.do === "type" || act.do === "press"), target = cutTo(typed ? (act as { text: string }).text.trim() : f.label, 60);
  return tr(TOUCH[act.do], { target: !typed && f.own?.includes("label") ? part(f.label) : target });
}
/** A question to the person, for the log. */
function asks({ act, facts: f, to, reasons, second, file }: Omit<Ask, "id">): string {
  const host = (() => { try { return new URL(f.page).host; } catch { return ""; } })(), text = "text" in act && act.do !== "login" && act.do !== "attach" && !f.secret ? f.own?.includes("text") ? part(act.text) : cutTo(act.text, 200) : "";
  const label = f.own?.includes("label") ? part(f.label) : cutTo(f.label, 80);      // the app's own words are said whole, so that they can be said in German
  const both = (all: string[]) => ({ join: all, by: part(tr("text.and")) }), more = (s: string) => part(s);
  const what = file ? tr("work.give", { name: file.name, from: more(file.folder ? tr("work.fromFolder", { folder: file.folder }) : ""), site: file.site, inside: more(file.top ? tr("work.inside", { top: file.top }) : ""), form: more(file.to ? tr("work.formSends", { to: both(file.to) }) : "") })
    : joined([tr(ASKS[act.do], { what: part(f.label ? tr("text.quoted", { t: label }) : tr("work.markedPlace")) }), text && act.do !== "open" ? tr("work.typed", { text }) : "", act.do === "login" ? tr("work.fromLogin", { name: act.text }) : "", presses(act, f), host && act.do !== "open" ? tr("work.onHost", { host }) : ""].filter(Boolean), "");
  return tr("work.asked", { what: part(joined([to ? tr("work.mayReceive", { to: both(to) }) : "", what, reasons.length ? tr("work.reasons", { reasons: { join: reasons.map(part), by: ", " } }) : "", second ? tr("work.second", { said: cutTo(second, 300) }) : ""].filter(Boolean), "")) });
}

/** Events: "state" after every change, "screen" for every picture. */
export abstract class Work extends EventEmitter {
  readonly state: State;
  finished: Promise<void> = Promise.resolve();             // set by the constructor of each kind, once it can begin
  protected answer: ((yes: boolean) => void) | null = null;
  /** The last step was one that needs an approval, whether it was given just now or earlier. */
  protected needed = false;
  protected level: Opinion["level"] | null = null;         // what the second model said about the last step, if it was asked
  protected acting = false;                                // no pictures while an approved click is on its way
  protected parkMs: number;                                // a question nobody answers for this long pauses the job
  protected takes = 0;                                     // how often the person took over
  protected wanted: "takeover" | "paused" | null = null;    // waits for the end of a start, a click or a hand-back
  protected wantedWhy = "";
  protected recalled = false;                              // a pause or takeover came after the approval: it no longer counts
  protected judge: Judge | null;                           // without it every click asks
  protected free = 0;                                      // clicks in a row that nobody was asked about
  protected ended = new AbortController();                 // stops model calls together with the job
  protected allowed = new Map<string, { label: string; left: number }>();
  protected receiving = new Set<string>();                 // websites that may get text for the rest of the job
  protected back: (() => void) | null = null;              // set while the person is in control
  protected handedBack: Promise<void> = Promise.resolve();
  protected taken: () => void = () => {};
  protected typed: Input[] = [];
  protected sending: Promise<void> | null = null;
  protected held: Input | null = null;                     // where a mouse button is down
  protected giving = false;
  protected extra: Extra;
  protected why = "";
  protected turn = new AbortController();                   // ends what was planned before a takeover or a new instruction
  protected veil = new Veil();                             // what was filled in stays hidden from both models, until the job ends
  protected numbers: Numbers | null;                       // hides bank and card numbers from both models, if the person wants that. They themselves see everything
  protected missed = 0;                                    // when some input got lost, until the person can have read it

  /** Resolves once nothing can be reached any more, for whatever reason. */
  protected abstract readonly lost: Promise<Error>;
  /** Resolves when it has ended and its disk copy is deleted. */
  protected abstract readonly gone: Promise<unknown>;
  protected abstract ready(): Promise<void>;
  protected abstract work(): Promise<Outcome | null>;
  protected abstract watch(): Promise<void>;
  /** Mouse and keys of the person, on their way to the machine. */
  protected abstract pass(events: Input[]): Promise<void>;
  /** At once: nothing more goes out. */
  protected abstract cut(): void;
  protected abstract end(): void;
  /** What was allowed for a while no longer is. */
  protected letGo() {}
  /** A step waited at a limit and goes on. */
  protected waited() {}
  /** The person was in control and has given back: they have seen what was there. */
  protected looked() {}
  /** The person gives back, and all they did is out: whatever they still hold down is let go before the agent goes on. */
  protected letUp(): Promise<void> { return Promise.resolve(); }
  protected round = 0;                                     // counts what ends a takeover from outside, so that an old Give Back does not end a new one
  /** The agent has stopped and the person can begin. */
  protected quiet() {}

  constructor(title: string, parkMs: number, second: Judge | null, extra: Extra) {
    super();
    this.state = { id: randomUUID(), title, status: "starting", page: "", ask: null, help: "", notice: "", why: "", allowed: [], hosts: [], answer: "", client: extra.client ?? "", added: [], mode: extra.mode ?? "usual", steps: [], times: { started: Date.now() }, ...(extra.noAll ? { noAll: true } : {}) };
    this.extra = extra;
    this.judge = second;
    this.numbers = extra.hide ? new Numbers(() => [extra.hide!.given, title, ...this.state.added]) : null;
    this.parkMs = parkMs;
    this.limit = extra.calls ?? CALLS;
    this.money = extra.money ?? null;
    this.jot("control", extra.client ? tr(extra.connected ? "work.handedConnected" : "work.handedNamed", { client: extra.client }) : tr(extra.noAll ? "work.bySchedule" : "work.byYou"));
    this.jot("instruction", title); this.jot("control", tr("work.questions", { mode: part(MODES[this.state.mode]) }));
  }

  private limit: number;                                   // of model calls, raised only by `goOn`
  private money: number | null;                            // the same in USD, null if there is none
  private blind: Priced | null = null;                     // a request whose cost nobody knows: with a limit in money the person hears of it
  private full = "";                                       // what the job says while it is paused at a limit
  private lift = () => {};                                 // what Continue does about it
  /** Paused at a limit, so only Continue goes on. */
  get atLimit() { return !!this.full && this.state.status === "paused" && this.state.notice === this.full; }
  protected pauses = 0;                                     // the number of the last pause: Continue counts only for that one
  private checking = false;                                // a step is with the second model
  protected waits = false;                                 // and waits at a limit: what is planned stays, unless the person does something
  private stopAt(notice: string, lift: () => void): never { this.lift = lift; this.pause(this.full = notice); throw new Error(notice); }
  /** Every request to a model of this job is counted here right before it goes out. At a limit none goes out: the job pauses, and this throws.
   *  What it returns takes in what the request took. */
  spend(which: "acts" | "checks", of: Priced = UNPRICED): (u: Usage) => void {
    const none: Tally = { calls: 0, tokens: 0, cost: 0, unpriced: 0, guessed: 0 }, used = this.state.used ?? { acts: none, checks: none };
    const step = this.extra.calls ?? CALLS;
    // The app has its say first: a job whose time is over asks no model again.
    if (this.extra.still) { this.extra.still(); if (this.over) throw new Error("stopped"); }
    if (used.acts.calls + used.checks.calls >= this.limit) this.stopAt(atLimit(this.limit, step), () => { this.limit += step; });
    if (this.money !== null) {
      const unknown = this.blind ?? (of.sends || of.price() ? null : of), cost = used.acts.cost + used.checks.cost, more = this.extra.money!;
      if (unknown) this.stopAt(noPrice(unknown.name, this.money), () => {
        this.blind = null;
        const now = unknown.now?.() ?? unknown; if ((now.id ?? now.name) !== (unknown.id ?? unknown.name) || now.price()) return;      // another model: the person hears of it before it is asked
        this.money = null; this.note(tr("work.moneyGone", { name: part(unknown.name) }));
      });
      if (cost >= this.money - 1e-9) this.stopAt(atMoney(this.money, cost, more), () => { this.money! += more; });
    }
    this.set({ used: { ...used, [which]: { ...used[which], calls: used[which].calls + 1 } } });
    return (u) => this.took(which, of, u);
  }
  private took(which: "acts" | "checks", of: Priced, { input, output, cost, guessed, read = 0, write = 0 }: Usage) {
    const used = this.state.used!, was = used[which], price = of.price(), tokens = input + output, sent = of.sends ? cost : undefined;
    // A cache price nobody knows is taken at its upper limit: a read as other input, a write at twice that.
    const counted = price ? ((input - read - write) * price.input + read * (price.read ?? price.input) + write * (price.write ?? 2 * price.input) + output * price.output) / 1e6 : null;
    const known = sent ?? counted ?? (tokens ? null : 0), most = sent === undefined && !!price?.input && (!!read && price.read === undefined || !!write && price.write === undefined);
    if (known === null && this.money !== null) this.blind = of;
    this.set({ used: { ...used, [which]: { ...was, tokens: was.tokens + tokens, cost: was.cost + (known ?? 0), unpriced: was.unpriced + (known === null ? 1 : 0), guessed: was.guessed + (guessed && tokens ? 1 : 0), ...(most ? { most: (was.most ?? 0) + 1 } : {}) } } });
    if (this.kept) this.kept = { ...this.kept, used: this.state.used };       // a request may end after the job
  }

  private journal = new JobLog();
  /** Goes up with every line that should be written down soon. */
  get logged() { return this.journal.marks; }
  /** One line for the log of the job. What a saved login filled in is never in it. */
  jot(what: Kind, text: string, by = "") { try { this.journal.add({ at: Date.now(), what, text: this.veil.over(text), ...(by ? { by: this.veil.over(by) } : {}) }); } catch (e) { console.error("a line of the log is missing:", (e as Error).message); } }      // never a reason to hold up a job
  /** A login filled something in: it goes out of the lines before, too, and out of what is already written down. */
  protected async veiled() { const n = this.logged; this.journal.hide((t) => this.veil.over(t)); if (this.logged !== n) await this.writeDown(); }
  /** Why the step on its way may run, for the log. */
  protected by = "";
  /** What happened so far, for the person. `more`: what the log says in place of that, and who decided it. */
  protected note(text: string, more: Partial<Entry> = {}) { this.jot(more.what ?? "step", more.text ?? text, more.by); this.set({ steps: [...this.state.steps, { text, kind: "step" as const }].slice(-300) }); }
  protected get over() { return this.state.status === "stopping" || ENDED.includes(this.state.status); }
  protected set(change: Partial<State>) {
    if (change.answer) this.jot("answer", change.answer);
    if (change.answer !== undefined) this.state.times = { started: this.state.times!.started, ...(change.answer ? { answered: Date.now() } : {}) };
    Object.assign(this.state, change); this.emit("state", this.state);
  }
  private onWay = ""; private doubt = "";
  /** A step with an effect of which nobody knows the outcome yet, or ever will. Each time the job is written down, this goes with it. */
  get openStep() { return this.veil.over(this.onWay || this.doubt); }
  /** The step on its way has its outcome. `doubtful`: the job goes on, but nobody knows whether that step happened. */
  protected settle(doubtful = "") { this.onWay = ""; if (doubtful) this.doubt = doubtful; }
  /** Before a step with an effect goes out, it is written down, for the case that the app ends now. No job waits long for that, and Stop not at all. */
  protected async keepStep(step: string) {
    this.onWay = this.forPerson(step); await this.writeDown();
  }
  private async writeDown() {
    if (!this.extra.keepStep) return; const done = new AbortController();
    try { await Promise.race([this.extra.keepStep(this.openStep), sleep(2000, undefined, { signal: AbortSignal.any([done.signal, this.ended.signal]) })]); }
    catch { /* the job goes on; the app says that it cannot save */ } finally { done.abort(); }
  }

  protected async main() {
    let status: Status = "done", why = "", unclear: string | undefined;
    try {
      await this.ready();
      if (this.over) throw new Error("stopped");
      this.set({ status: "running" });
      void this.watch();
      const last = await this.work();
      // It may have happened. That is said in every case, also when the person pressed Stop meanwhile.
      if (last?.result === "unknown") { status = "unclear"; why = tr("work.unclear"); unclear = last.step ?? ""; }
      if (last?.result === "refused") { status = "stopped"; why = tr("work.refused"); }
    } catch (e) { status = "failed"; why = this.over ? "" : (e as Error).message; }
    if (this.state.status === "stopping" && status !== "unclear") { status = "stopped"; why = this.ending; }
    this.answer = null;
    this.set({ status: "stopping", ask: null, help: "" });
    this.end();
    await this.gone;
    this.allowed.clear(); this.receiving.clear(); this.letGo();
    this.jot("control", joined([tr({ done: "work.done", stopped: "work.stopped", failed: "work.failed", unclear: "work.outcomeUnclear" }[status as "done"]), unclear || why].filter(Boolean) as string[], ", "), unclear && this.by);
    this.set({ status, why, allowed: [], times: { ...this.state.times!, ended: Date.now() }, ...(unclear === undefined ? {} : { unclear }) });
    this.outside = this.state.proof && this.forModels(this.state.proof); this.outsideNames = new Map((this.state.files ?? []).map((f) => [f.id, this.forModels(f.name)])); this.kept = this.hidden();
    this.numbers?.clear(); this.veil.clear();              // others may keep a finished job for its result, but not what it filled in
  }

  /** Everything of the page goes to a model only through here. */
  protected forModels<T>(x: T): T { return this.veil.over(x, "", this.numbers ?? undefined); }

  /** What the app keeps of a page for the person, such as quotes: without what a saved login filled in, but with whole numbers, so that `forModels` still finds each one if a part of it goes to a model or another program. */
  protected forPerson<T>(x: T): T { return this.veil.over(x, "", this.numbers ?? undefined, true); }

  /** For the list of earlier jobs, which is written to disk: without what a saved login filled in, also if a page or a model repeated it. */
  listed(): State & Logged { return this.kept ?? this.hidden(); }
  private kept: State & Logged | null = null;
  /** What the app can show for the answer, for another program. That is often a model itself, so bank and card numbers are hidden from it as from the models of the job. */
  forPrograms(): Proof | undefined { return this.kept ? this.outside : this.state.proof && this.forModels(this.state.proof); }
  private outside: Proof | undefined;
  private outsideNames = new Map<string, string>();
  /** The person has saved a file, also after the job has ended, or the app has put it into a folder of theirs. */
  savedFile(id: string, to?: Placed) {
    for (const s of [this.state, ...(this.kept ? [this.kept] : [])]) s.files = s.files?.map((f) => (f.id === id ? { ...f, saved: true, ...to } : f));
    // After the end nothing hides any more what a saved login filled in: the name is then the one that is kept.
    const line = savedLine((this.kept ?? this.state).files?.find((f) => f.id === id)?.name, to); if (this.kept) this.kept.log = [...(this.kept.log ?? []), line]; else this.jot(line.what, line.text);
    this.emit("state", this.state);
  }
  /** What a machine saved for folders of the person has arrived there, or is kept with the answer. */
  delivered({ files, notes }: { files: JobFile[]; notes: string[] }) {
    if (files.length) this.set({ files: [...this.state.files ?? [], ...files.map((f) => ({ ...f, name: this.forPerson(f.name) }))] });
    for (const n of notes) this.note(this.forPerson(n));
  }
  /** What another program learns of the files that arrived: never their content, their website or a path on this Mac. */
  filesForPrograms() {
    return (this.state.files ?? []).filter((f) => !f.why).map((f) => { const name = this.kept ? this.outsideNames.get(f.id) ?? "" : this.forModels(f.name); return { name, type: /\.([^. <>]{1,16})$/.exec(name)?.[1]?.toLowerCase() ?? "", bytes: f.size, saved: !!f.saved }; });     // the type is read from the name as it goes out
  }
  private hidden(): State & Logged { const s = this.state, v = (t: string) => this.veil.over(t); return Object.assign(this.journal.read(), structuredClone({ ...s, ...(s.attached ? { attached: s.attached.map((f) => ({ ...f, name: v(f.name) })) } : {}), title: v(s.title), client: v(s.client), why: v(s.why), answer: v(s.answer), ...(s.unclear === undefined ? {} : { unclear: v(s.unclear) }), ...(s.proof ? { proof: this.veil.over(s.proof) } : {}), ...(s.files ? { files: s.files.map((f) => ({ ...f, name: v(f.name), site: v(f.site), ...(f.as ? { as: v(f.as) } : {}) })) } : {}), steps: s.steps.map((x) => ({ ...x, text: v(x.text), ...(x.proof ? { proof: this.veil.over(x.proof) } : {}) })) })); }

  /** A model may take long. A lost VM or Stop does not wait for it. */
  protected orLost<T>(p: Promise<T>): Promise<T> { return Promise.race([p, this.lost.then((e) => { throw e; })]); }
  /** For models: also ends when the person takes over or changes the job, and does not wait for a model that ignores that. */
  protected thisTurn<T>(ask: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const signal = AbortSignal.any([this.ended.signal, this.turn.signal]);
    return this.orLost(Promise.race([ask(signal), new Promise<never>((_, no) => signal.addEventListener("abort", () => no(new Error("no longer needed")), { once: true }))]));
  }
  protected newTurn(why: string) { this.takes++; this.why = why; this.turn.abort(); this.turn = new AbortController(); }
  protected untilBack() { return Promise.race([this.handedBack, this.lost.then((e) => { throw e; })]); }

  protected async askForHelp(help: string, login = "") {
    const taken = new Promise<void>((r) => (this.taken = r));
    this.jot("control", tr("work.askedHelp", { help: part(help) })); this.set({ status: "waiting", help, login });
    const park = this.parkLater();
    try { await Promise.race([taken, this.lost.then((e) => { throw e; })]); } finally { clearTimeout(park); }
  }
  /** The answer is there. For a while everything stays as it is: the person can ask more, take over, or finish. True: go on. */
  protected async stay(): Promise<boolean> {
    const ms = this.extra.linger ?? 0; if (!ms || this.over) return false;
    if (this.wanted) return true;
    this.letGo(); let t: ReturnType<typeof setTimeout> | undefined;
    const more = new Promise<boolean>((r) => { this.taken = () => r(true); this.close = () => r(false); t = setTimeout(() => r(false), ms); });
    this.set({ status: "open" });
    try { return await Promise.race([more, this.lost.then(() => false)]) && !this.over; } finally { clearTimeout(t); this.close = null; }
  }
  private close: (() => void) | null = null;
  /** An answer that was given stays in the thread when the job goes on. */
  protected turned(): Partial<State> { return this.state.answer ? { steps: [...this.state.steps, { text: this.state.answer, kind: "answer" as const, ...(this.state.proof ? { proof: this.state.proof } : {}) }].slice(-300), answer: "", proof: undefined } : {}; }
  protected parkLater() { return setTimeout(() => this.pause(UNANSWERED), this.parkMs); }

  /** The person takes mouse and keyboard. The agent does nothing until they hand back. */
  take() { if (this.state.status !== "starting") this.hold("takeover", ""); }
  /** The agent does nothing until `resume`, or at the limit of model calls until `goOn`. An open question goes away; afterwards it looks again and asks anew. */
  pause(why: string) { this.hold("paused", why); }
  resume() {
    if (this.atLimit) return;                              // waking up, unlocking and the like do not end this one
    if (this.wanted === "paused") this.wanted = null;
    if (this.over || this.state.status !== "paused") return;
    this.jot("control", tr("work.continued")); const back = this.back!;
    this.back = null;
    this.set({ status: "running", notice: "" });
    back();
  }
  /** The person pressed Continue in the app. At a limit that allows as much again as the job began with, or without a price drops the limit in money.
   *  `pause`: the number of the pause they saw. A press that comes late never ends a later one. */
  goOn(pause = this.state.pause) {
    if (this.state.status !== "paused" || pause !== this.state.pause) return;
    if (this.atLimit) { this.full = ""; this.lift(); }
    this.resume();
  }
  protected hold(how: "takeover" | "paused", why: string) {
    if (this.over) return;
    if (this.checking && how === "paused" && why === this.full) this.waits = true;      // the step is not thrown away
    if (this.state.status === "paused" && how === "takeover") {
      if (this.waits) this.newTurn(TAKEN); else this.why = TAKEN;
      this.jot("control", tr("work.tookOver"));
      return this.set({ status: "takeover", notice: "" });
    }
    this.letGo();
    if (this.back && !this.giving) return;                 // already in control, or already paused
    if (this.acting) this.recalled = true;                 // too late only if the click has already left
    if (this.acting || this.giving || this.state.status === "starting") {
      if (this.wanted !== "takeover") { this.wanted = how; this.wantedWhy = why; }
      return;
    }
    this.wanted = null;
    if (!this.waits) this.newTurn(how === "takeover" ? TAKEN : tr("work.paused"));
    this.handedBack = new Promise((r) => (this.back = r));
    this.quiet();
    this.missed = 0; this.jot("control", how === "takeover" ? tr("work.tookOver") : tr("work.pausedWhy", { why: part(why) }));
    this.set({ ...this.turned(), status: how, ask: null, help: "", notice: why, ...(how === "paused" ? { pause: ++this.pauses } : {}) });
    this.taken();
    const answer = this.answer; this.answer = null; answer?.(false);
  }
  give() {
    if (this.over || this.state.status !== "takeover") return;
    if (this.giving) return;
    this.giving = true;
    if (Date.now() - this.missed > 2000) this.missed = 0;
    // Whatever the person did before this moment still arrives, and no mouse button stays down. Then the agent goes on.
    if (this.held) this.typed.push({ ...this.held, t: "up", buttons: 0 } as Input);
    this.held = null;
    const { round } = this;
    void this.sendInput().then(() => (round === this.round ? this.letUp() : undefined)).then(() => {
      const back = this.back;
      this.giving = false;
      if (round !== this.round || this.over || !back || this.state.status !== "takeover") return;      // a connection that was lost meanwhile has paused the job
      // They think it arrived. So they stay in control, see the notice, and hand back again.
      if (this.missed) { this.missed = 0; return this.set({ status: "takeover" }); }
      const { openStep } = this; this.back = null; this.onWay = this.doubt = ""; this.looked(); this.jot("control", tr("work.gaveBack"));
      this.set({ status: "running", notice: "" });
      if (openStep) void this.keepStep("");                // they have looked at it: that is written down, too
      if (this.wanted) this.hold(this.wanted, this.wantedWhy);      // a pause that came while they were handing back
      back();
    });
  }
  /** Mouse and keys from the person. Counts only while they are in control. */
  input(events: Input[]) {
    if (this.over || this.state.status !== "takeover" || this.giving) return;
    if (this.typed.length + events.length > 2000 + this.pasting) return this.inputLost();
    for (const e of events) {
      this.typed.push(e);
      if (e.t === "down") this.held = e;
      if (e.t === "move" && this.held) this.held = { ...this.held, x: e.x, y: e.y } as Input;
      if (e.t === "up" && !e.buttons) this.held = null;
    }
    void this.sendInput();
  }
  /** Types text from the clipboard of the Mac, only because the person in control pressed the button for it. `lines`: asks what to do with line breaks, as in a form or a chat they can send. */
  async paste(clipboard: string, lines: () => Promise<"keep" | "join" | null>) {
    const mine = this.back, may = () => !this.over && !!this.back && this.back === mine && this.state.status === "takeover" && !this.giving;
    if (!may()) return;
    let text = typable(clipboard);
    const no = this.pasting ? tr("work.stillTyping") : !text ? tr("work.noClipboard") : [...text].length > PASTE_LIMIT ? tr("work.tooLong", { n: PASTE_LIMIT }) : this.unpastable(text);
    if (no) return this.set({ notice: no });
    if (text.includes("\n")) { const how = await lines(); if (!how || !may() || this.pasting) return; if (how === "join") text = text.replace(/\s*\n\s*/g, " "); }
    if (!this.missed) this.set({ notice: "" });
    const all = [...text].flatMap((c) => (c === "\n" ? key("Enter", "Enter", 13, "\r", this.breaks) : key(c, "", 0, c)));
    this.pasting = all.length; this.pasted(all); this.typed.push(...all);
    void this.sendInput();
  }
  /** A pasted text on its way into the queue. */
  protected pasted(_: Input[]) {}
  /** Why this text cannot be typed here, or "". */
  protected unpastable(_: string) { return ""; }
  /** The keys held for a line break. With Shift most chats begin a new line and do not send. */
  protected breaks = 8;
  private pasting = 0;                                     // so much more than usual may wait to go out

  /** Never silently: the person may have typed something that matters. */
  inputLost(notice = tr("work.lostClicks")) {
    if (this.over || !this.back) return;
    this.missed = Date.now();
    this.typed = []; this.pasting = 0;                     // the rest would arrive without its beginning
    this.set({ notice });
  }
  protected sendInput(): Promise<void> {
    return this.sending ??= (async () => {
      while (!this.over && this.typed.length) {
        // The browser takes a whole frame for each event, and a trackpad sends more than that. So what came in meanwhile goes out as one.
        const next = this.typed.splice(0, 200), all = together(next); this.pasting = Math.max(0, this.pasting - next.length);
        try { await this.pass(all); }
        catch {                                              // a lost channel ends the job elsewhere
          this.inputLost();
        }
      }
      this.typed = []; this.pasting = 0;
    })().finally(() => { this.sending = null; });
  }

  /** The one place that lets a step happen: approved for the job, harmless, or the person says yes. `here`: it stays where it is and sends nothing. `has`: a saved login, which always asks. `plain`: nothing a second model could say more about. */
  /** `file`: the step gives a website a file of the person, and this is what the question shows of it. The person is asked every time, whatever else is allowed. */
  protected async approve(facts: Facts, act: Action, takes: number, verdict: Verdict, { here, plain, file, ...login }: { here: boolean; plain?: boolean; has?: Ask["has"]; file?: Ask["file"] }): Promise<boolean> {
    this.needed = this.state.mode !== "all" || "has" in login || !!file; this.level = null;
    this.by = ""; const go = (by: string) => { this.by = by; return (this.acting = true); };
    if (this.state.mode === "all" && !("has" in login) && !file) return go(tr("work.allAllowed"));
    if (this.state.mode === "ask" && !verdict.reasons.length) verdict.reasons.push(tr("work.askAll"));
    if (verdict.quiet && this.state.mode === "usual" && !("has" in login)) { this.needed = false; return go(RULE); }
    const same = verdict.group ?? sameAction(facts, act), known = verdict.repeat ? this.allowed.get(same) : undefined;
    let second: Opinion | null = null;
    if (this.judge && !plain && !("has" in login)) {
      this.checking = true;
      try {
        for (;;) {
          second = await this.thisTurn((signal) => this.judge!(this.forModels(facts), signal, this.numbers ? this.forModels(act) : act)).catch((e) => { if (takes !== this.takes || this.waits) return null; throw e; });
          if (this.over || takes !== this.takes || !this.waits) break;
          // At a limit the step is not planned again: after Continue it gets its check. Whether the page is still the same is then looked at as after a question.
          while (this.back) await this.untilBack();
          if (this.over || takes !== this.takes) break;
          this.waits = false; this.waited();
        }
      } finally { this.checking = this.waits = false; }
    }
    if (this.over || takes !== this.takes) return false;
    this.level = second?.level ?? null;
    // A click that only shows something on the same website sends nothing away. There it is enough that it is harmless, whether or not the job needs it.
    const shows = (act.do === "click" || facts.screen !== undefined) && second?.level === "harmless" && !verdict.reasons.length && here;
    const fits = !second || (second.covered && second.level !== "severe");
    // Level 2, approved for the job: runs if the second model finds that it still fits. Taken back meanwhile: asks.
    if (known && fits && this.allowed.get(same) === known && known.left-- > 0) return go(tr("work.hadAllowed"));
    // Level 1: no rule objects, and the second model finds it harmless and, unless it only shows something, part of the job.
    const tired = this.free >= MOST;
    if (second?.level === "harmless" && (second.covered || shows) && !verdict.reasons.length && !tired) { this.free++; this.needed = false; return go(tr("work.harmless")); }
    if (second?.level === "severe") { verdict.heavy = true; verdict.repeat = false; }
    if (tired) verdict.reasons.push(tr("work.tired", { n: MOST }));
    this.free = 0;
    this.askedFor = same;
    // A question about a file is shown as it is: the words for saved logins in place of a name or a website would mislead. It goes to no model. The log has the name and the website, through the veil like every line.
    if (!await this.question({ facts: file ? facts : this.veil.over(facts), act, second: second?.why ?? "", ...login, ...(file ? { file } : {}), ...verdict }, takes)) return (this.acting = false);
    return go(tr("work.allowed"));
  }
  /** Asks the person and waits for the answer. No, if the job went on without it. */
  protected async question(ask: Omit<Ask, "id">, takes: number): Promise<boolean> {
    const park = this.parkLater(); this.jot("approval", asks(ask)); let open = true;
    const yes = await new Promise<boolean>((resolve, reject) => {
      const shut = () => { if (open && !this.told) this.jot("approval", tr("work.gone")); open = this.told = false; };
      this.answer = (yes) => { shut(); resolve(yes); };
      void this.lost.then((e) => { if (open) shut(); reject(e); });                         // nobody is left to click: the question goes away
      this.set({ status: "waiting", ask: { id: randomUUID(), ...ask } });
    }).finally(() => clearTimeout(park));
    if (this.over || takes !== this.takes) return false;
    this.set({ status: "running", ask: null });
    return yes;
  }

  /** The person's answer. It counts only for the question that is open right now. `present`: just confirmed with Touch ID or password.
   *  `forJob`: the same action needs no further question in this job. */
  reply(ask: string, yes: boolean, present = false, forJob = false) {
    if (this.state.ask?.id !== ask || !this.answer) return false;
    if (yes && this.state.ask.heavy && !present) return false;
    if (yes && forJob) {
      if (!this.state.ask.repeat) return false;
      const { facts, group, to } = this.state.ask;
      if (to) for (const site of to) this.receiving.add(site);
      else this.allowed.set(this.askedFor, { label: group ?? facts.label, left: MOST - 1 });
      this.listAllowed();
    }
    const answer = this.answer; this.told = true;
    this.jot("approval", yes !== true ? tr("work.youRefused") : tr(forJob ? this.state.ask.heavy ? "work.allowedJobTouch" : "work.allowedJob" : this.state.ask.heavy ? "work.allowedTouch" : "work.allowed"));
    this.answer = null;                                    // one answer per question
    this.acting = yes === true && !this.state.ask.to;      // from here on a takeover or pause waits for the result. Who may get text is no approval of the step yet
    answer(yes === true);
    return true;
  }

  private told = false;                                    // the answer to the open question is in the log
  protected askedFor = "";
  /** A later instruction. Both models see it together with the job; nothing already approved for the job stays approved. */
  instruct(text: string, from = "") {
    const t = text.trim();
    if (this.over || !t || text.length > INSTRUCTION_LIMIT || this.state.added.length >= 20) return false;
    this.forget(); this.letGo();
    if (this.acting) this.recalled = true;
    // An open question and a step still being planned belong to the old job. The agent looks again.
    this.newTurn(this.state.status === "takeover" ? TAKEN : tr("work.newInstruction"));
    const answer = this.answer; this.answer = null;
    const so = this.turned(); this.jot("instruction", t, from && tr("work.from", { from }));
    this.set({ ...so, steps: [...(so.steps ?? this.state.steps), { text: this.veil.over(t), kind: "person" as const }].slice(-300), added: [...this.state.added, t], ask: null, help: "", ...(["waiting", "open"].includes(this.state.status) ? { status: "running" as const } : {}) });
    answer?.(false); this.taken();
    return true;
  }
  /** The person wants more or fewer questions from now on. `why`: it was not the person, but a rule of the app. What was planned, asked or allowed before belongs to the old mode; the agent looks again. */
  setMode(mode: Mode, why = "") {
    if (this.over || mode === this.state.mode || mode === "all" && this.extra.noAll) return;
    this.forget(); this.letGo();
    if (this.acting) this.recalled = true;
    if (!this.back || this.waits) this.newTurn(tr("work.modeChanged"));
    const answer = this.answer; this.answer = null; this.jot("control", why ? tr("work.questionsBecause", { mode: part(MODES[mode]), why: part(why) }) : tr("work.questions", { mode: part(MODES[mode]) }));
    this.set({ mode, steps: [...this.state.steps, { text: why ? tr("work.modeWhy", { mode: part(MODES[mode]), why: part(why) }) : MODES[mode], kind: why ? "step" as const : "person" as const }].slice(-300), ...(this.state.ask ? { ask: null, status: "running" as const } : {}) });
    answer?.(false);
  }
  /** Passwords and codes that were filled in, taken out of what the person wrote and of what was done before a model gets it. */
  hide<T>(x: T): T { return this.veil.own(x); }
  protected listAllowed() { this.set({ allowed: [...[...this.allowed.values()].map((a) => a.label), ...[...this.receiving].map((site) => tr("work.textTo", { site }))] }); }
  /** Takes back every approval for the rest of the job, also for a click that has not left yet. */
  forget() {
    if (this.over || !this.allowed.size && !this.receiving.size) return;
    this.allowed.clear(); this.receiving.clear();
    if (this.acting) this.recalled = true; this.jot("control", tr("work.takenBack"));
    this.listAllowed();
  }

  /** The relay tells which site the browser reaches for. */
  contacted(host: string, allowed: boolean) {
    const kind = allowed ? "reached" : "refused", known = this.met[kind], line = allowed ? host : tr("work.blocked", { host });
    if (this.over || known.has(line) || this.unlisted[kind]) return;
    // Counted apart: a program that has itself refused a thousand times cannot hide what it reached.
    if (known.size >= 500) { this.unlisted = { ...this.unlisted, [kind]: true }; this.jot("site", tr(allowed ? "work.moreReached" : "work.moreRefused")); }
    else { known.add(line); this.hosts.push(line); this.jot("site", tr(allowed ? "work.contacted" : "work.refusedHost", { host })); }
    if (this.telling) return;
    const tell = () => { if (!this.over && (this.state.hosts.length !== this.hosts.length || this.state.unlisted !== this.unlisted)) this.set({ hosts: [...this.hosts], unlisted: this.unlisted }); };
    tell(); this.telling = setTimeout(() => { this.telling = null; tell(); }, 200); this.telling.unref();      // a flood of them does not redraw the window each time
  }
  private met = { reached: new Set<string>(), refused: new Set<string>() }; private hosts: string[] = []; private unlisted: NonNullable<State["unlisted"]> = {}; private telling: ReturnType<typeof setTimeout> | null = null;

  protected ending = "";                                       // why a rule of the app stops it
  /** Works at any time and never waits for the guest. `why`: a rule of the app does it, said to the person. `who`: for the log. */
  stop(why = "", who = why && "HangarDive") {
    if (this.over) return;
    const open = this.state.status === "open";
    this.jot("control", who ? tr(open ? "work.finishBy" : "work.stopBy", { who }) : tr(open ? "work.finish" : "work.stop"));
    if (this.state.status === "open") return this.close?.();      // it has done what it should
    this.ending = why;
    this.set({ status: "stopping", ask: null, help: "" });
    this.ended.abort();
    this.cut();
    this.answer?.(false);
    this.end();
  }
}
