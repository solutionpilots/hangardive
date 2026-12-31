// Updates: looks once a day and tells the person, who decides. The app loads the file itself, as Electron's updater would not say how far it is, and compares it with its checksum. The updater then gets it from the disk, and macOS checks that the new version is signed by the same team. It is installed by a restart, or when the app is next closed.
import { createHash, randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { closeSync, createReadStream, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { left } from "../platform/image-mac.ts";

/** "off": a build without a place for updates. "found": there is a new version, and the person can load or skip it. "checking": loaded, the checksum and then the updater of macOS look at it. "ready": loaded and checked, waits for the app to close. "installing": the app is closing for it. `far`: only while it loads, `part` is null if the server does not say how large the file is. */
export type State = { phase: "off" | "idle" | "looking" | "found" | "loading" | "checking" | "ready" | "installing" | "latest" | "failed"; version: string; text: string; far?: { part: number | null; more: string } };
type Found = { version: string; next: { url: string; sha256: string; minimumSystemVersion: string } };
type Updater = Pick<EventEmitter, "on"> & { setFeedURL(o: { url: string; serverType: "json" }): void; checkForUpdates(): void; quitAndInstall(): void };
type Parts = { version: string; system: string; feed: string; updater: Updater; get: (url: string, signal?: AbortSignal) => Promise<any>; wanted: () => boolean; tell: () => void; movable: () => boolean; now?: () => number; file?: string; skip?: string;
  /** Where the file is kept while it is loaded and checked. What is left of it goes at every start. */ dir: string;
  load: (url: string, signal: AbortSignal) => Promise<Response>; far: () => void; fixed?: () => boolean; seen?: string; before?: boolean; idle?: number };

const DAY = 24 * 3600000, HOUR = 3600000, MOST = 2e9;      // MOST: bytes, many times the size of the app. An answer without an end must not fill the disk
const mb = (n: number) => Math.round(n / 1e6);
const numbers = (v: unknown) => { const m = /^(\d{1,6})\.(\d{1,6})(?:\.(\d{1,6}))?$/.exec(String(v)); return m && [m[1], m[2], m[3] ?? 0].map(Number); };
export function newer(a: unknown, b: unknown): boolean {
  const x = numbers(a), y = numbers(b); if (!x || !y) return false;
  const i = x.findIndex((n, k) => n !== y[k]); return i >= 0 && x[i] > y[i];
}

export class Updates {
  state: State = { phase: "idle", version: "", text: "" };
  /** Called if the app was closing for an update and that failed. */
  stuck = () => {};
  /** The last restart for an update did not work. */
  trouble = false;
  /** The app runs in a newer version than at its last start, and the person has not put the note away. */
  updated = false;
  private end: AbortController | null = null;             // of what is being loaded
  private at = "";                                         // the folder of what is being loaded or checked
  private due = 0;
  private found: Found | null = null;
  private asked = false;                                   // the person pressed Check Now, maybe while the app was looking by itself
  private p: Parts;
  /** `file`: when it last looked and found nothing to load, so that a restart does not make it look again. `skip`: the version the person does not want. `seen`: the version that ran last. `before`: the app was started here before. `fixed`: the app lies where nothing can be changed. `idle`: so many ms without a sign of life end the loading. */
  constructor(p: Parts) {
    this.p = p;
    if (!p.feed) { this.state = { phase: "off", version: "", text: "This copy was built from the source and does not update itself." }; return; }
    try { for (const name of readdirSync(p.dir)) if (/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(name)) this.clean(join(p.dir, name)); } catch { /* nothing was ever loaded */ }
    const last = this.last(); if (last) { this.due = last + DAY; this.state.text = `Last looked on ${new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" }).format(last)}.`; }
    if (p.seen) this.compare(p.seen);
    p.updater.on("update-downloaded", () => { if (this.state.phase !== "checking") return; this.clean(); this.set("ready", `Version ${this.state.version} is ready. It is installed when you quit HangarDive.`); });
    p.updater.on("update-not-available", () => { this.clean(); this.latest("This is the latest version."); });
    p.updater.on("error", (e: Error) => this.failed(e));
  }
  /** Whether this version is newer than the one that ran last. Versions up to 0.5.0 did not write that down. */
  private compare(seen: string) {
    let before = ""; try { before = readFileSync(seen, "utf8").trim(); } catch { if (this.p.before) before = "0.0.0"; }
    if (before === this.p.version) return;
    if (newer(this.p.version, before)) { this.updated = true; this.state.text = "HangarDive was updated to this version."; }
    try { writeFileSync(seen, this.p.version, { mode: 0o600 }); } catch { /* it is said once more */ }
  }
  private set(phase: State["phase"], text: string, version = this.state.version) { this.state = { phase, version, text }; this.p.tell(); }
  private clean(dir = this.at) { if (dir) try { rmSync(dir, { recursive: true, force: true }); } catch { /* the next start tries again */ } }
  private failed(e: Error) {
    if (this.state.phase === "installing") { this.trouble = true; this.set("ready", `The restart did not work: ${e.message.slice(0, 200).replace(/([^.!?])$/, "$1.")} Quit HangarDive and open it again.`); this.stuck(); return; }
    if (this.state.phase === "ready") return;              // what is loaded stays loaded
    this.clean();
    this.due = this.now() + HOUR;
    this.set("failed", this.p.movable() && /read-only/i.test(e.message) ? "HangarDive cannot update itself where it is now. Move it to the Applications folder and open it again." : `${["loading", "checking"].includes(this.state.phase) ? `Version ${this.state.version} was not installed` : "Looking for updates did not work"}: ${e.message.slice(0, 200)}`);
  }
  /** 0 if it never looked, or if the clock was changed since. */
  private last() { try { const t = Number(readFileSync(this.p.file!, "utf8")); return t > 0 && t <= this.now() ? t : 0; } catch { return 0; } }
  /** Only an answer without a new version counts: one that was found has to be loaded, if need be after the next start. */
  private latest(text: string) { try { if (this.p.file) writeFileSync(this.p.file, String(this.now()), { mode: 0o600 }); } catch { /* it looks once more */ } this.set("latest", text); }
  private now() { return (this.p.now ?? Date.now)(); }
  /** Called now and then. Looks at most once a day, and after a failure once an hour. */
  tick() { if (this.p.wanted() && this.now() >= this.due) void this.look(); }
  private skipped() { try { return readFileSync(this.p.skip!, "utf8").trim(); } catch { return ""; } }
  /** This version is not offered again, unless the person looks. A newer one is. */
  skip(version: unknown) {
    if (this.state.phase !== "found" || version !== this.state.version) return;
    writeFileSync(this.p.skip!, this.state.version, { mode: 0o600 }); this.found = null; this.latest(`Version ${this.state.version} is skipped. Check Now offers it again.`);
  }
  /** Loads what was found. After a failure it looks first, as the release may have been replaced meanwhile. Another version is only offered. */
  async load(version: unknown) {
    if (version !== this.state.version) return;
    if (this.state.phase === "failed" && version) await this.look(true);
    const f = this.found; if (this.state.phase !== "found" || !f || version !== f.version) return; await this.fetch(f);
  }
  /** Only while it loads. It is offered again. */
  cancel() { if (this.state.phase !== "loading") return; this.end?.abort(); this.set("found", `Version ${this.state.version} is available.`); }
  /** Now, also if the person switched off looking by itself. `ask`: the person looks, so a version they skipped is offered again. */
  async look(ask = false) {
    if (ask && this.state.phase === "looking") this.asked = true;
    if (["off", "looking", "loading", "checking", "ready", "installing"].includes(this.state.phase)) return;
    this.due = this.now() + DAY; this.found = null; this.asked = ask; this.set("looking", "Looking for a new version.", "");
    try {
      const { version, next } = await this.read(this.p.feed);
      if (!newer(version, this.p.version)) return this.latest("This is the latest version.");
      // A version this macOS cannot start must not replace one that works.
      if (newer(next.minimumSystemVersion, this.p.system)) return this.latest(`Version ${version} needs macOS ${next.minimumSystemVersion} or later. This is the latest one for your Mac.`);
      if (!this.asked && version === this.skipped()) return this.latest(`Version ${version} is skipped. Check Now offers it again.`);
      this.found = { version, next }; this.set("found", `Version ${version} is available.`, version);
    } catch (e) { this.failed(e as Error); }
  }
  private async fetch({ version, next }: Found) {
    // Whoever ends this load also says what comes next, so afterwards it only tidies up. Each one has a folder of its own: the next may begin before this one is gone.
    const end = this.end = new AbortController(), dir = this.at = join(this.p.dir, randomUUID()), zip = join(dir, "HangarDive.zip"), feed = join(dir, "update.json");
    try {
      this.set("loading", `Loading version ${version}.`, version);
      if (this.p.fixed?.()) throw new Error("the app is on a read-only volume");      // the updater would say so only after the whole download
      // From here on only the file that belongs to this version. The address above may name another one a moment later, and the updater looks at neither the system nor the version.
      const own = new URL("update.json", next.url).href, same = await this.read(own, end.signal); end.signal.throwIfAborted();
      if (same.version !== version || same.next.minimumSystemVersion !== next.minimumSystemVersion || same.next.sha256 !== next.sha256) throw new Error("the release is not complete yet");
      mkdirSync(dir, { recursive: true, mode: 0o700 }); await this.save(next.url, zip, end);
      this.set("checking", `Checking version ${version}.`);
      const sum = createHash("sha256"); for await (const d of createReadStream(zip)) sum.update(d);
      if (sum.digest("hex") !== next.sha256) throw new Error("the file is damaged or not the published one. Try again.");
      // Nothing else of what the server said: with a `delta` the updater would load another file by itself, which nobody has compared.
      writeFileSync(feed, JSON.stringify({ currentRelease: version, releases: [{ version, updateTo: { version, url: pathToFileURL(zip).href, sha256: next.sha256 } }] }), { mode: 0o600 });
      this.p.updater.setFeedURL({ url: pathToFileURL(feed).href, serverType: "json" }); this.p.updater.checkForUpdates();
      const { state } = this; setTimeout(() => { if (this.state === state && state.phase === "checking") this.set("checking", `Checking version ${version} takes longer than usual. If nothing changes, quit HangarDive, open it again and load it once more.`); }, 120000).unref();
    } catch (e) { if (end.signal.aborted) this.clean(dir); else { this.failed(e as Error); end.abort(); } }
  }
  /** Onto the disk, piece by piece. No limit for the whole file, which may take long, but for a silence. */
  private async save(url: string, to: string, end: AbortController) {
    const idle = this.p.idle ?? 30000, began = Date.now(); let got = 0, size = 0, out: number | undefined;
    const quiet = setTimeout(() => { this.failed(new Error(`nothing has arrived for ${Math.round(idle / 1000)} seconds. Try again.`)); end.abort(); }, idle);
    const show = setInterval(() => {
      if (!got || end.signal.aborted) return; const part = size ? Math.min(1, got / size) : null, more = part === null ? `${mb(got)} MB` : [`${Math.floor(part * 100)} %`, `${mb(got)} of ${mb(size)} MB`, left(part, Date.now() - began)].filter(Boolean).join(", ");
      if (more !== this.state.far?.more) { this.state.far = { part, more }; this.p.far(); }
    }, 500);
    try {
      const r = await this.p.load(url, end.signal); if (!r.ok || !r.body) throw new Error(`the server answered ${r.status}`);
      size = Number(r.headers.get("content-length")) || 0; end.signal.throwIfAborted(); out = openSync(to, "wx", 0o600);
      for await (const d of r.body as any as AsyncIterable<Uint8Array>) {
        end.signal.throwIfAborted(); quiet.refresh(); got += d.length; if (got > MOST) throw new Error("the file is too large");
        for (let at = 0; at < d.length;) at += writeSync(out, d, at);
      }
      end.signal.throwIfAborted();
    } finally { clearTimeout(quiet); clearInterval(show); if (out !== undefined) closeSync(out); }
  }
  private async read(url: string, signal?: AbortSignal) {
    const x = await this.p.get(url, signal), version = String(x?.currentRelease), next = x?.releases?.find?.((r: any) => r?.version === version)?.updateTo;
    if (!numbers(version) || next?.version !== version || !numbers(next.minimumSystemVersion) || !/^[0-9a-f]{64}$/.test(next.sha256) || !URL.canParse(next.url)) throw new Error("the answer makes no sense");
    return { version, next: next as { url: string; sha256: string; minimumSystemVersion: string } };
  }
  /** Closes the app, installs and opens it again. */
  install() { if (this.state.phase !== "ready") return; this.trouble = false; this.set("installing", "Restarting."); try { this.p.updater.quitAndInstall(); } catch (e) { this.failed(e as Error); } }
}
