// One job: a VM, the channel to it, a planner that proposes clicks, and the person who answers.
// Nothing in here knows Electron or the operating system.
import type { Duplex } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import { around, declinesStay, judge, matters, type Mode, type Verdict } from "./rules.ts";
import { loginsAt, matchLogin, PARTS, readSite, siteOf, type Login, type Part, type ReadPart } from "./logins.ts";
import { Guest, type Action, type Facts, type Input, type Outcome, type Screen, type View } from "./guest.ts";
import { Downloads, risky, safeName, sized, typeOf, type Attached, type Attachments, type JobFile, type Keep, type Limits } from "./files.ts";
import type { Into, Listing, Shelf, Shelves } from "./folders.ts";
import { Pages, safeAddress, type Claim, type Got, type Proof } from "./proof.ts";
import { lasting, receivers, written } from "./receivers.ts";
import { presses, TAKEN, Work } from "./work.ts";
import { clear, marked, numbersIn } from "./numbers.ts";
import { CONTINUE, ModelError, pauseFor, type Patience } from "./models.ts";

/** A running VM. `gone` resolves when it has ended and its disk copy is deleted. */
export type Vm = { line: Duplex; gone: Promise<void>; end: () => void };
export type StartVm = () => Vm;
/** `part`: the planner got only a part of the text of the page, so what it scrolls to is new to it in any case. */
/** The next step: something with one element (without `act` a click), or moving the view, or looking at a picture of it, or at the names of the files in the folders of the person (`files`: with this in the name), or giving the page time, or asking the person to take over. */
export type Step = { id: number; act?: Action } | { scroll: "up" | "down"; id?: number; part?: boolean } | { look: true } | { files: string } | { wait: true } | { help: string };
export type Previous = Outcome & { before?: Outcome | null };
/** Proposes the next step, or says that the job is finished: null, or with an answer for the person and quotes for it, which the job checks.
*  `got`: what the model read of the page for this, {} for a step it had planned before. Without it, all. */
export type Planner = (view: View, last: Previous | null, signal: AbortSignal, picture?: string, hide?: <T>(x: T) => T) => Promise<(Step | { done: string; quotes?: Claim[] }) & { got?: Got } | null>;
/** What the second model thinks of one step. It can add a question or make it stricter, never remove a rule's question. */
export type Opinion = { level: "harmless" | "important" | "severe"; covered: boolean; why: string };
export type Judge = (facts: Facts, signal: AbortSignal, act: Action) => Promise<Opinion>;
/** `has`: for a sign-in, which parts the login holds, null if not known yet. `to`: the question is only whether these websites may get text, and nothing else about the step. */
/** `file`: the step gives this file of the person to the website `file.site`. */
export type Ask = { second: string; act: Action; has?: Login["has"] | null; to?: string[]; file?: Given } & { id: string; facts: Facts } & Verdict;
/** A file of the person and who gets it, as the question shows it: never with the words for saved logins in place of a name. `site` and `top` are websites, `to` are others the form can send to, `also` are files that stay in the field. `folder`: the one of the person it comes from. */
export type Given = { name: string; size: number; folder?: string; site: string; top?: string; to?: string[]; also?: string[] };
export type Status = "starting" | "running" | "open" | "waiting" | "takeover" | "paused" | "stopping" | "done" | "stopped" | "failed" | "unclear";
/** What one of the two models took so far. `calls`: all requests, also those that failed. `cost` in USD, by estimate. `unpriced`: requests whose cost nobody knows. `guessed`: requests whose tokens the provider did not say. `most`: requests whose cost is an upper limit. */
export type Tally = { calls: number; tokens: number; cost: number; unpriced: number; guessed: number; most?: number };
export type Used = Record<"acts" | "checks", Tally>;
export type State = { id: string; title: string; status: Status; page: string; ask: Ask | null; help: string; login?: string; unclear?: string; used?: Used; times?: { started: number; answered?: number; ended?: number }; notice: string; why: string; allowed: string[]; hosts: string[]; unlisted?: { reached?: true; refused?: true }; answer: string; client: string; added: string[]; mode: Mode; pause?: number; real?: true; steps: { text: string; kind: "step" | "person" | "answer"; proof?: Proof }[]; proof?: Proof; newSites?: boolean; files?: JobFile[]; filesUnsure?: boolean; noAll?: true; checked?: boolean; attached?: Attached[] };   // noAll: nobody is there, so "Everything allowed" cannot be chosen. checked: unclear, and the person has looked. attached: the files the person gave the job; only name and size, the copies go when it ends. real: it runs on a connected computer, not on a machine of this app. files: what the job downloaded, and what of it never arrived. filesUnsure: the VM could not say what it was, so files may be missing. newSites: the workspace wants a question before text goes to a new website. times: in ms since 1970; answered: the answer is there; ended: the job is over, and a browser job’s machine is deleted. login: the website for which the person can save a login now, only together with help. allowed: buttons approved for the rest of the job. hosts: sites the browser reached for, blocked ones marked. client: the program that handed over the job. added: later instructions. status "open": the answer is there, and the machine stays a while for more. status "unclear": `unclear` is the step of which nobody knows whether it happened. proof: what the app can show for the answer, only for jobs in the browser

