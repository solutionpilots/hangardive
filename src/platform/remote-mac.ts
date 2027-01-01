// A connected computer: its screen, mouse and keyboard over VNC. The protocol runs in a helper program, one process for each connection. See docs/development/machines.md.
import { spawn } from "node:child_process";
import { join } from "node:path";
import type { Duplex } from "node:stream";
import { ANSWER, answered, Silent, type HostInput, type Link, type Machine, type Picture, type ScreenSize } from "../core/machine.ts";
import type { Place } from "./place.ts";
import { tr } from "../text/index.ts";

/** `local`: the person was told that this address is on this Mac, as with a tunnel. The helper refuses it if it leads somewhere else. */
export type Address = { host: string; port: number; password: string; local?: boolean };
/** The helper's sentences, which have their German in the catalogue. A new one in Swift needs one there, too; a test sees to it. */
const SAYS = [tr("remote.notHere"), tr("ownMac.itself"), tr("remote.noName"), tr("remote.unreachable"), tr("remote.noReply"), tr("remote.hungUp"), tr("remote.lost"), tr("remote.screenSize"), tr("remote.outside"), tr("remote.badPicture"), tr("remote.unpack"), tr("remote.notVnc"), tr("remote.tooManyTries"), tr("remote.refused"), tr("remote.noPasswordSet"), tr("remote.refusedTries"), tr("remote.wrongPassword"), tr("remote.notGoingOn"), tr("remote.unknownData"), tr("remote.tooMuch"), tr("remote.unknownPicture"), tr("remote.noNewPicture"), tr("remote.noPicture")];
/** Why the helper could not go on, in its own English. One with a number or a list in it is taken apart, so that it can be said in another language. */
export function inCatalogue(said: string): string {
  const port = /^Nothing answers on port (\d+) of this computer\./.exec(said)?.[1], offers = /It offers: (.*)\.$/.exec(said)?.[1];
  if (port) return tr("remote.noAnswerPort", { port });
  return offers ? tr("remote.noClassic", { offers }) : SAYS.find((s) => s === said) ?? said;
}
/** `code`: what went wrong, for the settings: "unreachable", "refused", "password", "security", "server", "this-mac", "lost". */
export class NotConnected extends Error { code: string; constructor(why: string, code = "") { super(why); this.code = code; } }
/** Begins with every connection. `check` looks for the code this Mac shows in a new picture, and says why this must not go on, or "". */
export type Guard = { check: (frame: () => Promise<Picture>) => Promise<string>; end: () => void };
type Held = { keys: unknown[]; buttons: unknown[]; wheel: boolean; x: number; y: number };
/** What may still be pressed after several connections that broke: nothing of an earlier one is forgotten before it is known to be let go. */
const both = (a: Held | null, b: Held | null): Held | null => { const one = (x: unknown[], y: unknown[]) => [...new Map([...x, ...y].map((k) => [JSON.stringify(k), k])).values()]; return a && b ? { keys: one(a.keys, b.keys), buttons: one(a.buttons, b.buttons), wheel: a.wheel || b.wheel, ...(b.buttons.length || b.wheel ? { x: b.x, y: b.y } : { x: a.x, y: a.y }) } : a ?? b; };
const SLOW = 30000;
/** A picture as the helper sends it. `old`: for so many ms before it was asked for, nobody knows how the screen looked. */
type Sent = Picture & { old: number };

