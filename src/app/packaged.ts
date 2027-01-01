// What has to be settled before anything else runs. Imported first.
import { app } from "electron";

// Half of these threads look up names, see core/reach.ts. With the usual four, two slow names would hold up all others.
process.env.UV_THREADPOOL_SIZE = "16";

// The installed app runs no code that its environment points at; these are for tests and development. What is left is TEST_PAGE, for test/packed.mjs: it adds two jobs without a model on the test page.
if (app.isPackaged) for (const name of ["TEST_MACHINE", "TEST_DESKTOP", "TEST_FEED", "TEST_PANEL", "WORK", "OP", "OLLAMA", "PROGRAMS", "LINGER", "VOICE_FILE", "RECOGNIZER", "SPEECH_MODEL", "TEST_LANGUAGE"]) delete process.env[`HANGARDIVE_${name}`];
