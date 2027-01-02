// A test of the app that fails on the way must not take the next ones with it, as they share the app. After each test: what waits is taken out of the
// queue, an open job is ended and extra windows are closed. Whatever had to be done is said. A test that passed and left a job running or waiting fails
// for it: no test shares one with the next.
import type { ElectronApplication, Page } from "playwright-core";

/** `keep`: windows that the tests of the file share. The window and the panel always stay. */
export async function tidy(app: ElectronApplication, win: Page, t: { name: string; passed: boolean }, keep: (Page | undefined)[] = []) {
  if (!app.windows().length) return;      // the test closed the app, or the app is gone, which the test itself then shows
  const did: string[] = [], left: string[] = [];
  const step = async (what: string, run: () => Promise<string[]>) => { try { did.push(...await run()); } catch (e) { did.push(`could not ${what}: ${(e as Error).message.split("\n")[0]}`); } };
  await step("end the jobs", async () => {
    const jobs = await win.evaluate(async () => {
      const h = (window as any).hangardive, over = (j: any) => !j || ["done", "stopped", "failed", "unclear"].includes(j.status), did: string[] = [], left: string[] = [];
      // What waits first, or it starts when the running one ends.
      for (const q of (await h.queue()).jobs) { await h.unqueue(q.id); did.push(`took “${q.title}” out of the queue`); left.push(`“${q.title}” waited in the queue`); }
      const job = await h.state();
      if (over(job)) return { did, left };
      // One that the test has stopped is only waited for.
      if (job.status !== "stopping") { await h.stop(); did.push(`ended the job “${job.title}”, which was ${job.status}`); left.push(`“${job.title}” was ${job.status}`); }
      for (let n = 0; !over(await h.state()); n++) {
        if (n > 600) { did.push(`could not end the job “${job.title}” within 30 s`); left.push(`“${job.title}” did not end`); break; }
        await new Promise((ok) => setTimeout(ok, 50));
      }
      return { did, left };
    });
    left.push(...jobs.left); return jobs.did;
  });
  await step("close the windows", async () => {
    const kept: number[] = [];
    for (const page of keep) if (page && !page.isClosed()) kept.push(await (await app.browserWindow(page)).evaluate((w) => w.id));
    // From a turn of the event loop: a window that goes away in the middle of one of the app's events can end Electron, see choose() in app.test.ts.
    return app.evaluate(({ BrowserWindow }, kept) => new Promise<string[]>((ok) => setTimeout(() => {
      const extra = BrowserWindow.getAllWindows().filter((w) => !kept.includes(w.id) && !/\/(window|panel)\.html/.test(w.webContents.getURL())), said = extra.map((w) => `closed the window “${w.getTitle()}”`);
      void Promise.all(extra.map((w) => new Promise((closed) => { w.once("closed", () => closed(null)); w.destroy(); }))).then(() => ok(said));
    }, 0)), kept);
  });
  if (did.length) console.log(`tidied after “${t.name}”: ${did.join("; ")}`);
  if (t.passed && left.length) throw new Error(`the test left a job behind: ${left.join("; ")}`);
}
