// One job: a VM, the channel to it, a planner that proposes clicks, and the person who answers.
// Nothing in here knows Electron or the operating system.
import type { Duplex } from "node:stream";
import { judge, type Mode, type Verdict } from "./rules.ts";
import { loginsAt, matchLogin, PARTS, siteOf, type Login, type Part, type ReadPart } from "./logins.ts";
import { Guest, type Action, type Facts, type Input, type Outcome, type Screen, type View } from "./guest.ts";
import { Work } from "./work.ts";

/** A running VM. `gone` resolves when it has ended and its disk copy is deleted. */
export type Vm = { line: Duplex; gone: Promise<void>; end: () => void };
export type StartVm = () => Vm;
/** The next step: something with one element (without `act` a click), or moving the view, or looking at a picture of it, or asking the person to take over. */
export type Step = { id: number; act?: Action } | { scroll: "up" | "down" } | { look: true } | { help: string };
/** Proposes the next step, or says that the job is finished: null, or with an answer for the person. */
export type Planner = (view: View, last: Outcome | null, signal: AbortSignal, picture?: string) => Promise<Step | { done: string } | null>;
/** What the second model thinks of one step. It can add a question or make it stricter, never remove a rule's question. */
export type Opinion = { level: "harmless" | "important" | "severe"; covered: boolean; why: string };
export type Judge = (facts: Facts, signal: AbortSignal, act: Action) => Promise<Opinion>;
/** `has`: for a sign-in, which parts the login holds, null if not known yet. */
export type Ask = { second: string; act: Action; has?: Login["has"] | null } & { id: string; facts: Facts } & Verdict;
export type Status = "starting" | "running" | "waiting" | "takeover" | "paused" | "stopping" | "done" | "stopped" | "failed";
export type State = { id: string; title: string; status: Status; page: string; ask: Ask | null; help: string; notice: string; why: string; allowed: string[]; hosts: string[]; unlisted?: { reached?: true; refused?: true }; answer: string; client: string; added: string[]; mode: Mode; steps: { text: string; kind: "step" | "person" }[] };   // allowed: buttons approved for the rest of the job. hosts: sites the browser reached for, blocked ones marked. client: the program that handed over the job. added: later instructions

const SCROLLS = 30;
const SAME = 3;                                            // the same step on the same, unchanged page. After that the person is asked for help
/** Choosing how to verify, or another way to do it. */
const VERIFY = /authenticat|one.?time|(?<!\p{L})(code|otp|totp|verify|verification)(?!\p{L})|(another|other|different) (way|method|option)|security method|einmal|bestätigungs|prüfcode|andere (methode|option|möglichkeit)/iu;
const LOGIN_MS = 180000;                                    // one approved sign-in has to be finished by then
/** What a job may use besides the page: saved logins with a way to read them, the person's own words that always ask, who sent it, and how much it asks. `release` opens a login the person has released for use without them, else false. */
export type Extra = { logins?: () => Login[]; read?: ReadPart; words?: string[]; client?: string; mode?: Mode; release?: (l: Login, signal: AbortSignal) => Promise<boolean> };
/** One approved sign-in on one website: each part of the login goes in once, and the form that was just filled in goes out once without another question.
 *  `form` and `to` are the form that was approved and where it sends. Only after its button was pressed (`sent`) and a new page has loaded, a next form on the same website that sends
 *  to the same one may take the remaining parts: password or code on a page of their own. `filled`: something went in and is not sent yet. */
type SignIn = { login: Login; site: string; until: number; used: Set<Part>; form: string; to: string; top: string; sent: boolean; filled: boolean; end: AbortController };
/** The page a sign-in form belongs to; the guest puts it before the colon. */
const doc = (form: string) => form.split(":")[0];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const short = (t: string, n = 80) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
function told(act: Action, label: string): string {
  const name = label ? `“${short(label)}”` : "a button without a name";
  switch (act.do) {
    case "open": try { const u = new URL(act.text); return `Opened ${short(u.host + (u.pathname === "/" ? "" : u.pathname))}`; } catch { return "Opened a page"; }
    case "login": return `Filled in ${name} from the saved login`;
    case "type": return `Typed “${short(act.text, 60)}” into ${name}`;
    case "choose": return `Chose “${short(act.text, 60)}” in ${name}`;
    case "enter": return `Pressed Enter in ${name}`;
    case "confirm": return `Clicked ${name} and answered with OK`;
    default: return `Clicked ${name}`;
  }
}

