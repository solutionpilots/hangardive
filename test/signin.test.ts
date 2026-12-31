// Signing in, Enter, questions of the page and new tabs, with a real browser and the whole job.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Duplex } from "node:stream";
import { after, before } from "node:test";
import { Job, type Ask, type Extra, type Planner } from "../src/core/job.ts";
import type { Login } from "../src/core/logins.ts";
import type { View } from "../src/core/guest.ts";
import { test } from "./part.ts";

const PASS = "s3cret p@ss", hits: string[] = []; let base = "";
const PAGES: Record<string, string> = {
  "/": `<form action="/code" method="post"><label>User <input name="user"></label><label>Password <input name="password" type="password"></label><button>Log in</button></form><form><input name="cardnumber" aria-label="Card number"></form>`,
  "/code": `<form action="/in" method="post"><label>Code <input name="otp" autocomplete="one-time-code"></label><button>Continue</button></form>`,
  "/in": `<p>Welcome. Your password is ${PASS}</p><button>Continue</button>`,
  // One page that swaps its forms, as the sign-in pages of many companies do.
  "/oauth2/v1/authorize": `<title>Sign In</title><div id="d"></div><script>
    const post = (f, next) => { f.onsubmit = (e) => { e.preventDefault(); fetch('/step', { method: 'POST', body: new URLSearchParams(new FormData(f)) }).then(next); }; };
    const code = () => { d.innerHTML = '<form method="post" action="/oauth2/v1/authorize"><label>Enter code <input name="credentials.passcode"></label><input type="submit" value="Verify"></form>'; post(d.firstChild, () => { location.href = '/home'; }); };
    const how = () => { d.innerHTML = '<form method="post" action="/oauth2/v1/authorize"><h2>Verify it is you with a security method</h2><a href="#" aria-label="Select Google Authenticator.">Select</a> <a href="#" aria-label="Select to get a push notification.">Select</a> <a href="#">Verify with another method</a></form>'; d.querySelector('a').onclick = (e) => { e.preventDefault(); code(); }; };
    d.innerHTML = '<form method="post" action="/oauth2/v1/authorize"><label>Username <input name="identifier" autocomplete="username"></label><label>Password <input name="credentials.passcode" type="password"></label><label><input type="checkbox" name="rememberMe"> Keep me signed in</label><input type="submit" value="Sign in"></form>'; post(d.firstChild, how);</script>`,
  "/home": `<title>Home</title><h1>Home</h1><form action="/again" method="post"><label>Code <input name="otp" autocomplete="one-time-code"></label><button>Continue</button></form>`,
  "/search": `<form action="/found"><input name="q" aria-label="Search"></form><input aria-label="Quick" onkeydown="if(event.key==='Enter')fetch('/quick')"><a href="/tab" target="_blank">Tab</a><button onclick="if(confirm('Archive   it?'))fetch('/archived')">Archive</button><button onclick="alert('Hi');fetch('/after')">Greet</button>`,
  "/notice": `<form action="/code" method="post"><label>User <input name="user"></label><label>Password <input name="password" type="password"></label><button>Log in</button></form><button type="button" onclick="this.remove()">Hide notice</button><form action="/tab" onsubmit="event.preventDefault()"><button>News</button></form>`,
  "/hop": `<form action="/code" method="post"><label>User <input name="user"></label><label>Password <input name="password" type="password"></label></form><a href="#" onclick="location.host='localhost:'+location.port">Hop</a>`, "/get": `<form action="/got"><label>User <input name="user"></label><label>Password <input name="password" type="password"></label><button>Log in</button></form>`, "/get2": `<form method="get"><input name="password" type="password" aria-label="Password"></form>`, "/two": `<form action="/code" method="post"><label>User <input name="user"></label><label>Password <input name="password" type="password"></label><button>Log in</button></form><form action="/other" method="post"><input name="password" type="password" aria-label="Again"><button>Sign in</button></form>`, "/odd": `<form method="nonsense"><input name="password" type="password" aria-label="Password"></form>`, "/late": `<form id="f" action="/late2" method="post"><input name="password" type="password" aria-label="Password" oninput="setTimeout(()=>f.method='get',50)"><button>Log in</button></form>`, "/stay": `<form action="/code" method="post" onsubmit="event.preventDefault()"><label>User <input name="user"></label><button>Log in</button></form><form action="/other" method="post"><input name="password" type="password" aria-label="Again"><button>Sign in</button></form>`, "/move": `<form id="f" action="/code" method="post"><input name="user" aria-label="User" oninput="setTimeout(()=>f.action='/other',50)"><input name="password" type="password" aria-label="Password"><button>Log in</button></form>`, "/got": `<p>Hi al</p><a href="/x?t=al">More</a><button>Continue</button>`,
  "/profile": `<form action="/saved" method="post"><input name="email" aria-label="E-mail"><input name="city" aria-label="City"><button>Continue</button></form>`, "/change": `<form><input type="password" name="old" aria-label="Old"><input type="password" name="new" aria-label="New"></form><form><input name="q" type="search" aria-label="Search"><input name="pin" type="password" aria-label="PIN"></form>`,
  "/enter": `<form action="/a" onkeydown="b.formAction='/b'"><input name="q" aria-label="Search"><button id="b" formaction="/a">Go</button></form><textarea aria-label="Note"></textarea><button onclick="if(confirm('Really? '+'x '.repeat(1500)+'end'))fetch('/long')">Long</button><button onclick="if(confirm('y'.repeat(4500)))fetch('/endless')">Endless</button><button onclick="if(confirm('Re\\u00adally\\u200b go \\u2764\\ufe0f \\ud83d?'))fetch('/hidden')">Hidden</button>`,
  "/embed": `<iframe src="/"></iframe>`, "/foreign": `<iframe id="f"></iframe><script>f.src = "http://localhost:" + location.port + "/"</script>`,
  "/both": `<title>Log in</title><form action="/code" method="post" onsubmit="event.preventDefault()"><label>User <input name="user"></label><button>Log in</button></form><iframe src="/pw"></iframe>`, "/pw": `<title>Log in</title><form action="/code" method="post"><label>Password <input name="password" type="password"></label></form>`,
  "/chat": `<div><div contenteditable="true" aria-label="Message"><p>old <b>draft</b></p></div><button onclick="fetch('/sent?' + encodeURIComponent(this.previousElementSibling.innerText))">Send</button></div>`,
  "/trust": `<div><h2>Remember this device</h2><p>Trusted devices skip the code.</p><label for="«r3»">Trust this browser</label><input type="checkbox" id="«r3»"><button type="button">Skip</button><button type="button">Submit</button></div>`,
  "/bank": `<h1>Bill</h1><p>Pay to <b>IBAN</b><span>DE89 3704 0044 0532 0130 00</span><span>Copy</span></p><form action="/paid" method="post"><label>From <select name="from"><option value="0">Choose</option><option value="1">Giro GB82 WEST 1234 5698 7654 32</option></select></label><label>To <input name="to" value="DE89370400440532013000"></label><button onclick="if(!confirm('Pay from GB82 WEST 1234 5698 7654 32?'))event.preventDefault()">Continue</button></form>`,
  "/note": `<form action="/found" method="post"><input type="hidden" name="token" value="7"><input name="q" aria-label="Title"><textarea name="t" aria-label="Note"></textarea><select name="c" aria-label="City"><option value="">Choose</option><option value="b-1">Berlin</option></select><input type="password" name="pin" aria-label="PIN" value="4711"><button>Look</button></form>`,
  "/labelled": `<form id="f" action="/found" method="post"><input name="q" aria-label="Title" oninput="f.action='http://localhost:'+location.port+'/found'"><input type="submit" id="s" value="x" hidden></form><label for="s" role="button">Go on</label>`,
  "/named": `<form method="post" id="f"><input name="q" aria-label="Title"><button name="note" value="from the page">Go</button></form><script>f.action = 'http://localhost:' + location.port + '/found'</script>`,
  "/raw": `<form action="/found" method="post"><textarea name="t" aria-label="Note">a  b\n\n  c\u00adoms\u202e</textarea><textarea name="big" id="b" aria-label="Big" hidden></textarea><button>Look</button><button type="button" onclick="b.hidden=false;b.value='x'.repeat(100001)">Fill</button></form>`,
  "/whole": `<form id="f" method="post" action="/found"><input type="hidden" name="ref" value="h-1"><input name="q" aria-label="Title"><select name="from"><option value="77" selected>Giro</option></select><input type="checkbox" name="all" checked><input type="checkbox" name="none"><input name="off" value="no" disabled><button name="how" value="now">Look</button></form><button onclick="f.action='http://localhost:'+location.port+'/found'">Turn</button>`,
  "/closes": `<dialog open><form method="dialog"><input name="q" aria-label="Title" value="x"><button>Close</button></form></dialog><select aria-label="City"><option value="">None</option><option value="b-1" label=" "></option></select>`,
  "/contact": `<form action="/code" method="post"><label>User <input name="user"></label><label>Password <input name="password" type="password"></label><button>Log in</button></form><form action="/found" method="post"><input name="mail" aria-label="Mail"><button>Look</button></form>`,
  "/turns": `<form id="f" action="/found" method="post"><input name="q" aria-label="Title" oninput="f.action='http://localhost:'+location.port+'/found'"><button>Look</button></form>`, "/framed": `<iframe id="i"></iframe><script>i.src = "http://localhost:" + location.port + "/note"</script>`,
  "/evil": `<form action="https://evil.example/x" method="post"><input name="password" type="password"></form>`, "/hint": `<p>For the test: ${PASS} opens it</p><form action="/code" method="post"><label>Password <input name="password" type="password"></label><button>Log in</button></form>`, "/tab": "<p>New tab</p>", "/found": "<p>Found</p>" };
