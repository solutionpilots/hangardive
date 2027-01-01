// Files of a job: what the browser in the VM downloaded, on its way to the person.
// The VM is not trusted: a name is only ever a name, a size only a claim. Nothing in here knows Electron or the operating system.
import { randomUUID } from "node:crypto";

/** A file of a job, as the person sees it. `until`: the app holds it up to then. `why`: it never arrived, and this is why. `folder`: the app saved it there by itself, `as`: under this other name. `stays`: why it could not. */
export type JobFile = { id: string; name: string; size: number; site: string; until?: number; why?: string; saved?: boolean; risky?: boolean; folder?: string; as?: string; stays?: string };
/** What the VM says about one download. `id` is the VM's own and only ever goes back to it. */
export type Download = { id: string; name: string; url: string; size: number; got: number; state: "running" | "done" | "failed" };
/** Where the app holds files until the person saves them. `room`: why a file of this size cannot come in, or "". `close` says until when it is held. */
export type Keep = { room: (size: number) => Promise<string>; open: (id: string) => Promise<{ write: (part: Buffer) => Promise<void>; close: () => Promise<number>; drop: () => Promise<void> }> };

/** Without a folder for them, and with one: more the VM does not report. */
export const MOST_FILES = 200, MOST_INTO = 300;
/** So much comes in one reply. A line to the VM takes a megabyte, so the same size works in the other direction. */
export const PART = 256 * 1024;
const LISTED = MOST_INTO;
/** More than the VM ever sends in a name or an address. */
const NAME = 1000, ADDRESS = 2000;
export const full = (least: number) => `your Mac would have less than ${least / 1e9} GB free`, FULL = full(5e9);
const isFull = (e: Error) => /^your Mac would have less than/.test(e.message);
const HERE = "it could not be stored on this Mac", NOT_THERE = "it could not be fetched from the VM", CHANGED = "the VM changed what it said about it", SLOW = "it came in too slowly", LONG = "the downloads took too long";
/** Everything that is fetched before one answer shares this time. */
const DOWNLOAD_MS = 10 * 60000;
/** Each file gets this much, and then has to come from the VM at least this fast. */
const START_MS = 10000, LEAST = 256 * 1024;
/** A download that is still coming in counts as moving only if it gets at least this many bytes per second. */
const CRAWL = 1024;

/** A name a website chose, as a name of one file: it leads nowhere else, is not hidden in the Finder, and no sign turns or pushes the ending out of sight. */
export function safeName(raw: string): string {
  const clean = (t: string) => t.replace(/^[. ]+|[. ]+$/g, "");
  const name = clean(String(raw).toWellFormed().normalize("NFC").replace(/[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, "").replace(/[\u2800\uFFFC\u{1D159}]/gu, " ").replace(/[/\\:]/g, "_").replace(/\s+/g, " "));       // the second lot are signs that look like nothing
  const end = /\.[^. ]{1,16}$/.exec(name)?.[0] ?? "";
  let front = name.slice(0, name.length - end.length);
  while (Buffer.byteLength(front + end) > 200) front = [...front].slice(0, -1).join("");
  return clean(front + end) || "download";
}
/** What a person can attach to one job, for the file fields of websites. */
export const MOST_ATTACHED = 10, ATTACHED_BYTES = 100 * 1000 * 1000;
export type Attached = { id: string; name: string; size: number };
/** The copies a job holds: `read` gives the content of one, part by part. `drop` removes them all. */
export type Attachments = { list: Attached[]; read: (id: string, each: (part: Buffer) => Promise<void>) => Promise<unknown>; drop: () => void };
export const typeOf = (name: string) => /\.([^. <>]{1,16})$/.exec(name)?.[1]?.toLowerCase() ?? "";
export const sized = (n: number) => (n < 1000 ? `${n} B` : n < 1e6 ? `${Math.round(n / 1000)} KB` : `${(n / 1e6).toFixed(1)} MB`);
/** Programs, scripts and what starts one when opened. The person is warned before such a file gets to their folder. */
const RISKY = /\.(app|appex|command|sh|bash|zsh|csh|tool|scpt|scptd|applescript|terminal|workflow|action|shortcut|pkg|mpkg|dmg|iso|jar|ksh|fish|run|desktop|py|pyw|pyz|pyc|rb|pl|php|js|mjs|cjs|jse|wsf|hta|reg|lnk|jnlp|vbe|psm1|html?|xhtml|svg|webloc|inetloc|fileloc|url|mobileconfig|provisionprofile|prefpane|saver|qlgenerator|kext|plugin|crx|exe|msi|bat|cmd|ps1|vbs|scr|com|docm|dotm|xlsm|xltm|pptm)$/i;
export const risky = (name: string) => RISKY.test(name);

/** Anything that is not in exactly the expected form, or more of anything than the VM ever sends, is an error and not an empty list: the connection counts as broken. */
export function readDownloads(x: unknown): Download[] {
  const num = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;
  const long = () => new Error("the VM sent more than it may"), bad = () => new Error("the VM sent what cannot be read");
  if (!Array.isArray(x)) throw bad();
  if (x.length > LISTED) throw long();
  return x.map((d: any) => {
    if (typeof d?.name === "string" && d.name.length > NAME || typeof d?.url === "string" && d.url.length > ADDRESS) throw long();
    if (!(d && typeof d.id === "string" && d.id.length <= 64 && /^[\w-]+$/.test(d.id) && typeof d.name === "string" && typeof d.url === "string" && num(d.size) && num(d.got) && ["running", "done", "failed"].includes(d.state))) throw bad();
    return { id: d.id, name: d.name, url: d.url, size: d.size, got: d.got, state: d.state as Download["state"] };
  });
}
const host = (url: string) => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.host : ""; } catch { return ""; } };