/** One connection. `lost`: it was there and is gone. Never called after `end`, and not when it never came about: then `ready` fails. */
function connection(place: Place, to: Address, lost: (why: string) => void, limit: number) {
  const child = spawn(join(place.bin, "hangardive-remote"), [], { stdio: ["ignore", "ignore", "ignore", "pipe"] });
  const line = child.stdio[3] as Duplex, pending = new Map<number, PromiseWithResolvers<Sent | undefined>>(), gone = Promise.withResolvers<void>();
  let id = 0, width = 0, height = 0, why = "", up = false, ended = false, bytes: Buffer = Buffer.alloc(0), left: Held | null = null;
  const drop = (text: string) => { if (why || ended) return; why = text; if (up) lost(text); };
  const end = () => { ended = true; if (!line.destroyed) line.destroy(); const t = setTimeout(() => child.kill("SIGKILL"), 8500); void gone.promise.then(() => clearTimeout(t)); };
  const fail = (text: string) => { drop(text); for (const p of pending.values()) p.reject(new NotConnected(why || text, "lost")); pending.clear(); };
  const close = (text: string) => { fail(text); gone.resolve(); };
  child.on("error", (e) => close(e.message));
  child.once("close", () => close(tr("remote.lost")));
  function receive(packet: Buffer) {
    if (packet[0] === 80) { const n = packet.readUInt32BE(1); pending.get(n)?.resolve({ seq: packet.readUInt32BE(5), old: packet.readUInt32BE(9), jpeg: packet.subarray(13), width, height }); pending.delete(n); return; }
    if (packet[0] !== 74) throw new Error(tr("remote.unknown"));
    const msg = JSON.parse(packet.toString("utf8", 1));
    if (msg.event === "size") { width = msg.width; height = msg.height; }
    if (typeof msg.why === "string") msg.why = inCatalogue(msg.why);
    if (msg.event === "dropped") { left = msg.held?.keys && msg.held.buttons ? msg.held : null; drop(msg.why); }
    if (msg.id === undefined) return;
    const p = pending.get(msg.id); pending.delete(msg.id);
    if (msg.ok) return p?.resolve(undefined);
    if (msg.code === "lost") drop(msg.why);
    p?.reject(msg.partial === true ? Object.assign(new Error(msg.why), { partial: true }) : new NotConnected(msg.why, msg.code));
  }
  line.on("data", (chunk: Buffer) => {
    try {
      bytes = bytes.length ? Buffer.concat([bytes, chunk]) : chunk;
      while (bytes.length >= 4) {
        const n = bytes.readUInt32BE(0); if (!n || n > 64 * 1024 * 1024) throw new Error(tr("remote.invalid"));
        if (bytes.length < 4 + n) return;
        receive(bytes.subarray(4, 4 + n)); bytes = bytes.subarray(4 + n);
      }
    } catch (e) { drop((e as Error).message); child.kill("SIGKILL"); }
  });
  line.on("error", () => {});
  function ask(command: string, data: object = {}): Promise<Sent | undefined> {
    if (why || ended || line.destroyed) return Promise.reject(new NotConnected(why || tr("remote.closed"), "lost"));
    const n = ++id, body = Buffer.from(JSON.stringify({ id: n, do: command, ...data })), head = Buffer.alloc(5); head.writeUInt32BE(body.length + 1); head[4] = 74;
    const p = Promise.withResolvers<Sent | undefined>(); pending.set(n, p); line.write(Buffer.concat([head, body])); return p.promise;
  }
  const slow = setTimeout(() => { if (!up) { why = tr("remote.slow"); child.kill("SIGKILL"); } }, SLOW);
  const ready = ask("connect", to).then(() => { up = true; }).finally(() => clearTimeout(slow));
  /** Ends a helper that hangs. It cannot say what is pressed. So this counts: what was pressed for sure and not let go of for sure, and all that has no answer yet. A button comes up where the pointer was for sure, never at a place it may not have reached, or else where it was pressed. */
  const pressed = new Map<string, HostInput>(), open = new Set<HostInput[]>(); let at: HostInput[] = [], unsure: HostInput[] = [];
  const quit = (text: string) => {
    const waiting = [...open].flat().filter((e) => e.t !== "move" && e.t !== "up"), is = (e: HostInput) => e.t === "down", sure = [...pressed.values()];      // the last place in the list counts
    if (sure.length || open.size) unsure = [...sure, ...waiting.filter((e) => !is(e)), ...waiting.filter(is), ...(sure.some(is) ? at : [])];
    child.kill("SIGKILL"); drop(text);
  };
  const input = async (events: HostInput[], data: object) => {
    const name = (e: HostInput) => (e.t === "key" ? `key ${e.key.toLowerCase()}` : e.t === "down" || e.t === "up" ? `button ${e.button}` : ""), down = (e: HostInput) => e.t === "down" || e.t === "key" && e.down;
    open.add(events);
    try {
      await ask("input", { events, ...data });
      for (const e of events) { if (name(e)) { if (down(e)) pressed.set(name(e), e); else pressed.delete(name(e)); } if ("x" in e) at = [{ t: "move", x: e.x, y: e.y }]; }
    } catch (e) { for (const x of events) if (down(x)) pressed.set(name(x), x); throw e; }      // a part of it may be out
    finally { open.delete(events); }
  };
  const SILENT = tr("remote.silent");
  /** After its time the helper is ended, and Continue starts a new one. */
  const soon = <T>(answer: Promise<T>, ms = 0) => answered(answer, SILENT, limit + ms).catch((e) => { if (e instanceof Silent) quit(SILENT); throw e; });
  const frame = (data: { waitMs?: number }) => soon(ask("frame", data), data.waitMs);
  const release = async (data?: object) => { const before = [...pressed]; await soon(ask("release", data)); for (const [k, e] of before) if (pressed.get(k) === e) pressed.delete(k); };
  return { input, release, unsure: () => unsure, frame, end, fail, ready, gone: gone.promise, held: () => left, size: () => ({ width, height }) };
}

