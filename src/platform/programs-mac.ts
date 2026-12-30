// Connects HangarDive to Claude Code and Codex, through their own command line tools. Only when the person presses the button.
import { spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";

export type Program = { id: string; name: string; state: "missing" | "none" | "connected" | "plain" | "other" };
/** `key`: what the entry holds, by which the app knows this program again. */
type Known = { name: string; called: RegExp; get: string[]; at: (out: string) => string | undefined; key: (out: string) => string | undefined; add: (command: string, name?: string, key?: string) => string[]; remove: (name?: string) => string[] };
const env = (key?: string) => (key ? ["--env", `HANGARDIVE_KEY=${key}`] : []);
const KNOWN: Record<string, Known> = {
  claude: { name: "Claude Code", called: /claude ?code/, get: ["mcp", "get", "hangardive"], at: (out) => /^\s*Command: (.+)$/m.exec(out)?.[1].trim(), key: (out) => /^\s*HANGARDIVE_KEY=(\S+)$/m.exec(out)?.[1], add: (c, n = "hangardive", key) => ["mcp", "add", "--scope", "user", n, ...env(key), "--", c], remove: (n = "hangardive") => ["mcp", "remove", "--scope", "user", n] },
  codex: { name: "Codex", called: /codex/, get: ["mcp", "get", "hangardive", "--json"], at: (out) => { try { return String(JSON.parse(out).transport?.command ?? "elsewhere"); } catch { return undefined; } }, key: (out) => { try { return JSON.parse(out).transport?.env?.HANGARDIVE_KEY; } catch { return undefined; } }, add: (c, n = "hangardive", key) => ["mcp", "add", n, ...env(key), "--", c], remove: (n = "hangardive") => ["mcp", "remove", n] },
};

function run(file: string, args: string[], ms = 20000): Promise<{ ok: boolean; out: string }> {
  return new Promise((done) => {
    // An app gets a short PATH from macOS. Codex, for one, needs the `node` beside it.
    const p = spawn(file, args, { cwd: homedir(), timeout: ms, killSignal: "SIGKILL", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NO_COLOR: "1", PATH: [dirname(file), process.env.PATH, "/opt/homebrew/bin", "/usr/local/bin"].filter(Boolean).join(delimiter) } }); let out = "";
    const add = (b: Buffer) => { if (out.length < 100000) out += b; };
    p.stdout.on("data", add); p.stderr.on("data", add); p.on("error", (e) => done({ ok: false, out: e.message })); p.on("close", (code) => done({ ok: code === 0, out }));
  });
}
const nvm = () => { const d = join(homedir(), ".nvm/versions/node"); try { return readdirSync(d).sort((a, b) => b.localeCompare(a, "en", { numeric: true })).map((v) => join(d, v, "bin")); } catch { return []; } };
const asked = new Map<string, Promise<string>>();
async function find(id: string): Promise<string | undefined> {
  // The app's own tests never touch the programs of the person.
  if (process.env.HANGARDIVE_TEST_PAGE) return [join(process.env.HANGARDIVE_PROGRAMS || "/nowhere", id)].find(existsSync);
  const file = [join(homedir(), ".local/bin"), join(homedir(), ".claude/local"), "/opt/homebrew/bin", "/usr/local/bin", join(homedir(), ".npm-global/bin"), join(homedir(), ".bun/bin"), join(homedir(), ".volta/bin"), ...nvm()].map((d) => join(d, id)).find(existsSync);
  if (file) return file;
  // Somewhere else: the person's own shell knows. Asked once.
  if (!asked.has(id)) asked.set(id, run(process.env.SHELL || "/bin/zsh", ["-lic", `command -v ${id}`], 8000).then((r) => r.out.split("\n").map((l) => l.trim()).findLast((l) => l.startsWith("/") && l.endsWith(`/${id}`) && existsSync(l)) ?? ""));
  return (await asked.get(id)) || undefined;
}
async function look(id: string, command: string): Promise<Program & { file?: string; at?: string; key?: string }> {
  const k = KNOWN[id], file = await find(id); if (!file) return { id, name: k.name, state: "missing" };
  const r = await run(file, k.get), at = r.ok ? k.at(r.out) : undefined;
  const key = r.ok ? k.key(r.out) : undefined;
  return { id, name: k.name, file, at, key, state: at === undefined ? "none" : at === command ? "connected" : "other" };
}
export const nameOf = (id: string) => (Object.hasOwn(KNOWN, id) ? KNOWN[id].name : id);
/** Whether a program that says this name means this one. Its own names for itself differ: "claude-code", "codex-mcp-client". */
export const goesBy = (id: string, name: string) => Object.hasOwn(KNOWN, id) && KNOWN[id].called.test(name.normalize("NFKC").toLowerCase().replace(/[^\p{L}\d]+/gu, " ").trim());
/** `command`: the MCP server of this app. `ours`: whether this is the key the app gave to that program. "other": connected to another copy of HangarDive. "plain": connected without a key, by hand or before there were any. */
export const programs = async (command: string, ours: (id: string, key: string) => boolean): Promise<Program[]> => (await Promise.all(Object.keys(KNOWN).map((id) => look(id, command)))).map(({ id, name, state, key }) => ({ id, name, state: state === "connected" && !ours(id, key ?? "") ? "plain" : state }));
/** `key`: goes into the entry of the program, a new one with each press of the button. */
export async function connect(id: string, command: string, on: boolean, key = ""): Promise<void> {
  if (!Object.hasOwn(KNOWN, id)) throw new Error("There is no such program.");
  const k = KNOWN[id], now = await look(id, command); if (!now.file) throw new Error(`${k.name} was not found on this Mac.`);
  // From the disk image, or where macOS runs a freshly loaded app, the path is gone after the next start.
  if (on && /^\/Volumes\/|\/AppTranslocation\//.test(command)) throw new Error("Move HangarDive to the Applications folder first, then open it from there.");
  if (on ? now.state === "connected" && now.key === (key || undefined) : now.state === "none") return;
  const ours = !!now.at?.endsWith("/scripts/hangardive-mcp"), last = (r: { out: string }) => r.out.trim().split("\n").at(-1)!.slice(0, 200);
  if (on && now.state !== "none") {
    // Somebody's own entry of the same name is not ours to replace. One of another copy goes only once writing is known to work.
    if (now.state === "other" && !ours) throw new Error(`${k.name} has an entry “hangardive” of its own. Remove that first.`);
    const name = `hangardive-${randomBytes(6).toString("hex")}`, probe = await run(now.file, k.add(command, name, key)); if (probe.ok) await run(now.file, k.remove(name));
    if (!probe.ok) throw new Error(`${k.name} did not accept the change: ${last(probe)}`);
  }
  if (now.state !== "none") await run(now.file, k.remove());
  const r = on ? await run(now.file, k.add(command, undefined, key)) : null; if (r && !r.ok && now.at) await run(now.file, k.add(now.at, undefined, now.key));      // back to what it was
  const then = (await look(id, command)).state;
  if (then !== (on ? "connected" : "none")) throw new Error(`${k.name} did not accept the change${r && !r.ok ? `: ${last(r)}` : "."}`);
}