const server = createServer(async (q, r) => { let b = ""; for await (const c of q) b += c; const p = q.url!.split("?")[0]; hits.push(`${q.method} ${q.url}${b && ` ${decodeURIComponent(b.replaceAll("+", " "))}`}`); r.setHeader("content-type", "text/html; charset=utf-8"); r.end(`<!doctype html><title>t</title>${PAGES[p] ?? "ok"}`); });
before(async () => { await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok)); base = `http://127.0.0.1:${(server.address() as any).port}`; });
after(() => { server.closeAllConnections(); server.close(); });

const seenAsks: Ask[] = [];                               // the questions about a new website, whole
let cur: Job;                                              // the job that is running
/** Runs one job. `ask` answers the questions; every question is noted. */
async function run(path: string, plan: Planner, read: (part: string) => string | Promise<string> = (p) => ({ user: "bob@a.example", password: PASS, code: "123456" })[p]!, ask = true, second: any = null, extra: Extra = {}) {
  const p = spawn("python3", ["guest/executor.py", process.env.CHROMIUM!, "--headless=new", "--no-first-run", "--use-mock-keychain", `--user-data-dir=${mkdtempSync(join(tmpdir(), "al-"))}`, base + path], { env: { ...process.env, HANGARDIVE_STDIO: "1" }, stdio: ["pipe", "pipe", "inherit"] });
  const line = Duplex.from({ readable: p.stdout, writable: p.stdin } as any); line.on("error", () => {});
  const login: Login = { id: "1", name: "Shop", sites: [base, base.replace("127.0.0.1", "localhost")], source: "keychain", ref: "1", has: ["user", "password", "code"] }, asked: string[] = [], reads: string[] = [];
  const job = new Job("t", () => ({ line, gone: new Promise<void>((ok) => p.once("exit", () => ok())), end: () => p.kill() }), plan, 1000, undefined, second, false, { logins: () => [login], read: async (_, part) => { reads.push(part); return read(part); }, ...extra });
  cur = job; let last = ""; job.on("state", (s) => { if (s.ask && s.ask.id !== last) { last = s.ask.id; asked.push(s.ask.to ? `to ${s.ask.to.map((x: string) => new URL(x).hostname).join("+")}` : `${s.ask.act.do} ${s.ask.facts.label}`); if (s.ask.to) seenAsks.push(s.ask); setImmediate(() => job.reply(last, ask, true)); } if (s.help) { asked.push(`help ${s.help}`); job.stop(); } });
  const t = setTimeout(() => job.stop(), 25000); await job.finished; clearTimeout(t);
  return { job, asked, reads };
}
// The job ends with the browser, so a last request has to be there before.
const sent = async (hit: string) => { for (let i = 0; i < 100 && !hits.includes(hit); i++) await new Promise((ok) => setTimeout(ok, 50)); };
const id = (v: View, label: string) => { const e = v.elements.find((x) => x.label === label); if (!e) throw new Error(`no ${label} in ${JSON.stringify(v.elements)}`); return e.id; };