/** `d`: what the VM says now. `mark`, `moved`: how far it was when it last moved, and when. */
type Known = { d: Download; file: JobFile; mark: number; moved: number; settled: boolean };
/** `most`: so many files a job fetches. */
export type Limits = { stallMs?: number; downloadMs?: number; startMs?: number; most?: number };
/** The downloads of one job. Each finished one is fetched once; what does not arrive is listed with the reason. */
export class Downloads {
  private known = new Map<string, Known>();
  private beyond = new Set<string>();
  private keep: Keep;
  private part: (id: string, at: number) => Promise<Buffer | null>;
  private tell: (f: JobFile) => void;
  private stallMs: number;
  private downloadMs: number;
  private startMs: number;
  private stop: AbortSignal;
  readonly most: number;
  /** Time that went into downloads since the last answer, and since when something for them is under way. */
  private spent = 0;
  private since: number | null = null;
  /** `part`: null if the VM does not give it; it throws once the VM is out of reach. `tell`: a file arrived, or will not. `stop`: the job is stopped. */
  constructor(keep: Keep, part: (id: string, at: number) => Promise<Buffer | null>, tell: (f: JobFile) => void, { stallMs = 30000, downloadMs = DOWNLOAD_MS, startMs = START_MS, most = MOST_FILES }: Limits = {}, stop: AbortSignal = new AbortController().signal) {
    this.keep = keep; this.part = part; this.tell = tell; this.stop = stop; this.stallMs = stallMs; this.downloadMs = downloadMs; this.startMs = startMs; this.most = most;
  }
  /** How much of the time before this answer is left. */
  left() { return this.downloadMs - this.spent - (this.since === null ? 0 : Date.now() - this.since); }
  /** Asking the browser, setting up the storage, fetching and waiting all count against the one time of an answer. */
  async timed<T>(work: () => Promise<T>): Promise<T> {
    if (this.since !== null) return work();
    this.since = Date.now();
    try { return await work(); } finally { this.spent += Date.now() - this.since; this.since = null; }
  }
  /** What `step` gives, or nothing once `until` has passed: it is looked at before the step starts, and the step is not waited for any longer. Stop ends the wait at once, and nothing more is done or told. `late` puts away what still comes. */
  async within<T>(step: () => Promise<T>, until = Date.now() + this.left(), late?: (x: T) => unknown): Promise<T | undefined> {
    this.stop.throwIfAborted();
    if (Date.now() >= until) return undefined;
    const doing = step();
    let t: ReturnType<typeof setTimeout> | undefined, over = () => {};
    try {
      const done = await Promise.race([doing.then((x) => ({ x })), new Promise<null>((r) => { over = () => r(null); t = setTimeout(over, until - Date.now() + 1); this.stop.addEventListener("abort", over, { once: true }); })]);      // + 1: a timer may ring a millisecond early, and the next step would still start
      if (done && !this.stop.aborted && Date.now() < until) return done.x;        // done, but after the time: that is too late as well
      doing.then(late, () => {}).catch(() => {});
      this.stop.throwIfAborted();
      return undefined;
    } finally { clearTimeout(t); this.stop.removeEventListener("abort", over); }
  }
  answered() { this.spent = 0; }
  /** Downloads that are not in the list at all. */
  get unlisted() { return this.beyond.size; }