export class Job extends Work {
  private vm: Vm;
  private guest: Guest;
  private planner: Planner;
  private settleMs = 8000;
  private target: { doc: string; id: number } | null = null;
  private everyMs: number;
  private signIn: SignIn | null = null;
  private within = false;                                  // the current step chooses something on the sign-in pages, such as how to verify
  private leaning: SignIn | null = null;                   // the current step has no other permission than this sign-in

  constructor(title: string, start: StartVm, planner: Planner, everyMs = 250, parkMs = 30 * 60000, second: Judge | null = null, blank = false, extra: Extra = {}) {
    super(title, parkMs, second, extra);
    this.planner = planner;
    this.everyMs = everyMs;
    this.vm = start();
    this.guest = new Guest(this.vm.line, this.vm.line, 40000, blank);
    void this.guest.lost.then((e) => { this.ended.abort(); if (/did not answer/.test(e.message)) this.emit("frozen"); });
    this.finished = this.main();
  }
  protected get lost() { return this.guest.lost; }
  protected get gone() { return this.vm.gone; }
  protected pass(events: Input[]) { return this.guest.input(events).then(() => {}); }
  protected cut() { this.guest.close("stopped"); }
  protected end() { this.vm.end(); }
  protected letGo() { this.endSignIn(); }
  protected quiet() { this.target = null; }

  /** The browser needs a moment after the VM is up. */
  protected async ready() {
    for (let n = 0; ; n++) {
      if (this.over) return;
      try { const v = await this.guest.view(); if (v.elements.length || v.text) return; } catch (e) { if (n > 50) throw e; }
      if (n > 100) throw new Error("the browser in the VM did not start");
      await wait(200);
    }
  }

