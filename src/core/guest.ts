// The host's end of the channel to the VM, and the only place that can release an action.
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { StringDecoder } from "node:string_decoder";
import type { Readable, Writable } from "node:stream";
import { PART, readDownloads, type Download } from "./files.ts";
import type { Listing } from "./folders.ts";

export type Facts = {
  label: string; role: string; type: string; secret: boolean; disabled: boolean; page: string; query: string;
  href: string; submits_to: string; form: [string, string][]; dialog: string; near: string; same: string;
  choice: string;                                          // the value behind the entry that is to be chosen from a list; for a login the part that belongs here; for Enter the button
  entry?: boolean;                                         // the address or title says that this page is for signing in
  origin?: string; sends_to?: string; stays?: string;      // for a file field: the website of its frame as the browser counts it, other websites its form can send to, and the names of attached files that stay in the field (as a list in JSON)
  top?: string;                                            // set for an element of an embedded page: the address of the page around it. `page` is then the embedded one
  long?: boolean;                                          // the text that decides about this step goes on after what is shown here
  ticks?: number;                                          // how many real boxes around it are ticked. A hidden field can also say "true"
  alone?: boolean;                                         // no other sign-in form can be seen
  screen?: string; window?: string; cut?: string;                           // only for a machine known as a picture: all text on it, and a JPEG of the place if nothing is written there
  goes?: string;                                           // only if `sites` is set. Where the form around the field sends, or the one that this step sends, "" without one
  texts?: [string, string][]; more?: boolean;              // the same, for a step that sends a form: what was entered in its fields, as it goes out. Without passwords and saved logins. more: that is not all of it
  also?: [kind: string, label: string][];                  // what else the click sets off: buttons around the element or that it is the label of ("button", "file"), and links around it ("link")
  signin?: string;                                         // names the form if it only signs in and this step fills it in or sends it
};
export type View = { title: string; page: string; query: string; doc: string; text: string; cut?: boolean; sight?: string; loading?: boolean; frames?: { page: string; text: string }[]; asked?: { kind: string; text: string; answer: string; cut?: boolean }[]; logins?: { name: string; has?: string[] }[]; actions?: { n: number; step: string }[]; downloads?: Download[]; more?: number; files?: string[]; attached?: { name: string; type: string; size: string }[]; folders?: string[]; folder_files?: Listing[]; above: boolean; below: boolean;   // above, below: there is more to scroll to. cut: the text goes on. sight: of a long page, the text the window shows right now. actions: what the agent did in this job that has an effect. folders: those of the person whose files it can ask for. folder_files: what it last saw of them
  elements: { id: number; label: string; role: string; type: string; href: string; frame?: string; away?: boolean; more?: boolean;   // frame: the embedded page it is in. away: that one is covered or outside the window right now. more: it stands in a part of the page, such as a list, that goes on below
    disabled?: boolean; secret?: boolean; checked?: boolean; value?: string; options?: string[] }[] };
/** What to do with an element. Typing replaces what the field holds; choosing takes one entry of a list by its name;
 *  opening goes to the address in `text` and needs no element.
 *  Enter presses the key in a field. Login fills in the part of the saved login named in `text` that belongs there; what it is, only the Mac knows.
 *  Confirm is a click whose question on the page, exactly `text`, gets an OK. Attach puts the file named `text`, which the person attached to the job or has in a folder it may read, into a file field. Only on a machine: press is the shortcut in `text`, drag goes to the place in `text`. */
export type Action = { do: "click" | "enter" } | { do: "type" | "choose" | "open" | "login" | "confirm" | "attach" | "press" | "drag" | "scroll" | "move"; text: string };
/** In `same` the guest gives a box as a value and a yes or no, and any other field as a text. */
export const ticks = (same: string) => { try { return (JSON.parse(same) as unknown[]).filter((x) => Array.isArray(x) && Array.isArray(x[1]) && x[1].length === 2 && x[1][1] === true).length; } catch { return 0; } };
/** A picture of the page, and where the wanted element sits in it, as fractions of width and height. */
export type Screen = { jpeg: string; point: [number, number] | null };
/** What the person does in the live view during a takeover. x and y are fractions of the picture. */
export type Input =
  | { t: "move" | "down" | "up"; x: number; y: number; button: number; buttons: number; clicks: number; mods: number }
  | { t: "wheel"; x: number; y: number; dx: number; dy: number; mods: number }
  | { t: "key"; down: boolean; key: string; code: string; vk: number; text: string; repeat: boolean; mods: number };
