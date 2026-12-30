// Sign-ins that are kept between jobs, one encrypted file for each workspace. The key is in the Keychain. No window ever gets them.
import { app, safeStorage } from "electron";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Kept } from "../core/job.ts";

const folder = () => join(app.getPath("userData"), "sessions"), file = (space: string) => join(folder(), space || "default");
/** Counts how often the sign-ins of a workspace were deleted. A job that began before that does not bring them back. */
const wiped = new Map<string, number>();
/** Only the newest save of a workspace writes: a Keychain that answers late must not bring back older sign-ins. */
const newest = new Map<string, number>();
export const hasSignIns = (space: string) => existsSync(file(space));
export function forgetSignIns(space: string) { wiped.set(space, (wiped.get(space) ?? 0) + 1); rmSync(file(space), { force: true }); rmSync(`${file(space)}.new`, { force: true }); }
/** At the start: only these workspaces keep something. Returns why something could not be deleted, else nothing. */
export function clearSignIns(but: string[]): string {
  const stay = but.map((s) => s || "default"); let problem = "", all: string[] = [];
  try { all = readdirSync(folder(), { withFileTypes: true }).filter((f) => !f.isDirectory()).map((f) => f.name); } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") problem = (e as Error).message; }      // without the folder none were ever kept; a folder in it is not from the app
  for (const f of all) if (!stay.includes(f)) try { rmSync(join(folder(), f), { force: true }); } catch (e) { problem ||= (e as Error).message; }
  return problem;
}
/** For one job. `wanted`: whether the person still wants them kept. */
export function signIns(space: string, wanted: () => boolean): Kept {
  const from = wiped.get(space) ?? 0, still = () => wanted() && (wiped.get(space) ?? 0) === from;
  return {
    load: async () => { if (!still() || !hasSignIns(space)) return ""; const t = (await safeStorage.decryptStringAsync(readFileSync(file(space)))).result; return still() ? t : ""; },
    save: async (cookies) => {
      if (!still()) return;
      const mine = (newest.get(space) ?? 0) + 1; newest.set(space, mine);
      if (!cookies) return rmSync(file(space), { force: true });
      const data = await safeStorage.encryptStringAsync(cookies); if (!still() || newest.get(space) !== mine) return;
      mkdirSync(folder(), { recursive: true, mode: 0o700 }); writeFileSync(`${file(space)}.new`, data, { mode: 0o600 }); renameSync(`${file(space)}.new`, file(space));
    },
  };
}
