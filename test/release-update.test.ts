// The parts of test/release-update.ts that work without a GitHub runner. The update itself runs there, see .github/workflows/release.yml.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createTls, get } from "node:https";
import { createServer as createSocket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Updates } from "../src/app/updates.ts";
import { answer, caller, certificate, checked, mcp, offer, onlyOnRunner, onlyThisMac, redact, run, trust } from "./release-update.ts";

const dir = mkdtempSync(join(tmpdir(), "ru-")); after(() => rmSync(dir, { recursive: true, force: true }));
const sum = (s: string) => createHash("sha256").update(s).digest("hex");
const BASE = "https://github.test/o/r", FEED = `${BASE}/releases/latest/download/update.json`, URL_ = `${BASE}/releases/download/v0.5.0/HangarDive.zip`, ASKED = { base: BASE, from: "0.4.0", to: "0.5.0" };
/** A release as the workflow has it: the ZIP, update.json and their checksums. */
function release(zip = "the new app", to: Record<string, unknown> = {}, version = "0.5.0") {
  const at = mkdtempSync(join(dir, "rel-")), json = JSON.stringify({ currentRelease: version, releases: [{ version, updateTo: { version, minimumSystemVersion: "15.0", sha256: sum(zip), url: URL_, ...to } }] });
  writeFileSync(join(at, "HangarDive.zip"), zip); writeFileSync(join(at, "update.json"), json);
  writeFileSync(join(at, "SHA256SUMS"), `${sum("a dmg")}  HangarDive.dmg\n${sum(zip)}  HangarDive.zip\n${sum(json)}  update.json\n`);
  return at;
}
const listen = (server: ReturnType<typeof createServer> | ReturnType<typeof createTls>) => new Promise<number>((ok) => server.listen(0, "127.0.0.1", () => ok((server.address() as { port: number }).port)));