const SCROLLS = 30;
/** The guest gives this much text of an embedded page and does not say when there was more. */
const FRAME_TEXT = 1500;
const WAITS = 8;                                           // in a row, for a page that is not ready. After that the person is asked for help
const MOVED = 5;                                           // how often a call for help goes away by itself, until the person was there
const SAME = 3;                                            // the same step on the same, unchanged page. After that the person is asked for help
/** Choosing how to verify, or another way to do it. */
/** Ways to verify that send something to the person, or that the saved login cannot do. */
const SENDS = /push|sms|text|(?<!\p{L})(call|phone|mail|e-?mail|send|anruf|telefon|senden|schick\p{L}*)(?!\p{L})|nachricht|e-?mail|passkey|security key|sicherheitsschlüssel/iu;
const VERIFY = /authenticat|one.?time|(?<!\p{L})(code|otp|totp|verify|verification)(?!\p{L})|(another|other|different) (way|method|option)|security method|einmal|bestätigungs|prüfcode|andere (methode|option|möglichkeit)/iu;
/** The app or the code itself, not "another method" or a plain "Verify". */
const APP = /authenticator|(one.?time|verification|security|6.?digit) (code|password)|(?<!\p{L})t?otp(?!\p{L})|einmal(code|passwort|kennwort)|(bestätigungs|prüf|sicherheits)code/iu;
const LOGIN_MS = 180000;                                    // one approved sign-in has to be finished by then
/** What a job may use besides the page: saved logins with a way to read them, the person's own words that always ask, who sent it, and how much it asks. `release` opens a login the person has released for use without them, else false. `released`: whether it still is. `remember`: accept when a website offers to stay signed in. `kept`: sign-ins from the last job go in, and those of this one are kept. `linger`: how long the machine stays after an answer, so that the person can ask more. */
/** `connected`: the program that sent it is known by its key, and does not only give itself that name. */
/** `patience`: how long to wait for a model that does not answer. `hide`: no model gets bank and card numbers that stand in a page, except those in `given` and in the job itself, which the person wrote. */
/** `files`: where downloads are held for the person; without it none is fetched. `stallMs`: a download that stands still so long is not waited for. `downloadMs`: all of them before one answer. `startMs`: what each file gets on top of the least speed. */
/** `receivers`: ask before text goes to a website that is not in `known`. `given`: what the person wrote for every job, so an address in it is theirs. */
/** `keepStep`: a step with an effect is about to go out, or "" if it did not happen after all. The job waits until that is written down. */
export type Extra = { patience?: Patience; calls?: number; money?: number; hide?: { given: string }; receivers?: { known: () => string[]; given: string }; logins?: () => Login[]; read?: ReadPart; words?: string[]; client?: string; connected?: boolean; mode?: Mode; release?: (l: Login, signal: AbortSignal) => Promise<boolean>; released?: (l: Login) => boolean; noAll?: boolean; still?: () => void; linger?: number; remember?: boolean; kept?: Kept; keepStep?: (step: string) => Promise<unknown>; add?: { may: (site: string) => boolean; save: (site: string, x: NewLogin, still: () => boolean) => Promise<string> }; files?: Keep; attached?: Attachments; shelves?: Shelves; into?: Into } & Limits;
/** `shelves`: folders whose files a website can get, one by one and only after a yes. `into`: the folder that downloads go to. */
/** A login the person enters while a job waits for it. */
export type NewLogin = { user: string; password: string; code: string };
const SIGNS_IN = /log ?-?(in|on)\b|sign ?-?(in|on)\b|anmeld|einlogg|passw|kennwort|\baccount\b|\bkonto\b/i;
/** Where the sign-ins of a workspace are kept between jobs. */
export type Kept = { load: () => Promise<string>; save: (cookies: string) => Promise<void> };
/** One approved sign-in on one website: each part of the login goes in once, and the form that was just filled in goes out once without another question.
 *  `form` and `to` are the form that was approved and where it sends. Only after its button was pressed (`sent`) and a new page has loaded, a next form on the same website that sends
 *  to the same one may take the remaining parts: password or code on a page of their own. `filled`: something went in and is not sent yet. `alone`: nobody was asked because the login is released, so it lasts only as long as that. One the person has just entered needs no release. */
type SignIn = { login: Login; site: string; until: number; used: Set<Part>; form: string; to: string; top: string; sent: boolean; filled: boolean; alone: boolean; end: AbortController };
/** The page a sign-in form belongs to; the guest puts it before the colon. */
const doc = (form: string) => form.split(":")[0];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const SIGNING = "It belongs to the sign-in that was allowed";

const short = (t: string, n = 80) => (t.length > n ? `${t.slice(0, clear(t, n - 1))}…` : t);
/** `f`: what else the step set off, so that a step never reads more harmless than it was. Nothing of it is cut: the word that counts can stand at the end. */
function told(act: Action, label: string, f: Parameters<typeof presses>[1] = {}): string {
  const more = presses(act, f); if (more) return told(act, label) + more;
  const name = label ? `“${short(label)}”` : "a button without a name";
  switch (act.do) {
    case "open": try { const u = new URL(act.text); return `Opened ${short(u.host + (u.pathname === "/" ? "" : u.pathname))}`; } catch { return "Opened a page"; }
    case "login": return `Filled in ${name} from the saved login`;
    case "type": return `Typed “${short(act.text, 60)}” into ${name}`;
    case "choose": return `Chose “${short(act.text, 60)}” in ${name}`;
    case "enter": return `Pressed Enter in ${name}`;
    case "confirm": return `Clicked ${name} and answered with OK`;
    case "attach": return `Attached “${short(act.text, 60)}” to ${label ? `“${short(label)}”` : "a file field"}`;
    default: return `Clicked ${name}`;
  }
}