/** Decides about one action. `true` means yes, a text says why it is not possible, anything else means no. */
export type Decide = (facts: Facts) => Promise<boolean | string>;
/** `step`: with "unknown", what may have happened, in words for the person. */
export type Outcome = { result: "done" | "refused" | "changed" | "unknown"; why?: string; takeover?: boolean; unsure?: boolean; step?: string; moved?: string };   // moved: what was different right after a field got a file. The field was emptied as far as it could be

const TEXTS = ["label", "role", "type", "page", "query", "href", "submits_to", "dialog", "near", "same", "choice"] as const, FLAGS = ["secret", "disabled"] as const, MAYBE = { signin: "string", top: "string", entry: "boolean", alone: "boolean", long: "boolean", more: "boolean", goes: "string", origin: "string", sends_to: "string", stays: "string" } as const;
/** The VM is not trusted: what it says about an element is only used in exactly the expected shape. Anything else it adds is left out, such as the parts that only a machine known as a picture has. */
function readFacts(f: any): Facts | null {
  if (!f || !TEXTS.every((k) => typeof f[k] === "string") || !FLAGS.every((k) => typeof f[k] === "boolean") || !Object.entries(MAYBE).every(([k, t]) => f[k] === undefined || typeof f[k] === t)) return null;
  const pairs = (l: unknown) => Array.isArray(l) && l.every((x) => Array.isArray(x) && x.length === 2 && x.every((y) => typeof y === "string"));
  if (!pairs(f.form) || [f.texts, f.also].some((l) => l !== undefined && !pairs(l))) return null;
  return Object.fromEntries([...TEXTS, ...FLAGS, "form", "texts", "also", ...Object.keys(MAYBE)].filter((k) => f[k] !== undefined).map((k) => [k, f[k]])) as Facts;
}

/** Everything of one job goes in one line of at most a megabyte, see `serve` in the executor. */
const COOKIES = 900_000;
export function readCookies(text: string): string {
  const all = JSON.parse(text);
  if (!Array.isArray(all) || !all.every((c) => c && typeof c === "object" && ["name", "value", "domain", "path"].every((k) => typeof c[k] === "string"))) throw new Error("the kept sign-ins cannot be read");
  if (Buffer.byteLength(JSON.stringify(text)) > COOKIES) throw new Error("the websites keep too much for this");
  return text;
}

/** What the guest found different after a file went into a field. */
const MOVED: Record<string, string> = { gone: "the website replaced or removed the field", files: "the field does not hold exactly the files that were put in", form: "the field’s form now sends elsewhere or in another way", address: "the page has another address" };

/** A line from the VM is never longer. A picture, or what a website keeps in cookies, is a few megabytes at most. */
const LINE = 16 * 1024 * 1024, TOO_MUCH = "the VM sent more than it may";

export class Guest {
  private key = randomBytes(32);
  private run = randomUUID();
  private seq = 0;
  private waiting: { resolve: (v: any) => void; reject: (e: Error) => void } | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private closed: Error | null = null;
  private at = { doc: "", page: "", query: "" };                      // the page of the last look
  private tellLost: (e: Error) => void = () => {};
  /** Resolves once the channel is closed, for whatever reason. */
  readonly lost = new Promise<Error>((r) => (this.tellLost = r));
  sites = false;                                           // the facts say who gets text by a step, and which
  fileFields = false;                                      // the job has files to attach: file fields are listed also where the page hides them
  private out: Writable;
  private timeoutMs: number;

