// The only way out of the VM: a web proxy on the Mac. Unless the person chose otherwise it reaches public addresses on the usual web ports, and nothing in the local network.
import { lookup } from "node:dns/promises";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, request, type IncomingMessage, type Server } from "node:http";
import { connect, isIP, type Socket } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import type { Duplex } from "node:stream";
import { Gate, isPublic, type Find, type Found, type Reach } from "./reach.ts";
export { isPublic };

/** Refused by us, not by the network. */
export class Blocked extends Error {}

/** `end` fires when the job is over: nothing may be connected after that. */
export type Dial = (host: string, port: number, end?: AbortSignal) => Promise<Socket>;
/** The name is looked up once, every address is checked, and only a checked address is used. So a name cannot change its mind in between. */
export const dialPublic = async (host: string, port: number, end?: AbortSignal, find: (h: string) => Promise<{ address: string; family: number }[]> = (h) => lookup(h, { all: true }), nets = networkInterfaces): Promise<Socket> => {
  if (port !== 80 && port !== 443) throw new Blocked("only the usual web ports");
  const all = await find(host);
  if (!all.length || !all.every((a) => isPublic(a.address, nets))) throw new Blocked("not a public address");
  return open(all, host, port, end);
};
/** Connects to one of these checked addresses. */
function open(all: Found[], host: string, port: number, end?: AbortSignal): Promise<Socket> {
  end?.throwIfAborted();                                   // the lookup may have taken long
  return new Promise((resolve, reject) => {
    // With an address in place of a name `connect` does not ask `lookup`. Then it is the very address checked above.
    const s = connect({ host: isIP(host) ? all[0].address : host, port, timeout: 15000, lookup: (_, o, done: any) => (o.all ? done(null, all) : done(null, all[0].address, all[0].family)) });
    const cut = () => s.destroy(new Error("closed"));
    end?.addEventListener("abort", cut, { once: true }); s.once("close", () => end?.removeEventListener("abort", cut));
    s.once("connect", () => { s.setTimeout(0); s.off("error", reject); resolve(s); });
    s.once("timeout", () => s.destroy(new Error("no answer")));
    s.once("error", reject);
  });
}
/** What the person chose for the browser. Without a choice that is the public web. */
export function dialFor(reach: Reach, find?: Find, nets = networkInterfaces): Dial {
  if (reach.mode === "internet") return dialPublic;
  const gate = new Gate(reach, undefined, find, nets);
  return async (host, port, end) => {
    const all = await gate.site(host, port);
    if (!all.length) throw new Blocked("not one of the chosen targets");
    return open(all, host, port, end);
  };
}

/** Where Chromium calls home by itself, whatever its switches say. No site needs these, so they are cut and not listed. */
const HOME = new Set(["clients2.google.com", "update.googleapis.com", "optimizationguide-pa.googleapis.com", "content-autofill.googleapis.com", "safebrowsing.googleapis.com"]);

const HOP = new Set(["connection", "proxy-connection", "keep-alive", "proxy-authorization", "proxy-authenticate", "te", "trailer", "transfer-encoding", "upgrade"]);
const headers = (m: IncomingMessage) => { const out: string[] = []; for (let i = 0; i < m.rawHeaders.length; i += 2) if (!HOP.has(m.rawHeaders[i].toLowerCase())) out.push(m.rawHeaders[i], m.rawHeaders[i + 1]); return out; };

export class Relay {
  readonly folder = mkdtempSync(join(tmpdir(), "hd-"));    // only this user may enter it
  readonly path = join(this.folder, "relay");
  readonly ready: Promise<void>;
  private server: Server;
  private open = new Set<Duplex>();
  private closed = false;
  private end = new AbortController();
  private dialing = 0;                                     // name lookups share few threads with the rest of the app
  private queue: (() => void)[] = [];

  /** `seen` hears every host name with its port, and whether it was reached for. Nothing else of the traffic is looked at. */
  constructor(seen: (host: string, allowed: boolean, port: number) => void, dial: Dial = dialPublic) {
    const out = async (address: string, normal: number, secure = false) => {
      const u = new URL(`${secure ? "https" : "http"}://${address}`), host = u.hostname.replace(/^\[|\]$/g, ""), port = +u.port || normal;
      if (HOME.has(host)) throw new Blocked("the browser itself, not a site");
      if (host.length > 253) throw new Blocked("not a name");
      if (this.open.size + this.dialing + this.queue.length > 512) throw new Error("too many connections");
      if (this.dialing >= 24) await new Promise<void>((r) => this.queue.push(r));
      if (this.closed) throw new Error("closed");
      this.dialing++;
      try {
        const s = await dial(host, port, this.end.signal);
        if (this.closed) { s.destroy(); throw new Error("closed"); }
        this.keep(s); seen(host, true, port); return s;
      } catch (e) { if (!this.closed) seen(host, !(e instanceof Blocked), port); throw e; }
      finally { this.dialing--; this.queue.shift()?.(); }
    };
    const code = (e: unknown) => (e instanceof Blocked ? 403 : 502);
    this.server = createServer(async (q, r) => {
      q.on("error", () => {}); r.on("error", () => {});
      try {
        if (!q.url?.toLowerCase().startsWith("http://")) throw new Blocked("not a web address");
        const u = new URL(q.url), s = await out(u.host, 80);
        r.on("close", () => s.destroy());                  // also if the next lines fail
        if (r.destroyed) return void s.destroy();
        const body = q.headers["content-length"] !== undefined || q.headers["transfer-encoding"] !== undefined;
        const to = request({ createConnection: () => s, method: q.method, path: u.pathname + u.search, headers: [...headers(q).flatMap((h, i, a) => (i % 2 ? [] : h.toLowerCase() === "host" ? [] : [h, a[i + 1]])), "Host", u.host, "Connection", "close", ...(q.headers["transfer-encoding"] ? ["Transfer-Encoding", "chunked"] : [])] }, (a) => {
          a.on("error", () => r.destroy());
          try { r.writeHead(a.statusCode!, a.statusMessage, headers(a)); a.pipe(r); } catch { r.destroy(); }      // a site may answer with anything
        });
        to.on("error", () => { if (r.headersSent) r.destroy(); else r.writeHead(502).end(); });
        if (body) q.pipe(to); else to.end();
      } catch (e) { if (!r.headersSent) r.writeHead(code(e)).end(); }
    });
    this.server.on("connect", async (q, c: Duplex, first: Buffer) => {
      c.on("error", () => {});
      try {
        const s = await out(q.url!, 443, true);
        if (c.destroyed) return void s.destroy();
        c.write("HTTP/1.1 200 OK\r\n\r\n"); if (first.length) s.write(first);
        s.pipe(c); c.pipe(s);
        s.on("close", () => c.destroy()); c.on("close", () => s.destroy());
      } catch (e) { c.end(`HTTP/1.1 ${code(e)} No\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`); }
    });
    this.server.on("connection", (c) => this.keep(c));
    this.server.on("clientError", (_, c) => c.destroy());
    this.server.requestTimeout = 0;                        // long uploads
    this.ready = new Promise((ok, no) => { this.server.once("error", no); this.server.listen(this.path, ok); });
    this.ready.catch(() => {});
  }
  private keep(s: Duplex) { this.open.add(s); s.on("error", () => {}); s.once("close", () => this.open.delete(s)); }
  /** Cuts everything at once. */
  close() {
    if (this.closed) return;
    this.closed = true;
    this.end.abort();
    for (const go of this.queue.splice(0)) go();
    this.server.close(); for (const s of this.open) s.destroy();
    rmSync(this.folder, { recursive: true, force: true });
  }
}
