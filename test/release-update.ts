// A real update from one published version to the next, with the apps that people get, before there is a draft. See .github/workflows/release.yml and docs/development/releasing.md.
// The app is not changed and has no switch for this. It looks for versions at the address built into it, so the runner takes the name in that address for itself, with a certificate that only it trusts.
// The update runs in an app that nothing is attached to: its buttons are pressed through macOS accessibility, see release-update-press.swift. The new version is only watched.
// Usage: node test/release-update.ts OLD NEW FROM TO [SEED]      OLD, SEED: a folder with HangarDive.zip and SHA256SUMS. NEW: one that also has update.json.
// It changes /Applications, /etc/hosts, the trusted certificates and the default keychain, so it runs on a GitHub runner only.
import { execFile, execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createReadStream, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createServer as createTls } from "node:https";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { Server as NetServer, Socket } from "node:net";
import { promisify } from "node:util";
import { chromium, type Page } from "playwright-core";
import { newer } from "../src/app/updates.ts";

// Versions up to this one open Chromium's debugging port, so one of them can be told to save something. Later ones do not, and get what this one saved.
const DRIVEN = "0.6.0";
const VERSION = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/;
/** Every program it runs has a limit, so that a step that hangs is a step that failed. */
const sh = (file: string, args: string[], input?: string, seconds = 120) => execFileSync(file, args, { input, stdio: "pipe", encoding: "utf8", timeout: seconds * 1000 });
const sha256 = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");
export function checked(dir: string, names: string[]) {
  const sums = new Map(readFileSync(join(dir, "SHA256SUMS"), "utf8").split("\n").map((l) => l.split("  ").reverse() as [string, string]));
  for (const name of names) {
    if (!sums.has(name)) throw new Error(`${name} is not in SHA256SUMS`);
    if (sha256(join(dir, name)) !== sums.get(name)) throw new Error(`${name} does not have the checksum from SHA256SUMS`);
  }
}