  constructor(input: Readable, out: Writable, timeoutMs = 5000, blank = false) {
    this.out = out;
    this.timeoutMs = timeoutMs;
    out.on("error", () => this.close("the VM is not reachable"));
    for (const end of [input, out]) end.on("close", () => this.close("the VM is not reachable"));
    input.on("error", () => this.close("the VM is not reachable"));
    this.lines(input);
    out.write(JSON.stringify({ key: this.key.toString("hex"), run: this.run, blank }) + "\n");
  }

  /** Splits what comes from the VM into lines, and holds no more of one than a line may be long. */
  private lines(input: Readable) {
    const text = new StringDecoder("utf8"); let held: string[] = [], long = 0;
    input.on("data", (data: Buffer | string) => {
      const [first, ...more] = (typeof data === "string" ? data : text.write(data)).split("\n");
      for (const [n, piece] of [first!, ...more].entries()) {
        if (n) { const line = held.join(""); held = []; long = 0; if (line && !this.closed) this.receive(line); }
        if (this.closed) return;
        if ((long += piece.length) > LINE) { held = []; this.close(TOO_MUCH); input.destroy(); return; }
        held.push(piece);
      }
    });
  }
  private mac(side: string, seq: number, body: string) {
    return createHmac("sha256", this.key).update(`${side}|${this.run}|${seq}|${body}`).digest();
  }
  close(why: string) {
    this.closed ??= new Error(why);
    this.tellLost(this.closed);
    this.waiting?.reject(this.closed);
    this.waiting = null;
  }
  private receive(line: string) {
    try {
      const m = JSON.parse(line);
      const mac = Buffer.from(String(m.mac), "hex"), want = this.mac("guest", this.seq, m.body);
      if (m.run !== this.run || m.seq !== this.seq || mac.length !== want.length || !timingSafeEqual(mac, want)) throw 0;
      const body = JSON.parse(m.body);
      this.waiting?.resolve(body);
      this.waiting = null;
    } catch { this.close("the VM sent something that is not signed or not in order"); }
  }
  /** One request at a time. `still` is asked at the moment of sending, however long the request had to wait. After a timeout the channel stays closed: a late answer must not be taken for another. */
  private ask(body: object, still = () => true): Promise<any> {
    const next = this.queue.then(() => new Promise<any>((resolve, reject) => {
      if (this.closed) return reject(this.closed);
      if (!still()) return resolve({ ok: false, why: "it was called back before it was sent" });
      const text = JSON.stringify(body), seq = ++this.seq;
      const t = setTimeout(() => this.close("the VM did not answer"), this.timeoutMs);
      this.waiting = { resolve: (v) => { clearTimeout(t); resolve(v); }, reject: (e) => { clearTimeout(t); reject(e); } };
      this.out.write(JSON.stringify({ run: this.run, seq, body: text, mac: this.mac("host", seq, text).toString("hex") }) + "\n");
    }));
    this.queue = next.catch(() => {});
    return next;
  }

  /** For what cannot be taken back. After an error nobody knows whether it happened, unless it had not even left: then it did not. */
  private async once(body: object, still: () => boolean): Promise<any> {
    let left = false;
    try { return await this.ask(body, () => (left = still())); }
    catch (e) { if (!left) throw e; return { ok: false, unsure: true, why: (e as Error).message }; }
  }

  async view(): Promise<View> {
    const v = await this.ask({ do: "view", ...(this.fileFields ? { attach: true } : {}) });
    if (!v.ok) throw new Error(v.why);
    this.at = { doc: String(v.doc), page: String(v.page), query: String(v.query ?? "") };
    const { downloads, more, files, folders, folder_files, ...page } = v;       // the last three are for the models, and only the job says them
    return downloads === undefined && more === undefined ? page : { ...page, ...this.read(downloads, more) };
  }
  /** `more`: how many there are beyond the list. */
  private read(downloads: unknown, more: unknown): { downloads: Download[]; more: number } {
    try {
      if (!Number.isSafeInteger(more) || (more as number) < 0) throw new Error("the VM sent what cannot be read");
      return { downloads: readDownloads(downloads), more: more as number };
    } catch (e) { this.close((e as Error).message); throw this.closed!; }
  }

