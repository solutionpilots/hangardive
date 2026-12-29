// Run by machines.test.ts in a process of its own: one action on the store that stops at its n-th change of a file.
// "crash": the process dies right there. "full": from there on nothing new can be written, as on a full disk; removing and renaming still work.
import child from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";

const [folder, how, n, action, id, arg] = process.argv.slice(2);
let count = 0;
const stop = () => { count++; if (how === "crash" && count === Number(n)) process.exit(9); return how === "full" && count >= Number(n); };
const full = () => Object.assign(new Error("no space left on device"), { code: "ENOSPC" });
for (const name of ["mkdirSync", "writeFileSync", "linkSync", "truncateSync", "renameSync", "rmSync"] as const) {
  const real = fs[name] as (...a: unknown[]) => unknown;
  (fs as any)[name] = (...a: unknown[]) => { if (stop() && !/^(rename|rm)/.test(name)) throw full(); return real(...a); };
}
const execFile = child.execFile as (...a: any[]) => unknown;
(child as any).execFile = (file: string, args: string[], o: object, done: (...a: unknown[]) => void) => (stop() ? done(full(), "", "cp: No space left on device") : execFile(file, args, o, done));
syncBuiltinESMExports();
process.on("exit", () => process.stdout.write(String(count)));

const { Machines } = await import("../src/platform/machines.ts");
const { machines, startMachine } = await import("./fake-machine.ts");
const store = new Machines(folder, { trash: async () => {} });
const start = (o: Parameters<typeof startMachine>[1]) => startMachine(null, o);
/** As a guest changes its disk and what belongs to it. It has its own disk, so it is not stopped. */
const change = () => { const disk = machines.at(-1)!.o.disk; for (const f of [disk, `${disk}.efi`]) { const fd = fs.openSync(f, "a"); fs.writeSync(fd, arg); fs.closeSync(fd); } };
let failed = false;
try {
  if (action === "recover") store.recover();
  if (action === "restore") await store.restore(id, Number(arg));
  if (action === "setup") { const { done } = await store.setUp(id, false, start); change(); machines.at(-1)!.finish("shutdown"); await done; }
  if (action === "keep") { const m = (await store.lease(id)).start(start); change(); m.end(); await m.gone; }
  // The app dies in the middle of a session.
  if (action === "die in setup") { await store.setUp(id, false, start); change(); process.exit(9); }
  if (action === "die in job") { (await store.lease(id)).start(start); change(); process.exit(9); }
} catch { failed = true; }
// Whatever happened, a running app must not be left with a machine in use.
if (action !== "recover" && (store.get(id).used !== "" || fs.existsSync(join(folder, id, "lock")))) process.exit(3);
process.exit(failed ? 2 : 0);
