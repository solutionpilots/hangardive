// The mark of macOS on a file from the internet: it makes the Mac ask before it opens a program or a script.
import { spawn } from "node:child_process";

export function quarantine(path: string): Promise<void> {
  const mark = `0081;${Math.floor(Date.now() / 1000).toString(16)};HangarDive;`;
  return new Promise((ok, no) => {
    const p = spawn("/usr/bin/xattr", ["-w", "com.apple.quarantine", mark, path], { stdio: "ignore" });
    p.on("error", no); p.on("exit", (code) => (code === 0 ? ok() : no(new Error("the file could not be marked"))));
  });
}