  /** What the browser has downloaded, and how far each one is. Null if it cannot say, which is not the same as nothing. */
  async files(): Promise<{ downloads: Download[]; more: number } | null> {
    const r = await this.ask({ do: "files" });
    return r.ok ? this.read(r.downloads, r.more) : null;
  }
  /** A part of a finished download, or null if the VM does not give it. */
  async fetch(id: string, at: number): Promise<Buffer | null> {
    const r = await this.ask({ do: "fetch", id, at });
    if (typeof r.data === "string" && r.data.length > Math.ceil(PART / 3) * 4) { this.close(TOO_MUCH); throw this.closed!; }
    return r.ok && typeof r.data === "string" && r.data.length % 4 === 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(r.data) ? Buffer.from(r.data, "base64") : null;
  }

  /** A part of an attached file on its way into the VM, only after the person's yes. `token`: "" for the first part, which names the file. Returns what stands for this upload. */
  async give(token: string, name: string, at: number, data: Buffer): Promise<string> {
    const r = await this.ask({ do: "give", ...(token ? { token } : { name }), at, data: data.toString("base64") });
    if (!r.ok || typeof r.token !== "string" || !/^[\w-]{1,64}$/.test(r.token)) throw new Error(`the file did not reach the VM: ${String(r.why ?? "no answer").slice(0, 200)}`);
    return r.token;
  }

  async screen(target: { doc: string; id: number } | null = null): Promise<Screen> {
    const s = await this.ask({ do: "screen", ...target });
    if (!s.ok || typeof s.jpeg !== "string" || !/^[A-Za-z0-9+/=]*$/.test(s.jpeg)) throw new Error(s.why ?? "no picture");
    const p = s.point, good = Array.isArray(p) && p.length === 2 && p.every((x: unknown) => typeof x === "number" && x >= 0 && x <= 1);
    return { jpeg: s.jpeg, point: good ? [p[0], p[1]] : null };
  }

  /** The cookies of the browser, to be kept for a later job. They come from a machine that is not trusted, so they only ever go back into one of the same workspace. Text, or "" if there are none. */
  async cookies(): Promise<string> {
    const r = await this.ask({ do: "cookies" });
    if (!r.ok) throw new Error(r.why);
    if (!Array.isArray(r.cookies)) throw new Error("the browser gave no list of its cookies");
    return r.cookies.length ? readCookies(JSON.stringify(r.cookies)) : "";
  }
  /** How many there were, and how many of them the browser refused. */
  async bring(cookies: string): Promise<{ all: number; refused: number }> {
    const list = JSON.parse(readCookies(cookies)), r = await this.ask({ do: "bring", cookies: list });
    if (!r.ok) throw new Error(r.why);
    return { all: list.length, refused: Number(r.refused) || 0 };
  }

  /** Only for a person who has taken over. */
  async input(events: Input[]): Promise<void> {
    const r = await this.ask({ do: "input", events });
    if (!r.ok) throw new Error(r.why);
  }

  /** Moves the view and nothing else, so nobody is asked. `id`: an element in the part to move, else the middle of the window counts. */
  async scroll(doc: string, down: boolean, still = () => true, id = 0): Promise<Outcome> {
    const r = await this.ask({ do: "scroll", doc, down, ...(id ? { id } : {}) }, still);
    return r.ok ? { result: "done" } : r.unsure ? { result: "changed", why: "the view may have moved", unsure: true } : { result: "changed", why: r.why };
  }

  click(doc: string, id: number, decide: Decide, still?: () => boolean) { return this.act(doc, id, { do: "click" }, decide, still); }

