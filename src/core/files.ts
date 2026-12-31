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

/** A name a website chose, as a name of one file: it leads nowhere else, is not hidden in the Finder, and no sign turns or pushes the ending out of sight. */
export function safeName(raw: string): string {
  const clean = (t: string) => t.replace(/^[. ]+|[. ]+$/g, "");
  const name = clean(String(raw).toWellFormed().normalize("NFC").replace(/[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, "").replace(/[/\\:]/g, "_").replace(/\s+/g, " "));
  const end = /\.[^. ]{1,16}$/.exec(name)?.[0] ?? "";
  let front = name.slice(0, name.length - end.length);
  while (Buffer.byteLength(front + end) > 200) front = [...front].slice(0, -1).join("");
  return clean(front + end) || "download";
}
/** Programs, scripts and what starts one when opened. The person is warned before such a file gets to their folder. */
const RISKY = /\.(app|appex|command|sh|bash|zsh|csh|tool|scpt|scptd|applescript|terminal|workflow|action|shortcut|pkg|mpkg|dmg|iso|jar|py|rb|pl|js|mjs|html?|xhtml|svg|webloc|inetloc|fileloc|url|mobileconfig|provisionprofile|prefpane|saver|qlgenerator|kext|plugin|crx|exe|msi|bat|cmd|ps1|vbs|scr|com|docm|dotm|xlsm|xltm|pptm)$/i;
export const risky = (name: string) => RISKY.test(name);

/** Only entries in exactly the expected form count. */
export function readDownloads(x: unknown): Download[] {
  const num = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;
  return (Array.isArray(x) ? x.slice(0, LISTED) : []).flatMap((d: any) => (d && typeof d.id === "string" && /^[\w-]{1,64}$/.test(d.id) && typeof d.name === "string" && typeof d.url === "string" && num(d.size) && num(d.got) && ["running", "done", "failed"].includes(d.state)
    ? [{ id: d.id, name: d.name, url: d.url, size: d.size, got: d.got, state: d.state as Download["state"] }] : []));
}
const host = (url: string) => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.host : ""; } catch { return ""; } };

type Known = { d: Download; file: JobFile; got: number; moved: number; settled: boolean };
/** The downloads of one job. Each finished one is fetched once; what does not arrive is listed with the reason. */
export class Downloads {
  private known = new Map<string, Known>();
  private keep: Keep;
  private part: (id: string, at: number) => Promise<Buffer | null>;
  private tell: (f: JobFile) => void;
  private stallMs: number;
  /** `part`: null if the VM does not give it; it throws once the VM is out of reach. `tell`: a file arrived, or will not. */
  constructor(keep: Keep, part: (id: string, at: number) => Promise<Buffer | null>, tell: (f: JobFile) => void, stallMs = 30000) {
    this.keep = keep; this.part = part; this.tell = tell; this.stallMs = stallMs;
  }

  /** What the VM reports now. `page`: the address of the page, for downloads that have none of their own. */
  async take(list: Download[], page: string): Promise<void> {
    for (const d of list) {
      let k = this.known.get(d.id);
      if (!k) {
        const over = this.known.size >= MOST_FILES;
        if (this.known.size >= LISTED) continue;
        const name = safeName(d.name);
        this.known.set(d.id, (k = { d, got: d.got, moved: Date.now(), settled: false, file: { id: randomUUID(), name, size: 0, site: host(d.url) || host(page), ...(risky(name) ? { risky: true } : {}) } }));
        if (over) { this.miss(k, `a job fetches at most ${MOST_FILES} files`); k.settled = true; }
      }
      if (d.got !== k.got) { k.got = d.got; k.moved = Date.now(); }
      k.d = d;
    }
    for (const k of this.known.values()) {
      if (k.settled) continue;
      if (k.d.state === "failed") { this.miss(k, "the download failed"); k.settled = true; }
      else if (k.d.state === "done") await this.fetch(k);
    }
  }
  /** Whether a download is still coming in. One that stands still for a while is not waited for. */
  running() { return [...this.known.values()].some((k) => !k.settled && k.d.state === "running" && Date.now() - k.moved < this.stallMs); }
  /** What has not arrived by now is listed as missing. It still arrives if it gets done while the job goes on. */
  missing() { for (const k of this.known.values()) if (!k.settled) this.miss(k, k.d.state === "running" ? "the download did not finish" : "the job ended before it arrived"); }
  /** For the models and for noticing that something happened: each download by name and how far it is. */
  told(): string[] { return [...this.known.values()].map((k) => `${k.file.name} (${k.file.why ? `missing: ${k.file.why}` : k.settled ? "downloaded" : "still downloading"})`); }

  private miss(k: Known, why: string) {
    if (k.file.why === why) return;
    k.file = { ...k.file, size: k.d.size, why }; this.tell(k.file);
  }
  private async fetch(k: Known) {
    const { id, size } = k.d, fail = (why: string) => { k.settled = true; this.miss(k, why); };
    const no = await this.keep.room(size).catch(() => "it could not be stored on this Mac");
    if (no) return fail(no);
    const here = "it could not be stored on this Mac", into = await this.keep.open(k.file.id).catch(() => null);
    if (!into) return fail(here);
    try {
      for (let at = 0; at < size; ) {
        const part = await this.part(id, at);
        if (!part?.length || part.length > PART || at + part.length > size) { await into.drop(); return fail("it could not be fetched from the VM"); }
        try { await into.write(part); } catch { await into.drop(); return fail(here); }
        at += part.length;
      }
      let until: number;
      try { until = await into.close(); } catch { await into.drop(); return fail(here); }
      k.settled = true; const { why: _, ...file } = k.file; k.file = { ...file, size, until }; this.tell(k.file);
    } catch (e) { await into.drop(); throw e; }             // the VM is out of reach, as after Stop: nothing half stays
  }
}
