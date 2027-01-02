// What has to be settled before anything else runs. Imported first.
import { app } from "electron";
import { existsSync } from "node:fs";
import { join } from "node:path";

// First of all. Whoever starts the app with one of these switches could work its window from outside, as if they were the person. Chromium opens the port or the pipe only after the main module has run, so it is in time here.
// A test build keeps them, as its tests drive it that way, see scripts/make-app.sh.
const released = app.isPackaged && !existsSync(join(import.meta.dirname, "../../test-build"));
if (released) for (const name of ["remote-debugging-port", "remote-debugging-pipe"]) app.commandLine.removeSwitch(name);

// Half of these threads look up names, see core/reach.ts. With the usual four, two slow names would hold up all others.
process.env.UV_THREADPOOL_SIZE = "16";

// The installed app runs no code that its environment points at; these are for tests and development. What is left is TEST_PAGE, for test/packed.mjs: it adds two jobs without a model on the test page.
if (app.isPackaged) for (const name of ["TEST_VM", "TEST_MACHINE", "TEST_DESKTOP", "TEST_FEED", "TEST_PANEL", "WORK", "OP", "OLLAMA", "PROGRAMS", "LINGER", "VOICE_FILE", "RECOGNIZER", "SPEECH_MODEL", "TEST_LANGUAGE"]) delete process.env[`HANGARDIVE_${name}`];
