// The VM driver for macOS: Apple Virtualization through the Swift starter.
import { spawn } from "node:child_process";
import type { Duplex } from "node:stream";
import type { Vm } from "../core/job.ts";
import { scriptEnv, type Place } from "./place.ts";
import type { Relay } from "../core/relay.ts";

/** Without a relay the VM has no network at all. The relay ends with the VM. `seconds`: a limit, for tests. A job has none: it may wait for the person, and the VM ends with its line, also if the app crashes.
 *  `standIn`: a program in place of the script, for the app's tests on a computer that can start no VM. It gets the whole environment. */
export function startVm(place: Place, relay?: Relay, seconds = 0, standIn?: string): Vm {
  const p = spawn(standIn ?? "scripts/run-vm.sh", [String(seconds), "--channel", ...(relay ? ["--relay", relay.path] : [])], { cwd: place.root, env: standIn ? { ...process.env, HD_WORK: place.work } : scriptEnv(place), stdio: ["ignore", "ignore", "inherit", "pipe"] });
  const line = p.stdio[3] as Duplex;
  line.on("error", () => {});
  const gone = new Promise<void>((resolve) => {
    p.once("exit", () => resolve());
    p.once("error", () => { line.destroy(); resolve(); });
  });
  void gone.then(() => relay?.close());
  return {
    line, gone,
    end() {
      relay?.close();
      line.destroy();                                      // closing the line ends the VM, whatever it is doing
      const t = setTimeout(() => p.kill("SIGTERM"), 5000);
      void gone.then(() => clearTimeout(t));
    },
  };
}
