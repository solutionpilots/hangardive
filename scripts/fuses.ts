// Switches off what would let another program run its code inside the signed app: NODE_OPTIONS and --inspect. Before signing, as it changes the program.
// Run: node scripts/fuses.ts FOLDER/HangarDive.app [--check]      --check changes nothing and fails if one of them is on.
// RunAsNode stays on, scripts/hangardive-mcp needs it. What the switches are: https://www.electronjs.org/docs/latest/tutorial/fuses
import { closeSync, openSync, readFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const MARK = "dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX", OFF = { NodeOptions: 2, NodeCliInspect: 3 };      // their places in version 1 of the list
const file = (app: string) => join(app, "Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework");
/** Where the list of switches begins: after the mark, its version and its length. */
function places(b: Buffer) {
  const at: number[] = []; for (let i = b.indexOf(MARK); i >= 0; i = b.indexOf(MARK, i + 1)) at.push(i + MARK.length + 2);
  if (!at.length || at.some((i) => b[i - 2] !== 1 || b[i - 1] < 4)) throw new Error("This Electron keeps its switches in another way. See scripts/fuses.ts.");
  return at;
}
/** Which of the two are on. */
export function open(app: string) { const b = readFileSync(file(app)); return Object.entries(OFF).filter(([, n]) => places(b).some((i) => b[i + n] !== 0x30)).map(([k]) => k); }
export function close(app: string) {
  const at = places(readFileSync(file(app))), f = openSync(file(app), "r+");
  try { for (const i of at) for (const n of Object.values(OFF)) writeSync(f, "0", i + n); } finally { closeSync(f); }
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [app, check] = process.argv.slice(2); if (check !== "--check") close(app);
  const on = open(app); if (on.length) { console.error(`still on: ${on.join(", ")}`); process.exit(1); }
}