/** `to` is asked anew for every connection, so the password is nowhere in between. */
export function connectTo(place: Place, to: () => Promise<Address>, guard: () => Guard, patience = 20000, limit = ANSWER): Machine & { link: Link } {
  const gone = Promise.withResolvers<string>(), heard: ((why: string) => void)[] = [];
  let own: Guard | null = null, line: ReturnType<typeof connection> | null = null, left: Held | null = null, maybe: { events: HostInput[] } & ScreenSize | null = null, over = false, cut = "", base = 0, seq = 0, safe = false, trying: Promise<void> | null = null;
  function end(why = "") { if (over) return; over = true; if (!line) return gone.resolve(why); line.end(); void line.gone.then(() => gone.resolve(why)); }
  async function open() {
    own = guard(); const address = await to(); if (over) throw new Error("stopped");
    const made = connection(place, address, (why) => { if (line !== made || over) return; cut = why; if (!safe) return end(why); for (const f of heard) f(why); }, limit);
    line = made; base = seq;
    try { await made.ready; } catch (e) { made.end(); throw e; }
    if (over) throw new Error("stopped");
  }
  async function frame(o: { after?: number; waitMs?: number; fresh?: boolean } = {}): Promise<Picture> {
    await first; if (cut || over || !line) throw new NotConnected(cut || tr("remote.closed"), "lost");
    const from = base, asked = performance.now();
    const { old, ...p } = (await line.frame({ ...(o.after !== undefined && o.after > from ? { after: o.after - from } : {}), waitMs: o.waitMs, ...(o.fresh ? { fresh: true } : {}) }))!;
    seq = Math.max(seq, p.seq + from); return { ...p, seq: p.seq + from, at: asked - old };      // a new connection counts on, so that no picture of it looks like an old one
  }
  /** The connection stands once it is there and leads to another computer. */
  const whole = async (opened: Promise<void>) => { let late: NodeJS.Timeout | undefined; try { await opened; const no = await Promise.race([own!.check(() => frame({ fresh: true })), new Promise<string>((_, r) => { late = setTimeout(() => r(new Error(tr("remote.notChecked"))), patience); })]); if (no) throw new NotConnected(no, "this-mac"); } finally { clearTimeout(late); own?.end(); } };
  const first = open(); first.catch((e) => end((e as Error).message));
  const checked = whole(first).then(() => { safe = true; }); checked.catch((e) => end((e as Error).message));
  const live = async () => { await first; if (cut || over || !line) throw new NotConnected(cut || tr("remote.closed"), "lost"); return line; };
  return {
    frame,
    input: async (events, size) => { const l = await live(); const seen = (size as Partial<Picture> | undefined)?.seq;
      await l.input(events, { ...(size ? { width: size.width, height: size.height } : l.size()), ...(seen !== undefined ? { on: Math.max(0, seen - base) } : {}) }); },
    release: async () => { await (await live()).release(); },
    show: async () => {}, shutdown: async () => { end(); await gone.promise; }, end: () => end(), gone: gone.promise,
    link: {
      dropped: (f) => { heard.push(f); }, checked,
      again: () => trying ??= (async () => {
        if (over || !cut) return;
        const was = line!, why = cut; await Promise.race([was.gone, new Promise((r) => setTimeout(r, 1000))]); was.end(); left = both(left, was.held()); if (was.unsure().length) maybe = { events: [...maybe?.events ?? [], ...was.unsure()], ...was.size() }; was.fail(why);      // nothing that still waits for the old one may act on the new one
        try { cut = ""; await whole(open()); if (left || maybe) { await line!.release({ ...(left ? { held: left } : {}), ...(maybe ? { maybe: maybe.events, width: maybe.width, height: maybe.height } : {}) }); left = maybe = null; } }
        catch (e) { cut = cut || why; line?.end(); throw e; }
      })().finally(() => { trying = null; }),
    },
  };
}
