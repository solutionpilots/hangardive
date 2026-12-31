// The two password stores on a Mac: 1Password through its own command line tool `op`, and Apple's Keychain through our small helper.
// Secrets pass through pipes, never through arguments, files or logs.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { oneTimeCode, type Login, type Part } from "../core/logins.ts";
import type { Place } from "./place.ts";
import { prompting } from "./prompts.ts";

const MOST = 20_000_000;
function run(file: string, args: string[], env: Record<string, string>, input: string | null, signal: AbortSignal): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise((resolve, reject) => {
    const p = spawn(file, args, { env, signal, timeout: 90000, stdio: ["pipe", "pipe", "pipe"] }), out: Buffer[] = [], err: Buffer[] = []; let size = 0;
    p.stdout.on("data", (d) => { size += d.length; if (size > MOST) p.kill(); else out.push(d); }); p.stderr.on("data", (d) => { if (err.length < 50) err.push(d); });
    p.on("error", reject); p.stdin.on("error", () => {}); p.stdin.end(input ?? "");
    p.on("close", (code) => resolve({ code, out: Buffer.concat(out).toString("utf8"), err: Buffer.concat(err).toString("utf8") }));
  });
}
const base = () => ({ PATH: "/usr/bin:/bin", HOME: process.env.HOME ?? "", USER: process.env.USER ?? "", TMPDIR: process.env.TMPDIR ?? "/tmp" });

/** Fixed places only: a program that merely calls itself `op` somewhere in PATH is not asked for passwords. */
export const OP = () => (process.env.HANGARDIVE_TEST_PAGE && process.env.HANGARDIVE_OP ? [process.env.HANGARDIVE_OP] : ["/opt/homebrew/bin/op", "/usr/local/bin/op"]).find(existsSync);
async function op(args: string[], token: string, signal: AbortSignal): Promise<string> {
  const file = OP(); if (!file) throw new Error("The 1Password command line tool is not installed. Settings, Logins shows how.");
  prompting();      // 1Password may ask for Touch ID
  const r = await run(file, args, { ...base(), OP_CACHE: "false", OP_BIOMETRIC_UNLOCK_ENABLED: "true", ...(token ? { OP_SERVICE_ACCOUNT_TOKEN: token } : {}) }, null, signal);
  if (r.code !== 0) throw new Error(`1Password: ${r.err.replace(/^\[ERROR\] [\d/: ]*/, "").trim().split("\n")[0].slice(0, 200) || "no answer"}`);
  return r.out;
}
export type Entry = { ref: string; vault: string; vaultName: string; name: string; user: string; sites: string[] };
/** The logins 1Password shows us, without any password. */
export async function listOnePassword(token: string, signal: AbortSignal): Promise<Entry[]> {
  const all = JSON.parse(await op(["item", "list", "--categories", "Login", "--format", "json"], token, signal));
  if (!Array.isArray(all)) throw new Error("1Password sent no list.");
  return all.filter((x) => typeof x?.id === "string" && typeof x?.vault?.id === "string").map((x) => ({ ref: x.id, vault: x.vault.id, vaultName: String(x.vault.name ?? ""), name: String(x.title ?? ""), user: String(x.additional_information ?? ""), sites: (Array.isArray(x.urls) ? x.urls : []).map((u: any) => String(u?.href ?? "")).filter(Boolean) }));
}
/** Reads one part of one login. Called only after the person confirmed. */
export async function readOnePassword(l: Login, part: Part, token: string, signal: AbortSignal): Promise<string> {
  const args = ["item", "get", l.ref, ...(l.vault ? ["--vault", l.vault] : [])];
  if (part === "code") return (await op([...args, "--otp"], token, signal)).trim();
  const fields = JSON.parse(await op([...args, "--format", "json"], token, signal))?.fields;
  const f = Array.isArray(fields) ? fields.find((x) => x?.purpose === (part === "user" ? "USERNAME" : "PASSWORD")) : null;
  return typeof f?.value === "string" ? f.value : "";
}

/** Everything of one login in one go, so that 1Password is asked only once per sign-in. `code` is the setup key, or empty if only 1Password itself can work out the code. */
export async function openOnePassword(l: Login, token: string, signal: AbortSignal): Promise<{ secret: Secret; has: Part[] }> {
  const fields = JSON.parse(await op(["item", "get", l.ref, ...(l.vault ? ["--vault", l.vault] : []), "--format", "json"], token, signal))?.fields, all: any[] = Array.isArray(fields) ? fields : [];
  const of = (purpose: string) => { const v = all.find((x) => x?.purpose === purpose)?.value; return typeof v === "string" ? v : ""; }, otp = all.find((x) => x?.type === "OTP" && (x.value || x.totp));
  let code = typeof otp?.value === "string" ? otp.value : ""; try { oneTimeCode(code); } catch { code = ""; }
  const secret = { user: of("USERNAME"), password: of("PASSWORD"), code };
  return { secret, has: [...(secret.user ? ["user" as const] : []), ...(secret.password ? ["password" as const] : []), ...(otp ? ["code" as const] : [])] };
}

export type Secret = { user: string; password: string; code: string };            // code: the setup key, not the six digits
const problem = (r: { code: number | null; err: string }) => (r.code === 3 ? "The Keychain has no such login any more." : r.code === 2 ? "This Mac cannot ask for Touch ID or a password right now." : `The Keychain refused: ${r.err.slice(0, 200) || "no reason given"}`);
async function keychain(p: Place, what: "save" | "delete", id: string, input: string | null) {
  prompting();      // macOS may ask to unlock the keychain
  const r = await run(join(p.bin, "HangarDive"), ["--keychain", what, id], base(), input, AbortSignal.timeout(90000));
  if (r.code !== 0) throw new Error(problem(r));
}
export const saveKeychain = (p: Place, id: string, s: Secret) => { if (s.code) oneTimeCode(s.code); return keychain(p, "save", id, JSON.stringify(s)); };
export const deleteKeychain = (p: Place, id: string) => keychain(p, "delete", id, null).catch((e) => { if (!/no such login/.test(e.message)) throw e; });

/** The helper asks the person and reads only then. Null: not confirmed. */
export async function openKeychain(p: Place, id: string, reason: string, signal: AbortSignal): Promise<Secret | null> {
  prompting();
  const r = await run(join(p.bin, "HangarDive"), ["--keychain", "read", id, reason], base(), null, signal).catch(() => null);
  if (!r || r.code === 1 || r.code === null) return null;
  if (r.code !== 0) throw new Error(problem(r));
  return JSON.parse(r.out);
}
export const partOf = (s: Secret, part: Part) => (part === "code" ? (s.code ? oneTimeCode(s.code) : "") : s[part] ?? "");