export type Routes = Map<string, { file: string } | { to: string }>;
/** What the release of `to` in `dir` looks like to `from`, which looks at `feed`, in the repository at `base`. The addresses come from these alone, never from what is tested: the app and update.json have to name exactly them. */
export function offer(dir: string, feed: string, { base, from, to }: { base: string; from: string; to: string }) {
  const latest = `${base}/releases/latest/download/update.json`, own = `${base}/releases/download/v${to}/update.json`, zip = `${base}/releases/download/v${to}/HangarDive.zip`;
  if (!newer(to, from)) throw new Error(`${to} is not newer than ${from}, so nobody is offered it`);
  if (feed !== latest) throw new Error(`${from} looks for updates at ${feed}, not at ${latest}`);
  const json = join(dir, "update.json"), file = join(dir, "HangarDive.zip"), x = JSON.parse(readFileSync(json, "utf8")), next = x.releases?.find((r: any) => r?.version === to)?.updateTo;
  if (x.currentRelease !== to || next?.version !== to) throw new Error(`update.json does not offer ${to}`);
  if (next.url !== zip) throw new Error(`update.json names ${next.url}, not ${zip}`);
  if (sha256(file) !== next.sha256) throw new Error("update.json names another checksum than the ZIP has");
  const path = (url: string) => new URL(url).pathname;
  // The one of the latest release leads to the one of this version, which lies beside the ZIP.
  const routes: Routes = new Map([[path(latest), { to: path(own) }], [path(own), { file: json }], [path(zip), { file }]]);
  return { routes, zip: path(zip) };
}
export const answer = (routes: Routes, asked: string[]) => (q: IncomingMessage, r: ServerResponse) => {
  const hit = routes.get(q.url!); asked.push(q.url!);
  if (!hit) r.writeHead(404).end();
  else if ("to" in hit) r.writeHead(302, { location: hit.to }).end();
  else { r.writeHead(200, { "content-type": "application/octet-stream", "content-length": statSync(hit.file).size }); createReadStream(hit.file).pipe(r); }
};
/** A certificate for `host` and the one that signed it, which has to be trusted. */
export function certificate(dir: string, host: string) {
  const at = (f: string) => join(dir, f), ssl = (...a: string[]) => sh("/usr/bin/openssl", a);
  writeFileSync(at("cnf"), `[req]\ndistinguished_name=dn\n[dn]\n[ca]\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\nsubjectKeyIdentifier=hash\n[leaf]\nbasicConstraints=CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:${host}\n`);
  ssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-sha256", "-days", "2", "-subj", "/CN=Update test", "-config", at("cnf"), "-extensions", "ca", "-keyout", at("ca.key"), "-out", at("ca.pem"));
  ssl("req", "-newkey", "rsa:2048", "-nodes", "-subj", `/CN=${host}`, "-config", at("cnf"), "-keyout", at("key.pem"), "-out", at("csr"));
  ssl("x509", "-req", "-sha256", "-days", "2", "-in", at("csr"), "-CA", at("ca.pem"), "-CAkey", at("ca.key"), "-set_serial", "2", "-extfile", at("cnf"), "-extensions", "leaf", "-out", at("cert.pem"));
  return { ca: at("ca.pem"), key: readFileSync(at("key.pem")), cert: readFileSync(at("cert.pem")) };
}
/** Lets `ca` sign for any server on this Mac. The right to change that without a question at the screen is given back right after. */
export function trust(ca: string, sudo: (args: string[], input?: string) => string) {
  const right = "com.apple.trust-settings.admin", before = sudo(["security", "authorizationdb", "read", right]);
  sudo(["security", "authorizationdb", "write", right, "allow"]);
  try { sudo(["security", "add-trusted-cert", "-d", "-r", "trustRoot", "-k", "/Library/Keychains/System.keychain", ca]); }
  finally { sudo(["security", "authorizationdb", "write", right], before); }
}
/** Only this Mac is answered: whoever connects from elsewhere is turned away before anything is said. macOS gives a port below 1024 to a program without root on all addresses only, not on 127.0.0.1 and ::1 alone. */
export function onlyThisMac<T extends NetServer>(server: T) { return server.prependListener("connection", (s: Socket) => { if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(s.remoteAddress ?? "")) s.destroy(); }); }
/** For everything that is printed: no key and no name. */
export const redact = (text: string, key: string, home = homedir()) => (key ? text.replaceAll(key, "<key>") : text).replaceAll(home, "~").replace(/(Bearer )(?!<key>)[\w.~+/=-]+/g, "$1<key>");
/** The program at the other end of a connection to this one. */
export function caller(port: number) {
  const r = spawnSync("/usr/sbin/lsof", ["-nP", `-iTCP:${port}`, "-sTCP:ESTABLISHED", "-Fp"], { encoding: "utf8", timeout: 20000 });
  return r.stdout.split("\n").filter((l) => l.startsWith("p")).map((l) => Number(l.slice(1))).find((p) => p !== process.pid);
}
export function onlyOnRunner(env: Record<string, string | undefined> = process.env) {
  for (const [name, value] of [["GITHUB_ACTIONS", "true"], ["RUNNER_ENVIRONMENT", "github-hosted"], ["RUNNER_OS", "macOS"], ["GITHUB_JOB", "update"]])
    if (env[name] !== value) throw new Error(`This changes /Applications, /etc/hosts, certificates and keychains. It runs only on a GitHub runner that GitHub hosts, in the job "update": ${name} is not ${value}.`);
}

/** What differs between the runner and a rehearsal with builds of one's own. */
export type Place = {
  /** Where the app is installed. */ apps: string;
  /** Where the app of this name keeps its data. */ userData(name: string): string;
  /** What has to be set up before the app is started for the first time. */ prepare(): void;
  /** Presses the button with this title in the app, as soon as it is there. */ press(pid: number, title: string, seconds: number): Promise<unknown>;
  /** Answers at the address that is built into the app. */ serve(feed: URL, routes: Routes, asked: string[]): Promise<void>;
  /** What macOS says about the installed app. */ signed(app: string): void;
  /** What else is worth reading after a failure. */ logs(id: string): string;
  done(): void;
};

const until = async <T>(f: () => T | Promise<T>, what: string, seconds = 600) => {
  for (const end = Date.now() + seconds * 1000; ; await new Promise((r) => setTimeout(r, 500))) { const x = await f(); if (x) return x; if (Date.now() > end) throw new Error(`waited ${seconds} s for ${what}`); }
};
/** For what has no limit of its own. */
async function within<T>(what: string, p: Promise<T>, seconds = 60) {
  let timer: NodeJS.Timeout | undefined;
  try { return await Promise.race([p, new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error(`waited ${seconds} s for ${what}`)), seconds * 1000); })]); } finally { clearTimeout(timer); }
}
/** The app itself, not its helpers and not its MCP server. */
const running = (exe: string) => spawnSync("pgrep", ["-f", `^${exe.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}( |$)`], { encoding: "utf8", timeout: 20000 }).stdout.split("\n").filter(Boolean).map(Number);
async function quit(exe: string) { for (const p of running(exe)) try { process.kill(p, "SIGTERM"); } catch { /* gone */ } await until(() => !running(exe).length, "the app to close", 60); }