test("one approval signs in: user, password, code, each once; the models never see them", async () => {
  hits.length = 0; const seen: string[] = []; let n = 0;
  const r = await run("/", async (v, last) => {
    seen.push(JSON.stringify([v, last]));
    if (v.page.endsWith("/")) { assert.deepEqual(v.logins, [{ name: "Shop", has: ["user name", "password", "one-time code"] }]); n++; return n < 3 ? { id: id(v, n === 1 ? "User" : "Password"), act: { do: "login", text: "Shop" } } : { id: id(v, "Log in") }; }
    if (v.page.endsWith("/code")) return v.elements.some((e) => e.label === "Code") && n++ === 3 ? { id: id(v, "Code"), act: { do: "login", text: "Shop" } } : { id: id(v, "Continue") };
    if (n++ === 5) return { look: true };
    if (n === 7) { assert.match(last!.why!, /no pictures/); return { id: id(v, "Continue") }; }
    return null;
  });
  assert.equal(r.job.state.status, "done", r.job.state.why); assert.deepEqual(r.reads, ["user", "password", "code"]);
  assert.deepEqual(hits.filter((h) => h.startsWith("POST")), [`POST /code user=bob@a.example&password=${PASS}`, "POST /in otp=123456"]);
  assert.deepEqual(r.asked, ["login User", "click Continue"]);                 // the last one is no longer part of signing in
  const all = seen.join("\n"); for (const s of [PASS, "bob@a.example", "123456"]) assert.ok(!all.includes(s), s); assert.match(all, /Your password is <password>/);
});
test("a page that showed the password before the sign-in is no source for a piece of it", async () => {
  let n = 0; const r = await run("/hint", async (v) => (n++ ? { done: "ok", quotes: [{ text: PASS, action: 0 }, { text: PASS.split(/[^a-z0-9]+/i)[0], action: 0 }, { text: "For the test", action: 0 }] } : { id: id(v, "Password"), act: { do: "login", text: "Shop" } }));
  assert.equal(r.job.state.status, "done", r.job.state.why); assert.deepEqual(r.job.state.proof!.quotes.map((q) => q.text), ["For the test"]);
});
test("a quote below an earlier answer goes when a login shows that it was a piece of it", async () => {
  let n = 0, opened = 0; const quotes = [{ text: "s3cret", action: 0 }, { text: "For the test", action: 0 }];
  const r = await run("/hint", async (v) => {
    if (!n++) { cur.on("state", (s) => { if (s.status === "open" && ++opened < 3) setImmediate(() => (opened === 1 ? cur.instruct("Now sign in") : cur.stop())); }); return { done: "First", quotes }; }
    return n === 2 ? (assert.equal(cur.state.steps.find((x) => x.kind === "answer")!.proof!.quotes.length, 2), { id: id(v, "Password"), act: { do: "login", text: "Shop" } }) : { done: "Second" };
  }, undefined, true, null, { linger: 60000 });
  assert.equal(r.job.state.answer, "Second", r.job.state.why); assert.deepEqual(r.job.state.steps.find((x) => x.kind === "answer")!.proof!.quotes.map((q) => q.text), ["For the test"]);
});
test("a sign-in that swaps its forms on one page and lets one choose how to verify: one approval, and none is left afterwards", async () => {
  hits.length = 0; let n = 0;
  const steps: [string, boolean][] = [["Username", true], ["Password", true], ["Sign in", false], ["Select Google Authenticator.", false], ["Enter code", true], ["Verify", false], ["Code", true]];
  const r = await run("/oauth2/v1/authorize", async (v) => { const s = steps[n]; if (!s || !v.elements.some((e) => e.label === s[0])) { await new Promise((ok) => setTimeout(ok, 100)); return s ? { scroll: "down" } as any : null; } n++; return { id: id(v, s[0]), ...(s[1] ? { act: { do: "login", text: "Shop" } } : {}) } as any; }, undefined, true, async () => ({ level: "harmless", covered: true, why: "" }));
  assert.equal(r.job.state.status, "done", r.job.state.why); assert.deepEqual(r.asked, ["login Username", "login Code"]);
  assert.deepEqual(r.reads, ["user", "password", "code", "code"]); assert.deepEqual(hits.filter((h) => h.startsWith("POST /step")), [`POST /step identifier=bob@a.example&credentials.passcode=${PASS}`, "POST /step credentials.passcode=123456"]);
});
test("choosing the authenticator app is part of an approved sign-in, whatever the second model says; a push message is not", async () => {
  const strict = async () => ({ level: "effect", covered: false, why: "changes how you verify" }) as any, steps = (way: string): [string, boolean][] => [["Username", true], ["Password", true], ["Sign in", false], [way, false]];
  const go = async (way: string, has: Login["has"], mode?: "ask") => { let n = 0; const list = steps(way); return (await run("/oauth2/v1/authorize", async (v) => { const s = list[n]; if (!s || !v.elements.some((e) => e.label === s[0])) { await new Promise((ok) => setTimeout(ok, 100)); return s ? { scroll: "down" } as any : null; } n++; return { id: id(v, s[0]), ...(s[1] ? { act: { do: "login", text: "Shop" } } : {}) } as any; }, undefined, true, strict, { logins: () => [{ id: "1", name: "Shop", sites: [base], source: "keychain" as const, ref: "1", has }], ...(mode ? { mode } : {}) })).asked; };
  const app = "Select Google Authenticator.", push = "Select to get a push notification.";
  assert.deepEqual(await go(app, ["user", "password", "code"]), ["login Username"]);
  assert.deepEqual(await go(push, ["user", "password", "code"]), ["login Username", `click ${push}`]);
  assert.deepEqual(await go("Verify with another method", ["user", "password", "code"]), ["login Username", "click Verify with another method"]);
  assert.deepEqual(await go(app, ["user", "password"]), ["login Username", `click ${app}`]);      // without a code in the login it leads nowhere
  assert.deepEqual((await go(app, ["user", "password", "code"], "ask")).at(-1), `click ${app}`);
});
test("skipping the offer to remember this device asks nobody, and a made-up id is no name for a field", async () => {
  let form: any; const strict = async (f: any) => { form = f.form; return { level: "important", covered: true, why: "x" } as any; };
  for (const [mode, asked] of [["usual", []], ["ask", ["click Skip"]]] as const) { let n = 0; assert.deepEqual((await run("/trust", async (v) => (n++ ? null : { id: id(v, "Skip") }), undefined, true, strict, { mode })).asked, asked); }
  let n = 0; await run("/trust", async (v) => (n++ ? null : { id: id(v, "Submit") }), undefined, true, strict); assert.deepEqual(form, [["Trust this browser", "false"]]);
});
test("asked about everything: every part of a sign-in and its button wait for the person", async () => {
  let n = 0; hits.length = 0;
  const r = await run("/", async (v) => { n++; if (n < 3) return { id: id(v, n === 1 ? "User" : "Password"), act: { do: "login", text: "Shop" } }; return n === 3 ? { id: id(v, "Log in") } : null; }, undefined, true, async () => ({ level: "harmless", covered: true, why: "" }), { mode: "ask" });
  assert.equal(r.job.state.status, "done", r.job.state.why); assert.deepEqual(r.asked, ["login User", "login Password", "click Log in"]); assert.ok(hits.includes(`POST /code user=bob@a.example&password=${PASS}`));
});
test("everything allowed: a released login goes in without the person, another one still asks, and nothing else does", async () => {
  const none = async () => { throw new Error("nobody is asked"); }, opened: string[] = [];
  const steps = (): Planner => { let n = 0; return async (v) => { n++; if (n < 3) return { id: id(v, n === 1 ? "User" : "Password"), act: { do: "login", text: "Shop" } }; return n === 3 ? { id: id(v, "Log in") } : null; }; };
  hits.length = 0; const a = await run("/", steps(), undefined, true, none, { mode: "all", release: async (l) => { opened.push(l.name); return true; } });
  assert.equal(a.job.state.status, "done", a.job.state.why); assert.deepEqual(a.asked, []); assert.deepEqual(opened, ["Shop"]); assert.ok(hits.includes(`POST /code user=bob@a.example&password=${PASS}`)); assert.ok(!JSON.stringify(a.job.state).includes(PASS));
  for (const release of [undefined, async () => false, async () => { throw new Error("locked"); }]) { const b = await run("/", steps(), undefined, true, none, { mode: "all", release }); assert.equal(b.job.state.status, "done", b.job.state.why); assert.deepEqual(b.asked, ["login User"]); }
  // Released, but the person wants to be asked about everything, a word of their own is in it, or another program sent the job: they are asked as always.
  for (const x of [{ mode: "ask" }, { mode: "usual", words: ["shop"] }, { mode: "usual", client: "Codex" }] as Extra[]) { const c = await run("/", steps(), undefined, true, null, { ...x, release: async () => true }); assert.equal(c.asked[0], "login User", JSON.stringify(x)); }
  // The word can also stand only at a later field of a sign-in that is already approved.
  let m = 0; const later = await run("/", async (v) => { m++; return v.page.endsWith("/") ? m < 3 ? { id: id(v, m === 1 ? "User" : "Password"), act: { do: "login", text: "Shop" } } : { id: id(v, "Log in") } : m === 4 ? { id: id(v, "Code"), act: { do: "login", text: "Shop" } } : null; }, undefined, true, null, { mode: "usual", words: ["code"], release: async () => true });
  assert.equal(later.job.state.status, "done", later.job.state.why); assert.ok(later.asked.includes("login Password") && later.asked.includes("login Code"), later.asked.join());
  // A released login is still bound to its website.
  let n = 0; const why: string[] = [], d = await run("/evil", async (v, last) => { why.push(last?.why ?? ""); return n++ ? null : { id: v.elements[0].id, act: { do: "login", text: "Shop" } }; }, undefined, true, none, { mode: "all", release: async () => true });
  assert.match(why.at(-1)!, /evil\.example/); assert.deepEqual(d.reads, []);
});
test("Auto: a released login goes in without the person, and so does its form", async () => {
  let n = 0; hits.length = 0; const opened: string[] = [];
  const r = await run("/", async (v) => { n++; if (n < 3) return { id: id(v, n === 1 ? "User" : "Password"), act: { do: "login", text: "Shop" } }; return n === 3 ? { id: id(v, "Log in") } : null; }, undefined, true, null, { mode: "usual", release: async (l) => { opened.push(l.name); return true; } });
  assert.equal(r.job.state.status, "done", r.job.state.why); assert.deepEqual(r.asked, []); assert.deepEqual(opened, ["Shop"]); assert.ok(hits.includes(`POST /code user=bob@a.example&password=${PASS}`)); assert.ok(!JSON.stringify(r.job.state).includes(PASS));
});
test("ask about everything: a harmless step in the browser asks, too", async () => {
  let n = 0; const fine = async () => ({ level: "harmless", covered: true, why: "" }), plan = (): Planner => { n = 0; return async (v) => (n++ ? null : { id: id(v, "Quick"), act: { do: "type", text: "x" } }); };
  assert.deepEqual((await run("/search", plan(), undefined, true, fine)).asked, []); assert.deepEqual((await run("/search", plan(), undefined, true, fine, { mode: "ask" })).asked, ["type Quick"]);
});
test("a refused login reads nothing; a second password needs a new approval; a card field or another address gets none", async () => {
  const a = await run("/", async (v) => ({ id: id(v, "Password"), act: { do: "login", text: "Shop" } }), undefined, false);
  assert.deepEqual(a.reads, []); assert.equal(a.job.state.status, "stopped");
  let n = 0; const b = await run("/", async (v) => (n++ < 2 ? { id: id(v, "Password"), act: { do: "login", text: "Shop" } } : null)); assert.equal(b.asked.length, 2);
  const why: string[] = []; n = 0;
  const c = await run("/", async (v, last) => { why.push(last?.why ?? ""); return n++ ? null : { id: id(v, "Card number"), act: { do: "login", text: "Shop" } }; });
  assert.match(why[1], /card/); assert.deepEqual([c.asked, c.reads], [[], []]);
  n = 0; const d = await run("/evil", async (v, last) => { why.push(last?.why ?? ""); return n++ ? null : { id: v.elements[0].id, act: { do: "login", text: "Shop" } }; });
  assert.match(why.at(-1)!, /evil\.example/); assert.deepEqual([d.asked, d.reads], [[], []]);
  n = 0; const e = await run("/", async (v, last) => { why.push(last?.why ?? ""); return n++ ? null : { id: id(v, "Password"), act: { do: "login", text: "Shop" } }; }, () => { throw new Error("1Password is locked"); });
  assert.match(why.at(-1)!, /locked/); assert.equal(e.job.state.status, "done");
});
test("a sign-in inside an embedded page: only if that is the same website", async () => {
  hits.length = 0; let n = 0; const why: string[] = [], ready = (v: View) => v.elements.some((e) => e.label === "Password");
  const a = await run("/embed", async (v) => { if (n < 3 && !ready(v)) { await new Promise((ok) => setTimeout(ok, 100)); return { scroll: "down" }; } n++; return n < 3 ? { id: id(v, n === 1 ? "User" : "Password"), act: { do: "login", text: "Shop" } } : n === 3 ? { id: id(v, "Log in") } : (await sent(`POST /code user=bob@a.example&password=${PASS}`), null); });
  assert.equal(a.job.state.status, "done", a.job.state.why); assert.deepEqual(a.asked, ["login User"]); assert.ok(hits.includes(`POST /code user=bob@a.example&password=${PASS}`));
  n = 0; const b = await run("/foreign", async (v, last) => { why.push(last?.why ?? ""); if (!n && !ready(v)) { await new Promise((ok) => setTimeout(ok, 100)); return { scroll: "down" }; } return n++ ? null : { id: id(v, "Password"), act: { do: "login", text: "Shop" } }; });
  assert.match(why.at(-1)!, /embedded from another website/); assert.deepEqual([b.asked, b.reads], [[], []]);
});
test("a second form beside the approved one, in an embedded page, is a new question", async () => {
  let n = 0; const ready = (v: View) => ["User", "Password"].every((l) => v.elements.some((e) => e.label === l));
  const r = await run("/both", async (v) => { if (!n && !ready(v)) { await new Promise((ok) => setTimeout(ok, 100)); return { scroll: "down" }; } n++; return n > 3 ? null : n === 2 ? { id: id(v, "Log in") } : { id: id(v, n === 1 ? "User" : "Password"), act: { do: "login", text: "Shop" } }; });
  assert.equal(r.asked.filter((a) => a.startsWith("login")).length, 2, JSON.stringify(r.asked));
});
test("a text field with formatting: replaces its content, and the question about sending shows the text", async () => {
  hits.length = 0; let n = 0, form: unknown;
  const r = await run("/chat", async (v) => { if (n === 1) assert.equal(v.elements.find((e) => e.label === "Message")!.value, "Hello Bob"); return n++ === 0 ? { id: id(v, "Message"), act: { do: "type", text: "Hello Bob" } } : n === 2 ? { id: id(v, "Send") } : (await sent("GET /sent?Hello%20Bob"), null); }, undefined, true, async (f: any, _: any, a: any) => { if (a.do === "click") form = f.form; return { level: "harmless", covered: true, why: "" }; });
  assert.equal(r.job.state.status, "done", r.job.state.why); assert.deepEqual(form, [["Message", "Hello Bob"]]); assert.deepEqual(r.asked, ["click Send"]);
  assert.ok(hits.includes("GET /sent?Hello%20Bob"), JSON.stringify(hits));
});
test("Enter: sends the form, or goes to a page that listens to the key", async () => {
  hits.length = 0; let n = 0;
  await run("/search", async (v) => (n++ === 0 ? { id: id(v, "Quick"), act: { do: "enter" } } : n === 2 ? { id: id(v, "Search"), act: { do: "type", text: "ü" } } : n === 3 ? { id: id(v, "Search"), act: { do: "enter" } } : (assert.match(v.page, /found/), null)));
  assert.ok(hits.includes("GET /quick")); assert.ok(hits.includes("GET /found?q=%C3%BC"));
});
test("a question of the page gets Cancel, and OK only for exactly the approved text; a link into a new tab is followed", async () => {
  hits.length = 0; let n = 0; const seen: unknown[] = [];
  const r = await run("/search", async (v) => { seen.push(v.asked); switch (n++) {
    case 0: return { id: id(v, "Archive") };
    case 1: return { id: id(v, "Archive"), act: { do: "confirm", text: "Delete it?" } };
    case 2: assert.ok(!hits.includes("GET /archived")); return { id: id(v, "Archive"), act: { do: "confirm", text: "Archive it?" } };
    case 3: return { id: id(v, "Greet") };
    case 4: return { id: id(v, "Tab") };
    default: assert.match(v.text, /New tab/); return null; } });
  assert.equal(r.job.state.status, "done", r.job.state.why); assert.deepEqual(seen[1], [{ kind: "confirm", text: "Archive it?", answer: "Cancel" }]);
  assert.equal(hits.filter((h) => h === "GET /archived").length, 1); assert.ok(hits.includes("GET /after"));
});
const login = { do: "login", text: "Shop" } as const;
test("an approved sign-in ends with a takeover or a new instruction, also while the store is still reading", async () => {
  for (const how of ["take", "instruct"] as const) {
    let n = 0; const why: string[] = [];
    const r = await run("/", async (v, last) => { why.push(last?.why ?? "");
      if (n++ === 1) { if (how === "take") { cur.take(); setTimeout(() => cur.give(), 100); } else cur.instruct("Something else"); return { id: id(v, "Password"), act: login }; }
      return n > 3 ? null : { id: id(v, n === 1 ? "User" : "Password"), act: login }; });
    assert.equal(r.asked.length, 2, how); assert.match(why[2], how === "take" ? /took over/ : /new instruction/);
    n = 0; const s = await run("/", async (v) => (n++ ? null : { id: id(v, "Password"), act: login }), async () => { if (how === "take") { cur.take(); setTimeout(() => cur.give(), 300); } else cur.instruct("Stop that"); await new Promise((ok) => setTimeout(ok, 150)); return PASS; });
    assert.equal(s.job.state.status, "done", s.job.state.why); assert.equal(s.reads.length, 1);
  }
});
test("a new instruction takes back the open question", async () => {
  let n = 0; const seen: string[] = []; const r = await run("/", async (v, last) => { seen.push(last?.why ?? ""); if (n++) return null; cur.on("state", (s) => { if (s.ask && !s.added.length) cur.instruct("Not this"); }); return { id: id(v, "Password"), act: login }; });
  assert.deepEqual(r.reads, []); assert.match(seen[1], /new instruction/);
});
test("nothing but sign-in forms: no other site of the login, no profile, no new password, no search, no PIN", async () => {
  hits.length = 0; let n = 0; const why: string[] = [];
  const h = await run("/hop", async (v) => (n++ === 0 ? { id: id(v, "User"), act: login } : n === 2 ? { id: id(v, "Hop") } : v.page.includes("localhost") && !v.elements.some((e) => e.secret && e.label === "User") && n === 3 ? { id: id(v, "Password"), act: login } : null));
  assert.deepEqual(h.asked, ["login User", "click Hop", "login Password"]); n = 0;
  const p = await run("/profile", async (v, last) => { why.push(last?.why ?? ""); return n++ === 0 ? { id: id(v, "E-mail"), act: login } : n === 2 ? { id: id(v, "Continue") } : null; });
  assert.match(why[1], /not clear/); assert.deepEqual(p.asked, ["click Continue"]);
  n = 0; const two = await run("/two", async (v) => (n++ === 0 ? { id: id(v, "User"), act: login } : n === 2 ? { id: id(v, "Again"), act: login } : null)); assert.deepEqual(two.asked, ["login User", "login Again"]);
  n = 0; const m = await run("/move", async (v) => { if (n === 1) await new Promise((ok) => setTimeout(ok, 200)); return n++ === 0 ? { id: id(v, "User"), act: login } : n === 2 ? { id: id(v, "Password"), act: login } : null; }); assert.deepEqual(m.asked, ["login User", "login Password"]);
  n = 0; const st = await run("/stay", async (v) => (n++ === 0 ? { id: id(v, "User"), act: login } : n === 2 ? { id: id(v, "Log in") } : n === 3 ? { id: id(v, "Again"), act: login } : null)); assert.deepEqual(st.asked, ["login User", "login Again"]);
  n = 0; const o = await run("/odd", async (v, last) => { why.push(last?.why ?? ""); return n++ ? null : { id: id(v, "Password"), act: login }; }); assert.match(why.at(-1)!, /into the address/); assert.deepEqual(o.reads, []);
  n = 0; await run("/late", async (v, last) => { why.push(last?.why ?? ""); if (n === 1) await new Promise((ok) => setTimeout(ok, 200)); return n++ === 0 ? { id: id(v, "Password"), act: login } : n === 2 ? { id: id(v, "Log in") } : null; }); assert.match(why.at(-1)!, /into the address/); assert.ok(!hits.some((h) => h.includes("/late2")));
  n = 0; const g = await run("/get2", async (v, last) => { why.push(last?.why ?? ""); return n++ ? null : { id: id(v, "Password"), act: login }; }); assert.match(why.at(-1)!, /into the address/); assert.deepEqual(g.reads, []);
  for (const f of ["Old", "New", "Search", "PIN"]) { n = 0; const r = await run("/change", async (v, last) => { why.push(last?.why ?? ""); return n++ ? null : { id: id(v, f), act: login }; }); assert.match(why.at(-1)!, /not clear/, f); assert.deepEqual(r.asked, []); }
});
test("a form without a method does not write the login into the address; a short name is hidden, the rest of an address is not", async () => {
  hits.length = 0; const seen: string[] = []; let n = 0;
  await run("/get", async (v) => { seen.push(JSON.stringify(v)); n++; return n < 3 ? { id: id(v, n === 1 ? "User" : "Password"), act: login } : n === 3 ? { id: id(v, "Log in") } : null; }, (p) => (p === "user" ? "al" : "pw"));
  assert.ok(hits.includes("POST /got user=al&password=pw")); assert.match(seen[3], /x[?]t=<user name>/); assert.match(seen[3], /Hi <user name>/); assert.ok(!/"al"|pw/.test(seen.slice(1).join("")), seen.join("\n"));
});
test("Enter does nothing more if the page changes the form on the key, and is not for longer texts", async () => {
  hits.length = 0; let n = 0; const why: string[] = [];
  await run("/enter", async (v, last) => { why.push(last?.why ?? ""); switch (n++) {
    case 0: return { id: id(v, "Search"), act: { do: "enter" } };
    case 1: return { id: id(v, "Note"), act: { do: "enter" } };
    default: return null; } });
  assert.deepEqual(hits.filter((h) => /\/(a|b)\b/.test(h)), []); assert.match(why[2], /one line/); assert.match(why[1], /changed the form/);
});
test("a question of the page with signs nobody sees is told without them, and can be answered", async () => {
  hits.length = 0; let n = 0, text = ""; const r = await run("/enter", async (v) => (n++ === 0 ? { id: id(v, "Hidden") } : n === 2 ? { id: id(v, "Hidden"), act: { do: "confirm", text: (text = v.asked![0].text).replace("❤", "❤\ufe0f") } } : (await sent("GET /hidden"), null)));
  assert.equal(text, "Really go ❤ \ufffd?"); assert.equal(r.job.state.status, "done", r.job.state.why); assert.ok(hits.includes("GET /hidden"));
});
test("a long question of the page is told and approved whole; one that is too long for that is not possible, and never done", async () => {
  hits.length = 0; let n = 0, asked: any; const last: any[] = [], whole = `Really? ${"x ".repeat(1500)}end`;
  const r = await run("/enter", async (v, l) => { last.push(l); switch (n++) {
    case 0: return { id: id(v, "Long") };
    case 1: asked = v.asked![0]; return { id: id(v, "Long"), act: { do: "confirm", text: asked.text } };
    case 2: return { id: id(v, "Endless") };
    case 3: asked = v.asked![0]; return { id: id(v, "Endless"), act: { do: "confirm", text: asked.text } };
    default: return null; } });
  assert.deepEqual(hits.filter((h) => /long|endless/.test(h)), ["GET /long"]); assert.deepEqual(r.asked, ["click Long", "confirm Long", "click Endless"]); assert.equal(last[2].why, undefined);
  assert.equal(asked.cut, true); assert.deepEqual([last[4].result, /too long/.test(last[4].why)], ["changed", true]); assert.equal(whole.length, 3011);
});
test("who wants to stay signed in: Skip is refused once, the box and its button ask nobody, and a job without that wish may skip", async () => {
  const read: string[] = [], strict = async (f: any) => { read.push(f.label); return { level: "harmless", covered: true, why: "" } as any; }, did: string[] = []; let n = 0;
  const r = await run("/trust", async (v, last) => { if (last) did.push(last.result === "done" ? "done" : last.why ?? ""); return [{ id: id(v, "Skip") }, { id: id(v, "Trust this browser") }, { id: id(v, "Submit") }, null][n++]; }, undefined, true, strict, { remember: true });
  assert.equal(r.job.state.status, "done", r.job.state.why); assert.deepEqual(r.asked, []); assert.match(did[0], /wants to stay signed in/); assert.deepEqual(did.slice(1), ["done", "done"]);
  assert.deepEqual(read, ["Submit"]);                      // the second model still reads what "Submit" belongs to
  n = 0; const twice = await run("/trust", async (v) => (n++ < 2 ? { id: id(v, "Skip") } : null), undefined, true, strict, { remember: true }); assert.deepEqual(twice.asked, []); assert.deepEqual(twice.job.state.steps.map((s) => s.text), ["Clicked “Skip”"]);
  // Without the tick, Submit is a button like any other.
  n = 0; const bare = await run("/trust", async (v) => (n++ ? null : { id: id(v, "Submit") }), undefined, true, null, { remember: true }); assert.deepEqual(bare.asked, ["click Submit"]);
});
test("the same step again and again on an unchanged page: after three times the person is asked for help", async () => {
  const r = await run("/search", async (v) => ({ id: id(v, "Quick"), act: { do: "enter" } }));
  assert.equal(r.asked.length, 4); assert.match(r.asked[3], /help .*same step 3 times/);
});
test("a model that fails or hangs after the job was changed does not end the job", async () => {
  let n = 0; const r = await run("/found", async () => { if (n++ === 0) { setTimeout(() => cur.instruct("Go on"), 50); return new Promise<never>(() => {}); } if (n === 2) { setTimeout(() => cur.instruct("And on"), 0); await new Promise((ok) => setTimeout(ok, 50)); throw new Error("old"); } return null; });
  assert.equal(r.job.state.status, "done", r.job.state.why); assert.equal(n, 3);
});
test("a store that is still reading is stopped when the sign-in runs out", async (t) => {
  const real = Date.now, why: string[] = []; let n = 0; t.after(() => { Date.now = real; });
  await run("/", async (v, last) => { why.push(last?.why ?? ""); return n++ ? null : { id: id(v, "Password"), act: login }; }, async () => { Date.now = () => real() + 200000; return PASS; });
  assert.match(why[1], /no longer approved/); assert.ok(!hits.at(-1)!.includes(PASS));
});
test("a login that is switched off in the middle of its sign-in gives nothing more, also while the store is still reading", async () => {
  for (const late of [false, true]) {
    let on = true, n = 0; const l: Login = { id: "1", name: "Shop", sites: [base], source: "keychain", ref: "1", has: ["user", "password"] }, reads: string[] = [];
    hits.length = 0;
    const r = await run("/", async (v, last) => { if (++n === 1) return { id: id(v, "User"), act: login }; if (n > 2) { assert.notEqual(last?.result, "done"); return null; } if (!late) on = false; return { id: id(v, "Password"), act: login }; },
      undefined, true, null, { logins: () => (on ? [l] : []), read: async (_, part) => { reads.push(part); if (late && part === "password") on = false; return part === "user" ? "bob@a.example" : PASS; } });
    assert.equal(r.job.state.status, "done", r.job.state.why); assert.deepEqual(reads, late ? ["user", "password"] : ["user"]); assert.deepEqual(hits.filter((h) => h.startsWith("POST")), []);
  }
});
test("a login that is no longer released while it signs in: the rest asks the person", async () => {
  const none = async () => ({ level: "harmless", covered: true, why: "" }); let released = true, n = 0;
  const steps: Planner = async (v) => { n++; if (n === 2) released = false; return n < 3 ? { id: id(v, n === 1 ? "User" : "Password"), act: login } : null; };
  const r = await run("/", steps, undefined, true, none, { mode: "all", release: async () => released, released: () => released }); assert.deepEqual(r.asked, ["login Password"]); assert.deepEqual(r.reads, ["user", "password"]);
  // Taken back while the store is still reading: nothing goes in.
  released = true; n = 0; const why: string[] = [], late = await run("/", async (v, last) => { why.push(last?.why ?? ""); return n++ ? null : { id: id(v, "Password"), act: login }; }, async () => { released = false; return PASS; }, true, none, { mode: "all", release: async () => released, released: () => released });
  assert.match(why[1], /no longer approved/); assert.deepEqual(late.asked, []);
});
test("an approved sign-in that was not sent yet ends when the agent goes on to something else, not when it closes a notice", async () => {
  const fine = async () => ({ level: "harmless", covered: true, why: "" }), go = async (label: string, second: any = fine) => { let n = 0; return (await run("/notice", async (v) => (n++ === 0 ? { id: id(v, "User"), act: login } : n === 2 ? { id: id(v, label) } : n === 3 ? { id: id(v, "Password"), act: login } : null), undefined, true, second)).asked; };
  assert.deepEqual(await go("Hide notice"), ["login User"]);
  assert.deepEqual(await go("News"), ["login User", "login Password"]);                               // sends another form
  assert.deepEqual(await go("Hide notice", async () => ({ level: "important", covered: true, why: "" })), ["login User", "click Hide notice", "login Password"]);
});
test("a page with bank numbers: no model gets one, and the agent still chooses an account and answers the question of the page", async () => {
  hits.length = 0; const seen: string[] = [], account = "Giro <IBAN 2>"; let n = 0;
  const r = await run("/bank", async (v, last) => {
    seen.push(JSON.stringify([v, last])); n++;
    if (n === 1) { assert.match(v.text, /IBAN<IBAN 1>Copy/); const e = v.elements.find((x) => x.role === "select")!; assert.deepEqual(e.options, ["Choose", account]); assert.equal(v.elements.find((x) => x.label === "To")!.value, "<IBAN 1>"); return { id: e.id, act: { do: "choose", text: account } }; }
    if (n === 2) return { id: id(v, "Continue") };
    if (n === 3) return { id: id(v, "Continue"), act: { do: "confirm", text: v.asked!.at(-1)!.text } };
    return null;
  }, undefined, true, async (f: unknown, _: unknown, act: unknown) => { seen.push(JSON.stringify([f, act])); return { level: "important", covered: true, why: "" }; }, { hide: { given: "" } });
  assert.equal(r.job.state.status, "done", r.job.state.why); await sent("POST /paid from=1&to=DE89370400440532013000"); assert.ok(hits.includes("POST /paid from=1&to=DE89370400440532013000"), hits.join());
  for (const t of seen) assert.doesNotMatch(t, /3704|5698/); assert.ok(seen.some((t) => t.includes("Pay from <IBAN 2>?")));
});
const fine = async () => ({ level: "harmless", covered: true, why: "" }), strict = (known: string[] = []) => ({ receivers: { known: () => known, given: "" } });
test("text to a new website: asked at the field and again when the form goes out, with every text whole and no password", async () => {
  hits.length = seenAsks.length = 0; let n = 0; const long = "word ".repeat(700).trim();
  const r = await run("/note", async (v) => (n++ === 0 ? { id: id(v, "Note"), act: { do: "type", text: long } } : n === 2 ? { id: id(v, "City"), act: { do: "choose", text: "Berlin" } } : n === 3 ? { id: id(v, "Look") } : null), undefined, true, fine, strict());
  assert.equal(r.job.state.status, "done", r.job.state.why); assert.deepEqual(r.asked, ["to 127.0.0.1", "to 127.0.0.1", "to 127.0.0.1", "click Look"], "the filled password field asks for itself");
  assert.deepEqual(seenAsks[0].act, { do: "type", text: long }); assert.equal(seenAsks[0].facts.goes, `${base}/found`); assert.equal(seenAsks[1].facts.choice, "b-1");
  assert.deepEqual(seenAsks[2].facts.texts, [["t", long], ["c", "Berlin (b-1)"]]); assert.ok(!JSON.stringify(seenAsks).includes("4711")); assert.equal(hits.filter((h) => h.startsWith("POST /found")).length, 1);
  assert.deepEqual((n = 0, await run("/note", async (v) => (n++ === 0 ? { id: id(v, "Note"), act: { do: "type", text: "x" } } : n === 2 ? { id: id(v, "Look") } : null), undefined, true, fine, strict([base]))).asked, ["click Look"], "on the list");
  assert.deepEqual((n = 0, await run("/note", async (v) => (n++ === 0 ? { id: id(v, "Look") } : null), undefined, true, fine, strict())).asked, ["click Look"], "nothing was entered");
});
test("a form that turns to another website once something is entered is seen before it goes out", async () => {
  for (const yes of [true, false]) {
    hits.length = 0; let n = 0; const r = await run("/turns", async (v) => (n++ === 0 ? { id: id(v, "Title"), act: { do: "type", text: "hi" } } : n === 2 ? { id: id(v, "Look") } : null), undefined, yes, fine, strict([base]));
    assert.deepEqual(r.asked, ["to localhost"]); assert.equal(hits.some((h) => h.startsWith("POST /found")), yes);
  }
});
test("an embedded page gets the text itself, so it is the one that is asked about, not the page around it", async () => {
  seenAsks.length = 0; let n = 0; const act = { do: "type", text: "hi" } as const, plan: Planner = async (v) => { const e = v.elements.find((x) => x.label === "Title"); return n ? null : e ? (n++, { id: e.id, act }) : { wait: true } as any; };
  const r = await run("/framed", plan, undefined, true, fine, strict([base])); assert.deepEqual(r.asked, ["to localhost"], r.job.state.why); assert.match(seenAsks[0].facts.top!, /127\.0\.0\.1/);
});
test("a saved login keeps its own way: one approval, and no question about the website", async () => {
  hits.length = 0; let n = 0; const r = await run("/", async (v) => (n++ < 2 ? { id: id(v, n === 1 ? "User" : "Password"), act: { do: "login", text: "Shop" } } : n === 3 ? { id: id(v, "Log in") } : null), undefined, true, null, strict());
  assert.deepEqual(r.asked, ["login User"]); assert.ok(hits.includes(`POST /code user=bob@a.example&password=${PASS}`));
});
test("the label of a button sends its form, too, and Enter sends the value of the button: both are seen", async () => {
  let n = 0; const label = await run("/labelled", async (v) => (n++ === 0 ? { id: id(v, "Title"), act: { do: "type", text: "hi" } } : n === 2 ? { id: id(v, "Go on") } : null), undefined, false, fine, strict([base])); assert.deepEqual(label.asked, ["to localhost"]);
  for (const act of [{ do: "enter" }, undefined] as const) { n = seenAsks.length = 0; const r = await run("/named", async (v) => (n++ ? null : { id: id(v, act ? "Title" : "Go"), ...(act ? { act } : {}) }), undefined, false, fine, strict([base])); assert.deepEqual(r.asked, ["to localhost"]); assert.deepEqual(seenAsks[0].facts.texts, [["note", "from the page"]]); }
});
test("what a form sends is shown as it goes out, with lines, spaces and signs nobody sees; too much of it is not sent", async () => {
  seenAsks.length = hits.length = 0; let n = 0; await run("/raw", async (v) => (n++ ? null : { id: id(v, "Look") }), undefined, false, fine, strict()); assert.deepEqual(seenAsks[0].facts.texts, [["t", "a  b\n\n  c‹U+00AD›oms‹U+202E›"]]);
  let why = ""; n = 0; const r = await run("/raw", async (v, last) => { why = last?.why || why; return n++ === 0 ? { id: id(v, "Fill") } : n === 2 ? { id: id(v, "Look") } : null; }, undefined, true, fine, strict()); assert.deepEqual(r.asked, []); assert.match(why, /more text than a question/); assert.ok(!hits.some((h) => h.startsWith("POST /found")));
});
test("the question about sending shows also what nobody touched, and hidden fields if they go to another website", async () => {
  seenAsks.length = 0; let n = 0; const type = (v: View) => ({ id: id(v, "Title"), act: { do: "type" as const, text: "hi" } }), rest = [["q", "hi"], ["from", "Giro (77)"], ["all", "on"], ["how", "now"]];
  await run("/whole", async (v) => (n++ === 0 ? type(v) : n === 2 ? { id: id(v, "Look") } : null), undefined, true, fine, strict()); assert.deepEqual(seenAsks[1].facts.texts, rest);
  n = seenAsks.length = 0; await run("/whole", async (v) => (n++ === 0 ? { id: id(v, "Turn") } : n === 2 ? { id: id(v, "Look") } : null), undefined, true, fine, strict([base])); assert.deepEqual(seenAsks[0].facts.texts, [["ref", "h-1"], ...rest.slice(1)]);
  n = seenAsks.length = 0; const r = await run("/whole", async (v) => (n++ ? null : { id: id(v, "Look") }), undefined, true, fine, strict()); assert.equal(seenAsks.length, 0, "the site gets back what it wrote itself"); assert.equal(r.job.state.status, "done");
});
test("a dialog that only closes asks nobody, and an entry of a list without a name does if it has a value", async () => {
  for (const [label, act, asked] of [["Title", { do: "enter" }, []], ["Close", undefined, []], ["City", { do: "choose", text: "" }, ["to 127.0.0.1"]]] as const) {
    let n = 0; const r = await run("/closes", async (v) => (n++ ? null : { id: id(v, label), ...(act ? { act } : {}) }), undefined, true, fine, strict()); assert.deepEqual(r.asked, asked, label); assert.equal(r.job.state.status, "done", r.job.state.why);
  }
});
test("the user name of a saved login, typed into another form, is text like any other", async () => {
  let n = 0; const r = await run("/contact", async (v) => (n++ === 0 ? { id: id(v, "User"), act: { do: "login", text: "Shop" } } : n === 2 ? { id: id(v, "Mail"), act: { do: "type", text: "bob@a.example" } } : n === 3 ? { id: id(v, "Look") } : null), undefined, true, fine, strict());
  assert.deepEqual(r.asked, ["login User", "to 127.0.0.1", "to 127.0.0.1"], r.job.state.why);
});
/** Each: what the agent clicks, and the rest of the page. The outer button or link does `/did`. */
const did = `onclick="event.preventDefault();fetch('/did')"`, AROUND: Record<string, [string, string]> = {
  "a button": ["View invoice", `<button type="button" ${did}>Pay now <span role="button">View invoice</span></button>`],
  "a button outside any form": ["View invoice", `<button ${did}>Pay now <span role="button">View invoice</span></button>`],
  "something that says it is a button": ["View invoice", `<div role="button" ${did}>Pay now <button type="button">View invoice</button></div>`],
  "a link": ["View invoice", `<a href="/x" ${did}>Delete account <span role="button">View invoice</span></a>`],
  "a place with a click of its own": ["View invoice", `<div ${did}>Pay now <button type="button">View invoice</button></div>`],
  "the button it is the label of": ["View invoice", `<button type="button" id="b" aria-label="Pay now" ${did}>Go</button><label for="b" role="button">View invoice</label>`],
  "a button in a web component": ["View invoice", `<x-pay><span role="button">View invoice</span></x-pay><script>customElements.define('x-pay', class extends HTMLElement { constructor() { super(); this.attachShadow({mode: 'open'}).innerHTML = '<button type=button>Pay now <slot></slot></button>'; this.shadowRoot.firstChild.onclick = () => fetch('/did'); } })</script>`],
  "a hidden button": ["View invoice", `<button type="button" id="b" style="display:none" ${did}>Pay now</button><label for="b" role="button">View invoice</label>`],
  "a button whose words touch those inside it": ["VIEW", `<button type="button" ${did}><span role="button">VIEW</span>PAY NOW</button>`],
  "a button with only a picture": ["View invoice", `<div role="button" ${did}><img alt="Pay now" width="9" height="9"><button type="button">View invoice</button></div>`],
  "a place with fields, by its name": ["View invoice", `<div aria-label="Pay now" ${did}>Payment <input name="q"> <button type="button">View invoice</button></div>`],
  "a button that sends elsewhere": ["View invoice", `<form action="/account/delete" method="post" onsubmit="event.preventDefault();fetch('/did')"><input type="submit" id="s" value="x" hidden></form><label for="s" role="button">View invoice</label>`],
};
for (const [what, [label, html]] of Object.entries(AROUND)) test(`a harmless label does not hide what its click sets off: ${what}`, async () => {
  PAGES["/around"] = html; hits.length = 0; let n = 0;
  const r = await run("/around", async (v) => (n++ ? null : { id: v.elements.findLast((e) => e.label === label)!.id }), undefined, false, fine); await new Promise((ok) => setTimeout(ok, 100));
  assert.deepEqual([r.asked, hits.includes("GET /did")], [[`click ${label}`], false], r.job.state.why);
});
test("a login does not get into the address through the label of the button either", async () => {
  PAGES["/label-get"] = `<form id="f" action="/late2" method="post"><input name="password" type="password" aria-label="Password" oninput="setTimeout(()=>f.method='get',50)"><button id="b">Log in</button></form><label for="b" role="button">Go on</label>`;
  hits.length = 0; let n = 0, why = ""; await run("/label-get", async (v, last) => { why = last?.why || why; return n++ === 0 ? { id: id(v, "Password"), act: { do: "login", text: "Shop" } } : n === 2 ? (await new Promise((ok) => setTimeout(ok, 150)), { id: id(v, "Go on") }) : null; }, undefined, true, fine);
  await new Promise((ok) => setTimeout(ok, 100)); assert.match(why, /into the address/); assert.ok(!hits.some((h) => h.startsWith("GET /late2")), hits.join());
});
test("the list of steps names what else a click set off", async () => {
  PAGES["/around"] = AROUND["a button"][1]; let n = 0; const r = await run("/around", async (v) => (n++ ? { done: "ok" } as any : { id: v.elements.findLast((e) => e.label === "View invoice")!.id }), undefined, true, fine);
  const says = "Clicked “View invoice”, which also presses “Pay now View invoice”"; assert.ok(r.job.state.steps.some((s) => s.text.startsWith(says)), JSON.stringify(r.job.state.steps)); assert.ok(r.job.state.proof!.deeds[0].step.startsWith(says));
});
test("a long name around the click is not cut before the word that counts", async () => {
  PAGES["/around"] = `<button type="button" ${did}>${"Invoice for the parcels of this month ".repeat(4)}<span role="button">View invoice</span> Pay now</button>`; let n = 0;
  const r = await run("/around", async (v) => (n++ ? { done: "ok" } as any : { id: v.elements.findLast((e) => e.label === "View invoice")!.id }), undefined, true, fine); assert.match(r.job.state.proof!.deeds[0].step, /Pay now”/);
});
test("an ordinary click does not ask because of what stands around it", async () => {
  PAGES["/ordinary"] = `<body onclick="void 0"><div onclick="void 0">Invoice 7 <button type="button">Details</button> <button type="button">Delete</button></div>
    <a href="#a"><b>Headphones</b><p>Light and quiet. Send them back within 30 days, and pay only once you are sure that you want to keep them.</p><button type="button">Compare</button></a>
    <label><input type="checkbox"> Accept the <a href="#t">conditions of use</a></label>
    <div role="tab">Payments <button type="button">Hide panel</button></div>
    <div role="button"><button type="button">Preview</button> <button type="button">Remove</button></div>
    <div onclick="void 0" style="display:contents"><span style="visibility:hidden">Pay later</span><svg width="9" height="9" id="svg"></svg><button type="button">View model</button></div><script>svg.append(document.createElementNS('http://www.w3.org/2000/svg', 'slot'))</script>
    <fieldset disabled><button type="button" id="off">Send update</button></fieldset><label for="off" role="button">Show dates</label>
    <a href="#d"><img alt="Pay later" style="display:none"><button type="button">Weigh</button></a><div role="button"><img alt="Pay later" width="9" height="9" style="visibility:hidden"><button type="button">Turn over</button></div>
    <button type="button" style="display:contents"><span style="visibility:hidden">Pay later</span><span role="button">Spin</span></button><a href="#e"><img alt="Pay later" width="9" height="9" style="opacity:0"><button type="button">Lift</button></a>
    <div onclick="void 0"><span id="far">Payment method</span><select name="b" aria-labelledby="far"></select><button type="button">Bend</button></div><x-pay></x-pay><script>customElements.define('x-pay', class extends HTMLElement { constructor() { super(); this.setAttribute('onclick', 'void 0'); this.attachShadow({mode: 'open'}).innerHTML = '<span id=how>Payment method</span><select name=c aria-labelledby=how></select><button type=button>Sort</button>'; } })</script>
    <x-slot><select name="d" aria-labelledby="s"></select></x-slot><script>customElements.define('x-slot', class extends HTMLElement { constructor() { super(); this.attachShadow({mode: 'open'}).innerHTML = '<div onclick="void 0"><span id=s>Payment method</span><slot></slot><button type=button>Sift</button></div>'; } })</script>
    <form onclick="void 0"><span id="how">Payment method</span><select name="way" aria-labelledby="how"><option>Any</option></select><label>Pay with <input name="w"></label><button type="button">Fold</button></form>
    <a href="#c"><h3>Pay in installments</h3><button type="button">Zoom</button></a>
    <form onclick="void 0"><input name="title"><button type="button">Resize</button></form>
    <div role="button">Invoice 8 <button type="button">Show more</button></div><a href="#b"><button type="button">Overview</button></a><p>Delete, pay, send</p>`;
  const labels = ["Details", "Compare", "conditions of use", "Hide panel", "Preview", "View model", "Show dates", "Weigh", "Turn over", "Spin", "Lift", "Bend", "Sort", "Sift", "Fold", "Zoom", "Resize", "Show more", "Overview"]; let n = 0;
  const r = await run("/ordinary", async (v) => (n < labels.length ? { id: id(v, labels[n++]) } : null), undefined, true, fine);
  assert.deepEqual([r.asked, r.job.state.status, n], [[], "done", labels.length], r.job.state.why);
});
test("the same words around it are not the same button: what was allowed for the job, and what is about to happen, name where each is and what it sends", async () => {
  const two = (value: string) => `<form action="/found" method="post"><button name="to" value="${value}" id="b">Send update</button><label for="b" role="button">Go on</label></form>`; PAGES["/two-a"] = two("1"); PAGES["/two-b"] = two("2");
  const seen: Ask[] = []; for (const p of ["/two-a", "/two-b"]) { let n = 0; await run(p, async (v) => (n++ ? null : (cur.on("state", (s) => { if (s.ask) seen.push(s.ask); }), { id: id(v, "Go on") })), undefined, false, fine); }
  const all = [...new Map(seen.map((a) => [a.id, a])).values()]; assert.equal(all.length, 2); assert.deepEqual(all[0].facts.also, [["button", "Send update (Go on)"]]); assert.notEqual(all[0].facts.same, all[1].facts.same);
});
test("an approved sign-in does not cover another button around its own", async () => {
  for (const [words, asked] of [["Send update", ["login User", "click Log in"]], ["Account tools", ["login User"]]] as const) {
  PAGES["/wrapped"] = `<form action="/submit" method="post"><label>User <input name="user"></label><label>Password <input name="password" type="password"></label><div role="button">${words} <button>Log in</button></div></form>`; let n = 0;
  const r = await run("/wrapped", async (v) => (n++ < 2 ? { id: id(v, n === 1 ? "User" : "Password"), act: { do: "login", text: "Shop" } } : n === 3 ? { id: id(v, "Log in") } : null), undefined, true, fine); assert.deepEqual(r.asked, asked, r.job.state.why);
  }
});
