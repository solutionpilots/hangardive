// The presence check for macOS: Touch ID, or the password where there is none.
import { execFile } from "node:child_process";
import { join } from "node:path";
import type { Place } from "./place.ts";
import { prompting } from "./prompts.ts";

/** Resolves to true only if the person confirmed. Ends the dialog when `signal` fires. */
export function present(p: Place, reason: string, signal: AbortSignal): Promise<boolean> {
  prompting();
  return new Promise((resolve) => {
    execFile(join(p.bin, "HangarDive"), [reason], { signal, timeout: 120000 }, (e) => resolve(!e));
  });
}
