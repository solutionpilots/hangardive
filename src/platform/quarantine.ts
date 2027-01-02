// The mark of macOS on a file from the internet: it makes the Mac ask before it opens a program or a script.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { chmod, copyFile, lstat, opendir, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { tr } from "../text/index.ts";

const value = () => `0081;${Math.floor(Date.now() / 1000).toString(16)};HangarDive;`;
export const quarantine = (path: string): Promise<void> => run("/usr/bin/xattr", ["-w", "com.apple.quarantine", value(), path]);
/** All that is in a folder, however a machine left it. Links are marked themselves, never what they lead to. */
export async function quarantineAll(folder: string): Promise<void> {
  const ready = async (at: string): Promise<void> => {
    const s = await lstat(at);
    if (s.isDirectory()) { await chmod(at, 0o700); for await (const e of await opendir(at)) await ready(join(at, e.name)); }
    // A second name can lead out of here: then a copy of its own takes the place of this one, and the other stays as it is.
    else if (s.isFile() && s.nlink > 1) { const copy = join(dirname(at), `.hangardive-${randomBytes(6).toString("hex")}`); try { await copyFile(at, copy, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE); await chmod(copy, 0o600); await rename(copy, at); } catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") await rm(copy, { force: true }); throw e; } }
    else if (s.isFile()) await chmod(at, 0o600);
  };
  await ready(folder); await run("/usr/bin/xattr", ["-r", "-s", "-w", "com.apple.quarantine", value(), folder]);
}
function run(program: string, args: string[]): Promise<void> {
  return new Promise((ok, no) => {
    const p = spawn(program, args, { stdio: "ignore" });
    p.on("error", no); p.on("exit", (code) => (code === 0 ? ok() : no(new Error(tr("mac.notMarked")))));
  });
}
