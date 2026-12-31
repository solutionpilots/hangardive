// The slow tests can be split among computers: with PART=2/4 every fourth test of a file runs, beginning with the second. Without it all of them run.
import { test as run } from "node:test";

const [part, of] = (process.env.PART ?? "1/1").split("/").map(Number);
if (!(Number.isInteger(part) && Number.isInteger(of) && part >= 1 && part <= of)) throw new Error("PART has to look like 2/4");
let n = 0;
/** Like `test` of node:test, for tests at the top of a file that do not need each other. */
export const test = ((...a: Parameters<typeof run>) => { if (n++ % of === part - 1) return run(...a); }) as typeof run;
