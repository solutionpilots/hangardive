// A real update from one published version to the next, with the apps that people get, before there is a draft. See .github/workflows/release.yml and docs/development/releasing.md.
// The app is not changed and has no switch for this. It looks for versions at the address built into it, so the runner takes the name in that address for itself, with a certificate that only it trusts.
// The app's own buttons are clicked through Chromium's debugging port.
// Usage: node test/release-update.ts OLD NEW      OLD: a folder with HangarDive.zip and SHA256SUMS. NEW: one that also has update.json.
// It changes /Applications, /etc/hosts, the trusted certificates and the default keychain, so it runs on a GitHub runner only.
import { execFile, execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createReadStream, existsSync, mkdtempSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createServer as createTls } from "node:https";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { chromium, type Browser, type Page } from "playwright-core";
import { newer } from "../src/app/updates.ts";

const sha256 = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");
export function checked(dir: string, names: string[]) {
  const sums = new Map(readFileSync(join(dir, "SHA256SUMS"), "utf8").split("\n").map((l) => l.split("  ").reverse() as [string, string]));
  for (const name of names) {
    if (!sums.has(name)) throw new Error(`${name} is not in SHA256SUMS`);
    if (sha256(join(dir, name)) !== sums.get(name)) throw new Error(`${name} does not have the checksum from SHA256SUMS`);
  }
}

export type Routes = Map<string, { file: string } | { to: string }>;
/** What the release in `dir` looks like to an app of version `old` that looks at `feed`: the addresses it will ask for, as GitHub has them. */
export function offer(dir: string, feed: string, old: string) {
  const json = join(dir, "update.json"), zip = join(dir, "HangarDive.zip"), x = JSON.parse(readFileSync(json, "utf8")), version = String(x.currentRelease), next = x.releases?.find((r: any) => r?.version === version)?.updateTo;
  if (next?.version !== version) throw new Error("update.json does not say what it offers");
  if (!newer(version, old)) throw new Error(`${version} is not newer than ${old}, so nobody is offered it`);
  const at = new URL(feed), url = new URL(next.url);
  if (url.host !== at.host) throw new Error(`update.json names the ZIP at ${url.host}, not at ${at.host}`);
  if (url.protocol !== at.protocol) throw new Error(`update.json has to name the ZIP with ${at.protocol}//`);
  if (sha256(zip) !== next.sha256) throw new Error("update.json names another checksum than the ZIP has");
  // The one of the latest release leads to the one of this version, which lies beside the ZIP.
  const own = new URL("update.json", url).pathname;
  const routes: Routes = new Map([[at.pathname, { to: own }], [own, { file: json }], [url.pathname, { file: zip }]]);
  return { version, routes, zip: url.pathname };
}
export const answer = (routes: Routes, asked: string[]) => (q: IncomingMessage, r: ServerResponse) => {
  const path = new URL(q.url!, "http://x").pathname, hit = routes.get(path); asked.push(path);
  if (!hit) r.writeHead(404).end();
  else if ("to" in hit) r.writeHead(302, { location: hit.to }).end();
  else { r.writeHead(200, { "content-type": "application/octet-stream", "content-length": statSync(hit.file).size }); createReadStream(hit.file).pipe(r); }
};
/** A certificate for `host` and the one that signed it, which has to be trusted. */
export function certificate(dir: string, host: string) {
  const at = (f: string) => join(dir, f), ssl = (...a: string[]) => execFileSync("/usr/bin/openssl", a, { stdio: "pipe" });
  writeFileSync(at("cnf"), `[req]\ndistinguished_name=dn\n[dn]\n[ca]\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\nsubjectKeyIdentifier=hash\n[leaf]\nbasicConstraints=CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:${host}\n`);
  ssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-sha256", "-days", "2", "-subj", "/CN=Update test", "-config", at("cnf"), "-extensions", "ca", "-keyout", at("ca.key"), "-out", at("ca.pem"));
  ssl("req", "-newkey", "rsa:2048", "-nodes", "-subj", `/CN=${host}`, "-config", at("cnf"), "-keyout", at("key.pem"), "-out", at("csr"));
  ssl("x509", "-req", "-sha256", "-days", "2", "-in", at("csr"), "-CA", at("ca.pem"), "-CAkey", at("ca.key"), "-set_serial", "2", "-extfile", at("cnf"), "-extensions", "leaf", "-out", at("cert.pem"));
  return { ca: at("ca.pem"), key: readFileSync(at("key.pem")), cert: readFileSync(at("cert.pem")) };
}
export const redact = (text: string, key: string, home = homedir()) => text.replaceAll(key, "<key>").replaceAll(home, "~").replace(/(Bearer )(?!<key>)[\w.~+/=-]+/g, "$1<key>");