  /** Looks at the element, asks for a decision, looks again, and acts only if nothing changed in between.
   *  `still` is asked right before the step leaves: false if the approval was called back meanwhile. */
  async act(doc: string, id: number, act: Action, decide: Decide, still = () => true, fill?: (f: Facts) => Promise<string>, left?: () => number): Promise<Outcome> {
    act = Object.freeze("text" in act ? { do: act.do, text: act.text } : { do: act.do });      // what is approved is what is sent
    if ("text" in act && (typeof act.text !== "string" || act.text.length > 5000 || /[^\P{Cc}\n\t]|[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/u.test(act.text))) return { result: "changed", why: "the text is too long or has characters nobody can see" };
    if (act.do === "open") return this.open(doc, act.text, decide, still);
    const sent = act.do === "login" ? { do: "login" } : this.sites ? { ...act, sites: true } : act;             // the VM need not know which login
    const first = await this.ask({ do: "prepare", doc, id, act: sent });
    if (!first.ok) return { result: "changed", why: first.why };
    const read = readFacts(first.facts); if (!read) return { result: "changed", why: "the element could not be read" };
    if ((act.do === "type" || act.do === "choose") && read.secret) return { result: "changed", why: "the agent does not fill in passwords, codes or cards" };
    // Behind `same` are raw values of hidden fields. Nobody but the comparison below needs them.
    const facts: Facts = { ...read, ticks: ticks(read.same), same: createHash("sha256").update(read.same).digest("hex") }, yes = await decide(facts);
    if (typeof yes === "string") return { result: "changed", why: yes };
    if (yes !== true) return { result: "refused" };
    let text: string | undefined;
    if (act.do === "login" || act.do === "attach") {
      if (!fill) return { result: "changed", why: act.do === "login" ? "there are no saved logins" : "no files are attached" };
      try { text = await fill(facts); } catch (e) { return { result: "changed", why: (e as Error).message }; }
    }
    const now = await this.ask({ do: "prepare", doc, id, act: sent });
    if (!now.ok) return { result: "changed", why: now.why };
    if (JSON.stringify(now.facts) !== JSON.stringify(first.facts)) return { result: "changed", why: "the page changed" };
    if (!still()) return { result: "changed", why: "the approval was taken back before the step" };
    const r = await this.once({ do: "commit", nonce: now.nonce, action: randomUUID(), ...(text === undefined ? {} : { text }), ...(left ? { within: Math.max(0, left()) } : {}) }, still);
    const moved = r.ok && typeof r.moved === "string" ? MOVED[r.moved] ?? MOVED.files : "";
    if (moved) return { result: "done", why: moved, moved };
    if (r.ok) return r.note ? { result: "done", why: String(r.note).slice(0, 200) } : { result: "done" };
    return { result: r.unsure ? "unknown" : "changed", why: r.why };      // unknown: it may have happened, never try again by itself
  }

  private async open(doc: string, text: string, decide: Decide, still: () => boolean): Promise<Outcome> {
    let u: URL;
    try { u = new URL(text); } catch { return { result: "changed", why: "this is not a complete address" }; }
    // Any port: what the browser may reach is decided by the relay.
    if (!/^https?:$/.test(u.protocol) || u.username || u.password) return { result: "changed", why: "only plain web addresses can be opened" };
    const from = this.at;
    if (from.doc !== doc) return { result: "changed", why: "another page is open" };
    const facts: Facts = { label: u.host, role: "address", type: "", secret: false, disabled: false, page: from.page, query: from.query, href: u.href, submits_to: "", form: [], dialog: "", near: "", same: "", choice: "" };
    const yes = await decide(facts);
    if (typeof yes === "string") return { result: "changed", why: yes };
    if (yes !== true) return { result: "refused" };
    const r = await this.once({ do: "open", doc, url: u.href, from: [from.page, from.query] }, still);      // opening an address can do something on a website, too
    return r.ok ? { result: "done" } : r.unsure ? { result: "unknown", why: "the page may still open" }
      // The website may have got the request all the same, as with a download or an empty answer. Too common to end the job, but the agent must not take it for nothing.
      : { result: "changed", why: r.why, ...(/^the page did not open/.test(String(r.why)) ? { unsure: true } : {}) };
  }
}
