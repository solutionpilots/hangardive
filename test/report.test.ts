import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { chromium } from "playwright-core";
import { clean, makeReport, telling, type About } from "../src/core/report.ts";

const about = (x: Partial<About> = {}): About => ({ app: "1.2.3", system: "26.1", model: "Mac16,9", space: "300 GB", vm: "missing", desktop: "missing", problem: "", log: "", logName: "", ...x });
test("a report names no person, no Mac, no network and no key, and keeps what helps", () => {
  const t = clean("\x1b[36mopen /Users/jane.doe/Library/x failed on Janes-Mac.local for jane@a.example\nvia 10.1.2.3 and 192.168.64.6, jane said\nkey sk-abcdefghijklmnop1234 Authorization: Bearer abcdefghijkl password=hunter2hunter\n+---[RSA 3072]----+\n|   .o+   |\nSHA256:abc root@x\nchromium 1.4.309.0 jane.doe's janet", ["jane.doe", "Janes-Mac.local", "Janes-Mac", "jane"]);
  assert.doesNotMatch(t, /jane\b|doe|Janes|a\.example|10\.1\.2\.3|abcdefgh|hunter2|RSA|SHA256|\x1b/i);
  for (const kept of ["192.168.64.6", "1.4.309.0", "janet"]) assert.ok(t.includes(kept), `${kept} in ${t}`);
});
test("no folder, file or machine name of the person and no network detail, and a megabyte is cleaned at once", () => {
  const r = makeReport(about({ problem: "ENOSPC: no space left on device, copyfile '/Volumes/Client A/It's private.iso' -> '/Users/x/y'", log: "ok 12:30:45 done\nsearch corp.example\nci-info: | eth0 | True |\nlink 5a:94:ef:01:02:03 up\nroute fe80::1c2d:3eff:fe4f:1 dev and 2001:db8:1:2:3:4:5:6\nstd::vector", logName: "x.log" }));
  assert.match(r.short, /Message: ENOSPC: no space left on device, copyfile '\/Volumes\/…\n/); assert.doesNotMatch(r.whole, /Client|private|corp|eth0|5a:94|fe80|2001:db8/); assert.ok(r.whole.includes("ok 12:30:45 done") && r.whole.includes("std::vector"));
  assert.match(makeReport(about({ problem: "“Payroll 7” did not start" }), [], ["Payroll 7"]).short, /“…” did not start/); assert.match(makeReport(about({ problem: "“a” and “b" })).short, /“…” and “b/); assert.doesNotMatch(makeReport(about({ problem: "There is not enough free space to create “Client ”Client\u2028Client /Users/x”." })).short, /Client/);
  for (const c of ["a", "a.", "a-", "a:", "1.", " ", "|", "token ", "sk-", "::", "search!", "domain-", "“"]) { const at = Date.now(); clean(c.repeat(1_000_000 / c.length), ["jane"]); assert.ok(Date.now() - at < 1500, `${JSON.stringify(c)} ${Date.now() - at} ms`); }
  assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(["", "x"].map((p) => makeReport(about({ problem: p + "😀".repeat(400), log: `${p}error ${"😀".repeat(400)}`, logName: "x" })).short + makeReport(about({ problem: p + "😀".repeat(400) })).title).join()));
});
test("of a log the report shows the first error with what stood before it, else the end", () => {
  const log = [...Array(200)].map((_, i) => `line ${i}`); assert.match(telling(log.join("\n")), /^line 175\n[^]*line 199$/);
  log[100] = "Unpacking libgpg-error0"; log[120] = "mandb: Input/output error"; assert.match(telling(log.join("\n")), /^line 116\n[^]*Input\/output error\n/);
  assert.ok(telling(`error ${"x".repeat(5000)}`).length <= 200);
});
test("the address for GitHub is never too long, fills the fields the form has, and the file has the whole log", () => {
  const log = [...Array(3000)].map((_, i) => `error “${i}” ä&=# ${"ü".repeat(150)}`).join("\n"), r = makeReport(about({ problem: "The setup failed: Ümläut & more?", log, logName: "setup-failed.log" })), u = new URL(r.url);
  assert.ok(r.url.length <= 5000, `${r.url.length}`); assert.equal(u.origin + u.pathname, "https://github.com/solutionpilots/hangardive/issues/new"); assert.equal(u.searchParams.get("report"), r.short); assert.equal(u.searchParams.get("title"), "The setup failed: Ümläut & more?");
  assert.match(r.short, /From setup-failed\.log:\nerror “0”/); assert.ok(r.whole.includes("error “2999”"));
  const form = readFileSync(".github/ISSUE_TEMPLATE/bug.yml", "utf8"); assert.equal(u.searchParams.get("template"), "bug.yml");
  for (const k of u.searchParams.keys()) if (!["template", "title"].includes(k)) assert.match(form, new RegExp(`^    id: ${k}$`, "m"));
  // A message without end cannot make it too long either.
  assert.ok(makeReport(about({ problem: "ü".repeat(50000) })).url.length <= 5000);
  const plain = makeReport(about()); assert.doesNotMatch(plain.short, /Message|From/); assert.equal(new URL(plain.url).searchParams.has("title"), false);
});
test("the window shows the report before anything goes out, as text and not as a page", async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROMIUM! });
  try {
    const p = await b.newPage({ viewport: { width: 620, height: 532 } });
    await p.addInitScript(() => { const g = globalThis as any; g.did = []; g.report = { get: async () => ({ short: "HangarDive 1.2.3\n<img src=x onerror=did.push('bad')>", more: true }), open: async () => { g.did.push("open"); }, save: async () => { g.did.push("save"); return g.did.length > 2; } }; });
    await p.goto(pathToFileURL(resolve("src/app/report.html")).href); await p.waitForSelector("#open:enabled");
    assert.match((await p.textContent("#text"))!, /<img src=x/); assert.equal(await p.locator("img").count(), 0); assert.equal(await p.isVisible("#more"), true); assert.deepEqual(await p.evaluate(() => (globalThis as any).did), []);
    await p.click("#open"); await p.waitForFunction(() => /public once you submit/.test(document.getElementById("result")!.textContent!));
    await p.click("#save"); await p.waitForFunction(() => !document.getElementById("result")!.textContent);        // called off
    await p.click("#save"); await p.waitForFunction(() => document.getElementById("result")!.textContent === "Saved."); assert.deepEqual(await p.evaluate(() => (globalThis as any).did), ["open", "save", "save"]);
  } finally { await b.close(); }
});
