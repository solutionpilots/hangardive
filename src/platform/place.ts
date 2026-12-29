// Where things are: in this folder while developing, or inside the installed app with everything that changes in the person's own folder.
import { existsSync } from "node:fs";
import { join } from "node:path";

/** `root`: code, guest files and scripts. `bin`: the two small macOS programs. `work`: the VM image, copies for jobs, logs. */
export type Place = { root: string; bin: string; work: string };
export function placeFor(root: string, userData: string): Place {
  const packed = existsSync(join(root, "bin/hangardive-vm"));
  return { root, bin: join(root, packed ? "bin" : ".build/release"), work: process.env.HANGARDIVE_WORK ?? (packed ? join(userData, "vm") : join(root, ".work")) };
}
/** What the scripts need to know. Nothing else from the environment of the app goes to them. */
export const scriptEnv = (p: Place) => ({ PATH: "/usr/bin:/bin:/usr/sbin:/sbin", HOME: process.env.HOME ?? "", TMPDIR: process.env.TMPDIR ?? "/tmp", HD_BIN: p.bin, HD_WORK: p.work });