  protected async work(): Promise<Outcome | null> {
    let last = null as Outcome | null, known = this.takes, misses = 0, scrolls = 0, looks = 0, picture: string | undefined; let seen = ""; const tried = new Map<string, number>();
    while (!this.over) {
      if (this.wanted) this.hold(this.wanted, this.wantedWhy);
      if (known !== this.takes) {
        while (this.back) await this.untilBack();          // they may take over again at once
        known = this.takes;
        misses = 0; tried.clear();
        // A click that was done stays done, or the planner would do it again.
        last = { result: last?.result === "done" ? "done" : "changed", why: this.why, takeover: true };
      }
      const takes = this.takes;
      // Before a page is ready, hidden menus still look visible. Some pages never finish, so only for a while.
      let view = await this.guest.view();
      const until = Date.now() + this.settleMs, more = () => view.loading && Date.now() < until && takes === this.takes && !this.over;
      while (more()) { await wait(150); if (more()) view = await this.guest.view(); }
      if (this.over) return last;
      if (takes !== this.takes) continue;
      this.set({ page: this.veil.over(view.page) });
      const names = this.extra.read ? loginsAt(this.extra.logins?.() ?? [], view.page) : [];
      let next: Awaited<ReturnType<Planner>>;
      try { next = await this.thisTurn((signal) => this.planner(this.veil.over(names.length ? { ...view, logins: names } : view), this.veil.over(last), signal, picture)); }
      catch (e) { if (takes !== this.takes && !this.over) continue; throw e; }
      picture = undefined;
      if (this.over) return last;
      if (takes !== this.takes) continue;                  // the page may be another one by now
      if (!next) return last;
      if ("done" in next) { this.set({ answer: next.done }); return last; }
      if ("help" in next) { await this.askForHelp(next.help); continue; }
      if ("look" in next) {
        // A picture could show what the text no longer does.
        if (this.veil.on) last = { result: "changed", why: "there are no pictures after a saved login was used" };
        else if (++looks > 3) { looks = 0; await this.askForHelp("The agent looked at the page several times and does not know how to go on."); }
        else { try { picture = (await this.guest.screen()).jpeg; last = null; } catch (e) { last = { result: "changed", why: (e as Error).message }; } }
        continue;
      }
      looks = 0;
      if ("scroll" in next) {
        last = await this.guest.scroll(view.doc, next.scroll === "down", () => !this.over && takes === this.takes);
        if (++scrolls >= SCROLLS && takes === this.takes) { scrolls = 0; await this.askForHelp(`The agent scrolled ${SCROLLS} times without doing anything else.`); }
        continue;
      }
      scrolls = 0;
      const act: Action = Object.freeze({ ...(next.act ?? { do: "click" as const }) });      // one copy: what is shown is what is sent
      const shown = JSON.stringify([view.doc, view.page, view.query, view.text, view.frames, view.elements.map((e) => [e.label, e.value, e.checked])]);
      if (shown !== seen) { seen = shown; tried.clear(); }
      const again = JSON.stringify([act, next.id]), times = tried.get(again) ?? 0;
      if (times >= SAME) { tried.clear(); await this.askForHelp(`The agent tried the same step ${SAME} times, and nothing on the page changed.`); continue; }
      this.target = { doc: view.doc, id: next.id };
      last = await this.guest.act(view.doc, next.id, act, (f) => this.decide(f, act, takes), () => !this.recalled && takes === this.takes && (!this.leaning || this.valid(this.leaning)), (f) => this.fill(f, act), this.leaves);
      if (last.result === "done") { tried.set(again, times + 1); this.note(told(this.veil.over(act), this.veil.over(view.elements.find((e) => e.id === next.id)?.label ?? "")) + (last.why ? `, but ${this.veil.over(last.why)}` : "")); }              // one that did not happen counts as a miss below
      const s = this.signIn;
      if (s && last.result === "done") {
        if (this.leaning !== s) { if (s.sent && !this.within) this.endSignIn(); }              // the agent went on to something else
        else if (act.do === "login") s.filled = true;
        else s.sent = true;
      }
      this.acting = false; this.leaning = null;
      this.target = null;
      if (this.wanted && last.result !== "unknown") this.hold(this.wanted, this.wantedWhy);
      if (last.result === "refused" && takes !== this.takes) continue;     // the question went away, nobody refused
      if (last.result === "unknown" || last.result === "refused") return last;      // never tried again
      misses = last.result === "changed" ? misses + 1 : 0;
      if (misses >= 5 && takes === this.takes) await this.askForHelp("The step did not work five times in a row, because the page keeps changing or cannot be read.");
    }
    return last;
  }

