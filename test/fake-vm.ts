// For the app's tests with jobs in the browser: test/bin/run-vm in place of the virtual machine. The app wants to see an image before it starts one, so there is one with nothing in it.
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";

export function fakeVm(): { work: string; env: Record<string, string> } {
  const work = realpathSync(mkdtempSync(join(tmpdir(), "work-"))), sum = createHash("sha256"); process.on("exit", () => {
    // A test browser whose processes did not end: its copy stays, and the file of the tests fails.
    const left = join(work, "left-behind");
    if (!existsSync(left)) return rmSync(work, { recursive: true, force: true });
    console.error(readFileSync(left, "utf8")); process.exitCode = 1;
  });
  for (const f of ["user-data", "report.py", "executor.py", "net.py", "fixture.html", "start.html"]) sum.update(readFileSync(join("guest", f)));      // as src/platform/image-mac.ts counts it
  writeFileSync(join(work, "base.raw"), ""); writeFileSync(join(work, "base.raw.efi"), ""); writeFileSync(join(work, "version"), sum.digest("hex"));
  return { work, env: { HANGARDIVE_WORK: work, HANGARDIVE_TEST_VM: resolve("test/bin/run-vm"), CHROMIUM: process.env.CHROMIUM ?? chromium.executablePath() } };
}