/** What differs between the runner and a rehearsal with builds of one's own. */
export type Place = {
  /** Where the app is installed. */ apps: string;
  /** For every start of the app. */ args: string[];
  /** Answers at the address that is built into the app. */ serve(feed: URL, routes: Routes, asked: string[]): Promise<void>;
  /** What macOS says about the installed app. */ signed(app: string): void;
  /** Whether the app restarts by itself, or installs when it is closed. */ restart: boolean;
  /** What else is worth reading after a failure. */ logs(id: string): string;
  done(): void;
};

const until = async <T>(f: () => T | Promise<T>, what: string, seconds = 600) => {
  for (const end = Date.now() + seconds * 1000; ; await new Promise((r) => setTimeout(r, 500))) { const x = await f(); if (x) return x; if (Date.now() > end) throw new Error(`waited ${seconds} s for ${what}`); }
};
const running = (exe: string) => spawnSync("pgrep", ["-f", exe]).stdout.toString().split("\n").filter(Boolean).map(Number);
async function quit(exe: string) { for (const p of running(exe)) try { process.kill(p, "SIGTERM"); } catch { /* gone */ } await until(() => !running(exe).length, "the app to close", 60); }

type Open = { child: ChildProcess; browser: Browser; win: Page; settings(): Promise<Page> };
async function start(exe: string, args: string[], log: string[]): Promise<Open> {
  const child = spawn(exe, ["--background", "--remote-debugging-port=0", ...args], { cwd: "/", env: { HOME: process.env.HOME, PATH: "/usr/bin:/bin", TMPDIR: process.env.TMPDIR }, stdio: ["ignore", "pipe", "pipe"] });
  let said = ""; for (const out of [child.stdout!, child.stderr!]) out.on("data", (d) => { said += d; log.push(String(d)); });
  const port = await until(() => { if (child.exitCode !== null || child.signalCode) throw new Error("the app ended right after its start"); return /DevTools listening on (ws:\/\/\S+)/.exec(said)?.[1]; }, "the app's debugging port", 120);
  const browser = await chromium.connectOverCDP(port);
  const page = (file: string) => until(() => browser.contexts()[0]?.pages().find((p) => p.url().split("?")[0].endsWith(`/${file}`)), `the window ${file}`, 120);
  const win = await page("window.html"); await win.waitForFunction(() => (window as any).hangardive);
  const settings = async () => { await win.evaluate(() => (window as any).hangardive.settings("models")); const set = await page("settings.html"); await set.waitForFunction(() => (window as any).settings); return set; };
  return { child, browser, win, settings };
}
/** What a call of the settings window answers, see src/app/settings.ts. */
async function ask(set: Page, name: string, ...args: unknown[]) {
  const r = await set.evaluate(([name, args]) => (window as any).settings[name as string](...(args as unknown[])), [name, args] as const);
  if (r?.error) throw new Error(`the app says: ${r.error}`); return r.ok;
}
/** Waits for the updates of the app to get there, and ends at once if they cannot any more. */
const phase = (win: Page, want: "found" | "ready", version: string) => until(async () => {
  const u = await win.evaluate(() => (window as any).hangardive.update());
  if (u.trouble || ["failed", "latest", "off"].includes(u.phase)) throw new Error(`the app says: ${u.text}`);
  return u.phase === want && u.version === version;
}, `the app to have version ${version} ${want}`);

/** The button in the window, once it says this. A click before would do something else. */
async function button(win: Page, says: RegExp) { const b = win.locator("#update-go", { hasText: says }); await b.waitFor({ timeout: 120000 }); return b; }

