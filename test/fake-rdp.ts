// A Windows computer for the tests, as far as RDP goes: the server of test/rdp-server, and the real helper beside it. Both are built here, which needs Rust.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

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