/** A name on a page can be an address, too. It ends before the first number in it, and one with spaces goes as a whole: what is left of it would no longer be known as one. */
function withoutPaths(t: string): string {
  const all = numbersIn(t); let out = "", at = 0;
  for (const m of t.matchAll(/https?:\/\/[^\s"“”<>]+/gi)) {
    const end = m.index + m[0].length, f = all.find((f) => m.index < f.to && f.from < end);
    out += t.slice(at, m.index) + (f ? [safeAddress(t.slice(m.index, f.from)), "…"].filter(Boolean).join("/").replace("…/…", "…") : safeAddress(m[0]) || "…"); at = Math.max(end, all.findLast((f) => f.from < end)?.to ?? 0);
  }
  return out + t.slice(at);
}
const fileMoved = (what: string) => `After a file was put into a field, ${what}. The field was emptied as far as it still could be. The website may have read the file already. Look at the page, then press Continue.`;
/** Names as the VM lists them in JSON. */
const list = (json = "[]"): string[] => { try { const all = JSON.parse(json); return Array.isArray(all) ? all.filter((n) => typeof n === "string") : []; } catch { return []; } };
/** The website of a step, for the person who checks it. */
const on = (page: string) => { try { const { host } = new URL(page); return host ? ` on ${host}` : ""; } catch { return ""; } };

const KEEP_MS = 10000;
const NO_NUMBER = "the app hides bank and card numbers from you, so you cannot enter one that is not in the job. If the job needs the number itself, answer help";
const NO_PICTURE = "there are no pictures of a page with bank or card numbers, or with a field that could show one, because the app hides them from you";
const NO_ENTRY = "the app hides a bank or card number in this text, and it does not stand for exactly one entry or question that is there now. Look at the page again. If several look the same and one of them is needed, answer help";
/** The whole address, also what stands after ? and #. */
const address = (at: { page: string; query?: string }) => at.page + (at.query ?? "");
export class Job extends Work {
  private vm: Vm;
  private guest: Guest;
  private planner: Planner;
  private settleMs = 8000;
  private target: { doc: string; id: number } | null = null;
  private everyMs: number;
  private signIn: SignIn | null = null;
  private within = false;                                  // the current step chooses something on the sign-in pages, such as how to verify
  private offered = "";                                    // the page where skipping "stay signed in" was refused once
  private pages = new Pages(this.numbers);
  /** What else the step that is on its way sets off. */
  private presses: Parameters<typeof presses>[1] = {};
  private effect: { sites: string[] | null } | null = null;   // the current step is one whose outcome matters. sites: where it is and where it leads, or null if the page could not be read right before
  private beside = false;                                  // the current step only shows something on the page of the sign-in, such as closing a notice
  private leaning: SignIn | null = null;                   // the current step has no other permission than this sign-in
  /** The file of the current step, and the website that gets it. */
  private handing: { file: { name: string; size: number }; read: (each: (part: Buffer) => Promise<void>) => Promise<unknown>; site: string } | null = null;
  /** The current step names a file of a folder: what the agent calls it. */
  private shelf = "";
  private listing: Listing[] | null = null;
  private listedRefs = new Set<string>();                    // the files the agent was shown by name: only those it can give to a website

  constructor(title: string, start: StartVm, planner: Planner, everyMs = 250, parkMs = 30 * 60000, second: Judge | null = null, blank = false, extra: Extra = {}) {
    super(title, parkMs, second, extra);
    this.planner = planner;
    this.everyMs = everyMs;
    this.vm = start();
    this.guest = new Guest(this.vm.line, this.vm.line, 40000, blank);
    if (extra.files) this.downloads = new Downloads(extra.files, (id, at) => this.guest.fetch(id, at), (f) => this.filed(f), extra, this.halted.signal);
    if (extra.receivers) this.state.newSites = true;
    const attached = extra.attached; if (attached?.list.length) { this.state.attached = attached.list.map(({ id, name, size }) => ({ id, name, size })); this.guest.fileFields = true; this.jot("instruction", `Attached: ${attached.list.map((f) => `“${f.name}”`).join(", ")}`); }
    if (extra.shelves?.names().length) this.guest.fileFields = true;
    void this.guest.lost.then((e) => { this.ended.abort(); if (/did not answer/.test(e.message)) this.emit("frozen"); });
    this.finished = attached ? this.main().finally(() => attached.drop()) : this.main();      // however it ends, its copies go
  }
  protected get lost() { return this.guest.lost; }
  protected get gone() { return this.vm.gone; }
  protected pass(events: Input[]) { if (events.some((e) => e.t !== "move" && e.t !== "up")) this.pages.moved(); return this.guest.input(events).then(() => {}); }
  /** Set by Stop alone: `ended` also goes when the VM is lost, and why that was is the better thing to say. */
  private halted = new AbortController();
  protected cut() { this.halted.abort(); this.guest.close("stopped"); }
  protected end() { this.vm.end(); }
  protected letGo() { this.endSignIn(); }
  protected quiet() { this.target = null; }

  /** The browser needs a moment after the VM is up. */
  protected async ready() {
    for (let n = 0; ; n++) {
      if (this.over) return;
      try { const v = await this.guest.view(); if (v.elements.length || v.text) return await this.bring(); } catch (e) { if (n > 50) throw e; }
      if (n > 100) throw new Error("the browser in the VM did not start");
      await wait(200);
    }
  }

  private saved = Date.now();
  /** Off for the rest of a job that did not get the kept ones: it would write its own, emptier list over them. */
  private keeps = true;
  /** The Keychain may not answer. Neither Stop nor the job waits for that. */
  private soon<T>(p: Promise<T>): Promise<T> { let t: ReturnType<typeof setTimeout>; return this.orLost(Promise.race([p, new Promise<never>((_, no) => { t = setTimeout(() => no(new Error("no answer")), KEEP_MS); })])).finally(() => clearTimeout(t)); }
  private async bring() {
    if (!this.extra.kept) return;
    try { const c = await this.soon(this.extra.kept.load()); if (!c || this.over) return; const { all, refused } = await this.guest.bring(c); if (all && refused >= all) throw new Error("the browser took none of them"); this.note(`Signed in as after the last job here${refused ? `, without ${refused} of ${all} cookies, which the browser refused` : ""}`); }
    catch { this.keeps = false; if (!this.over) this.note("The kept sign-ins could not be used"); }
  }
  /** Now and then, and with every answer: a job that is stopped loses only what came after the last time. */
  private async keep() {
    this.saved = Date.now(); if (!this.extra.kept || !this.keeps || this.over) return;
    try { const c = await this.orLost(this.guest.cookies()); await this.soon(this.extra.kept.save(c)); }
    catch { if (!this.over) { this.keeps = false; this.note("Sign-ins of this job could not be kept"); } }
  }

  private downloads: Downloads | null = null;
  private filed(f: JobFile) {
    // Name and website come from the page. What a saved login filled in is hidden in both, and the warning goes by the name the file gets.
    const all = this.state.files ?? [], at = all.findIndex((x) => x.id === f.id), name = this.forPerson(f.name), site = this.forPerson(f.site), from = site ? ` from ${site}` : "";
    const { risky: _, ...rest } = f, file = { ...rest, name, site, ...(risky(safeName(name)) ? { risky: true } : {}) };
    this.set({ files: at < 0 ? [...all, file] : all.with(at, file) });
    this.note(f.why ? `Could not fetch “${name}”: ${f.why}` : `Downloaded “${name}”${from}`);
    if (!f.why && this.extra.into) { const p = this.place(file, this.extra.into).finally(() => this.placing.delete(p)); this.placing.add(p); }
  }
  private placing = new Set<Promise<void>>();
  /** On into the folder that the person set up for downloads. What cannot go there stays with the answer, as without one. */
  private async place(f: JobFile, into: Into) {
    const hides = this.veil.over(f.name) !== f.name;       // it may arrive after the job has ended and nothing is hidden any more
    try { const as = await into.put({ id: f.id, name: f.name, size: f.size }, () => { if (this.over) throw new Error("The job had ended."); }), to = { folder: into.name, ...(as === f.name || hides ? {} : { as }) }; if (into.done) into.done(f.id, to); else this.savedFile(f.id, to); }
    catch (e) {
      const stays = (e as Error).message; this.set({ files: this.state.files?.map((x) => (x.id === f.id ? { ...x, stays } : x)) });
      this.note(`“${f.name}” was not saved to your folder “${into.name}”: ${stays} It is kept with the answer`);
    }
  }
  private beyond = 0;
  private tooMany(more = 0) { more += this.downloads!.unlisted; if (more > this.beyond) { this.beyond = more; this.note(`${more} more downloads were not fetched: a job fetches at most ${this.downloads!.most} files`); } }
  private unsure(is: boolean) {
    if (!!this.state.filesUnsure === is) return;
    this.set({ filesUnsure: is });
    if (is) this.note("The browser could not say what was downloaded: files may be missing");
  }
  /** Before the job says that it is done: what is still being downloaded gets time to arrive, for as long as it moves and the time for this answer lasts. A new instruction or a takeover does not wait. */
  private async awaitDownloads(takes: number) {
    const d = this.downloads;
    if (!d) return;
    await d.timed(async () => {
      for (let told = false; !this.over && takes === this.takes; ) {
        let got: Awaited<ReturnType<Guest["files"]>> | undefined;
        try { got = await d.within(() => this.guest.files()); } catch (e) { if (!this.over) this.unsure(true); throw e; }
        this.unsure(!got);
        if (!got) break;
        await d.take(got.downloads, this.state.page); this.tooMany(got.more);
        if (!d.running() || d.left() <= 0) break;
        if (!told) { told = true; this.note("Waiting for a download to finish"); }
        await d.within(() => wait(this.everyMs));
      }
      if (this.placing.size && takes === this.takes) await d.within(() => Promise.all(this.placing));
    });
    if (takes === this.takes && !this.over) d.missing();
  }

  protected async work(): Promise<Outcome | null> {
    try { return await this.turns(); } finally { this.downloads?.missing(); }
  }
  private async turns(): Promise<Outcome | null> {
    let last = null as Previous | null, known = this.takes, misses = 0, scrolls = 0, looks = 0, waits = 0, moved = 0, tries = 0, since = 0, picture: string | undefined, stale = false; let seen = ""; const tried = new Map<string, number>();
    while (!this.over) {
      if (this.wanted) this.hold(this.wanted, this.wantedWhy);
      if (known !== this.takes) {
        while (this.back) await this.untilBack();          // they may take over again at once
        known = this.takes;
        misses = waits = moved = tries = since = 0; tried.clear(); picture = undefined;
        // A click that was done stays done, or the planner would do it again.
        const before = last?.before === undefined ? last : last.before;
        last = { result: last?.result === "done" ? "done" : "changed", why: this.why, takeover: this.why === TAKEN, before };
      }
      if (Date.now() - this.saved > 15000) await this.keep();
      if (this.over || known !== this.takes) continue;
      const takes = known;
      // Before a page is ready, hidden menus still look visible. Some pages never finish, so only for a while.
      // First the picture, then the text: what the text shows by then decides whether the picture goes out.
      if (stale && picture) { picture = await this.guest.screen().then((s) => s.jpeg, () => undefined); if (this.over) return last; if (takes !== this.takes) continue; }
      stale = false;
      let view = await this.guest.view();
      const until = Date.now() + this.settleMs, more = () => view.loading && Date.now() < until && takes === this.takes && !this.over;
      while (more()) { await wait(150); if (more()) view = await this.guest.view(); }
      if (this.over) return last;
      if (takes !== this.takes) continue;
      const { downloads: coming, more: dropped, ...seenPage } = view; view = seenPage;
      if (this.downloads && coming) { await this.downloads.take(coming, view.page); this.tooMany(dropped); if (this.over) return last; }
      const files = this.downloads?.told(), attached = this.state.attached?.map((f) => ({ name: f.name, type: typeOf(f.name), size: sized(f.size) })), folders = this.extra.shelves?.names();
      // The page may show one only since the picture was taken.
      if (picture && this.shows(view)) { picture = undefined; last = { result: "changed", why: NO_PICTURE }; }
      this.set({ page: this.veil.over(view.page) });
      if (this.signIn && !this.signIn.sent && view.doc !== this.signIn.top) this.endSignIn();      // another page came before the form was sent
      const names = this.extra.read ? loginsAt(this.extra.logins?.() ?? [], view.page) : [];
      // The app looks up quotes in the page as it is. The models get it without bank and card numbers.
      const listed = this.listing?.filter((l) => folders?.includes(l.folder)); for (const l of listed ?? []) for (const f of l.files) this.listedRefs.add(f.name);
      const deeds = this.pages.open(), real = this.forPerson(view), given = this.forModels({ ...view, ...(names.length ? { logins: names } : {}), ...(deeds.length ? { actions: deeds } : {}), ...(files?.length ? { files } : {}), ...(attached ? { attached } : {}), ...(folders?.length ? { folders, ...(this.listing ? { folder_files: listed } : {}) } : {}) });
      this.pages.saw(real, FRAME_TEXT, view);
      let next: Awaited<ReturnType<Planner>>;
      try { next = await this.thisTurn((signal) => this.planner(given, this.forModels(last), signal, picture, (x) => this.forModels(x))); }
      catch (e) {
        if (takes !== this.takes && !this.over) continue;
        if (this.over || !(e instanceof ModelError)) throw e;
        last = null;                                       // the planner knows of it by now
        let ms = 0;
        // It does not help to wait any longer. The VM stays: the person goes on later, perhaps with another model.
        try { ms = pauseFor(e, tries++, since ||= Date.now(), this.extra.patience); } catch (e) { tries = since = 0; picture = undefined; this.pause(`${(e as Error).message} ${CONTINUE}`); continue; }
        // Only the model is asked again, never a step repeated. It gets the page as it is by then.
        try { await this.thisTurn((signal) => sleep(ms, undefined, { signal })); } catch (e) { if (this.over || takes === this.takes) throw e; }
        stale = true; continue;
      }
      tries = since = 0; picture = undefined; if (next) this.pages.read(real, next.got, given);
      if (this.over) return last;
      if (takes !== this.takes) continue;                  // the page may be another one by now
      if (!next) { await this.awaitDownloads(takes); await this.keep(); return last; }
      if ("done" in next) { await this.awaitDownloads(takes); if (this.over) return last; if (takes !== this.takes) continue; this.downloads?.answered(); this.set({ answer: next.done, proof: this.forPerson(this.pages.proof(next.quotes)) }); await this.keep(); if (takes !== this.takes || this.over) { if (!this.over) this.set(this.turned()); continue; } if (await this.stay()) continue; return last; }
      if ("wait" in next || "help" in next) {
        // Between two pages of a sign-in there is often one that only says "Connecting". Nobody is needed for that, and a call for help that came too early goes away once the page has moved on.
        const help = "help" in next ? next.help : waits++ < WAITS ? "" : "The page does not get ready.";
        if (help) waits = 0;
        if (await (help ? this.helpUnless(help, view, moved < MOVED, this.lacks(view)) : this.pageMoves(view, takes))) { if (help) moved++; last = { result: "changed", why: "the page has changed by itself", before: null }; }
        else if (this.added) { this.added = false; last = { result: "changed", why: "the person has just saved a login for this website: fill it in with sign_in", before: null }; }
        else if (!help && takes === this.takes) last = { result: "changed", why: "the page is still the same after waiting", before: null };
        continue;
      }
      waits = 0;
      if ("look" in next) {
        // A picture could show what the text no longer does.
        if (this.veil.on) last = { result: "changed", why: "there are no pictures after a saved login was used" };
        else if (++looks > 3) { looks = 0; await this.askForHelp("The agent looked at the page several times and does not know how to go on."); }
        else if (this.shows(view)) last = { result: "changed", why: NO_PICTURE };
        else { try { picture = (await this.guest.screen()).jpeg; last = null; } catch (e) { last = { result: "changed", why: (e as Error).message }; } }
        continue;
      }
      if ("files" in next) {
        if (++looks > 5) { looks = 0; await this.askForHelp("The agent looked at your folders several times and does not find the file it needs."); continue; }
        const shelves = this.extra.shelves, names = shelves?.names() ?? [];
        // A disk in the network may not answer. Neither Stop nor the job waits for that.
        try { if (!names.length) throw new Error("no folder of the person is open for this job"); this.listing = await this.soon(shelves!.list(next.files)); last = { result: "done" }; this.note(`Looked at the names of the files in ${names.map((n) => `“${n}”`).join(", ")}`); }
        catch (e) { if (this.over) return last; last = { result: "changed", why: `the folders could not be read: ${(e as Error).message}` }; }
        continue;
      }
      looks = 0;
      if ("scroll" in next) {
        if (!scrolls) this.scrolled = false;
        last = await this.scrollOn(view, next, takes); this.pages.moved(); // what a list loads now is older than the step before
        if (++scrolls >= SCROLLS && takes === this.takes && !this.over) { scrolls = 0; await this.askForHelp(`The agent scrolled ${SCROLLS} times without doing anything else.`); }
        continue;
      }
      scrolls = 0;
      const meant = this.meant(next.act ?? { do: "click" }, next.id, view, names.map((l) => l.name)); if (!meant) { last = { result: "changed", why: NO_ENTRY }; if (++misses >= 5) { misses = 0; await this.askForHelp("The agent does not find the right entry or question of the page, because its bank or card number is hidden from it."); } continue; }
      // The folder is part of what the agent calls a file, but nothing the VM has to know.
      this.shelf = meant.do === "attach" && !this.state.attached?.some((f) => f.name === meant.text) && this.listedRefs.has(meant.text) ? meant.text : "";
      if (this.shelf && "text" in meant) meant.text = this.shelf.slice(this.shelf.indexOf("/") + 1);
      const act: Action = Object.freeze(meant);              // one copy: what is shown is what is sent
      const shown = JSON.stringify([view.doc, view.page, view.query, view.text, view.frames, view.elements.map((e) => [e.label, e.value, e.checked]), files?.length]);      // a download changes nothing on a page, but it is something new
      if (shown !== seen) { seen = shown; tried.clear(); }
      const again = JSON.stringify([act, next.id, this.shelf]), times = tried.get(again) ?? 0;
      if (times >= SAME) { tried.clear(); await this.askForHelp(`The agent tried the same step ${SAME} times, and nothing on the page changed.`); continue; }
      this.target = { doc: view.doc, id: next.id };
      this.effect = null; this.handing = null; this.presses = {}; this.by = ""; this.links = view.elements; this.guest.sites = !!this.extra.receivers && this.state.mode !== "all";
      last = await this.guest.act(view.doc, next.id, act, (f) => { this.presses = { choice: f.choice, also: f.also ?? [] }; return this.decide(f, act, takes); }, () => !this.recalled && takes === this.takes && (!this.shelf || !!this.extra.shelves?.open(this.shelf)) && this.relies.every((s) => this.known(s)) && (!this.leaning || this.valid(this.leaning)), (f) => (act.do === "attach" ? this.carry() : this.fill(f, act)), this.leaves);
      const handing = this.handing as Job["handing"];      // a step with a file: from here on the note says which website got it
      const did = told(this.forPerson(act), this.forPerson(view.elements.find((e) => e.id === next.id)?.label ?? ""), this.forPerson(this.presses)) + (act.do === "attach" && handing ? on(this.veil.over(handing.site)) : ""), effect = this.effect as { sites: string[] | null } | null;
      // A page that did not open may have got the request all the same: that is a step nobody is certain of, not one that did not happen.
      const lost = last.result === "changed" && !!last.unsure && !!effect, but = lost ? ", but the page did not open" : last.why ? `, but ${this.forPerson(last.why)}` : "";
      const where = act.do === "open" || act.do === "attach" && handing ? "" : on(this.veil.over(view.page));      // a step with a file has named its website already
      const what = act.do === "login" ? "login" : "step", full = did + (act.do === "login" ? ` “${this.forPerson(act.text)}”` : "") + where + but;      // for the log
      if (last.result === "done" || lost) { this.settle(lost ? did + but : ""); this.note(did + but, { what, text: full, by: this.by + (this.by && this.relies.length ? `. May receive text: ${this.relies.join(", ")}` : "") }); }
      else if (last.result === "changed") { this.jot(what, `Not carried out: ${full}`); if (effect) await this.keepStep(""); }
      if (last.result === "done") { tried.set(again, times + 1); if (act.do === "type") this.pages.wrote(this.forPerson(act.text)); }              // one that did not happen counts as a miss below
      if (last.moved && !this.over) this.pause(fileMoved(last.moved));
      if (last.result === "done" || last.unsure) { if (effect) this.pages.did(withoutPaths(act.do === "open" ? `Opened ${safeAddress(this.forPerson(act.text)) || "a page"}${but}` : did + but), last.result === "done" && !last.why, effect.sites); else this.pages.moved(); }
      const s = this.signIn;
      if (s && last.result === "done") {
        if (this.leaning !== s) { if (!this.within && (s.sent || !this.beside)) this.endSignIn(); }              // the agent went on to something else
        else if (act.do === "login") s.filled = true;
        else s.sent = true;
      }
      this.acting = false; this.leaning = null;
      this.target = null;
      if (this.wanted && last.result !== "unknown") this.hold(this.wanted, this.wantedWhy);
      if (last.result === "refused" && takes !== this.takes) {
        last = { result: "changed", why: "the question was withdrawn" };
        continue;
      }
      if (last.result === "unknown") return { ...last, step: did + where };      // never tried again
      if (last.result === "refused") return last;
      misses = last.result === "changed" ? misses + 1 : 0;
      if (misses >= 5 && takes === this.takes) await this.askForHelp("The step did not work five times in a row, because the page keeps changing or cannot be read.");
    }
    return last;
  }

  /** Whether a picture of this page could show what is hidden: a number, or what stands legibly in a field for cards or codes. The text never has that, only that there is such a field. */
  private shows(view: View): boolean { return !!this.numbers && (this.numbers.hides(view) || view.elements.some((e) => e.secret && e.type !== "password")); }
  /** An entry of a list, or a question of the page, that the model knows only with a hidden number in it: here as the page has it. Also the name of a login, which may come from an address. Null unless it stands for exactly one. */
  private meant(act: Action, id: number, view: View, logins: string[]): Action | null {
    // A model knows a file by the name it was given, which can hold the words for a saved login in place of a part.
    if (act.do === "attach") { const named = [...(this.state.attached ?? []).map((f) => f.name), ...this.listedRefs].filter((n) => n === act.text || this.forModels(n) === act.text); return { ...act, text: named.find((n) => n === act.text) ?? (named.length === 1 ? named[0]! : act.text) }; }
    if (!this.numbers || !(act.do === "choose" || act.do === "confirm" || act.do === "login") || !marked(act.text)) return { ...act };
    const all = act.do === "choose" ? view.elements.find((e) => e.id === id)?.options : act.do === "login" ? logins : view.asked?.filter((a) => a.kind === "confirm" && !a.cut).map((a) => a.text), same = [...new Set(all?.filter((t) => this.forModels(t) === act.text))];
    return same.length === 1 ? { ...act, text: same[0] } : null;
  }

  private scrolled = false;                                // one line for a series
  /** Scrolls on until something shows up that the planner does not know yet, or the end. It has the whole text of the page, also below the window, and each call of a model takes seconds. */
  private async scrollOn(was: View, { scroll, id, part }: { scroll: "up" | "down"; id?: number; part?: boolean }, takes: number): Promise<Outcome> {
    const still = () => !this.over && takes === this.takes, parts = (v: View) => [v.text, ...(v.frames ?? []).map((f) => JSON.stringify(f)), ...v.elements.map((e) => JSON.stringify({ ...e, more: 0 }))], cut = (v: View) => v.cut || v.frames?.some((f) => f.text.length >= FRAME_TEXT);
    const known = new Set(parts(was)), pause = Math.min(300, this.everyMs);
    let last: Outcome = { result: "done" };
    for (let n = 0; n < SCROLLS && still(); n++) {
      const now = await this.guest.scroll(was.doc, scroll === "down", still, id);
      if (now.result !== "done" && !n) { this.jot("step", `Tried to scroll the page${now.why ? `: ${this.forPerson(now.why)}` : ""}`); return now; }
      if (!this.scrolled) { this.scrolled = true; this.note("Scrolled through the page"); }
      last = now;
      // Many lists load more only now. At the end, too.
      for (let t = 0; t < 4 && still(); t++) {
        await wait(pause);
        if (part || !still()) return last;
        const v = await this.guest.view();
        if (v.doc !== was.doc || cut(v) || parts(v).some((x) => !known.has(x))) return { result: "done" };
        // The end of the list that was meant. Further on the guest would move the page around it. Upwards nobody says where that is, so it goes one step at a time.
        if (id !== undefined && last.result === "done" && t === 3 && (scroll === "up" || !v.elements.find((e) => e.id === id)?.more)) return last;
      }
      if (last.result !== "done") break;
    }
    return last;
  }
  /** Gives the page time, at least a second and at most ten. True once it shows something else. */
  private async pageMoves(was: View, takes: number): Promise<boolean> {
    const start = Date.now(), all = (v: View) => JSON.stringify([v.doc, v.page, v.query, v.text, v.frames, v.elements]);
    for (let moved = false; !this.over && takes === this.takes; ) {
      await wait(this.everyMs * 2);
      const ms = Date.now() - start;
      if (moved && ms >= this.everyMs * 4) return true;
      if (ms >= this.everyMs * 40) return moved;
      if (!moved && !this.over && takes === this.takes) moved = all(await this.guest.view()) !== all(was);
    }
    return false;
  }
  /** Asks the person for help, and stops asking if another page opens meanwhile without them. True: that happened. Only another page counts, as a clock or an advertisement changes the text all the time. */
  private async helpUnless(help: string, was: View, may: boolean, login = ""): Promise<boolean> {
    let open = true, moved = false;
    const look = async () => {
      while (open && may) {
        await wait(this.everyMs * 4);
        // Another choice of questions leaves the call for help open, so this goes on, too.
        if (!open || this.over || this.state.help !== help) return;
        try { const v = await this.guest.view(); if (open && !this.over && this.state.help === help && !v.loading && (v.doc !== was.doc || v.page !== was.page)) { moved = true; this.set({ status: "running", help: "" }); return this.taken(); } }
        catch { /* the page is on its way, or a lost channel ends the job elsewhere */ }
      }
    };
    void look();
    this.offeredAt = login ? { doc: was.doc, page: address(was) } : { doc: "", page: "" };
    try { await this.askForHelp(help, login); } finally { open = false; }
    return moved;
  }
  private added = false;
  /** The page of the call for help that offers to save a login. */
  private offeredAt = { doc: "", page: "" };
  /** A login the person has just entered for the page they saw. It goes in once without another question: on this page and only if it has a single sign-in form, before anything else came from the person, and within the time of one sign-in. */
  private fresh: { id: string; doc: string; page: string; takes: number; until: number } | null = null;
  /** The website of this page, if somebody can sign in there and no login is saved for it, else "". A form inside a page of another website does not count: no login goes in there. */
  private lacks(v: View): string {
    const site = siteOf(v.page), own = v.elements.filter((e) => !e.disabled && (!e.frame || siteOf(e.frame) === site));
    if (!/^https?:/.test(site)) return "";
    try { readSite(site); } catch { return ""; }
    if (!this.extra.add?.may(site)) return "";
    const field = own.some((e) => /^(text|email|tel|)$/.test(e.type) && /^(input|textbox)$/.test(e.role)), words = [v.page.slice(site.length), v.title, ...own.map((e) => e.label)].join(" \n ");
    return own.some((e) => e.type === "password") || field && SIGNS_IN.test(words) ? site : "";
  }
  /** Saves what the person entered for exactly the website they were shown, and goes on. */
  async addLogin(site: string, x: NewLogin) {
    const { help } = this.state, open = () => !this.over && !!help && this.state.help === help && this.state.login === site;
    const gone = "The page has changed meanwhile. Nothing was saved.", { doc, page } = this.offeredAt, takes = this.takes; if (!this.extra.add || !open()) throw new Error(gone);
    const v = await this.guest.view().catch(() => null); if (!open() || v?.doc !== doc || address(v) !== page || siteOf(v.page) !== site) throw new Error(gone);
    const until = Date.now() + LOGIN_MS, id = await this.extra.add.save(site, x, () => open() && takes === this.takes);
    if (!open()) return;                                   // saved, and there for the next step
    this.fresh = { id, doc, page, takes, until }; this.added = true; this.set({ status: "running", help: "", login: "" }); this.taken();
  }

  /** How long the guest may still act. */
  private leaves = () => (this.leaning ? this.leaning.until - Date.now() : 60000);
  private valid(s: SignIn) { return this.signIn === s && Date.now() < s.until && (!s.alone || this.extra.released?.(s.login) !== false) && (this.extra.logins?.() ?? []).some((l) => l.id === s.login.id && l.ref === s.login.ref && JSON.stringify(l.sites) === JSON.stringify(s.login.sites)); }
  private endSignIn() { this.signIn?.end.abort(); this.signIn = null; }
  /** The approved sign-in, if this is its website and a form that only signs in, and it sends to a website of that login. */
  /** The next form may only take what comes later in a sign-in: after the password a code, never the name or password again. */
  private onward(s: SignIn, f: Facts) { const last = Math.max(-1, ...[...s.used].map((p) => PARTS.indexOf(p))); return !PARTS.includes(f.choice as Part) || PARTS.indexOf(f.choice as Part) > last; }
  private signingIn(f: Facts) { const s = this.signIn; return s && f.signin && this.valid(s) && siteOf(f.page) === s.site && (f.signin === s.form && f.submits_to === s.to || s.sent && this.onward(s, f) && (this.target!.doc !== s.top || doc(f.signin) === doc(s.form) && !!f.alone && !!f.entry) && siteOf(f.submits_to) === siteOf(s.to)) && typeof matchLogin([s.login], s.login.name, { ...f, choice: "user" }) !== "string" ? s : null; }
  /** Every time a website is to get a file, the person says yes to this file for this website, also with "Everything allowed" and whatever was remembered. */
  private async hand(facts: Facts, act: Action & { do: "attach" }, takes: number, verdict: Verdict): Promise<boolean | string> {
    const own = this.shelf ? undefined : this.state.attached?.find((f) => f.name === act.text), shelves = this.extra.shelves; let shelf: Shelf | null = null;
    // Looked at now, as the person is asked about the file as it is.
    if (!own) { if (!shelves || !this.shelf) return `there is no attached file with this name${shelves ? ", and none in a folder whose names you have seen" : ""}`; try { shelf = await this.soon(shelves.look(this.shelf)); } catch (e) { return (e as Error).message; } if (this.over || takes !== this.takes) return false; }
    const file = own ?? shelf!;
    const site = facts.origin ?? "";                        // of the frame, as the browser counts it: its address can read like another website, or like none
    if (!/^https?:\/\/[^/]+$/.test(site)) return "this field is in a part of the page without a website of its own, so no file can go there";
    this.handing = { file, site, read: own ? (each) => this.extra.attached!.read(own.id, each) : (each) => shelves!.read(shelf!.ref, each) };
    const also = list(facts.stays), to = (facts.sends_to ?? "").split(" ").filter(Boolean), top = facts.top && /^https?:/.test(facts.top) ? siteOf(facts.top) : facts.top;
    return this.approve(facts, act, takes, verdict, { here: false, file: { name: file.name, size: file.size, ...(shelf ? { folder: shelf.folder } : {}), site, ...(top ? { top } : {}), ...(to.length ? { to } : {}), ...(also.length ? { also } : {}) } });
  }
  /** After the yes and right before the step: the copy goes into the VM, part by part. */
  private async carry(): Promise<string> {
    const { file, read } = this.handing!; let at = 0, token = "";
    await this.orLost(read(async (part) => {
      if (this.over || this.recalled) throw new Error("the approval was taken back");
      if (token && !part.length) return;                  // the empty end of a copy: only an empty file has to be named by it
      token = await this.guest.give(token, file.name, at, part); at += part.length;
    }));
    if (at !== file.size) throw new Error("the kept copy of the file is not whole");
    return token;
  }

  /** Reads one part of the approved login. Runs after the approval and right before the field is filled in. */
  private async fill(f: Facts, act: Action): Promise<string> {
    const s = this.leaning, part = f.choice as Part, gone = "the sign-in is no longer approved";
    if (act.do !== "login" || !s || !this.valid(s) || s.used.has(part) || !this.extra.read) throw new Error(gone);
    s.used.add(part);
    const value = await this.orLost(this.extra.read(s.login, part, AbortSignal.any([this.ended.signal, s.end.signal, AbortSignal.timeout(Math.max(0, s.until - Date.now()))])));
    if (!this.valid(s) || this.recalled) throw new Error(gone);
    if (!value) throw new Error("the saved login has no such part");
    this.veil.add(value, { user: "user name", password: "password", code: "one-time code" }[part]); await this.veiled(); if (!this.valid(s) || this.recalled) throw new Error(gone);
    // A quote below an earlier answer can be a piece of it, too.
    const left = this.pages.cover((t) => this.forPerson(t)); if (left) this.set({ ...(this.state.proof ? { proof: left(this.state.proof) } : {}), steps: this.state.steps.map((x) => (x.proof ? { ...x, proof: left(x.proof) } : x)) });
    return value;
  }
  private links: View["elements"] = [];                    // of the page the current step was planned on
  private relies: string[] = [];                           // websites that get text by the current step because they were allowed before
  private known(s: string) { return this.receiving.has(s) || !!this.extra.receivers?.known().includes(s); }
  /** Before text goes to a website the person has not allowed, they are asked, whatever else is allowed. The answer says nothing about the step itself: that is judged afterwards, as ever. */
  private async mayGet(facts: Facts, act: Action, takes: number): Promise<boolean | string> {
    const x = this.extra.receivers; this.relies = []; if (!x || this.state.mode === "all") return true;
    const f = this.veil.over(facts);
    // An approved sign-in has its own way, unless its form holds anything else. What it filled in can show again in another field, there the veil lies over it.
    if (facts.texts?.every(([, v], i) => v !== f.texts![i][1] && /^<(user name|password|one-time code)>$/.test(f.texts![i][1])) && this.signingIn(facts)) return true;
    // An address the agent made up can carry something. One of the page, or in the words of the person, says nothing new. What another program wrote is not theirs, and nobody can tell who added an instruction to its job.
    if (act.do === "open" && (this.links.some((e) => e.href === facts.href) || written([x.given, ...(this.extra.client ? [] : [this.state.title, ...this.state.added])]).has(facts.href))) return true;
    const all = receivers(facts, act), to = all.filter((s) => !this.known(s));
    if (to.length && facts.more) return "the form holds more text than a question about a new website can show; the person can send it themselves";
    const yes = !to.length || await this.question({ facts: f, act, second: "", to, reasons: [], heavy: false, repeat: to.every(lasting) }, takes);
    this.relies = all.filter((s) => !to.includes(s) || this.known(s)); return yes;      // also what was allowed for the job just now: taken back before the step, it does not count
  }
  private async decide(facts: Facts, act: Action, takes: number): Promise<boolean | string> {
    if (this.over || takes !== this.takes) return false;
    // What stands for a number would be entered as it is. And a number that is hidden, however the model got it, does not go out either.
    if (this.numbers && /^(type|open)$/.test(act.do) && "text" in act && (marked(act.text) || this.numbers.hides([act.text, ...(act.do === "open" ? [facts.href] : [])]))) return NO_NUMBER;      // an address counts as it is sent
    this.recalled = false; const may = await this.mayGet(facts, act, takes); if (may !== true || takes !== this.takes) return typeof may === "string" ? may : false;
    this.beside = false; this.leaning = null; const top = this.target!.doc;
    const verdict = judge(facts, act, this.extra.words, this.extra.remember), reasons = [...verdict.reasons];
    this.within = !!this.extra.remember && !!verdict.quiet && siteOf(facts.page) === this.signIn?.site || act.do === "click" && !!facts.entry && VERIFY.test(facts.label) && siteOf(facts.page) === this.signIn?.site && !verdict.reasons.length;
    // The person wants to stay signed in where a website offers it. Said once for each page: if there is no way to accept, the agent may skip it.
    if (this.extra.remember && declinesStay(facts, act) && this.offered !== `${top} ${facts.page}`) { this.offered = `${top} ${facts.page}`; return "the person wants to stay signed in here: accept this offer, tick its box if there is one and send it. Skip it only if that does not work"; }
    let login: Login | null = null;
    if (act.do === "login") {
      if (facts.top !== undefined && siteOf(facts.top) !== siteOf(facts.page)) return "the sign-in is embedded from another website; the person has to do it";
      const l = matchLogin(this.extra.logins?.() ?? [], act.text, facts);
      if (typeof l === "string") return l;
      const s = this.signingIn(facts);
      if (s?.login.id === l.id && !s.used.has(facts.choice as Part) && (this.state.mode === "all" || this.state.mode === "usual" && verdict.reasons.length === 1)) { this.leaning = s; s.form = facts.signin!; s.to = facts.submits_to; s.top = this.target!.doc; s.sent = false; this.by = SIGNING; return (this.acting = true); }
      login = l;
    }
    // The form of an approved sign-in goes out without another question, once for each time something was filled in. Who wants to be asked about everything is asked here, too.
    const s = this.state.mode !== "ask" && (act.do === "click" || act.do === "enter") && (facts.top === undefined || siteOf(facts.top) === siteOf(facts.page)) ? this.signingIn(facts) : null;
    if (s?.filled && s.form === facts.signin && s.to === facts.submits_to && !facts.dialog && !facts.href && verdict.reasons.every((r) => /^(Using a password|Signing in|Sending|A button that only says .*)$/.test(r)) && !around({ ...facts, href: "", submits_to: "", form: [], dialog: "", near: "" }, act).some((v) => v.reasons.includes("Sending")) && /log ?in|log ?on|sign ?in|anmeld|einlogg|next|continue|weiter|submit|verify|bestätig/i.test(`${facts.label} ${facts.choice}`)) { s.filled = false; this.leaning = s; this.by = SIGNING; return (this.acting = true); }
    const here = !facts.submits_to && (facts.top === undefined || siteOf(facts.top) === siteOf(facts.page)) && (!facts.href || /^https?:/.test(facts.href) && siteOf(facts.href) === siteOf(facts.page));
    // Choosing the one-time code belongs to a sign-in that is approved and holds one. The second model has no say in it.
    const way = this.signIn;
    if (this.within && way?.sent && this.valid(way) && way.login.has?.includes("code") && !way.used.has("code") && here && !facts.dialog && APP.test(facts.label) && !SENDS.test(facts.label) && this.state.mode !== "ask") { this.by = SIGNING; return (this.acting = true); }
    // A released login goes in without the person, on its own website like every other one. If its store does not open it, they are asked.
    // With "Auto" their own words still count, and a job from another program asks: it got that far only with "Everything allowed".
    const free = () => this.state.mode === "all" || this.state.mode === "usual" && !this.extra.client && verdict.reasons.length === 1;
    const entered = login ? this.fresh : null; if (login) this.fresh = null;
    const now = !!entered && entered.id === login!.id && entered.doc === top && entered.page === address(facts) && facts.top === undefined && !!facts.alone && entered.takes === takes && Date.now() < entered.until && !!facts.signin && !this.extra.client && free();
    const alone = now || !!login && free() && !!this.extra.release && await this.thisTurn((signal) => this.extra.release!(login, signal)).catch(() => false);
    if (this.over || takes !== this.takes) return false;
    const handed = act.do === "attach" ? await this.hand(facts, { do: "attach", text: act.text }, takes, verdict) : null;
    if (typeof handed === "string") return handed;
    const yes = handed ?? (alone ? (this.acting = free() && !this.recalled) : await this.approve(facts, act, takes, verdict, { here, ...(login ? { has: login.has ?? null } : {}) }));
    if (alone) this.by = now ? "You had just entered this login" : "This login signs in without asking";
    if (yes && login) { this.endSignIn(); this.leaning = this.signIn = { login, site: siteOf(facts.page), until: now ? entered!.until : Date.now() + LOGIN_MS, used: new Set(), form: facts.signin ?? "", to: facts.submits_to, top, sent: false, filled: false, alone: alone && !now, end: new AbortController() }; }
    if (yes && !login && (act.do === "attach" || matters(facts, act, reasons, this.level))) {      // a page can send a file at once
      // While the question was open the page can have changed: what it says by now is not the answer to this step.
      this.effect = { sites: null };
      try { const v = await this.guest.view(); this.pages.saw(this.forPerson(v), FRAME_TEXT, v); this.effect.sites = (act.do === "open" ? [act.text] : [facts.page, facts.top ?? "", facts.submits_to, facts.href]).map(siteOf).filter(Boolean); } catch { /* then nobody can say what is new after the step */ }
      await this.keepStep(told(this.forPerson(act), this.forPerson(facts.label), this.forPerson({ choice: facts.choice, also: facts.also ?? [] })) + (act.do === "open" ? "" : on(this.veil.over(facts.page))));
    }
    this.beside = yes && !login && !this.needed && act.do !== "open" && top === this.signIn?.top && !facts.submits_to && (!facts.href || facts.href.split("#")[0] === `${facts.page}${facts.query}`.split("#")[0]);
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
      await wait(this.back ? Math.min(this.everyMs, 15) : this.everyMs);
    }
  }
}