export async function run(old: string, next: string, place: Place) {
  const app = join(place.apps, "HangarDive.app"), exe = join(app, "Contents/MacOS/HangarDive"), key = `test-${randomBytes(12).toString("hex")}`, log: string[] = [], asked: string[] = [];
  const plist = (k: string) => execFileSync("plutil", ["-extract", k, "raw", "-o", "-", join(app, "Contents/Info.plist")], { stdio: "pipe" }).toString().trim();
  const installed = () => { try { return plist("CFBundleShortVersionString"); } catch { return ""; } };      // it is being replaced
  let at = "", id = "", on: Open | undefined, used = 0;
  const step = (name: string) => { at = name; console.log(`== ${name}`); };
  // A provider on this Mac. Whoever asks it for its models with the key has read what the app saved.
  const provider = createServer((q, r) => { if (q.url === "/v1/models" && q.headers.authorization === `Bearer ${key}`) { used++; r.end(JSON.stringify({ data: [{ id: "test-model" }] })); } else r.writeHead(404).end(); });
  try {
    step("check the downloads");
    checked(old, ["HangarDive.zip"]); checked(next, ["HangarDive.zip", "update.json"]);

    step("install the old version");
    if (existsSync(app)) throw new Error(`${app} is there already`);
    execFileSync("ditto", ["-x", "-k", join(old, "HangarDive.zip"), place.apps]);
    const from = plist("CFBundleShortVersionString"); id = plist("CFBundleIdentifier"); place.signed(app);
    // What an update has to satisfy, as macOS reads it from the old app.
    const requirement = /designated => (.*)/.exec(execFileSync("codesign", ["-d", "-r-", app], { stdio: "pipe" }).toString())?.[1];
    if (!requirement) throw new Error("the old version does not say what may replace it");
    const address = () => readFileSync(join(app, "Contents/Resources/app/update-feed"), "utf8").trim(), feed = address();

    step(`serve the new version at the address that is built into ${from}`);
    const { version, routes, zip } = offer(next, feed, from); await place.serve(new URL(feed), routes, asked);
    await new Promise<void>((ok) => provider.listen(0, "127.0.0.1", ok)); const port = (provider.address() as { port: number }).port;

    step("start the old version");
    on = await start(exe, place.args, log);

    step("save a provider with its key in the old version");
    let set = await on.settings();
    await ask(set, "save", { id: "update-test", name: "Update test", style: "chat", url: `http://127.0.0.1:${port}/v1`, models: ["test-model"] }, key);
    await ask(set, "look"); await until(() => used, "the old version to use the key", 60);

    step(`find ${version}`);
    await on.win.evaluate(() => (window as any).hangardive.updateLook()); await phase(on.win, "found", version);

    step("download it");
    await (await button(on.win, /Download/)).click(); await phase(on.win, "ready", version);
    if (!asked.includes(zip)) throw new Error("the app has it ready without having loaded it from here");

    step("restart into it");
    const before = used, child = on.child;
    if (place.restart) await (await button(on.win, /Restart/)).click().catch(() => {});      // the window may be gone before the click is answered
    else child.kill();
    await until(() => child.exitCode !== null || child.signalCode, "the old version to close", 120);
    await until(() => installed() === version, `${version} to be installed`);
    if (place.restart) {
      step("the new version opens again by itself");
      await until(() => running(exe).length, "the app to be open again", 180);
      await until(() => used > before, "the new version to read the key that the old one saved", 180);
    }

    step("check what was installed");
    execFileSync("codesign", ["--verify", "--deep", "--strict", app], { stdio: "pipe" });
    execFileSync("codesign", ["--verify", `-R=${requirement}`, app], { stdio: "pipe" });
    place.signed(app);
    if (address() !== feed) throw new Error(`${version} looks for updates at ${address()}, so it would not find the next one`);

    step("ask the new version which one it is, and for the data of the old one");
    await quit(exe); await on.browser.close().catch(() => {});
    const again = used; on = await start(exe, place.args, log); set = await on.settings();
    const { current } = await ask(set, "updates"); if (current !== version) throw new Error(`the app that runs says it is ${current}`);
    const { providers, keys } = await ask(set, "get"); if (!providers.some((p: any) => p.id === "update-test" && p.url.endsWith(`:${port}/v1`)) || !keys.includes("update-test")) throw new Error("the provider or its key is gone");
    await until(() => used > again, "the new version to use the key", 60);
    await quit(exe);
    console.log(`all good: ${from} updated itself to ${version}`);
  } catch (e) {
    const said = (e as Error & { stderr?: Buffer }).stderr?.toString().trim(), last = (text: string) => text.split("\n").slice(-200).join("\n");
    console.log(`::error title=Update test::It failed at the step "${at}"`);
    console.error(redact([`FAILED at the step "${at}": ${(e as Error).message}${said ? `\n${said}` : ""}`, "--- the app", last(log.join("")), "--- asked for", asked.join("\n"), place.logs(id)].join("\n"), key));
    process.exitCode = 1;
  } finally {
    await on?.browser.close().catch(() => {});
    if (id) await quit(exe).catch(() => {});      // only an app that was installed here
    provider.close(); provider.closeAllConnections(); place.done();
  }
}

