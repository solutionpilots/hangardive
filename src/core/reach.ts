// What a machine or the browser can reach. The person chooses it; the decision is made here, on the Mac, never in the machine.
// Knows neither the virtual machine nor the operating system: whoever carries the frames asks `Gate` before anything leaves.
import { lookup } from "node:dns/promises";
import { BlockList, isIP, isIPv4, isIPv6 } from "node:net";
import { networkInterfaces } from "node:os";
import type { Duplex } from "node:stream";
import { domainToASCII } from "node:url";

/** `internet`: public addresses. `all`: also the networks this Mac is in. `only`: the targets and nothing else. The Mac itself is in none of them, unless a target names its very address. */
export type Mode = "off" | "only" | "internet" | "all";
/** `to`: a name, "*.name", an address or a range. `ports`: "443,8000-8100", or "" for all, TCP and UDP. `inside`: this name may lead into the internal network. Without it an answer that does is refused. */
export type Target = { to: string; ports: string; inside: boolean };
export type Reach = { mode: Mode; only: Target[] };
export const MOST = 200;

type Nets = typeof networkInterfaces;
export type Found = { address: string; family: number };
export type Find = (host: string) => Promise<Found[]>;

const list = (nets: string[], family: "ipv4" | "ipv6" = "ipv4") => { const l = new BlockList(); for (const n of nets) l.addSubnet(n.split("/")[0], +n.split("/")[1], family); return l; };
const four = list(["0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12", "192.0.0.0/24", "192.0.2.0/24", "192.88.99.0/24", "192.168.0.0/16",
  "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24", "224.0.0.0/4", "240.0.0.0/4"]);
const six = list(["2000::/3"], "ipv6");                    // everything public is in here
const odd = list(["2001::/23", "2001:db8::/32", "2002::/16", "3fff::/20"], "ipv6");
/** Loopback, "this host" in every spelling, and what is no single computer. */
const never4 = list(["0.0.0.0/8", "127.0.0.0/8", "224.0.0.0/4", "240.0.0.0/4"]), single6 = list(["2000::/3", "fc00::/7", "fe80::/10"], "ipv6");

/** Services that a program on this Mac answers itself at an address no network card has. So far Tailscale's, which shows a page about this Mac there. */
const OWN4 = ["100.100.100.100"], OWN6 = ["fd7a:115c:a1e0::53"];
/** The networks and addresses of this Mac, asked for once a second: it costs as much as the whole decision, and a machine can ask thousands of times. */
const looked = new WeakMap<Nets, { until: number; own: BlockList; mac: BlockList }>();
function mine(nets: Nets) {
  const now = performance.now(); let m = looked.get(nets);
  if (!m || m.until <= now) looked.set(nets, (m = { until: now + 1000, own: own(nets), mac: mac(nets) }));
  return m;
}
/** Networks this Mac is in. Devices at home often have public IPv6 addresses too, so the whole block of the connection counts as local. */
function own(nets: Nets) {
  const blocks = new BlockList();                          // only public IPv6 blocks: ::1/56 would cover every IPv4 address as well
  for (const a of Object.values(nets()).flatMap((x) => x ?? [])) {
    if (a.family === "IPv6" && !six.check(a.address, "ipv6")) continue;
    const bits = +(a.cidr?.split("/")[1] ?? (a.family === "IPv6" ? 128 : 32));
    blocks.addSubnet(a.address.split("%")[0], a.family === "IPv6" ? Math.min(bits, 56) : bits, a.family === "IPv6" ? "ipv6" : "ipv4");
  }
  return blocks;
}
export function isPublic(ip: string, nets: Nets = networkInterfaces): boolean {
  if (!isIP(ip)) return false;
  if (isIPv6(ip)) return six.check(ip, "ipv6") && !odd.check(ip, "ipv6") && !mine(nets).own.check(ip, "ipv6");
  return !four.check(ip) && !mine(nets).own.check(ip);
}
/** An address of this Mac, by any of its networks. */
const isMac = (ip: string, nets: Nets) => mine(nets).mac.check(ip, isIPv6(ip) ? "ipv6" : "ipv4");
function mac(nets: Nets) {
  const all = list(["127.0.0.0/8"]);
  for (const ip of OWN4) all.addAddress(ip); for (const ip of OWN6) all.addAddress(ip, "ipv6");
  for (const a of Object.values(nets()).flatMap((x) => x ?? [])) all.addAddress(a.address.split("%")[0], a.family === "IPv6" ? "ipv6" : "ipv4");
  return all;
}