function start(exe: string, args: string[], log: string[]) {
  const child = spawn(exe, args, { cwd: "/", env: { HOME: process.env.HOME, PATH: "/usr/bin:/bin", TMPDIR: process.env.TMPDIR }, stdio: ["ignore", "pipe", "pipe"] });
  for (const out of [child.stdout!, child.stderr!]) out.on("data", (d) => log.push(String(d)));
  return child;
}
const closed = (c: ChildProcess) => c.exitCode !== null || c.signalCode !== null;
const here = (c: ChildProcess) => { if (closed(c)) throw new Error("the app ended right after its start"); return c.pid!; };

/** What a call of the settings window answers, see src/app/settings.ts. */
async function ask(set: Page, name: string, ...args: unknown[]) {
  const r = await within(`the settings to answer ${name}`, set.evaluate(([name, args]) => (window as any).settings[name as string](...(args as unknown[])), [name, args] as const));
  if (r?.error) throw new Error(`the app says: ${r.error}`); return r.ok;
}
/** Saves a provider with its key as the person would in the settings, through the debugging port of a version up to DRIVEN, and waits until it used the key. */
async function save(exe: string, log: string[], provider: object, key: string, used: (pid: number) => boolean) {
  let said = ""; const child = start(exe, ["--background", "--remote-debugging-port=0"], log); child.stderr!.on("data", (d) => { said += d; });
  const port = await until(() => { here(child); return /DevTools listening on (ws:\/\/\S+)/.exec(said)?.[1]; }, "the app's debugging port", 120);
  const browser = await chromium.connectOverCDP(port, { timeout: 60000 });
  try {
    const page = (file: string) => until(() => browser.contexts()[0]?.pages().find((p) => p.url().split("?")[0].endsWith(`/${file}`)), `the window ${file}`, 120);
    const win = await page("window.html"); await win.waitForFunction(() => (window as any).hangardive, null, { timeout: 60000 });
    await within("the window to open the settings", win.evaluate(() => (window as any).hangardive.settings("models")));
    const set = await page("settings.html"); await set.waitForFunction(() => (window as any).settings, null, { timeout: 60000 });
    await ask(set, "save", provider, key); await ask(set, "look"); await until(() => used(child.pid!), "the app to use the key", 60);
  } finally { await within("the debugger to close", browser.close(), 30).catch(() => {}); }
  await quit(exe);
}
/** The MCP server that the app brings gets its answer from the app that runs: to check_job, which asks the person nothing, that this program is not allowed yet. Anything else, also an error, fails. */
export async function mcp([program, ...args]: string[], data: string) {
  const p = spawn(program, args, { env: { HANGARDIVE_SOCKET: join(data, "mcp/app.sock"), PATH: "/usr/bin:/bin" }, stdio: ["pipe", "pipe", "ignore"] }); let out = "";
  p.stdout!.on("data", (d) => { out += d; });
  try { p.stdin!.write('{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"check_job"}}\n'); await until(() => out.includes("\n"), "an answer over MCP", 60); } finally { p.kill(); }
  const line = out.split("\n")[0], r = JSON.parse(line);
  let reason; try { reason = JSON.parse(r.result.content[0].text).reason; } catch { /* no answer of the app */ }
  if (r.id !== 1 || r.error || r.result?.isError || reason !== "needs_permission") throw new Error(`over MCP: ${line}`);
}

