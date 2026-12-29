// What has to be settled before anything else runs. Imported first.
import { app } from "electron";

// Half of these threads look up names, see core/reach.ts. With the usual four, two slow names would hold up all others.
process.env.UV_THREADPOOL_SIZE = "16";

// The installed app runs no code that its environment points at; these are for tests and development.
if (app.isPackaged) for (const name of ["TEST_MACHINE", "TEST_DESKTOP", "WORK", "OP"]) delete process.env[`HANGARDIVE_${name}`];