const RUNNER = { GITHUB_ACTIONS: "true", RUNNER_ENVIRONMENT: "github-hosted", RUNNER_OS: "macOS", GITHUB_JOB: "update" };
test("it changes the system it runs on, so it runs in its own job on a Mac that GitHub hosts and nowhere else", () => {
  onlyOnRunner(RUNNER);
  for (const name of Object.keys(RUNNER)) for (const value of [undefined, "self-hosted"]) assert.throws(() => onlyOnRunner({ ...RUNNER, [name]: value }), new RegExp(`only on a GitHub runner.*${name}`), name);
  // A Mac of one's own as a runner of GitHub has GITHUB_ACTIONS too. The folders do not exist, so nothing could happen here even without the guard.
  const r = spawnSync(process.execPath, ["test/release-update.ts", "/nonexistent", "/nonexistent", "0.4.0", "0.5.0"], { env: { PATH: process.env.PATH, GITHUB_ACTIONS: "true" }, encoding: "utf8", timeout: 60000 });
  assert.equal(r.status, 1); assert.match(r.stderr, /only on a GitHub runner.*RUNNER_ENVIRONMENT/); assert.equal(r.stdout, "");
});
test("the certificate is trusted by one command that leaves the rights of the Mac alone", () => {
  // macOS 26 refuses to change the right com.apple.trust-settings.admin, and the command needs no change to it as root.
  const calls: string[] = []; trust("/x/ca.pem", (args) => { calls.push(args.join(" ")); return ""; });
  assert.deepEqual(calls, ["security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain /x/ca.pem"]);
});
test("what was downloaded has the checksum of SHA256SUMS", () => {
  const at = release(); checked(at, ["HangarDive.zip", "update.json"]);
  assert.throws(() => checked(at, ["other.zip"]), /other\.zip is not in SHA256SUMS/);
  writeFileSync(join(at, "HangarDive.zip"), "the new apb"); assert.throws(() => checked(at, ["HangarDive.zip"]), /HangarDive\.zip does not have the checksum/);
});
test("a release that the published app would not take makes no draft", () => {
  assert.equal(offer(release(), FEED, ASKED).zip, "/o/r/releases/download/v0.5.0/HangarDive.zip");
  assert.throws(() => offer(release(), FEED, { ...ASKED, from: "0.5.0" }), /0\.5\.0 is not newer than 0\.5\.0/);
  assert.throws(() => offer(release("x", { sha256: sum("y") }), FEED, ASKED), /another checksum than the ZIP/);
  assert.throws(() => offer(release("x", { version: "0.6.0" }), FEED, ASKED), /does not offer 0\.5\.0/);
  assert.throws(() => offer(release("x", {}, "0.6.0"), FEED, ASKED), /does not offer 0\.5\.0/);
});
test("only the exact addresses will do: another tag, folder, repository or host makes no draft", () => {
  // Each of these would be served and installed if the server took its addresses from the answer it is testing.
  for (const url of [URL_.replace("v0.5.0", "v0.4.0"), URL_.replace("/releases/download/", "/releases/downloads/"), URL_.replace("/o/r/", "/o/other/"), URL_.replace("github.test", "elsewhere.test"), URL_.replace("https", "http"), `${URL_}?x=1`])
    assert.throws(() => offer(release("the new app", { url }), FEED, ASKED), /update\.json names .*, not https:\/\/github\.test\/o\/r\/releases\/download\/v0\.5\.0\/HangarDive\.zip/, url);
  for (const feed of [FEED.replace("/latest/download/", "/latest/downloads/"), FEED.replace("/o/r/", "/o/other/")]) assert.throws(() => offer(release(), feed, ASKED), /looks for updates at .*, not at/, feed);
});
test("the server answers the app as GitHub does, at those addresses only, and the app takes the file from it", async () => {
  const at = release(), { routes } = offer(at, FEED, ASKED), asked: string[] = [], server = onlyThisMac(createServer(answer(routes, asked))), port = await listen(server);
  const here = (url: string) => url.replace("https://github.test", `http://127.0.0.1:${port}`), updater = Object.assign(new EventEmitter(), { feed: "", setFeedURL(o: { url: string }) { this.feed = o.url; }, checkForUpdates() {}, quitAndInstall() {} });
  try {
    const u = new Updates({ version: "0.4.0", system: "15.2", feed: FEED, updater, dir: join(at, "update"), get: async (url) => (await fetch(here(url))).json(), load: (url, signal) => fetch(here(url), { signal }), wanted: () => true, tell: () => {}, far: () => {}, movable: () => false });
    await u.look(); assert.equal(u.state.phase, "found", u.state.text); await u.load("0.5.0"); assert.equal(u.state.phase, "checking", u.state.text);
    const own = JSON.parse(readFileSync(fileURLToPath(updater.feed), "utf8")); assert.equal(readFileSync(fileURLToPath(own.releases[0].updateTo.url), "utf8"), "the new app");
    assert.deepEqual(asked, ["/o/r/releases/latest/download/update.json", "/o/r/releases/download/v0.5.0/update.json", "/o/r/releases/download/v0.5.0/update.json", "/o/r/releases/download/v0.5.0/HangarDive.zip"]);
    const first = await fetch(here(FEED), { redirect: "manual" }); assert.equal(first.status, 302);
    for (const url of [`${BASE}/releases`, `${FEED}?x=1`, URL_.replace("v0.5.0", "v0.4.0"), URL_.replace("/o/r/", "/o/other/")]) assert.equal((await fetch(here(url), { redirect: "manual" })).status, 404, url);
  } finally { server.closeAllConnections(); server.close(); }
});
test("it knows which process asked, so that only the new one counts", async () => {
  const asked: (number | undefined)[] = [], server = createServer((q, r) => { asked.push(caller(q.socket.remotePort!)); r.end(); }), port = await listen(server);
  try {
    const c = spawn(process.execPath, ["-e", `fetch("http://127.0.0.1:${port}/").then((r) => r.text())`], { stdio: "inherit" }), pid = c.pid; await new Promise((r) => c.once("exit", r));
    assert.deepEqual(asked, [pid]);
  } finally { server.closeAllConnections(); server.close(); }
});
test("nobody else on the network is answered", () => {
  const server = onlyThisMac(createSocket()), answered = (remoteAddress?: string) => { let dropped = false; server.emit("connection", { remoteAddress, destroy() { dropped = true; } }); return !dropped; };
  for (const from of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) assert.equal(answered(from), true, from);
  for (const from of ["192.168.1.20", "::ffff:10.1.0.4", "fe80::1", "2001:db8::2", undefined]) assert.equal(answered(from), false, String(from));
});
test("over MCP only the app's own yes to check_job counts, not an error in its place", async () => {
  const data = mkdtempSync(join(dir, "mcp-")); mkdirSync(join(data, "mcp"));
  let says: object = {};
  // Stands in for the app, behind the MCP server that the app brings.
  const app = createSocket((s) => s.on("data", (d) => { const r = JSON.parse(String(d)); s.write(`${JSON.stringify({ id: r.id, ...(r.tool === "check_job" ? says : { error: "Choose both models first." }) })}\n`); }));
  await new Promise<void>((ok) => app.listen(join(data, "mcp/app.sock"), ok));
  const asked = () => mcp([process.execPath, "src/mcp/server.ts"], data);
  try {
    says = { ok: { can_start: false, reason: "needs_permission", why: "" } }; await asked();
    for (const other of [{ error: "Choose both models first." }, { error: "There is no such tool." }, { ok: { can_start: false, reason: "no_model", why: "" } }, { ok: [] }]) { says = other; await assert.rejects(asked(), /over MCP: /, JSON.stringify(other)); }
  } finally { app.close(); }
  await assert.rejects(asked(), /over MCP: .*not running/);
});
test("its certificate is for this one name", async () => {
  const c = certificate(mkdtempSync(join(dir, "ca-")), "github.test"), server = onlyThisMac(createTls({ key: c.key, cert: c.cert }, (_, r) => r.end("ok"))), port = await listen(server);
  const ask = (name: string) => new Promise((ok) => { get({ host: "127.0.0.1", port, servername: name, ca: readFileSync(c.ca), agent: false, headers: { host: name } }, (r) => { r.resume(); ok(r.statusCode); }).on("error", (e: NodeJS.ErrnoException) => ok(e.code)); });
  try { assert.equal(await ask("github.test"), 200); assert.equal(await ask("other.test"), "ERR_TLS_CERT_ALTNAME_INVALID"); } finally { server.closeAllConnections(); server.close(); }
});
test("after a failure the reason is the last thing printed", async () => {
  const lines: string[] = [], log = console.log, error = console.error, before = process.exitCode; console.log = console.error = (...a: unknown[]) => { lines.push(a.join(" ")); };
  try { await run({ old: "/nonexistent", next: "/nonexistent", from: "0.4.0", to: "0.5.0", base: BASE }, { apps: "/nonexistent", userData: () => "", prepare() {}, press: async () => {}, serve: async () => {}, signed() {}, logs: () => "what the installer said", done() {} }); }
  finally { console.log = log; console.error = error; process.exitCode = before; }
  const said = lines.join("\n"); assert.match(said, /what the installer said/);
  assert.match(said.split("\n").at(-1)!, /^::error title=Update test::It failed at the step "check the downloads": ENOENT.*SHA256SUMS/);
});
test("of a program that failed, what it said comes before its command line", async () => {
  const lines: string[] = [], log = console.log, before = process.exitCode, at = release(); console.log = (...a: unknown[]) => { lines.push(a.join(" ")); };
  // As a press fails: the message is the command with its long path, and only then what the program printed.
  const failed = Object.assign(new Error("Command failed: /var/folders/x/press 1 Restart Now 600\nno button Restart Now.\n"), { stderr: "no button Restart Now.\n" });
  try { await run({ old: at, next: at, from: "0.4.0", to: "0.5.0", base: BASE }, { apps: "/nonexistent", userData: () => "", prepare() { throw failed; }, press: async () => {}, serve: async () => {}, signed() {}, logs: () => "", done() {} }); }
  finally { console.log = log; process.exitCode = before; }
  assert.match(lines.at(-1)!, /^::error title=Update test::It failed at the step "prepare this Mac": no button Restart Now\. \(Command failed: .*press 1 Restart Now 600\)$/);
});
test("a log is printed without keys and without the home folder", () => {
  assert.equal(redact("k-123 at /Users/somebody/Library and authorization: Bearer abc.def", "k-123", "/Users/somebody"), "<key> at ~/Library and authorization: Bearer <key>");
});
const yml = readFileSync(".github/workflows/release.yml", "utf8"), job = (name: string) => new RegExp(`\\n  ${name}:\\n((?:    .*\\n|\\n)+)`).exec(yml)?.[1] ?? "";
test("the release asks the update before there is a draft, and gives it no secret", () => {
  const update = job("update"); assert.match(update, /needs: sign\n/); assert.match(update, /node test\/release-update\.ts /);
  assert.doesNotMatch(update, /secrets\.|environment:|: write/); assert.match(update, /permissions:\n      contents: read\n/);
  assert.match(job("draft"), /needs: update\n/); for (const name of ["build", "draft"]) assert.match(job(name), /!inputs\.from && !inputs\.to/, name);      // only trying out
  for (const [, action] of yml.matchAll(/uses: (\S+)/g)) assert.match(action, /@[0-9a-f]{40}$/);
});
/** The step of the workflow that fetches the published versions, run with a `gh` that is not GitHub. */
function published(env: Record<string, string>, version = "9.0.0") {
  const script = /name: The published versions\n[\s\S]*? run: \|\n((?: {10}.*\n|\n)+)/.exec(job("update"))![1].replace(/^ {10}/gm, ""), at = mkdtempSync(join(dir, "gh-")), out = join(at, "out");
  writeFileSync(join(at, "package.json"), JSON.stringify({ version })); writeFileSync(out, "");
  writeFileSync(join(at, "gh"), `#!/bin/sh\necho "$@" >> calls\nif [ "$1" = api ]; then [ "$LATEST" ] && echo "$LATEST" && exit 0; echo '{"message":"Not Found"}'; exit 1; fi\n`); chmodSync(join(at, "gh"), 0o755);
  const r = spawnSync("/bin/bash", ["-e", "-c", script], { cwd: at, env: { PATH: `${at}:/usr/bin:/bin`, GH_REPO: "o/r", GITHUB_OUTPUT: out, FROM: "", TO: "", DRAFT: "true", LATEST: "v0.6.0", ...env }, encoding: "utf8", timeout: 60000 });
  const calls = existsSync(join(at, "calls")) ? readFileSync(join(at, "calls"), "utf8") : "";
  return { status: r.status, said: r.stdout + r.stderr, out: readFileSync(out, "utf8"), calls, got: [...calls.matchAll(/^release download (\S+) --dir (\S+)/gm)].map((m) => `${m[2]} ${m[1]}`) };
}
test("the latest release is asked for directly, and without an update to try there is no draft", () => {
  const usual = published({}); assert.equal(usual.status, 0, usual.said); assert.match(usual.calls, /^api repos\/o\/r\/releases\/latest /m); assert.doesNotMatch(usual.calls, /release list/);
  assert.equal(usual.out, "from=0.6.0\nto=9.0.0\n"); assert.deepEqual(usual.got, ["old v0.6.0"]);
  for (const [why, env, version] of [["nothing found", { LATEST: "" }], ["an odd tag", { LATEST: "nightly" }], ["two lines", { LATEST: "v0.6.0\nv0.5.0" }], ["published already", {}, "0.6.0"]] as [string, Record<string, string>, string?][]) {
    const drafting = published(env, version); assert.equal(drafting.status, 1, why); assert.match(drafting.said, /::error::/, why);
    const looking = published({ ...env, DRAFT: "false" }, version); assert.equal(looking.status, 0, why); assert.equal(looking.out, "", why); assert.deepEqual(looking.got, [], why);
  }
});
test("two published versions can be tried, each given as a whole version, and one after 0.6.0 gets its data from 0.6.0", () => {
  const two = published({ FROM: "0.4.0", TO: "0.5.0" }); assert.equal(two.status, 0, two.said); assert.equal(two.out, "from=0.4.0\nto=0.5.0\n"); assert.deepEqual(two.got, ["new v0.5.0", "old v0.4.0"]);
  for (const env of [{ FROM: "0.4.0", TO: "" }, { FROM: "0.4.0\nx", TO: "0.5.0" }, { FROM: "0.4.0", TO: "v0.5.0" }]) { const r = published(env); assert.equal(r.status, 1, JSON.stringify(env)); assert.deepEqual(r.got, [], JSON.stringify(env)); }
  assert.deepEqual(published({ LATEST: "v0.10.0" }).got, ["old v0.10.0", "seed v0.6.0"]);
});