const NAME = /^(?=.{1,253}$)[a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?(\.[a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?)*$/;
function readPorts(text: string): string {
  if (!text.trim()) return "";
  return text.split(",").map((part) => {
    const [, a, b] = /^\s*(\d{1,5})(?:\s*-\s*(\d{1,5}))?\s*$/.exec(part) ?? [], from = +a, to = +(b ?? a);
    if (!(from >= 1 && to <= 65535 && from <= to)) throw new Error("Ports are numbers from 1 to 65535, such as 443 or 8000-8100.");
    return from === to ? `${from}` : `${from}-${to}`;
  }).join(",");
}
/** As the person typed it, "db.example.com:1433", or as it was saved. Throws a sentence for the person. What cannot be read is refused as a whole: a target never gets wider than it was written. */
export function readTarget(x: unknown): Target {
  const typed = typeof x === "string", y = x as Partial<Target> | null, text = String((typed ? x : y?.to) ?? "").trim();
  if (!typed && (typeof y?.to !== "string" || typeof y.ports !== "string")) throw new Error("This target cannot be read.");
  const [, host = "", behind = ""] = typed ? /^([^:]*)(?::(.*))?$/s.exec(text) ?? [] : [, text, y!.ports];
  if (typed && text.includes("://")) throw new Error("Enter only the name, without https:// in front.");
  if (typed && /:\s*$/.test(text)) throw new Error("After the colon goes a port, such as 443.");
  if (typed && text.split(":").length > 2) throw new Error("Only IPv4 addresses can be entered so far.");
  const ports = readPorts(behind), [ip, bits, more] = host.trim().split("/");
  if (/^[\d.]+$/.test(ip)) {
    if (!isIPv4(ip)) throw new Error("An address has four numbers, such as 10.1.2.3.");
    if (bits === undefined) return { to: ip, ports, inside: false };
    if (more !== undefined || !/^\d{1,2}$/.test(bits) || +bits > 32) throw new Error("A range looks like 10.1.0.0/16.");
    if (+bits < 8) throw new Error("This range is too wide. Choose Internet instead.");
    const n = ip.split(".").reduce((sum, part) => sum * 256 + +part, 0), start = Math.floor(n / 2 ** (32 - +bits)) * 2 ** (32 - +bits);
    return { to: +bits === 32 ? ip : `${[24, 16, 8, 0].map((s) => Math.floor(start / 2 ** s) % 256).join(".")}/${+bits}`, ports, inside: false };
  }
  const wide = host.trim().startsWith("*."), name = domainToASCII(host.trim().slice(wide ? 2 : 0)).replace(/\.$/, "").toLowerCase();
  if (/[\s/\\?#@%]/.test(host.trim()) || !NAME.test(name) || /^[\d.]+$/.test(name)) throw new Error("Enter a name such as shop.example.com or *.example.com, an address, or a range such as 10.1.0.0/16.");
  return { to: `${wide ? "*." : ""}${name}`, ports, inside: !typed && y!.inside === true };
}
export const isName = (t: Target) => !/^[\d./]+$/.test(t.to);
/** Reads a saved list. A target that is damaged is left out. */
export const readTargets = (x: unknown): Target[] => {
  const all = new Map<string, Target>();
  for (const one of Array.isArray(x) ? x : []) try { const t = readTarget(one); all.set(`${t.to}:${t.ports}`, t); } catch { /* narrower, never wider */ }
  return [...all.values()].slice(0, MOST);
};

const span = (p: string) => { const [a, b = a] = p.split("-").map(Number); return [a, b]; };
const inPorts = (t: Target, port: number) => !t.ports || t.ports.split(",").map(span).some(([a, b]) => port >= a && port <= b);
const hasName = (t: Target, host: string) => (t.to.startsWith("*.") ? host.endsWith(t.to.slice(1)) && host.length > t.to.length - 1 : t.to === host);
const ranges = new WeakMap<Target, BlockList>();
const hasAddress = (t: Target, ip: string) => {
  if (!t.to.includes("/")) return t.to === ip;
  if (!ranges.has(t)) ranges.set(t, list([t.to]));
  return isIPv4(ip) && ranges.get(t)!.check(ip);
};

/** The machine's own small network. An address range that nobody uses, so that it hides no network of a company. The first one is ours: router, name server, and the way to the Mac's loopback if a target names it. */
export const HERE = "192.0.2.1";
const NAMES = 5000, FRESH = 30000;

/** Six names at a time for one machine and eight for all together: that is as many as the 16 threads (packaged.ts) take, half of which stay free for the rest of the app. Whoever waits gets their turn one after the other. */
const ONE = 6, ALL = 8;
const lines = new Map<Gate, { go: () => void; stop: (e: Error) => void }[]>(), using = new Map<Gate, number>(); let busy = 0;
function next() {
  for (const [gate, line] of lines) {
    if (busy >= ALL) return;
    if ((using.get(gate) ?? 0) >= ONE) continue;
    lines.delete(gate); const first = line.shift()!; if (line.length) lines.set(gate, line);
    busy++; using.set(gate, (using.get(gate) ?? 0) + 1); first.go();
    return next();
  }
}
const turn = (gate: Gate) => new Promise<void>((go, stop) => { lines.set(gate, [...(lines.get(gate) ?? []), { go, stop }]); next(); });
function done(gate: Gate) { busy--; const n = using.get(gate)! - 1; if (n) using.set(gate, n); else using.delete(gate); next(); }
/** Puts something at the end of a map that holds only so many. */
function last<K, V>(map: Map<K, V>, k: K, v: V) { map.delete(k); map.set(k, v); if (map.size > NAMES) map.delete(map.keys().next().value!); }

/** Decides for one machine, or for one job in the browser. `seen` hears each target and whether it was allowed. */
export class Gate {
  private reach: Reach; private nets: Nets; private find: Find;
  private seen: (what: string, allowed: boolean) => void;
  private open = new Map<string, Set<Target>>();           // addresses we found for an allowed name, with the targets that allow it
  private names = new Map<string, string>();               // what an address was asked for as, for the list
  private asked = new Map<string, { until: number; all: Promise<Found[]> }>();
  private closed = false;

  constructor(reach: Reach, seen: (what: string, allowed: boolean) => void = () => {}, find: Find = (h) => lookup(h, { all: true }), nets: Nets = networkInterfaces) {
    this.reach = reach; this.seen = seen; this.find = find; this.nets = nets;
  }

  /** Whether an address may be reached on a port, or on any port at all. `by`: the targets whose name led there. */
  private may(ip: string, port: number | null, by: Iterable<Target> = []): boolean {
    const { mode, only } = this.reach, fits = (t: Target) => port === null || inPorts(t, port), v4 = isIPv4(ip);
    if (!isIP(ip) || mode === "off") return false;
    // The Mac, by its very address only: neither a range nor a name leads there.
    if (isMac(ip, this.nets)) return mode === "only" && only.some((t) => t.to === ip && fits(t));
    if (v4 ? never4.check(ip) : !single6.check(ip, "ipv6")) return false;
    if (mode === "all") return true;
    if (mode === "internet") return isPublic(ip, this.nets);
    return only.some((t) => hasAddress(t, ip) && fits(t)) || [...by].some((t) => fits(t) && (t.inside || isPublic(ip, this.nets)));
  }
  private targets(host: string) { return this.reach.only.filter((t) => hasName(t, host)); }

  /** The machine has ended: what still waits is not looked up any more. */
  close() { this.closed = true; for (const { stop } of lines.get(this) ?? []) stop(new Error("closed")); lines.delete(this); }

  /** The same name within half a minute is not asked again. */
  private lookUp(host: string): Promise<Found[]> {
    const now = Date.now(), known = this.asked.get(host);
    if (known && known.until > now) return known.all;
    const all = (async () => {
      if (this.closed) throw new Error("closed");
      await turn(this);
      try { return await this.find(host); } finally { done(this); }
    })();
    all.catch(() => this.asked.delete(host));
    last(this.asked, host, { until: now + FRESH, all });
    return all;
  }

  /** For a machine that asks for a name: its IPv4 addresses, as far as it may reach them. Null: there is no such name, or it is refused, and then nobody else has heard of it either. Undefined: nobody can say just now. */
  async name(asked: string): Promise<string[] | null | undefined> {
    const host = asked.toLowerCase().replace(/\.$/, "");
    // Reverse names say nothing a program needs, and they would tell a server outside which addresses there are.
    if (this.reach.mode === "off" || !NAME.test(host) || isIP(host) || host.endsWith(".arpa")) return null;
    const by = this.targets(host);
    if (this.reach.mode === "only" && !by.length) { this.seen(host, false); return null; }
    let found: Found[];
    try { found = await this.lookUp(host); } catch (e) { return /ENOTFOUND|ENODATA/.test(`${(e as { code?: string }).code} ${(e as Error).message}`) ? null : undefined; }
    const all = found.map((a) => a.address).filter(isIPv4), good = all.filter((ip) => this.may(ip, null, by));
    if (all.length && !good.length) this.seen(`${host} at ${all[0]}`, false);
    // Beyond 5000 addresses the one longest unused is forgotten. It opens again when its name is asked for again.
    for (const ip of good) { last(this.open, ip, new Set([...(this.open.get(ip) ?? []), ...by])); last(this.names, ip, host); }
    return good;
  }

  /** For a machine that opens a connection. `to`: where it really goes. `dns`: we answer it ourselves, whomever it was meant for. */
  connect(ip: string, port: number, udp: boolean): { to?: string; dns?: true } {
    const here = ip === HERE, { mode, only } = this.reach, known = this.open.get(ip), by = [...(known ?? [])];
    if (known) last(this.open, ip, known);
    // Another name server would be a way to carry data out, also one inside a permitted range. It has to be named with this port. One that cannot be reached at all is no use to the machine: we answer in its place.
    const direct = !here && (mode === "internet" || mode === "all" ? this.may(ip, port) : [...only.filter((t) => hasAddress(t, ip)), ...by].some((t) => t.ports && inPorts(t, 53)));
    if (port === 53 && !direct && udp) return { dns: true };
    if (port === 53 && !direct) { this.seen(`${here ? "this Mac" : ip}:53`, false); return {}; }
    const to = here ? "127.0.0.1" : ip, ok = this.may(to, port, by);
    this.seen(`${here ? "this Mac" : this.names.get(ip) ?? ip}:${port}`, ok);
    return ok ? { to } : {};
  }

  /** The machine has as many connections in use as it can have. Not a refusal: the next ones wait. */
  full() { this.seen("1024 connections at once, new ones wait", true); }

  /** For the browser, which names the host with each connection: the addresses it may use for it, none if it is refused. */
  async site(host: string, port: number): Promise<Found[]> {
    const name = host.toLowerCase().replace(/\.$/, "");
    if (isIP(name)) return this.may(name, port) ? [{ address: name, family: isIP(name) }] : [];
    const by = this.targets(name).filter((t) => inPorts(t, port));
    if (this.reach.mode === "only" && !by.length) return [];
    return (await this.lookUp(name)).filter((a) => this.may(a.address, port, by));
  }
}

/** Answers the questions of whoever carries the frames, one JSON object per line. See docs/development/network.md. */
export function answer(line: Duplex, gate: Gate) {
  let rest = "";
  const one = async (text: string) => {
    const q = JSON.parse(text);
    if (q.full === true) return gate.full();
    if (typeof q.name === "string") return { id: q.id, ips: await gate.name(q.name) };
    return { id: q.id, ...gate.connect(String(q.ip), Number(q.port), q.udp === true) };
  };
  line.setEncoding("utf8");
  line.on("data", (d: string) => {
    const lines = (rest + d).split("\n"); rest = lines.pop()!;
    if (rest.length > 4096) return void line.destroy();
    for (const text of lines) one(text).then((a) => { if (a && !line.destroyed) line.write(`${JSON.stringify(a)}\n`); }, () => line.destroy());      // without an answer nothing opens
  });
  line.on("error", () => {}); line.on("close", () => gate.close());
}

/** For the agent, with the job: what it cannot reach is the person's choice. `refused`: something was refused already. What it was is not said here: the names come from the machine, and a program in it could put words for the agent into them. */
export function limits(mode: Mode, refused: boolean): string {
  if (mode === "all" && !refused) return "";
  if (mode === "off") return "This machine has no network. That is the person's choice: if the job needs one, say so and stop.";
  return `The person limits what this machine can reach${refused ? ", and something was refused already" : ""}: if the job cannot go on because of that, say what could not be reached and stop, never look for another way.`;
}
/** A target the person just typed. A name that leads into the internal network now is meant that way. */
export async function lookTarget(typed: unknown, find: Find = (h) => lookup(h, { all: true }), nets: Nets = networkInterfaces): Promise<Target> {
  const t = readTarget(String(typed ?? ""));
  if (!isName(t) || t.to.startsWith("*.")) return t;
  const all = await Promise.race([find(t.to).catch(() => []), new Promise<Found[]>((r) => setTimeout(r, 4000, []).unref())]);
  // Blockers answer 0.0.0.0, and some VPN programs made-up addresses from 198.18.0.0/15. Neither is a computer in there.
  return { ...t, inside: all.some((a) => isIPv4(a.address) && !isPublic(a.address, nets) && !isMac(a.address, nets) && !never4.check(a.address) && !pretend.check(a.address)) };
}
const pretend = list(["198.18.0.0/15"]);

/** Whether the list names this host with this port, itself or with a wildcard. */
export const lists = (only: Target[], to: string, port: number) => only.some((t) => (hasName(t, to) || isIP(to) !== 0 && hasAddress(t, to)) && inPorts(t, port));
/** A list as a settings window changed it, put into the list as it is now. `seen`: what that window showed. What was added, changed or taken out elsewhere since then stays that way: a row that is gone does not come back because something about it was changed here. Without `seen` the new list counts as it is. */
export function changedList(now: Target[], seen: unknown, next: Target[]): Target[] {
  if (!Array.isArray(seen)) return next;
  const key = (t: Target) => `${t.to}:${t.ports}`, rows = (l: Target[]) => new Map(l.map((t) => [key(t), t])), was = rows(readTargets(seen)), is = rows(now), all = rows(now.filter((t) => !was.has(key(t))));
  const mine = next.flatMap((t) => { const k = key(t), old = was.get(k), at = is.get(k); return !old ? [t] : !at ? [] : [t.inside === old.inside ? at : t]; });
  for (const t of mine) all.delete(key(t));
  const both = [...mine, ...all.values()]; if (both.length > MOST) throw new Error(`There can be at most ${MOST} targets.`);
  return both;
}
/** Names that by their form belong to an internal network. All others are looked up once the person wants to add them. */
const HOUSE = /^[^.]*$|\.(local|localhost|internal|intranet|lan|home|corp|private|home\.arpa)$/;
/** The rule for something the browser was refused, "shop.example.com:443": this host on this port and no more. `start`: what the job could reach.
 *  Null: not to be offered. A page chooses the names, so one with "*" would become a wildcard. What is listed already was refused because of where it leads.
 *  No bare address either: one that is public today can belong to a computer nearby in another network, and only for a name is that looked at with every connection. */
export function ruleFor(what: string, start: Reach): Target | null {
  if (start.mode !== "only" || !/^[^*/]+:\d+$/.test(what)) return null;
  let t: Target; try { t = readTarget(what); } catch { return null; }
  if (!isName(t) || HOUSE.test(t.to)) return null;
  return lists(start.only, t.to, +t.ports) ? null : t;
}
/** Throws a sentence for the person if this name does not lead to public addresses, and only there. */
export async function mustBePublic(t: Target, find: Find = (h) => lookup(h, { all: true }), nets: Nets = networkInterfaces): Promise<void> {
  const all = await Promise.race([find(t.to).catch(() => []), new Promise<Found[]>((r) => setTimeout(r, 4000, []).unref())]);
  if (!all.length) throw new Error(`${t.to} could not be found just now. Nothing was added.`);
  if (!all.every((a) => isPublic(a.address, nets))) throw new Error(`${t.to} does not lead only to public addresses. Nothing was added. If you need something in your internal network, enter it in the settings.`);
}

const BROWSER: Mode[] = ["internet", "only", "all"], PUBLIC: Reach = { mode: "internet", only: [] };
export const forBrowser = (mode: unknown) => BROWSER.includes(mode as Mode);
/** One saved choice of the browser. What cannot be read, or a choice this version does not know, becomes the narrowest one. */
export const readReach = (x: any): Reach => ({ mode: forBrowser(x?.mode) ? x.mode : "only", only: readTargets(x?.only) });
/** The browser's choice from the settings as they were saved, `file` being null if they cannot be read at all. Only a whole file from before there was a choice means the public web. */
export function savedReach(file: any): Reach {
  const more = file?.more, whole = !!more && typeof more === "object" && !Array.isArray(more);
  return whole && more.browser === undefined ? PUBLIC : readReach(whole ? more.browser : null);
}
const within = (ports: string, wide: string) => !wide || !!ports && ports.split(",").map(span).every(([a, b]) => wide.split(",").map(span).some(([c, d]) => c <= a && b <= d));
/** Whether `next` reaches anything that `old` did not. In doubt yes: a list can lead into the internal network or to this Mac, which "internet" does not. `web`: for the browser, where "internet" means the two web ports. */
export function widens(old: Reach, next: Reach, web = false): boolean {
  const order: Mode[] = ["off", "only", "internet", "all"], step = order.indexOf(next.mode) - order.indexOf(old.mode);
  if (step > 0) return true;
  if (next.mode !== "only") return false;
  if (old.mode === "only") return next.only.some((t) => !old.only.some((o) => o.to === t.to && within(t.ports, o.ports) && (o.inside || !t.inside)));
  return next.only.some((t) => !isName(t) || old.mode === "internet" && (t.inside || web && !within(t.ports, "80,443")));
}
