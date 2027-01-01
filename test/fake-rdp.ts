// A Windows computer for the tests, as far as RDP goes: the server of test/rdp-server, and the real helper beside it. Both are built here, which needs Rust.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { createConnection, createServer, type AddressInfo } from "node:net";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { Duplex } from "node:stream";
import { TLSSocket, connect as secure } from "node:tls";

const root = join(import.meta.dirname, ".."), cargo = (args: string[]) => execFileSync("cargo", ["build", "--locked", "--quiet", ...args], { cwd: join(root, "rdp"), stdio: ["ignore", "ignore", "inherit"] });      // from there, so that the version in rust-toolchain.toml counts for both
/** Without Rust these tests are left out on a Mac of a person. Where a change is checked they have to run. */
export const noRust = !process.env.CI && spawnSync("cargo", ["--version"], { cwd: join(root, "rdp") }).status !== 0 && "needs Rust, see https://rustup.rs";
/** The slow part of it all runs once, where the tests are split among several computers, see part.ts. */
export const elsewhere = (([part, of]) => part !== of)((process.env.PART ?? "1/1").split("/")) && "runs in the last part";
/** Builds both, and puts the helper into `bin` and two certificates beside it. */
export function buildRdp(bin: string) {
  cargo(["--target-dir", join(root, ".build/rdp")]); cargo(["--manifest-path", join(root, "test/rdp-server/Cargo.toml"), "--target-dir", join(root, ".build/fake-rdp")]);
  mkdirSync(bin, { recursive: true }); copyFileSync(join(root, ".build/rdp/debug/hangardive-rdp"), join(bin, "hangardive-rdp"));
  for (const name of ["first", "second"]) execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "180", "-subj", "/CN=fake", "-keyout", join(bin, `${name}.key`), "-out", join(bin, `${name}.pem`)], { stdio: "ignore" });
}
export const printOf = (bin: string, name = "first") => new X509Certificate(readFileSync(join(bin, `${name}.pem`))).fingerprint256.replaceAll(":", "-");
export type Heard = Record<string, any>;
/** `refuse`: what Windows answers to every sign-in. `nla: false`: without Network Level Authentication. */
export async function fakeRdp(bin: string, o: { cert?: string; nla?: boolean; refuse?: string } = {}) {
  const cert = o.cert ?? "first", child = spawn(join(root, ".build/fake-rdp/debug/fake-rdp"), [join(bin, `${cert}.pem`), join(bin, `${cert}.key`), o.nla === false ? "tls" : "nla", ...(o.refuse ? ["refuse", o.refuse] : [])], { stdio: ["pipe", "pipe", "ignore"] });
  const heard: Heard[] = [], up = Promise.withResolvers<number>(); child.once("exit", () => up.reject(new Error("the server of the test ended")));
  createInterface({ input: child.stdout }).on("line", (l) => { const v = JSON.parse(l); if (v.port) up.resolve(v.port); else heard.push(v); });
  return { port: await up.promise, heard, tell: (v: object) => void child.stdin.write(`${JSON.stringify(v)}\n`), close: () => void child.kill() };
}

/** What a message of the RDP session is about: where its share control header begins, or 0. */
const share = (m: Buffer) => (m[0] === 3 && (m[7] === 0x68 || m[7] === 0x64) ? (m[13] & 0x80 ? 15 : 14) : 0);
export const kindOf = (m: Buffer) => { const o = share(m); return !o || m.length < o + 10 ? "" : (m[o + 2] & 15) === 1 ? "demand" : (m[o + 2] & 15) === 7 ? `data ${m[o + 14]}` : ""; };
export const shareId = (m: Buffer) => m.readUInt32LE(share(m) + 6);
/** One part of a picture that comes in several: 2 is the first, 3 a further one, 1 the last. */
export const piece = (which: number, data: Buffer) => { const n = data.length + 6, m = Buffer.alloc(6); m.writeUInt16BE(n | 0x8000, 1); m[3] = 1 | which << 4; m.writeUInt16LE(data.length, 4); return Buffer.concat([m, data]); };
/** In the demand of the server: another number for the session, and whether it takes characters. */
export function other(m: Buffer, id: number, text: boolean) {
  const o = share(m), out = Buffer.from(m); out.writeUInt32LE(id, o + 6);
  for (let at = o + 14 + m.readUInt16LE(o + 10) + 4, n = m.readUInt16LE(at - 4); n-- > 0; at += m.readUInt16LE(at + 2)) if (m.readUInt16LE(at) === 13 && !text) out.writeUInt16LE(m.readUInt16LE(at + 4) & ~0x10, at + 4);
  return out;
}
/** Somebody in between with the same certificate, so that a test can send what the server never would. `pass` sees every message of the session and may change it or keep it back. `flood` takes the place of what the server answers to the sign-in. */
export async function between(bin: string, port: number, pass: (m: Buffer, from: "server" | "client") => Buffer | null = (m) => m, flood?: Buffer) {
  const key = readFileSync(join(bin, "first.key")), cert = readFileSync(join(bin, "first.pem")), ends: (() => void)[] = []; let client: TLSSocket | undefined;
  /** Whole messages, once the sign-in is over. */
  const messages = (from: "server" | "client", to: Duplex) => { let all: Buffer = Buffer.alloc(0), on = false; return (d: Buffer) => {
    on ||= d[0] === 3; if (!on) return void to.write(from === "server" && flood || d);
    for (all = Buffer.concat([all, d]); all.length > 3;) { const n = all[0] === 3 ? all.readUInt16BE(2) : all[1] & 0x80 ? all.readUInt16BE(1) & 0x7fff : all[1]; if (all.length < n) return; const m = pass(all.subarray(0, n), from); if (m) to.write(m); all = all.subarray(n); }
  }; };
  const gate = createServer((c) => {
    const s = createConnection(port, "127.0.0.1"); ends.push(() => { c.destroy(); s.destroy(); }); for (const x of [c, s]) x.on("error", () => {}); c.on("close", () => s.destroy());
    c.once("data", (hello) => { c.pause(); s.write(hello); s.once("data", (answer) => {
      s.pause();
      // TLS may say goodbye here while the line below stands.
      const under = new Duplex({ read() { c.resume(); }, write: (d, _, done) => void c.write(d, () => done()), final: (done) => done() }); c.on("data", (d) => { if (!under.push(d)) c.pause(); }); c.on("close", () => under.push(null));
      client = new TLSSocket(under, { isServer: true, key, cert }); const server = secure({ socket: s, rejectUnauthorized: false }); for (const x of [client, server]) x.on("error", () => {});
      client.on("data", messages("client", server)); server.on("data", messages("server", client)); c.write(answer);
    }); });
  });
  await new Promise<void>((r) => gate.listen(0, "127.0.0.1", r));
  return { port: (gate.address() as AddressInfo).port, send: (m: Buffer) => void client!.write(m), bye: () => void client!.end(), close: () => { gate.close(); for (const f of ends) f(); } };
}
