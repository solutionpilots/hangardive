// The parts of test/release-update.ts that work without a GitHub runner. The update itself runs there, see .github/workflows/release.yml.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createTls, get } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Updates } from "../src/app/updates.ts";
import { answer, certificate, checked, offer, redact } from "./release-update.ts";

const dir = mkdtempSync(join(tmpdir(), "ru-")); after(() => rmSync(dir, { recursive: true, force: true }));
const sum = (s: string) => createHash("sha256").update(s).digest("hex");
const FEED = "https://github.test/o/r/releases/latest/download/update.json", URL_ = "https://github.test/o/r/releases/download/v0.5.0/HangarDive.zip";
/** A release as the workflow has it: the ZIP, update.json and their checksums. */
function release(zip = "the new app", to: Record<string, unknown> = {}, version = "0.5.0") {
  const at = mkdtempSync(join(dir, "rel-")), json = JSON.stringify({ currentRelease: version, releases: [{ version, updateTo: { version, minimumSystemVersion: "15.0", sha256: sum(zip), url: URL_, ...to } }] });
  writeFileSync(join(at, "HangarDive.zip"), zip); writeFileSync(join(at, "update.json"), json);
  writeFileSync(join(at, "SHA256SUMS"), `${sum("a dmg")}  HangarDive.dmg\n${sum(zip)}  HangarDive.zip\n${sum(json)}  update.json\n`);
  return at;
}
const listen = (server: ReturnType<typeof createServer> | ReturnType<typeof createTls>) => new Promise<number>((ok) => server.listen(0, "127.0.0.1", () => ok((server.address() as { port: number }).port)));

test("it changes the system it runs on, so it refuses to run outside GitHub", () => {
  const r = spawnSync(process.execPath, ["test/release-update.ts", "/nonexistent", "/nonexistent"], { env: { PATH: process.env.PATH }, encoding: "utf8", timeout: 60000 });
  assert.equal(r.status, 1); assert.match(r.stderr, /only on a GitHub runner/); assert.equal(r.stdout, "");
});
test("what was downloaded has the checksum of SHA256SUMS", () => {
  const at = release(); checked(at, ["HangarDive.zip", "update.json"]);
  assert.throws(() => checked(at, ["other.zip"]), /other\.zip is not in SHA256SUMS/);
  writeFileSync(join(at, "HangarDive.zip"), "the new apb"); assert.throws(() => checked(at, ["HangarDive.zip"]), /HangarDive\.zip does not have the checksum/);
});
test("a release that the published app would not take makes no draft", () => {
  assert.equal(offer(release(), FEED, "0.4.0").version, "0.5.0");
  assert.throws(() => offer(release(), FEED, "0.5.0"), /0\.5\.0 is not newer than 0\.5\.0/);
  assert.throws(() => offer(release("x", { sha256: sum("y") }), FEED, "0.4.0"), /another checksum than the ZIP/);
  assert.throws(() => offer(release("x", { url: "https://elsewhere.test/HangarDive.zip" }), FEED, "0.4.0"), /elsewhere\.test, not at github\.test/);
  assert.throws(() => offer(release("x", { url: URL_.replace("https", "http") }), FEED, "0.4.0"), /https/);
  assert.throws(() => offer(release("x", { version: "0.6.0" }), FEED, "0.4.0"), /does not say what it offers/);
});
test("the server answers the app as GitHub does, and the app takes the file from it", async () => {
  const at = release(), { routes } = offer(at, FEED, "0.4.0"), asked: string[] = [], server = createServer(answer(routes, asked)), port = await listen(server);
  const here = (url: string) => url.replace("https://github.test", `http://127.0.0.1:${port}`), updater = Object.assign(new EventEmitter(), { feed: "", setFeedURL(o: { url: string }) { this.feed = o.url; }, checkForUpdates() {}, quitAndInstall() {} });
  try {
    const u = new Updates({ version: "0.4.0", system: "15.2", feed: FEED, updater, dir: join(at, "update"), get: async (url) => (await fetch(here(url))).json(), load: (url, signal) => fetch(here(url), { signal }), wanted: () => true, tell: () => {}, far: () => {}, movable: () => false });
    await u.look(); assert.equal(u.state.phase, "found", u.state.text); await u.load("0.5.0"); assert.equal(u.state.phase, "checking", u.state.text);
    const own = JSON.parse(readFileSync(fileURLToPath(updater.feed), "utf8")); assert.equal(readFileSync(fileURLToPath(own.releases[0].updateTo.url), "utf8"), "the new app");
    assert.deepEqual(asked, ["/o/r/releases/latest/download/update.json", "/o/r/releases/download/v0.5.0/update.json", "/o/r/releases/download/v0.5.0/update.json", "/o/r/releases/download/v0.5.0/HangarDive.zip"]);
    const first = await fetch(here(FEED), { redirect: "manual" }); assert.equal(first.status, 302); assert.equal((await fetch(here("https://github.test/o/r/releases"))).status, 404);
  } finally { server.closeAllConnections(); server.close(); }
});
test("its certificate is for this one name", async () => {
  const c = certificate(mkdtempSync(join(dir, "ca-")), "github.test"), server = createTls({ key: c.key, cert: c.cert }, (_, r) => r.end("ok")), port = await listen(server);
  const ask = (name: string) => new Promise((ok) => { get({ host: "127.0.0.1", port, servername: name, ca: readFileSync(c.ca), agent: false, headers: { host: name } }, (r) => { r.resume(); ok(r.statusCode); }).on("error", (e: NodeJS.ErrnoException) => ok(e.code)); });
  try { assert.equal(await ask("github.test"), 200); assert.equal(await ask("other.test"), "ERR_TLS_CERT_ALTNAME_INVALID"); } finally { server.closeAllConnections(); server.close(); }
});
test("a log is printed without keys and without the home folder", () => {
  assert.equal(redact("k-123 at /Users/somebody/Library and authorization: Bearer abc.def", "k-123", "/Users/somebody"), "<key> at ~/Library and authorization: Bearer <key>");
});
test("the release asks the update before there is a draft, and gives it no secret", () => {
  const yml = readFileSync(".github/workflows/release.yml", "utf8"), job = (name: string) => new RegExp(`\\n  ${name}:\\n((?:    .*\\n|\\n)+)`).exec(yml)?.[1] ?? "";
  const update = job("update"); assert.match(update, /needs: sign\n/); assert.match(update, /node test\/release-update\.ts /);
  assert.doesNotMatch(update, /secrets\.|environment:|: write/); assert.match(update, /permissions:\n      contents: read\n/);
  assert.match(job("draft"), /needs: update\n/); for (const name of ["build", "draft"]) assert.match(job(name), /!inputs\.from && !inputs\.to/, name);      // only trying out
  for (const [, action] of yml.matchAll(/uses: (\S+)/g)) assert.match(action, /@[0-9a-f]{40}$/);
});