export type Test = { old: string; next: string; seed?: string; from: string; to: string; base: string };
export async function run({ old, next, seed, from, to, base }: Test, place: Place) {
  const app = join(place.apps, "HangarDive.app"), exe = join(app, "Contents/MacOS/HangarDive"), key = `test-${randomBytes(12).toString("hex")}`, log: string[] = [], asked: string[] = [], by: number[] = [];
  const plist = (k: string) => sh("plutil", ["-extract", k, "raw", "-o", "-", join(app, "Contents/Info.plist")]).trim();
  const installed = () => { try { return plist("CFBundleShortVersionString"); } catch { return ""; } };      // it is being replaced
  const driven = !newer(from, DRIVEN);
  let at = "", id = "";
  const say = (text: string) => console.log(redact(text, key)), step = (name: string) => { at = name; say(`== ${name}`); };
  /** Puts the app of this download in place, and holds it to its version. */
  const install = (dir: string, version: string) => {
    sh("ditto", ["-x", "-k", join(dir, "HangarDive.zip"), place.apps], undefined, 300);
    id = plist("CFBundleIdentifier"); if (installed() !== version) throw new Error(`the download for ${version} holds ${installed()}`); place.signed(app);
  };
  // A provider on this Mac. Whoever asks it for its models with the key has read what the app saved. The app does that at every start.
  const provider = createServer((q, r) => { if (q.url === "/v1/models" && q.headers.authorization === `Bearer ${key}`) { by.push(caller(q.socket.remotePort!) ?? 0); r.end(JSON.stringify({ data: [{ id: "test-model" }] })); } else r.writeHead(404).end(); });
  try {
    step("check the downloads");
    checked(old, ["HangarDive.zip"]); checked(next, ["HangarDive.zip", "update.json"]);
    if (!driven) { if (!seed) throw new Error(`${from} cannot be driven to save something, so ${DRIVEN} is needed beside it`); checked(seed, ["HangarDive.zip"]); }

    step("prepare this Mac");
    if (existsSync(app)) throw new Error(`${app} is there already`);
    place.prepare();
    await new Promise<void>((ok, no) => provider.once("error", no).listen(0, "127.0.0.1", ok)); const port = (provider.address() as { port: number }).port;

    step(`install ${driven ? from : DRIVEN} and save a provider with its key in it`);
    install(driven ? old : seed!, driven ? from : DRIVEN);
    await save(exe, log, { id: "update-test", name: "Update test", style: "chat", url: `http://127.0.0.1:${port}/v1`, models: ["test-model"] }, key, (pid) => by.includes(pid));
    if (!driven) { step(`put ${from} in its place`); rmSync(app, { recursive: true, force: true }); install(old, from); }
    // What an update has to satisfy, as macOS reads it from the old app.
    const requirement = /designated => (.*)/.exec(sh("codesign", ["-d", "-r-", app]))?.[1];
    if (!requirement) throw new Error("the old version does not say what may replace it");
    const address = () => readFileSync(join(app, "Contents/Resources/app/update-feed"), "utf8").trim(), feed = address();

    step(`serve ${to} at the address that is built into ${from}`);
    const { routes, zip } = offer(next, feed, { base, from, to }); await place.serve(new URL(feed), routes, asked);
    const data = place.userData(JSON.parse(readFileSync(join(app, "Contents/Resources/app/package.json"), "utf8")).name);
    rmSync(join(data, "last-look"), { force: true });      // if it looked while the key was saved, it would wait a day before it looks again

    step(`start ${from}`);
    const child = start(exe, [], log), first = child.pid!;
    await until(() => { here(child); return by.includes(first); }, `${from} to use the saved key`, 120);

    // Up to 0.5.0 the updater of macOS loads the file, from 0.6.0 on the app does.
    step(`download ${to}: ${newer("0.6.0", from) ? "the updater of macOS loads the file" : "the app loads the file"}`);
    await place.press(first, "Download & Install", 180);

    step("restart into it");
    const failed = await place.press(first, "Restart Now", 600).then(() => null, (e: Error) => e);
    // The window may be gone before the press is answered. Nothing else excuses one that failed.
    await until(() => closed(child), `${from} to close`, 120).catch((e) => { throw failed ?? e; });
    if (!asked.includes(zip)) throw new Error("the app restarted without having loaded the file from here");
    await until(() => installed() === to, `${to} to be installed`);

    step(`${to} opens by itself and reads what ${from} saved`);
    const second = await until(() => running(exe).find((p) => p !== first && by.includes(p)), "a new process of the app that uses the saved key", 180);

    step(`ask ${to} over MCP`);
    await mcp([join(app, "Contents/Resources/app/scripts/hangardive-mcp")], data);

    step("check what was installed");
    sh("codesign", ["--verify", "--deep", "--strict", app], undefined, 300);
    sh("codesign", ["--verify", `-R=${requirement}`, app], undefined, 300);
    place.signed(app);
    if (address() !== feed) throw new Error(`${to} looks for updates at ${address()}, so it would not find the next one`);
    // The very process that read the key, after all of the above.
    if (!running(exe).includes(second)) throw new Error(`${to} did not stay open`);
    await quit(exe);
    say(`all good: ${from} updated itself to ${to}`);
  } catch (e) {
    const why = (e as Error).message, said = String((e as Error & { stderr?: unknown }).stderr ?? "").trim(), last = (text: string) => text.split("\n").slice(-200).join("\n");
    say(`::error title=Update test::It failed at the step "${at}"`);
    console.error(redact([`FAILED at the step "${at}": ${why}${said && !why.includes(said) ? `\n${said}` : ""}`, "--- the app", last(log.join("")), "--- asked for", asked.join("\n"), place.logs(id)].join("\n"), key));
    process.exitCode = 1;
  } finally {
    if (id) await quit(exe).catch(() => {});      // only an app that was installed here
    provider.close(); provider.closeAllConnections(); place.done();
  }
}

