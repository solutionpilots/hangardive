// Pictures and films of the real app for the documentation, from an empty profile, so nothing of yours is in them.
// Run: TEST_BUILD=1 scripts/make-app.sh FOLDER; node scripts/make-pictures.mjs FOLDER/HangarDive.app OUTPUT [setup|start|browser|approval|desktop|settings …]
// Needs ANTHROPIC_API_KEY and OPENROUTER_API_KEY, ffmpeg, 12 GB of free space, and costs a few cents.
// PROFILE=folder keeps the profile with its machines for the next run. Delete it afterwards: it holds the keys.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { _electron } from "playwright-core";

const [bundle, folder, ...only] = process.argv.slice(2), out = resolve(folder), data = process.env.PROFILE ? resolve(process.env.PROFILE) : mkdtempSync(join(tmpdir(), "hd-pictures-"));
const wants = (name) => !only.length || only.includes(name), wait = (ms) => new Promise((r) => setTimeout(r, ms)), t0 = Date.now(), say = (x) => console.log(`${Math.round((Date.now() - t0) / 1000)} s  ${x}`);
mkdirSync(out, { recursive: true }); mkdirSync(data, { recursive: true });
const open = async () => { app = await _electron.launch({
  executablePath: resolve(bundle, "Contents/MacOS/HangarDive"), args: ["--background", "--use-mock-keychain", "--force-device-scale-factor=2", `--user-data-dir=${data}`], cwd: "/", colorScheme: null,
  env: { HOME: process.env.HOME, PATH: "/usr/bin:/bin", TMPDIR: tmpdir() },
}); win = await app.firstWindow(); await win.waitForSelector("#hello"); await wait(1500); await mode("light"); };
let app, win;
/** The side of the window is see-through on a Mac. In a picture it needs a colour. */
const mode = async (m, page = win) => {
  await app.evaluate(({ nativeTheme }, m) => { nativeTheme.themeSource = m; }, m); await page.waitForFunction((d) => matchMedia("(prefers-color-scheme: dark)").matches === d, m === "dark");
  await page.evaluate((c) => { document.documentElement.style.background = c; }, m === "dark" ? "#262628" : "#f3f3f4"); await wait(200);
};
const status = () => win.textContent("#status");
const until = (words, timeout = 180000) => win.waitForFunction((w) => new RegExp(w).test(document.getElementById("status").textContent), words, { timeout });
const look = async (page, name) => {
  for (const m of ["dark", "light"]) {
    await mode(m, page); await page.screenshot({ path: join(out, `${name}${m === "dark" ? "-dark" : ""}.png`) });
  }
};
/** Films the window while `job` runs, in real time. Only the start of the machine runs four times as fast. */
async function film(name, job) {
  const frames = mkdtempSync(join(tmpdir(), "hd-film-")), list = []; let on = true;
  const loop = (async () => { while (on) { const at = Date.now(), file = join(frames, `${String(list.length).padStart(5, "0")}.jpg`); await win.screenshot({ path: file, type: "jpeg", quality: 92 }); list.push([file, at, /^Starting/.test(await status()) ? 4 : 1]); await wait(Math.max(0, 80 - (Date.now() - at))); } })();
  try { await job(); await wait(2500); } finally { on = false; await loop; }
  writeFileSync(join(frames, "list"), list.map(([f, at, speed], n) => `file '${f}'\nduration ${((list[n + 1]?.[1] ?? at + 1500) - at) / 1000 / speed}`).join("\n") + `\nfile '${list.at(-1)[0]}'\n`);
  const run = (...a) => { const r = spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", join(frames, "list"), ...a]); if (r.status) throw new Error(String(r.stderr)); };
  run("-vf", "fps=30,scale=1920:-2:flags=lanczos,format=yuv420p", "-c:v", "libx264", "-crf", "23", "-preset", "slow", "-movflags", "+faststart", join(out, `${name}.mp4`));
  run("-vf", "fps=8,scale=1000:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle", join(out, `${name}.gif`));
  rmSync(frames, { recursive: true, force: true }); say(`${name}: ${list.length} pictures`);
}
const type = async (text) => { await win.locator("#what").pressSequentially(text, { delay: 18 }); await wait(400); await win.click("#go"); };
const choose = async (name) => { await win.click("#fresh"); await win.click("#machine"); await win.locator(".places button", { hasText: name }).click(); };
let failed = false;
try {
  await open();
  if (await win.isVisible("#build")) { await look(win, "setup"); if (only.join() === "setup") throw null; await win.click("#build"); await win.waitForFunction(() => document.getElementById("setup").hidden, null, { timeout: 900000 }); say("browser machine ready"); }
  const opened = app.waitForEvent("window"); await win.evaluate(() => window.hangardive.settings("models")); const set = await opened; await set.waitForFunction(() => window.settings);
  await set.evaluate(async ([a, o]) => {
    const w = window.settings, { ok: { providers } } = await w.get(), id = (n) => providers.find((p) => p.name === n).id; a = [id("Anthropic"), a]; o = [id("OpenRouter"), o];
    await w.save({ id: a[0], name: "Anthropic", style: "anthropic", url: "https://api.anthropic.com", models: ["claude-haiku-5-5"] }, a[1]);
    await w.save({ id: o[0], name: "OpenRouter", style: "chat", url: "https://openrouter.ai/api/v1", models: ["typesafe/jev-1.16"], decides: ["typesafe/jev-1.16"] }, o[1]);
    await w.role("acts", { provider: a[0], model: "claude-haiku-5-5" }); await w.role("checks", { provider: o[0], model: "typesafe/jev-1.16" });
  }, [process.env.ANTHROPIC_API_KEY, process.env.OPENROUTER_API_KEY]); await set.close();
  if (wants("desktop") || wants("settings")) {
    await choose("Linux desktop");
    if (await win.isVisible("#setup")) { say("building the desktop"); await win.waitForFunction(() => document.getElementById("setup").hidden, null, { timeout: 1800000 }); }
    say("desktop ready"); await choose("Browser");
  }
  if (wants("start")) await look(win, "start");
  if (wants("browser")) {
    await win.click("#fresh");
    await film("browser", async () => { await type("Look up on Wikipedia when the Eiffel Tower was finished and how tall it is."); await until("^(Done|Stopped|Failed|Waiting|Needs)"); });
    say(`browser: ${await status()} ${await win.textContent("#result")}`); await look(win, "answer");
  }
  if (wants("desktop")) {
    await choose("Linux desktop");
    await film("desktop", async () => { await type("Open the text editor, write a packing list with five things for a weekend at the sea, and save it as packing.txt in the home folder."); await until("^(Done|Stopped|Failed|Waiting|Needs)"); });
    say(`desktop: ${await status()} ${await win.textContent("#result")}`); await choose("Browser");
  }
  if (wants("settings")) {
    const next = app.waitForEvent("window"); await win.evaluate(() => window.hangardive.settings("models")); const s = await next; await s.waitForFunction(() => window.settings); await wait(1500);
    for (const [tab, name] of [["models", "models"], ["machines", "machines"], ["signin", "logins"], ["asks", "approvals"], ["programs", "programs"]]) {
      await s.click(`[data-tab=${tab}]`); await wait(500);
      if (tab === "machines") { await look(s, "machines"); await s.locator("#machines summary").first().click(); await s.locator("#machines select[name=network]").first().selectOption("only"); await s.locator("#machines input[name=target]").first().fill("db.example.com:1433"); await wait(500); await look(s, "machine"); await s.locator("#machines select[name=network]").first().selectOption("off"); }
      else {
        // The path of this copy would show whose Mac it is.
        if (tab === "programs") await s.evaluate(() => { const w = document.createTreeWalker(document.body, 4); for (let n; n = w.nextNode();) n.data = n.data.replace(/\/\S*\/HangarDive\.app/g, "/Applications/HangarDive.app"); });
        await look(s, `settings-${name}`);
      }
    }
    await s.click("[data-tab=spaces]"); await s.fill("#space-new input", "Accounting"); await s.click("#space-new button");
    const card = s.locator("#spaces .space:not([data-id=''])").last(), put = async (name, text) => { await card.locator(`[name=${name}]`).fill(text); await card.locator(`[name=${name}]`).blur(); await wait(300); };
    await put("instructions", "Begin at portal.example.com. Amounts are in euros."); await put("words", "invoice, release");
    await card.locator("[name=network]").selectOption("only"); await card.locator("[name=target]").fill("*.example.com"); await card.locator("[name=allow]").click(); await wait(800);
    await card.evaluate((c) => c.scrollIntoView({ block: "start" })); await wait(300); await look(s, "settings-workspace");
    await s.close();
  }
  if (wants("approval")) {
    await win.click("#fresh"); await type("Open selenium.dev/selenium/web/web-form.html, write “Hello from HangarDive” into the text input and submit the form."); await until("^(Waiting for approval|Done|Failed|Needs)"); await wait(600);
    say(`approval: ${await status()}`); await look(win, "approval");
    await win.click("#no"); await until("^(Done|Stopped|Failed|Needs)");
    // A short form, so that everything fits into the small window.
    await win.click("#fresh"); await type("Open the-internet.herokuapp.com/forgot_password, write hello@example.com into the field and press the button."); await until("^(Waiting for approval|Done|Failed|Needs)"); say(`panel: ${await status()}`);
    // The small window comes only while the person is somewhere else and the Mac is not locked.
    await app.evaluate(({ BrowserWindow, powerMonitor }) => { powerMonitor.emit("unlock-screen"); BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("/window.html")).hide(); });
    let panel; for (let n = 0; n < 50 && !panel; n++) { await wait(200); panel = app.windows().find((w) => w.url().endsWith("/panel.html")); }
    if (!panel) throw new Error("no small window"); await panel.waitForSelector("#no:enabled"); await look(panel, "panel"); say("panel");
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("/window.html")).showInactive());
    await win.click("#no"); await until("^(Done|Stopped|Failed|Needs)");
  }
} catch (e) { if (e) { failed = true; console.error(e); await win?.screenshot({ path: join(out, "failed.png") }).catch(() => {}); } }
finally { await app?.close(); if (!process.env.PROFILE) rmSync(data, { recursive: true, force: true }); }
say(failed ? "failed" : "done"); process.exit(failed ? 1 : 0);
