// Updates: looks once a day and tells the person, who decides. What they load is installed by a restart, or when the app is next closed. macOS checks that the new version is signed by the same team.
import { EventEmitter } from "node:events";
import { readFileSync, writeFileSync } from "node:fs";

/** "off": a build without a place for updates. "found": there is a new version, and the person can load or skip it. "ready": loaded and checked, waits for the app to close. "installing": the app is closing for it. */
export type State = { phase: "off" | "idle" | "looking" | "found" | "loading" | "ready" | "installing" | "latest" | "failed"; version: string; text: string };
type Found = { version: string; next: { url: string; sha256: string; minimumSystemVersion: string } };
type Updater = Pick<EventEmitter, "on"> & { setFeedURL(o: { url: string; serverType: "json" }): void; checkForUpdates(): void; quitAndInstall(): void };
type Parts = { version: string; system: string; feed: string; updater: Updater; get: (url: string) => Promise<any>; wanted: () => boolean; tell: () => void; movable: () => boolean; now?: () => number; file?: string; skip?: string };

const DAY = 24 * 3600000, HOUR = 3600000;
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
  private due = 0;
  private found: Found | null = null;
  private asked = false;                                   // the person pressed Check Now, maybe while the app was looking by itself
  private p: Parts;
  /** `file`: when it last looked and found nothing to load, so that a restart does not make it look again. `skip`: the version the person does not want. */
  constructor(p: Parts) {
    this.p = p;
    if (!p.feed) { this.state = { phase: "off", version: "", text: "This copy was built from the source and does not update itself." }; return; }
    const last = this.last(); if (last) { this.due = last + DAY; this.state.text = `Last looked on ${new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" }).format(last)}.`; }
    p.updater.on("update-downloaded", () => { this.set("ready", `Version ${this.state.version} is ready. It is installed when you quit HangarDive.`); });
    p.updater.on("update-not-available", () => this.latest("This is the latest version."));
    p.updater.on("error", (e: Error) => this.failed(e));
  }
  private set(phase: State["phase"], text: string, version = this.state.version) { this.state = { phase, version, text }; this.p.tell(); }
  private failed(e: Error) {
    if (this.state.phase === "installing") { this.trouble = true; this.set("ready", `The restart did not work: ${e.message.slice(0, 200).replace(/([^.!?])$/, "$1.")} Quit HangarDive and open it again.`); this.stuck(); return; }
    if (this.state.phase === "ready") return;              // what is loaded stays loaded
    this.due = this.now() + HOUR;
    this.set("failed", this.p.movable() && /read-only/i.test(e.message) ? "HangarDive cannot update itself where it is now. Move it to the Applications folder and open it again." : `${this.state.phase === "loading" ? `Version ${this.state.version} was not installed` : "Looking for updates did not work"}: ${e.message.slice(0, 200)}`);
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
  /** Loads what was found. */
  async load(version: unknown) { const f = this.found; if (this.state.phase !== "found" || !f || version !== f.version) return; await this.fetch(f); }
  /** Now, also if the person switched off looking by itself. `ask`: the person looks, so a version they skipped is offered again. */
  async look(ask = false) {
    if (ask && this.state.phase === "looking") this.asked = true;
    if (["off", "looking", "loading", "ready", "installing"].includes(this.state.phase)) return;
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
    try {
      this.set("loading", `Loading version ${version}.`, version);
      // From here on only the file that belongs to this version. The address above may name another one a moment later, and the updater looks at neither the system nor the version.
      const own = new URL("update.json", next.url).href, same = await this.read(own);
      if (same.version !== version || same.next.minimumSystemVersion !== next.minimumSystemVersion || same.next.sha256 !== next.sha256) throw new Error("the release is not complete yet");
      this.p.updater.setFeedURL({ url: own, serverType: "json" }); this.p.updater.checkForUpdates();
    } catch (e) { this.failed(e as Error); }
  }
  private async read(url: string) {
    const x = await this.p.get(url), version = String(x?.currentRelease), next = x?.releases?.find?.((r: any) => r?.version === version)?.updateTo;
    if (!numbers(version) || next?.version !== version || !numbers(next.minimumSystemVersion) || !/^[0-9a-f]{64}$/.test(next.sha256) || !URL.canParse(next.url)) throw new Error("the answer makes no sense");
    return { version, next: next as { url: string; sha256: string; minimumSystemVersion: string } };
  }
  /** Closes the app, installs and opens it again. */
  install() { if (this.state.phase !== "ready") return; this.trouble = false; this.set("installing", "Restarting."); try { this.p.updater.quitAndInstall(); } catch (e) { this.failed(e as Error); } }
}