function runner(): Place {
  const dir = mkdtempSync(join(tmpdir(), "hd-release-update-")), sudo = (args: string[], input?: string) => sh("sudo", args, input), security = (...a: string[]) => sh("security", a);
  let hosts = "", server: Server | undefined;
  const presser = join(dir, "press");
  return {
    apps: "/Applications",
    userData: (name) => join(homedir(), "Library/Application Support", name),
    // The app keeps the key of its secrets here. An own keychain that stays open, so that macOS never stops to ask for its password.
    prepare() {
      sh("/usr/bin/xcrun", ["swiftc", "-O", join(import.meta.dirname, "release-update-press.swift"), "-o", presser], undefined, 300);
      const chain = join(dir, "update-test.keychain-db");
      security("create-keychain", "-p", "test", chain); security("set-keychain-settings", chain); security("unlock-keychain", "-p", "test", chain);
      security("list-keychains", "-d", "user", "-s", chain, ...[...security("list-keychains", "-d", "user").matchAll(/"(.+)"/g)].map((m) => m[1])); security("default-keychain", "-d", "user", "-s", chain);
    },
    press: (pid, title, seconds) => promisify(execFile)(presser, [String(pid), title, String(seconds), "Try Again"], { timeout: (seconds + 30) * 1000 }),
    async serve(feed, routes, asked) {
      if (feed.protocol !== "https:") throw new Error(`the app looks at ${feed.href}, which is not a https address`);
      const c = certificate(dir, feed.hostname); trust(c.ca, sudo);
      server = onlyThisMac(createTls({ key: c.key, cert: c.cert }, answer(routes, asked)));
      await new Promise<void>((ok, no) => server!.once("error", no).listen(443, "::", ok));
      hosts = readFileSync("/etc/hosts", "utf8");
      sudo(["tee", "-a", "/etc/hosts"], `\n127.0.0.1 ${feed.hostname}\n::1 ${feed.hostname}\n`);
      sudo(["dscacheutil", "-flushcache"]); sudo(["killall", "-HUP", "mDNSResponder"]);
      // The name leads here and curl accepts the certificate. Whether the app does too, the next steps tell.
      await until(async () => { try { await promisify(execFile)("curl", ["-sSfL", "-o", "/dev/null", "--max-time", "20", feed.href], { timeout: 30000 }); } catch { return false; } return asked.includes(feed.pathname); }, `${feed.hostname} to lead here`, 60);
      asked.length = 0;
    },
    signed(app) {
      const r = spawnSync("spctl", ["-a", "-vv", app], { encoding: "utf8", timeout: 120000 });
      if (r.status !== 0 || !r.stderr.includes("source=Notarized Developer ID")) throw new Error(`spctl does not accept it: ${r.stderr.replace(/^origin=.*$/m, "").trim()}`);
    },
    logs: (id) => [["ShipIt, which installs", spawnSync("tail", ["-n", "100", join(homedir(), "Library/Caches", `${id}.ShipIt`, "ShipIt_stderr.log")], { encoding: "utf8", timeout: 20000 })],
      ["macOS", spawnSync("sh", ["-c", `log show --last 10m --style compact --predicate 'process == "HangarDive" OR process == "ShipIt"' | tail -n 100`], { encoding: "utf8", maxBuffer: 1e8, timeout: 120000 })]].map(([name, r]: any) => `--- ${name}\n${r.stdout ?? ""}`).join("\n"),
    done() { server?.closeAllConnections(); server?.close(); if (hosts) sudo(["tee", "/etc/hosts"], hosts); },      // the rest goes with the runner
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    onlyOnRunner();
    const [old, next, from, to, seed] = process.argv.slice(2), real = (p: string) => realpathSync(resolve(p));
    if (!VERSION.test(from ?? "") || !VERSION.test(to ?? "")) throw new Error("Usage: node test/release-update.ts OLD NEW FROM TO [SEED], with FROM and TO each like 1.2.3");
    await run({ old: real(old), next: real(next), seed: seed ? real(seed) : undefined, from, to, base: `https://github.com/${process.env.GITHUB_REPOSITORY}` }, runner());
  } catch (e) { console.error(redact((e as Error).message, "")); process.exit(1); }
}
