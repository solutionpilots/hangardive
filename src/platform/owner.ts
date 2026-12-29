// Which processes hold something on this Mac. A process is its number and the time it began, so that a number used again is not taken for it.
import { execFileSync } from "node:child_process";

/** "" if there is no such process, null if it cannot be told. */
function ps(args: string[], env: Record<string, string> = { LC_ALL: "C" }): string | null {
  try { return execFileSync("/bin/ps", args, { env, encoding: "utf8", maxBuffer: 16 << 20, stdio: ["ignore", "pipe", "ignore"] }).trim(); }
  catch (e) { return (e as { status?: number }).status === 1 ? "" : null; }
}
const began = (pid: number) => ps(["-o", "lstart=", "-p", String(pid)]);
let own = "";
/** This process, to write down. */
export const me = () => (own ||= `${process.pid} ${began(process.pid) ?? "?"}`);
/** Unsure counts as alive. */
export function alive(owner: string): boolean {
  const [, pid, then] = /^(\d+) (.+)$/.exec(owner) ?? [];
  if (!pid) return false;
  const now = began(Number(pid));
  return now === null || now === then;
}
/** Whether a process was started with a file in this folder, as the helper is with its disk. */
export function inUse(folder: string): boolean {
  const all = ps(["-axww", "-o", "command="], { LC_ALL: "en_US.UTF-8" });
  return all === null || all.includes(`${folder}/`);
}
