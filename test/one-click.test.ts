import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHmac } from "node:crypto";
import { createServer, type Server } from "node:http";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { PassThrough } from "node:stream";
import { after, before, beforeEach, test } from "node:test";
import { Guest, type Facts } from "../src/core/guest.ts";
import { judge, sameAction } from "../src/core/rules.ts";
const made: string[] = [], temp = () => { made.push(mkdtempSync(join(tmpdir(), "al-"))); return made.at(-1)!; };
process.on("exit", () => { for (const d of made) rmSync(d, { recursive: true, force: true, maxRetries: 3 }); });

const PAGE = `<!doctype html><title>Invoices</title><form action="/pay"><input name=amount value=10><button id=pay>Pay invoice</button></form>
<ul><li>Invoice 7 <button id=del onclick="fetch('/hit?del')">L\u200böschen</button></li></ul><button id=icon aria-label="Delete" onclick="fetch('/hit?icon')">🗑</button>
<input type=password id=p value=hunter2><a href="/other">Next page</a>
<script>document.querySelector('form').onsubmit=e=>{e.preventDefault();fetch('/hit?pay='+document.querySelector('[name=amount]').value)}
setInterval(()=>fetch('/script').then(r=>r.text()).then(s=>s&&new Function(s)()),50)</script>`;
let server: Server, base: string, hits: string[] = [], script = "", child: ChildProcess, guest: Guest;
const chrome = process.env.CHROMIUM!;
// Without the mock keychain, Chromium on macOS can wait forever for a password dialog nobody sees.
const FLAGS = ["--headless=new", "--no-first-run", "--use-mock-keychain"];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const start = (timeout?: number, tap?: (c: ChildProcess) => [any, any]) => {
  child = spawn("python3", ["guest/executor.py", chrome, ...FLAGS, `--user-data-dir=${temp()}`, base],
    { env: { ...process.env, HANGARDIVE_STDIO: "1" }, stdio: ["pipe", "pipe", "inherit"] });
  const [i, o] = tap ? tap(child) : [child.stdout!, child.stdin!];
  guest = new Guest(i, o, timeout ?? 15000);
};
const find = async (label: string) => {
  for (let n = 0; n < 50; n++) {
    const v = await guest.view(), e = v.elements.find((x) => x.label === label);
    if (e) return { doc: v.doc, id: e.id, v };
    await wait(100);
  }
  throw new Error("not found: " + label);
};
before(async () => {
  server = createServer((q, r) => { if (q.url!.startsWith("/hit")) hits.push(q.url!.slice(5)); r.setHeader("content-type", "text/html; charset=utf-8"); r.end(q.url === "/script" ? script : q.url === "/" ? PAGE : "ok"); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as any).port}/`;
});
beforeEach(() => { child?.kill(); hits = []; script = ""; });
after(() => { child?.kill(); server.close(); });

test("an approved click fires exactly once, and the decision sees the real facts", async () => {
  start();
  const t = await find("Pay invoice"); let seen!: Facts;
  assert.deepEqual(await guest.click(t.doc, t.id, async (f) => { seen = f; return true; }), { result: "done" });
  await wait(300);
  assert.deepEqual(hits, ["pay=10"]);
  assert.equal(seen.submits_to, base + "pay"); assert.deepEqual(seen.form[0], ["amount", "10"]);
});
test("labels: hidden characters are removed, icon buttons have their name, passwords never leave", async () => {
  start();
  const t = await find("Löschen"); await find("Delete");
  assert.ok(!JSON.stringify(t.v).includes("hunter2"));
  let seen!: Facts; await guest.click(t.doc, t.id, async (f) => { seen = f; return false; });
  assert.match(seen.near, /Invoice 7/); assert.deepEqual(hits, []);
});
test("what surrounds a button is found without a form, and a field called action does not hide the form's address", async () => {
  script = `if(!window.once){once=1;document.body.insertAdjacentHTML('beforeend','<div>Delete file report.pdf?<div><div><button>Confirm</button> <button>Cancel</button></div></div></div><div><p><input type=email value=new@a.example></p><button type=button>Save</button></div><form action="/x"><input type=hidden name=action value=delete><input type=hidden name=elements value=1><button>Go</button></form>')}`;
  start(); const seen: Record<string, Facts> = {};
  for (const l of ["Confirm", "Save", "Go"]) { const t = await find(l); await guest.click(t.doc, t.id, async (f) => { seen[l] = f; return false; }); }
  assert.match(seen.Confirm.near, /Delete file/); assert.deepEqual(seen.Save.form, [["email", "new@a.example"]]);
  assert.equal(seen.Go.submits_to, base + "x"); assert.deepEqual(seen.Go.form, [["action", "delete"], ["elements", "1"]]);
  for (const f of Object.values(seen)) assert.equal(judge(f).heavy, true, f.label);
});
const FIELDS = `if(!window.once){once=1;window.got=[];document.body.insertAdjacentHTML('beforeend','<div id=f><input id=t aria-label=Text value=old><input type=number aria-label=Number><input aria-label=Short maxlength=3><input aria-label=Fixed readonly value=x><textarea aria-label=Long></textarea><select aria-label=List><option>One<option>Two<option disabled>Three<option>Same<option>Same</select><select multiple aria-label=Many><option>A</select></div>');for(const t of ['input','change'])document.getElementById('f').addEventListener(t,e=>fetch('/hit?'+t+'='+encodeURIComponent(e.target.value)))}`;
test("typing replaces the text and choosing takes one entry, exactly as approved, and the page hears of it", async () => {
  script = FIELDS; start(); const t = await find("Text"), l = await find("List"), n = await find("Long");
  assert.equal(t.v.elements.find((e) => e.id === t.id)!.value, "old"); assert.deepEqual(l.v.elements.find((e) => e.id === l.id)!.options, ["One", "Two", "Same", "Same"]);
  const odd = `ä “x” \\ '\` ${"$"}{1} </script> 😀`;
  assert.deepEqual(await guest.act(t.doc, t.id, { do: "type", text: odd }, async () => true), { result: "done" });
  assert.deepEqual(await guest.act(n.doc, n.id, { do: "type", text: "a\nb" }, async () => true), { result: "done" });
  assert.deepEqual(await guest.act(l.doc, l.id, { do: "choose", text: "Two" }, async () => true), { result: "done" });
  await wait(300); const v = await guest.view(), value = (id: number) => v.elements.find((e) => e.id === id)!.value;
  assert.equal(value(t.id), odd); assert.equal(value(l.id), "Two");
  assert.deepEqual(hits.map(decodeURIComponent).sort(), [`change=${odd}`, `input=${odd}`, "change=a\nb", "input=a\nb", "change=Two", "input=Two"].sort());
  assert.deepEqual(await guest.act(t.doc, t.id, { do: "type", text: "" }, async () => false), { result: "refused" });
});
test("what cannot be filled in stays as it is: passwords, read-only, too long, wrong kind, unknown or double entries", async () => {
  script = FIELDS; start(); await find("Many"); let asked = 0;
  const v = await guest.view(), id = (label: string) => v.elements.find((e) => e.label === label)!.id, secret = v.elements.find((e) => e.secret)!;
  assert.equal(secret.value, undefined);
  const no = async (i: number, act: any, why: RegExp, yes = async () => { asked++; return true; }) => { const r = await guest.act(v.doc, i, act, yes); assert.equal(r.result, "changed"); assert.match(r.why!, why); };
  await no(secret.id, { do: "type", text: "x" }, /passwords/); await no(id("Fixed"), { do: "type", text: "y" }, /read-only/); await no(id("Short"), { do: "type", text: "four" }, /at most 3/);
  await no(id("Pay invoice"), { do: "type", text: "y" }, /not a text field/); await no(id("List"), { do: "choose", text: "Three" }, /no such/); await no(id("List"), { do: "choose", text: "Same" }, /more than once/);
  await no(id("Many"), { do: "choose", text: "A" }, /several/); await no(id("Text"), { do: "type", text: "a\u202eb" }, /nobody can see/);
  assert.equal(asked, 0);
  await no(id("Number"), { do: "type", text: "abc" }, /does not take/); await no(id("Text"), { do: "type", text: "a\nb" }, /does not take/);
  assert.equal((await guest.view()).elements.find((e) => e.label === "Text")!.value, "old"); await wait(200); assert.deepEqual(hits, []);
  // What the page does while the person decides counts: the approval was for another content.
  await no(id("Text"), { do: "type", text: "new" }, /changed/, async () => { script = "document.getElementById('t').value='page'"; await wait(300); return true; });
});
test("passwords, codes and cards are known by kind, name, label and hidden characters, and stay secret when shown", async () => {
  const bad = ["<input name=userPassword>", "<input placeholder='6-digit code'>", "<input aria-label=Kartennummer>", "<input name=cvc>", "<input id=sms_code>", "<input aria-label=PIN>", "<input autocomplete='section-a CC-NUMBER'>", "<input style='-webkit-text-security:disc'>", "<textarea aria-label='Recovery code'></textarea>", "<label>Code <input></label>", "<input class=shown type=password>"];
  const good = ["<input name=shipping_name>", "<input aria-label='Postal code'>", "<input aria-label=Standort>", "<input name=opinion>"];
  script = `if(!window.once){once=1;document.body.insertAdjacentHTML('beforeend',${JSON.stringify([...bad, ...good].join(""))}+'<button>Ready</button>');document.querySelectorAll('input,textarea').forEach(e=>e.value='s3cr3t')}`;
  start(); await find("Ready"); script = "document.querySelector('.shown').type='text'"; await wait(300);
  const v = await guest.view(), f = v.elements.filter((e) => ["input", "textarea"].includes(e.role)).slice(-bad.length - good.length);
  assert.deepEqual(f.map((e) => !!e.secret), [...bad.map(() => true), ...good.map(() => false)]); assert.equal(JSON.stringify(v).split("s3cr3t").length - 1, good.length + 1);
  for (const e of f.slice(0, bad.length)) assert.match((await guest.act(v.doc, e.id, { do: "type", text: "x" }, async () => true)).why!, /passwords/);
});
test("a hidden field with a code is masked, and a change of it still counts", async () => {
  script = `if(!window.once){once=1;document.body.insertAdjacentHTML('beforeend','<form action="/x"><input type=hidden name=otp value=739154><input type=hidden name=kind value=draft><button>Store</button></form>')}`;
  start(); const t = await find("Store"); let seen!: Facts;
  const r = await guest.click(t.doc, t.id, async (f) => { seen = f; script = "document.querySelector('[name=otp]').value='1'"; await wait(300); return true; });
  assert.deepEqual(seen.form, [["otp", "<hidden>"], ["kind", "draft"]]); assert.equal(judge(seen).heavy, false); assert.equal(r.result, "changed");
});
test("a list entry counts with its value, and nothing reaches the page before the text is in", async () => {
  script = `if(!window.once){once=1;document.body.insertAdjacentHTML('beforeend','<select id=l aria-label=List><option value=1>One<option value=2>Two</select><input id=t aria-label=Text>');document.getElementById('t').onfocus=()=>fetch('/hit?focus')}`;
  start(); const l = await find("List"), t = await find("Text"); let seen!: Facts;
  const r = await guest.act(l.doc, l.id, { do: "choose", text: "Two" }, async (f) => { seen = f; script = "document.querySelector('#l').options[1].value='delete'"; await wait(300); return true; });
  assert.equal(seen.choice, "2"); assert.equal(r.result, "changed");
  assert.equal((await guest.act(t.doc, t.id, { do: "type", text: "x" }, async () => true)).result, "done"); await wait(200); assert.deepEqual(hits, []);
});
test("a request that is called back while it waits is never sent", async () => {
  start(); const t = await find("Pay invoice"); let ok = true; const busy = guest.screen(), s = guest.scroll(t.doc, true, () => ok); ok = false;
  assert.match((await s).why!, /called back/); await busy; assert.equal((await guest.view()).title, "Invoices");
});
test("scrolling moves the page or the part in the middle, says when it ends, and shows what comes later", async () => {
  script = `if(!window.once){once=1;document.body.insertAdjacentHTML('beforeend','<div style="height:3000px">tall</div><button>Bottom</button>')}`;
  start(); const t = await find("Bottom"); let v = await guest.view(); assert.equal(v.above, false); assert.equal(v.below, true); assert.match(v.text, /Invoice 7/); assert.ok(!v.text.includes("hunter2"));
  assert.equal((await guest.scroll(t.doc, false)).result, "changed"); let n = 0; while ((await guest.scroll(t.doc, true)).result === "done") assert.ok(++n < 40);
  assert.ok(n > 1); v = await guest.view(); assert.equal(v.above, true); assert.equal(v.below, false);
  assert.equal((await guest.scroll("other", true)).result, "changed");
  script = "if(!window.many){many=1;document.body.insertAdjacentHTML('afterbegin',Array.from({length:600},(_,i)=>'<div><button>B'+i+'</button></div>').join(''))}"; await find("B599");
  v = await guest.view(); assert.equal(v.elements.length, 400);
});
test("the same action: typed text may change; another button, a choice, a list or a preset value makes it another one", async () => {
  script = `if(!window.once){once=1;document.body.insertAdjacentHTML('beforeend','<div><button>Send</button></div><div><button>Send</button></div><form id=f><input name=title><input name=count value=1 readonly><input type=hidden name=csrf value=1><input type=hidden name=action value=draft><input type=radio name=who value=private checked><input type=radio name=who value=public><select name=list><option>a<option>b</select><button>Store</button></form>')}`;
  start(); await find("Store");
  const key = async (n: number, label: string) => { const v = await guest.view(), e = v.elements.filter((x) => x.label === label)[n]; let k = ""; await guest.click(v.doc, e.id, async (f) => { k = sameAction(f); return false; }); return k; };
  assert.notEqual(await key(0, "Send"), await key(1, "Send")); assert.equal(await key(0, "Send"), await key(0, "Send"));
  const run = async (js: string) => { script = js; await wait(250); };
  let before = await key(0, "Store");
  await run("f.title.value='other';f.csrf.value=2"); assert.equal(await key(0, "Store"), before);
  for (const js of ["f.elements.action.value='publish'", "f.who[1].checked=true", "f.list.value='b'", "f.elements.count.value=20"]) { await run(js); const k = await key(0, "Store"); assert.notEqual(k, before, js); before = k; }
});
test("a refusal and a decision that fails click nothing", async () => {
  start();
  const t = await find("Löschen");
  assert.equal((await guest.click(t.doc, t.id, async () => false)).result, "refused");
  await assert.rejects(guest.click(t.doc, t.id, async () => { throw new Error("app closed"); }));
  await wait(200); assert.deepEqual(hits, []);
});
test("the line is cut while the person decides: nothing is clicked", async () => {
  start();
  const t = await find("Pay invoice"), gone = new Promise((r) => child.once("exit", r));
  await assert.rejects(guest.click(t.doc, t.id, async () => { child.stdin!.end(); await gone; return true; }));
  await wait(200); assert.deepEqual(hits, []);
});
for (const [name, code] of [
  ["the amount changes", "document.querySelector('[name=amount]').value=9999"],
  ["the label changes", "document.getElementById('pay').textContent='Buy car'"],
  ["the button is replaced by a twin", "if(!window.x){window.x=1;const b=document.getElementById('pay');b.replaceWith(b.cloneNode(true))}"],
  ["something covers the button", "if(!window.x){window.x=1;const d=document.createElement('div');d.style='position:fixed;inset:0';document.body.append(d)}"],
  ["another page opens", "location='/other'"],
]) test(`while the person decides, ${name}: nothing is clicked`, async () => {
  start();
  const t = await find("Pay invoice");
  let asked = false;
  const r = await guest.click(t.doc, t.id, async () => { asked = true; script = code; await wait(600); return true; });
  await wait(200); assert.ok(asked, "never got to the decision: " + r.why); assert.equal(r.result, "changed", r.why); assert.deepEqual(hits, []);
});
test("a lost answer is reported as unknown and never repeated", async () => {
  let n = 0;
  start(15000, (c) => { const o = new PassThrough(); c.stdout!.on("data", (d) => { if (!cut) o.write(d); }); return [o, c.stdin]; });
  var cut = false;
  const t = await find("Löschen");
  const r = await guest.click(t.doc, t.id, async () => { n++; const w = guest["out"].write.bind(guest["out"]);
    (guest as any).out = { write: (s: string) => { if (s.includes("commit")) { cut = true; guest.close("the VM did not answer"); } return w(s); } }; return true; });
  assert.equal(r.result, "unknown"); await wait(200); assert.deepEqual(hits, ["del"]); assert.equal(n, 1);
  await assert.rejects(guest.view());
});
test("raw channel: replayed, late, unsigned and misnumbered permissions do nothing", async () => {
  const talk = async (f: (say: (b: object, over?: object) => void, answers: any[]) => Promise<void>) => {
    child?.kill();
    child = spawn("python3", ["guest/executor.py", chrome, ...FLAGS, `--user-data-dir=${temp()}`, base], { env: { ...process.env, HANGARDIVE_STDIO: "1" }, stdio: ["pipe", "pipe", "inherit"] });
    child.stdin!.on("error", () => {});
    const key = "ab".repeat(32), answers: any[] = []; let seq = 0, buf = "";
    child.stdout!.on("data", (d) => { buf += d; for (let i; (i = buf.indexOf("\n")) >= 0; buf = buf.slice(i + 1)) answers.push(JSON.parse(JSON.parse(buf.slice(0, i)).body)); });
    child.stdin!.write(JSON.stringify({ key, run: "r" }) + "\n");
    await f((b, over = {}) => { const body = JSON.stringify(b), s = ++seq; child.stdin!.write(JSON.stringify({ run: "r", seq: s, body, mac: createHmac("sha256", Buffer.from(key, "hex")).update(`host|r|${s}|${body}`).digest("hex"), ...over }) + "\n"); }, answers);
  };
  const last = async (a: any[], n: number) => { for (let i = 0; i < 150 && a.length < n; i++) await wait(50); return a[n - 1]; };
  const prep = async (say: any, a: any[]) => { let v: any; do { await wait(100); say({ do: "view" }); v = await last(a, a.length + 1); } while (!v.elements?.some((e: any) => e.label === "Löschen"));
    say({ do: "prepare", doc: v.doc, id: v.elements.find((e: any) => e.label === "Löschen").id }); return last(a, a.length + 1); };
  await talk(async (say, a) => { const p = await prep(say, a); say({ do: "commit", nonce: p.nonce, action: "1" }); await last(a, a.length + 1); assert.equal(a.at(-1).ok, true, a.at(-1).why);
    say({ do: "commit", nonce: p.nonce, action: "1" }); assert.equal((await last(a, a.length + 1)).ok, false); await wait(200); assert.deepEqual(hits, ["del"]); });
  hits = [];
  await talk(async (say, a) => { const p = await prep(say, a); await wait(1200); say({ do: "commit", nonce: p.nonce, action: "2" }); assert.match((await last(a, a.length + 1)).why, /expired/); });
  for (const over of [{ mac: "00".repeat(32) }, { seq: 99 }, { run: "x" }])
    await talk(async (say, a) => { const p = await prep(say, a), n = a.length; say({ do: "commit", nonce: p.nonce, action: "3" }, over); await wait(400); assert.equal(a.length, n); });
  assert.deepEqual(hits, []);
});
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
test("stopping the executor also ends its browser", async () => {
  start(); await find("Pay invoice");
  const ps = spawnSync("ps", ["-axo", "pid=,ppid="]); assert.equal(ps.status, 0);
  const browser = ps.stdout.toString().split("\n").map((l) => l.trim().split(/\s+/).map(Number)).find(([, parent]) => parent === child.pid)?.[0];
  assert.ok(browser && alive(browser), "the browser was not found while running");
  const code = new Promise((r) => child.once("exit", r));
  child.kill(); child.kill();
  assert.equal(await code, 0); assert.ok(!alive(browser));
});
test("a stop during startup leaves no browser behind", async () => {
  // The stand-in browser stops its parent as its very first act, before the executor could take over.
  const file = join(temp(), "pid");
  child = spawn("python3", ["guest/executor.py", "/bin/sh", "-c", `echo $$ > '${file}'; kill -TERM $PPID; exec sleep 30`],
    { env: { ...process.env, HANGARDIVE_STDIO: "1" }, stdio: ["pipe", "pipe", "inherit"] });
  const code = new Promise((r) => child.once("exit", r));
  child.stdin!.write(JSON.stringify({ key: "ab".repeat(32), run: "r" }) + "\n");
  assert.equal(await code, 0);
  const pid = Number(readFileSync(file, "utf8")); assert.ok(pid > 0); assert.ok(!alive(pid));
});
test("an unsure answer from the VM is unknown, a plain refusal is not", async () => {
  for (const [extra, want] of [[{ unsure: true }, "unknown"], [{}, "changed"]] as const) {
    const input = new PassThrough(), out = new PassThrough(); let hello: any;
    createInterface({ input: out }).on("line", (l) => {
      const m = JSON.parse(l); if (!hello) { hello = m; return; }
      const ask = JSON.parse(m.body), body = JSON.stringify(ask.do === "commit" ? { ok: false, why: "x", ...extra } : { ok: true, nonce: "n", facts: { label: "", role: "", type: "", secret: false, disabled: false, page: "", query: "", href: "", submits_to: "", form: [], dialog: "", near: "", same: "", choice: "" } });
      input.write(JSON.stringify({ run: m.run, seq: m.seq, body, mac: createHmac("sha256", Buffer.from(hello.key, "hex")).update(`guest|${m.run}|${m.seq}|${body}`).digest("hex") }) + "\n");
    });
    assert.equal((await new Guest(input, out).click("d", 1, async () => true)).result, want);
  }
});
