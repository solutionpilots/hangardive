// Files of a job: what the browser in the VM downloaded, on its way to the person.
// The VM is not trusted: a name is only ever a name, a size only a claim. Nothing in here knows Electron or the operating system.
import { randomUUID } from "node:crypto";

/** A file of a job, as the person sees it. `until`: the app holds it up to then. `why`: it never arrived, and this is why. */
export type JobFile = { id: string; name: string; size: number; site: string; until?: number; why?: string; saved?: boolean; risky?: boolean };
/** What the VM says about one download. `id` is the VM's own and only ever goes back to it. */
export type Download = { id: string; name: string; url: string; size: number; got: number; state: "running" | "done" | "failed" };
/** Where the app holds files until the person saves them. `room`: why a file of this size cannot come in, or "". `close` says until when it is held. */
export type Keep = { room: (size: number) => Promise<string>; open: (id: string) => Promise<{ write: (part: Buffer) => Promise<void>; close: () => Promise<number>; drop: () => Promise<void> }> };

export const MOST_FILES = 200;
/** So much comes in one reply. A line to the VM takes a megabyte, so the same size works in the other direction. */
export const PART = 256 * 1024;
const LISTED = 300;
/** More than the VM ever sends in a name or an address. */
const NAME = 1000, ADDRESS = 2000;
export const FULL = "your Mac would have less than 5 GB free";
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
/** Programs, scripts and what starts one when opened. The person is warned before such a file gets to their folder. */
const RISKY = /\.(app|appex|command|sh|bash|zsh|csh|tool|scpt|scptd|applescript|terminal|workflow|action|shortcut|pkg|mpkg|dmg|iso|jar|ksh|fish|run|desktop|py|pyw|pyz|pyc|rb|pl|php|js|mjs|cjs|jse|wsf|hta|reg|lnk|jnlp|vbe|psm1|html?|xhtml|svg|webloc|inetloc|fileloc|url|mobileconfig|provisionprofile|prefpane|saver|qlgenerator|kext|plugin|crx|exe|msi|bat|cmd|ps1|vbs|scr|com|docm|dotm|xlsm|xltm|pptm)$/i;
export const risky = (name: string) => RISKY.test(name);

/** Only entries in exactly the expected form count. More of anything than the VM ever sends is not looked at, and the connection counts as broken. */
export function readDownloads(x: unknown): Download[] {
  const num = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;
  const long = () => new Error("the VM sent more than it may");
  if (Array.isArray(x) && x.length > LISTED) throw long();
  return (Array.isArray(x) ? x : []).flatMap((d: any) => {
    if (typeof d?.name === "string" && d.name.length > NAME || typeof d?.url === "string" && d.url.length > ADDRESS) throw long();
    return d && typeof d.id === "string" && d.id.length <= 64 && /^[\w-]+$/.test(d.id) && typeof d.name === "string" && typeof d.url === "string" && num(d.size) && num(d.got) && ["running", "done", "failed"].includes(d.state)
      ? [{ id: d.id, name: d.name, url: d.url, size: d.size, got: d.got, state: d.state as Download["state"] }] : [];
  });
}
const host = (url: string) => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.host : ""; } catch { return ""; } };

/** `d`: what the VM says now. `mark`, `moved`: how far it was when it last moved, and when. */
type Known = { d: Download; file: JobFile; mark: number; moved: number; settled: boolean };
export type Limits = { stallMs?: number; downloadMs?: number; startMs?: number };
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
  /** Time spent fetching and waiting since the last answer. */
  private spent = 0;
  /** `part`: null if the VM does not give it; it throws once the VM is out of reach. `tell`: a file arrived, or will not. */
  constructor(keep: Keep, part: (id: string, at: number) => Promise<Buffer | null>, tell: (f: JobFile) => void, { stallMs = 30000, downloadMs = DOWNLOAD_MS, startMs = START_MS }: Limits = {}) {
    this.keep = keep; this.part = part; this.tell = tell; this.stallMs = stallMs; this.downloadMs = downloadMs; this.startMs = startMs;
  }
  /** How much of the time before this answer is left. */
  left() { return this.downloadMs - this.spent; }
  waited(ms: number) { this.spent += ms; }
  answered() { this.spent = 0; }
  /** Downloads that are not in the list at all. */
  get unlisted() { return this.beyond.size; }

  /** What the VM reports now. `page`: the address of the page, for downloads that have none of their own. */
  async take(list: Download[], page: string): Promise<void> {
    for (const d of list) {
      let k = this.known.get(d.id);
      if (!k) {
        const over = this.known.size >= MOST_FILES;
        if (this.known.size >= LISTED) { this.beyond.add(d.id); continue; }
        const name = safeName(d.name);
        this.known.set(d.id, (k = { d, mark: d.got, moved: Date.now(), settled: false, file: { id: randomUUID(), name, size: 0, site: host(d.url) || host(page), ...(risky(name) ? { risky: true } : {}) } }));
        if (over) { this.miss(k, `a job fetches at most ${MOST_FILES} files`); k.settled = true; }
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
    if (this.left() <= 0) return fail(LONG);
    const no = await this.keep.room(size).catch(() => HERE);
    if (no) return fail(no);
    const into = await this.keep.open(k.file.id).catch(() => null);
    if (!into) return fail(HERE);
    const gone = async (why: string) => { await into.drop(); fail(why); };
    const began = Date.now(), own = this.startMs + (size / LEAST) * 1000, until = began + Math.min(own, this.left()), late = own <= this.left() ? SLOW : LONG;
    try {
      // The last round asks for what comes after the end: there has to be nothing.
      for (let at = 0; ; ) {
        const part = await this.before(until, () => this.part(id, at));
        if (part === undefined) return await gone(late);
        if (!part || part.length !== Math.min(PART, size - at)) return await gone(NOT_THERE);
        if (!part.length) break;
        try { await into.write(part); } catch (e) { return await gone((e as Error).message === FULL ? FULL : HERE); }
        at += part.length;
      }
      let held: number;
      try { held = await into.close(); } catch { return await gone(HERE); }
      k.settled = true; const { why: _, ...file } = k.file; k.file = { ...file, size, until: held }; this.tell(k.file);
    } catch (e) { await into.drop(); throw e; }             // the VM is out of reach, as after Stop: nothing half stays
    finally { this.spent += Date.now() - began; }
  }
  /** What `ask` gives, or nothing if that takes longer than until then. After the deadline nothing is asked. */
  private async before<T>(until: number, ask: () => Promise<T>): Promise<T | undefined> {
    if (Date.now() >= until) return undefined;
    const answer = ask(); answer.catch(() => {});
    let t: ReturnType<typeof setTimeout> | undefined;
    try { return await Promise.race([answer, new Promise<undefined>((r) => (t = setTimeout(() => r(undefined), until - Date.now())))]); }
    finally { clearTimeout(t); }
  }
}