const onGitHub = () => { if (process.env.GITHUB_ACTIONS !== "true") throw new Error("This changes /Applications, /etc/hosts, certificates and keychains. It runs only on a GitHub runner, where GITHUB_ACTIONS is set."); };
function runner(): Place {
  onGitHub();
  const dir = mkdtempSync(join(tmpdir(), "hd-release-update-")), sudo = (args: string[], input?: string) => execFileSync("sudo", args, { input, stdio: "pipe" });
  const security = (...a: string[]) => execFileSync("security", a, { stdio: "pipe" }).toString();
  // The app keeps the key of its secrets here. An own keychain that stays open, so that macOS never stops to ask for its password.
  const chain = join(dir, "update-test.keychain-db");
  security("create-keychain", "-p", "test", chain); security("set-keychain-settings", chain); security("unlock-keychain", "-p", "test", chain);
  security("list-keychains", "-d", "user", "-s", chain, ...[...security("list-keychains", "-d", "user").matchAll(/"(.+)"/g)].map((m) => m[1])); security("default-keychain", "-d", "user", "-s", chain);
  let hosts = "", server: Server | undefined;
  return {
    apps: "/Applications", args: [], restart: true,
    async serve(feed, routes, asked) {
      if (feed.protocol !== "https:") throw new Error(`the app looks at ${feed.href}, which is not a https address`);
      const c = certificate(dir, feed.hostname);
      sudo(["security", "authorizationdb", "write", "com.apple.trust-settings.admin", "allow"]);      // or macOS asks at the screen
      sudo(["security", "add-trusted-cert", "-d", "-r", "trustRoot", "-k", "/Library/Keychains/System.keychain", c.ca]);
      server = createTls({ key: c.key, cert: c.cert }, answer(routes, asked));
      await new Promise<void>((ok, no) => server!.once("error", no).listen(443, "::", ok));      // macOS lets anybody have this port, on all addresses
      hosts = readFileSync("/etc/hosts", "utf8");
      sudo(["tee", "-a", "/etc/hosts"], `\n127.0.0.1 ${feed.hostname}\n::1 ${feed.hostname}\n`);
      sudo(["dscacheutil", "-flushcache"]); sudo(["killall", "-HUP", "mDNSResponder"]);
      // As the app will see it: the name leads here and the certificate is accepted.
      await until(async () => { try { await promisify(execFile)("curl", ["-sSfL", "-o", "/dev/null", "--max-time", "20", feed.href]); } catch { return false; } return asked.includes(feed.pathname); }, `${feed.hostname} to lead here`, 60);
      asked.length = 0;
    },
    signed(app) {
      const r = spawnSync("spctl", ["-a", "-vv", app], { encoding: "utf8" });
      if (r.status !== 0 || !r.stderr.includes("source=Notarized Developer ID")) throw new Error(`spctl does not accept it: ${r.stderr.replace(/^origin=.*$/m, "").trim()}`);
    },
    logs: (id) => [["ShipIt, which installs", spawnSync("tail", ["-n", "100", join(homedir(), "Library/Caches", `${id}.ShipIt`, "ShipIt_stderr.log")], { encoding: "utf8" })],
      ["macOS", spawnSync("sh", ["-c", `log show --last 10m --style compact --predicate 'process == "HangarDive" OR process == "ShipIt"' | tail -n 100`], { encoding: "utf8", maxBuffer: 1e8 })]].map(([name, r]: any) => `--- ${name}\n${r.stdout}`).join("\n"),
    done() { server?.closeAllConnections(); server?.close(); if (hosts) sudo(["tee", "/etc/hosts"], hosts); },      // the rest goes with the runner
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try { onGitHub(); } catch (e) { console.error((e as Error).message); process.exit(1); }
  const [old, next] = process.argv.slice(2).map((p) => realpathSync(resolve(p)));
  await run(old, next, runner());
}