  /** How long the guest may still act. */
  private leaves = () => (this.leaning ? this.leaning.until - Date.now() : 60000);
  private valid(s: SignIn) { return this.signIn === s && Date.now() < s.until; }
  private endSignIn() { this.signIn?.end.abort(); this.signIn = null; }
  /** The approved sign-in, if this is its website and a form that only signs in, and it sends to a website of that login. */
  /** The next form may only take what comes later in a sign-in: after the password a code, never the name or password again. */
  private onward(s: SignIn, f: Facts) { const last = Math.max(-1, ...[...s.used].map((p) => PARTS.indexOf(p))); return !PARTS.includes(f.choice as Part) || PARTS.indexOf(f.choice as Part) > last; }
  private signingIn(f: Facts) { const s = this.signIn; return s && f.signin && this.valid(s) && siteOf(f.page) === s.site && (f.signin === s.form && f.submits_to === s.to || s.sent && this.onward(s, f) && (this.target!.doc !== s.top || doc(f.signin) === doc(s.form) && !!f.alone && !!f.entry) && siteOf(f.submits_to) === siteOf(s.to)) && typeof matchLogin([s.login], s.login.name, { ...f, choice: "user" }) !== "string" ? s : null; }
  /** Reads one part of the approved login. Runs after the approval and right before the field is filled in. */
  private async fill(f: Facts, act: Action): Promise<string> {
    const s = this.leaning, part = f.choice as Part, gone = "the sign-in is no longer approved";
    if (act.do !== "login" || !s || !this.valid(s) || s.used.has(part) || !this.extra.read) throw new Error(gone);
    s.used.add(part);
    const value = await this.orLost(this.extra.read(s.login, part, AbortSignal.any([this.ended.signal, s.end.signal, AbortSignal.timeout(Math.max(0, s.until - Date.now()))])));
    if (!this.valid(s) || this.recalled) throw new Error(gone);
    if (!value) throw new Error("the saved login has no such part");
    this.veil.add(value, { user: "user name", password: "password", code: "one-time code" }[part]);
    return value;
  }
  private async decide(facts: Facts, act: Action, takes: number): Promise<boolean | string> {
    if (this.over || takes !== this.takes) return false;
    this.recalled = false; this.leaning = null; const top = this.target!.doc;
    const verdict = judge(facts, act, this.extra.words);
    this.within = act.do === "click" && !!facts.entry && VERIFY.test(facts.label) && siteOf(facts.page) === this.signIn?.site && !verdict.reasons.length;
    let login: Login | null = null;
    if (act.do === "login") {
      if (facts.top !== undefined && siteOf(facts.top) !== siteOf(facts.page)) return "the sign-in is embedded from another website; the person has to do it";
      const l = matchLogin(this.extra.logins?.() ?? [], act.text, facts);
      if (typeof l === "string") return l;
      const s = this.signingIn(facts);
      if (s?.login.id === l.id && !s.used.has(facts.choice as Part) && this.state.mode !== "ask") { this.leaning = s; s.form = facts.signin!; s.to = facts.submits_to; s.top = this.target!.doc; s.sent = false; return (this.acting = true); }
      login = l;
    }
    // The form of an approved sign-in goes out without another question, once for each time something was filled in. Who wants to be asked about everything is asked here, too.
    const s = this.state.mode !== "ask" && (act.do === "click" || act.do === "enter") && (facts.top === undefined || siteOf(facts.top) === siteOf(facts.page)) ? this.signingIn(facts) : null;
    if (s?.filled && s.form === facts.signin && s.to === facts.submits_to && !facts.dialog && !facts.href && verdict.reasons.every((r) => /^(Using a password|Signing in|Sending|A button that only says .*)$/.test(r)) && /log ?in|log ?on|sign ?in|anmeld|einlogg|next|continue|weiter|submit|verify|bestätig/i.test(`${facts.label} ${facts.choice}`)) { s.filled = false; this.leaning = s; return (this.acting = true); }
    const here = !facts.submits_to && (facts.top === undefined || siteOf(facts.top) === siteOf(facts.page)) && (!facts.href || /^https?:/.test(facts.href) && siteOf(facts.href) === siteOf(facts.page));
    // A released login goes in without the person, on its own website like every other one. If its store does not open it, they are asked.
    const alone = !!login && this.state.mode === "all" && !!this.extra.release && await this.thisTurn((signal) => this.extra.release!(login, signal)).catch(() => false);
    if (this.over || takes !== this.takes) return false;
    const yes = alone ? (this.acting = this.state.mode === "all" && !this.recalled) : await this.approve(facts, act, takes, verdict, { here, ...(login ? { has: login.has ?? null } : {}) });
    if (yes && login) { this.endSignIn(); this.leaning = this.signIn = { login, site: siteOf(facts.page), until: Date.now() + LOGIN_MS, used: new Set(), form: facts.signin ?? "", to: facts.submits_to, top, sent: false, filled: false, end: new AbortController() }; }
    return yes;
  }

  protected async watch() {
    while (!this.over) {
      if (!this.acting) {
        try {
          const s: Screen = await this.guest.screen(this.target);
          if (!this.over) this.emit("screen", s);
        } catch { /* a lost channel ends the job elsewhere; a missed picture does not matter */ }
      }
      await wait(this.back ? Math.min(this.everyMs, 40) : this.everyMs);
    }
  }
}