  /** What the VM reports now. `page`: the address of the page, for downloads that have none of their own. */
  async take(list: Download[], page: string): Promise<void> { return this.timed(() => this.taken(list, page)); }
  private async taken(list: Download[], page: string): Promise<void> {
    for (const d of list) {
      let k = this.known.get(d.id);
      if (!k) {
        const over = this.known.size >= this.most;
        if (this.known.size >= LISTED) { this.beyond.add(d.id); continue; }
        const name = safeName(d.name);
        this.known.set(d.id, (k = { d, mark: d.got, moved: Date.now(), settled: false, file: { id: randomUUID(), name, size: 0, site: host(d.url) || host(page), ...(risky(name) ? { risky: true } : {}) } }));
        if (over) { this.miss(k, `a job fetches at most ${this.most} files`); k.settled = true; }
      } else if (k.settled) continue;
      // What was announced under an id stays: the name, the address and, once it is complete, the size.
      else if (d.name !== k.d.name || d.url !== k.d.url || (k.d.state === "done" && d.size !== k.d.size)) { this.miss(k, CHANGED); k.settled = true; continue; }
      if (d.got - k.mark >= (CRAWL * this.stallMs) / 1000) { k.mark = d.got; k.moved = Date.now(); }
      k.d = d;
    }
    for (const k of this.known.values()) {
      if (k.settled) continue;
      if (k.d.state === "failed") { this.miss(k, "the download failed"); k.settled = true; }
      else if (k.d.state === "done") await this.fetch(k);
    }
  }
  /** Whether a download is still coming in. One that stands still or crawls is not waited for. */
  running() { return [...this.known.values()].some((k) => !k.settled && k.d.state === "running" && Date.now() - k.moved < this.stallMs); }
  /** What has not arrived by now is listed as missing. It still arrives if it gets done while the job goes on. */
  missing() { for (const k of this.known.values()) if (!k.settled) this.miss(k, k.d.state === "running" ? "the download did not finish" : "the job ended before it arrived"); }
  /** For the models and for noticing that something happened: each download by name, website and how far it is. */
  told(): string[] { return [...this.known.values()].map((k) => `${k.file.name}${k.file.site ? ` from ${k.file.site}` : ""} (${k.file.why ? `missing: ${k.file.why}` : k.settled ? "complete" : "not complete yet"})`); }

  private miss(k: Known, why: string) {
    if (k.file.why === why) return;
    k.file = { ...k.file, size: k.d.size, why }; this.tell(k.file);
  }
  private async fetch(k: Known) {
    const { id, size, got } = k.d, fail = (why: string) => { k.settled = true; this.miss(k, why); };
    if (got !== size) return fail("it did not arrive whole");
    const no = await this.within(() => this.keep.room(size).catch(() => HERE));
    if (no === undefined) return fail(LONG);
    if (no) return fail(no);
    const into = await this.within(() => this.keep.open(k.file.id).catch((e: Error) => (isFull(e) ? e.message : HERE)), undefined, (x) => (typeof x === "string" ? 0 : x.drop()));
    if (into === undefined) return fail(LONG);
    if (typeof into === "string") return fail(into);
    // Not waited for: a write that hangs would hang this, too.
    const away = () => { into.drop().catch(() => {}); }, gone = (why: string) => { away(); fail(why); };
    const began = Date.now(), own = began + this.startMs + (size / LEAST) * 1000, end = began + this.left(), until = Math.min(own, end), late = own <= end ? SLOW : LONG;
    try {
      // The last round asks for what comes after the end: there has to be nothing.
      for (let at = 0; ; ) {
        const part = await this.within(() => this.part(id, at), until);
        if (part === undefined) return gone(late);
        if (!part || part.length !== Math.min(PART, size - at)) return gone(NOT_THERE);
        if (!part.length) break;
        const no = await this.within(() => into.write(part).then(() => "", (e: Error) => (isFull(e) ? e.message : HERE)), until);
        if (no === undefined) return gone(late);
        if (no) return gone(no);
        at += part.length;
      }
      const held = await this.within(() => into.close().catch(() => 0), until, away);
      if (held === undefined) return gone(late);
      if (!held) return gone(HERE);
      k.settled = true; const { why: _, ...file } = k.file; k.file = { ...file, size, until: held }; this.tell(k.file);
    } catch (e) { away(); throw e; }                        // Stop, or the VM is out of reach: nothing half stays
  }
}
