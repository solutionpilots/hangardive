import assert from "node:assert/strict";
import { Numbers } from "../src/core/numbers.ts";
import { test } from "node:test";
import { readSaved } from "../src/app/saved.ts";
import { DEFAULTS } from "../src/core/models.ts";
import { edited, loginsAt, matchLogin, oneTimeCode, readLogin, readSite, Veil, type Login } from "../src/core/logins.ts";
import { judge, readMode } from "../src/core/rules.ts";
import type { Facts } from "../src/core/guest.ts";

const l: Login = { id: "1", name: "Shop", sites: ["https://shop.example"], source: "keychain", ref: "1" };
const f = (page: string, submits_to = "", choice = "password") => ({ page, submits_to, choice }) as Facts;
test("a login goes only to its own site, and only if the form sends there", () => {
  assert.equal(matchLogin([l], "Shop", f("https://shop.example/login")), l); assert.equal(matchLogin([l], "Shop", f("https://shop.example/login", "https://shop.example/do")), l);
  for (const x of [f("https://shop.example.evil.example/"), f("http://shop.example/"), f("https://www.shop.example/"), f("https://shop.example:444/"), f("https://shop.example/", "https://evil.example/"), f("https://shop.example/", "javascript:1"), f("https://shop.example/", "", "x"), f("file:///a")]) assert.equal(typeof matchLogin([l], "Shop", x), "string", JSON.stringify(x));
  assert.equal(typeof matchLogin([l], "Other", f("https://shop.example/")), "string");
  assert.deepEqual(loginsAt([l], "https://shop.example/x"), [{ name: "Shop" }]); assert.deepEqual(loginsAt([{ ...l, has: ["user", "code"] }], "https://shop.example/x"), [{ name: "Shop", has: ["user name", "one-time code"] }]); assert.deepEqual(loginsAt([l], "https://a.example/"), []);
});
test("what the settings accept", () => {
  assert.equal(readSite("shop.example/login?a=1"), "https://shop.example"); for (const s of ["http://shop.example", "ftp://x.example", "https://a:b@x.example", ""]) assert.throws(() => readSite(s), Error, s);
  assert.deepEqual(readLogin({ ...l, sites: ["shop.example", "https://shop.example/x"], secret: "x" }), l); assert.deepEqual(readLogin({ ...l, has: ["code", "x", "user"] }).has, ["user", "code"]);
  for (const bad of [{ ref: "--vault" }, { vault: "-x" }, { sites: [] }, { name: "" }, { name: "a\u202eb" }, { source: "x" }]) assert.throws(() => readLogin({ ...l, ...bad }));
});
test("one-time codes: the examples of RFC 6238", () => {
  const key = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  for (const [s, code] of [[59, "94287082"], [1111111109, "07081804"], [20000000000, "65353130"]] as const) { assert.equal(oneTimeCode(`otpauth://totp/a?secret=${key}&digits=8`, s * 1000), code); assert.equal(oneTimeCode(key, s * 1000), code.slice(2)); }
  for (const bad of ["", "1", "otpauth://totp/a", `otpauth://totp/a?secret=${key}&digits=50`]) assert.throws(() => oneTimeCode(bad));
});
test("the veil hides a password in capitals, too, also one that is the user name as well; a user name only as it is", () => {
  const v = new Veil(); v.add("straße-7", "password"); v.add("maximal", "user name"); assert.equal(v.over("STRASSE-7 Straße-7 straße-7 maximal Maximal"), "<password> <password> <password> <user name> Maximal");
  for (const names of [["user name", "password"], ["password", "user name"]]) { const w = new Veil(); for (const n of names) w.add("same-one", n); assert.equal(w.over("same-one SAME-ONE"), "<password> <password>", names.join()); }
  // Also in an address that is encoded twice, and in the words of the person, where a user name may stay.
  for (const names of [["user name", "password"], ["password", "user name"]]) { const w = new Veil(); for (const n of names) w.add("my pass&word", n); const t = "https://a.example/?p=my%2520pass%2526word"; assert.equal(w.over(t), "https://a.example/?p=<password>", names.join()); assert.equal(w.own(t), "https://a.example/?p=<password>", names.join()); }
});
test("the veil hides secrets everywhere, also inside addresses", () => {
  const v = new Veil(), x = { a: ["my p@ss word!", 1], b: { c: "https://a.example/?q=my%20p%40ss%20word!&r=my+p%40ss+word!" } }; assert.equal(v.over(x), x);
  v.add("my p@ss word!", "password"); v.add("bob", "user name"); v.add("bob@a.example", "user name");
  assert.ok(!/p@ss|p%40ss/.test(JSON.stringify(v.over(x)))); assert.equal(v.over("bob, bobby and bob@a.example"), "<user name>, bobby and <user name>"); assert.equal((v.over(x) as any).a[1], 1);
  assert.deepEqual(v.over({ query: "?u=1", text: "see https://a.example/x?user=bob#t now", href: "https://a.example/" }), { query: "?u=1", text: "see https://a.example/x?user=<user name>#t now", href: "https://a.example/" });
  v.add("se\u00adcret\ufe0f1", "password"); assert.equal(v.over("it is secret1"), "it is <password>");      // the text of a page comes without signs nobody sees
  v.add("a b(!'~c", "password"); assert.ok(!v.over(`x=${new URLSearchParams({ p: "a b(!'~c" })}`).includes("%7Ec"));
});
test("rules: a saved login always needs the person; Enter counts as the button; own words always ask", () => {
  const b = { label: "Search", role: "input", type: "text", secret: false, disabled: false, page: "https://a.example/", query: "", href: "", submits_to: "", form: [], dialog: "", near: "", same: "", choice: "" } as Facts;
  assert.deepEqual(judge(b, { do: "login", text: "Shop" }), { reasons: ["Using the saved login “Shop”"], heavy: true, repeat: false });
  assert.deepEqual(judge({ ...b, choice: "Search" }, { do: "enter" }).reasons, []); assert.equal(judge({ ...b, choice: "Pay now" }, { do: "enter" }).heavy, true);
  assert.equal(judge(b, { do: "confirm", text: "Really delete this?" }).heavy, true); assert.equal(judge(b, { do: "confirm", text: "Sure?" }).reasons.length, 1);
  assert.deepEqual(judge({ ...b, near: "Project Falcon" }, { do: "click" }, ["falcon"]).reasons, ["your word “falcon”"]); assert.deepEqual(judge(b, { do: "type", text: "for falcon" }, ["Falcon", " "]).reasons.length, 1);
});

test("damaged settings never make a job freer, and keep what can be read", () => {
  const login = { id: "1", name: "Shop", sites: ["https://shop.example"], source: "keychain", ref: "1" }, more = { browser: { mode: "only", only: [] }, logins: [login], words: ["project falcon"], clients: [{ name: "Tester", agreed: "x" }], token: "", mode: "usual", released: [] };
  const read = (change: object, cut = 0) => { const t = JSON.stringify({ settings: DEFAULTS, keys: {}, more: { ...more, ...change } }); return readSaved(t.slice(0, t.length - cut)); };
  assert.deepEqual([read({}).lost, read({}).more.mode], [[], "usual"]);
  for (const mode of ["usual", "all", "ask"]) for (let cut = 1; cut < 330; cut++) { const r = read({ mode }, cut); assert.equal(r.more.mode, "ask", String(cut)); assert.equal(r.more.browser.mode, "only", String(cut)); assert.ok(r.lost.length); }
  const cut = read({ mode: "ask" }, 20); assert.deepEqual([cut.more.words, cut.more.logins.length, cut.more.clients.length], [["project falcon"], 1, 1]);
  const bad = read({ logins: [{}, login] }); assert.deepEqual([bad.more.logins.map((l) => l.name), bad.more.words, bad.more.mode, bad.lost], [["Shop"], ["project falcon"], "ask", ["saved logins"]]);
  assert.deepEqual([read({ mode: "alll" }).more.mode, readMode("alll"), readMode(undefined)], ["ask", "ask", "usual"]); assert.equal(readSaved("not a file").more.mode, "ask");
  // A file from before there were modes, words or clients is whole. The reach of the browser was in every version.
  const old = readSaved(JSON.stringify({ settings: DEFAULTS, keys: {}, more: { browser: { mode: "internet", only: [] }, logins: [login] } })); assert.deepEqual([old.lost, old.more.mode, old.more.logins.length], [[], "usual", 1]);
});
test("changing a login keeps what was left empty, and never empties it", () => {
  const old = { user: "u", password: "p", code: "GEZDGNBVGY3TQOJQ" }, no = { user: "", password: "", code: "" };
  assert.deepEqual(edited(old, { ...no, password: "new" }, false), { ...old, password: "new" }); assert.deepEqual(edited(old, no, true), { ...old, code: "" });
  assert.deepEqual(edited(old, { ...no, code: "x" }, true), { ...old, code: "x" }); assert.throws(() => edited({ ...no, code: "x" }, no, false), /Enter a user name/);
});
test("in what the person wrote, passwords and codes are hidden and a user name stays", () => {
  const v = new Veil(), said = "Write to bob@a.example, not s3cret p@ss or 123456, https://a.example/?u=bob%40a.example&p=s3cret%20p%40ss"; assert.equal(v.own(said), said);
  v.add("bob@a.example", "user name"); v.add("s3cret p@ss", "password"); v.add("123456", "one-time code");
  const t = v.own([said])[0]; assert.match(t, /^Write to bob@a\.example, not <password> or <one-time code>, /); assert.match(t, /u=bob%40a\.example/); assert.ok(!/s3cret/.test(t), t); assert.ok(!v.over(said).includes("bob"));
});
test("a newer file without how much jobs ask or without the words that ask is damaged", () => {
  const more = { browser: { mode: "internet", only: [] }, logins: [], words: ["falcon"], clients: [], token: "", mode: "ask", released: [], base: { instructions: "", stay: false, remember: false }, spaces: [], links: [], opened: [] };
  const read = (change: object) => { const r = readSaved(JSON.stringify({ settings: DEFAULTS, keys: {}, more: { ...more, ...change } })); return [r.more.mode, r.lost]; };
  assert.deepEqual(read({}), ["ask", []]); assert.deepEqual(read({ mode: undefined }), ["ask", ["how much jobs ask"]]); assert.deepEqual(read({ mode: "usual", words: undefined }), ["ask", ["your own words that always ask"]]);
});
test("a user name or code that is a part of a bank number leaves nothing of the number behind", () => {
  const v = new Veil(), numbers = new Numbers(() => []), all = <T>(x: T) => v.over(x, "", numbers), iban = "DE89 3704 0044 0532 0130 00"; assert.equal(all(iban), "<IBAN 1>");      // also before any login is used
  v.add("3704", "user name"); v.add("1", "one-time code"); v.add("IBAN", "password");
  assert.equal(all(`To ${iban}, for 3704`), "To <IBAN 1>, for <user name>"); assert.deepEqual(all({ a: [`${iban} 1`] }), { a: ["<IBAN 1> <one-time code>"] }); assert.equal(v.over(iban), "DE89 <user name> 0044 0532 0130 00");
  assert.doesNotMatch(all("https://a.example/pay?to=DE89%203704%200044%200532%200130%2000&u=3704"), /0532|3704/);
  // The other way round: of a password with such a number in it nothing stays either.
  v.add("abc4111111111111111xyz", "password"); assert.equal(all("abc4111111111111111xyz 4111111111111111"), "<password> <card number 1>");
  // Nor of a password that ends or begins inside of one.
  const u = new Veil(); u.add("longPrivateX", "password"); u.add("X 4111", "user name"); assert.equal(u.over("longPrivateX 4111 1111 1111 1111", "", new Numbers(() => [])), "<password><user name><card number 1>");
  const w = new Veil(); w.add("mySecret 4111", "password"); w.add("1111 zY", "one-time code"); assert.equal(w.over("mySecret 4111 1111 1111 1111 and mySecret 4111", "", new Numbers(() => [])), "<password><card number 1> and <password>");
  assert.equal(w.over("4111 1111 1111 1111 zY", "", new Numbers(() => [])), "<card number 1><one-time code>"); assert.equal(w.over("mySecret 4111 1111 1111 1111", "", new Numbers(() => ["4111111111111111"])), "<password> 1111 1111 1111");
});
test("what the app keeps for the person has whole numbers, and gives the models the same as the page itself", () => {
  const iban = "DE89 3704 0044 0532 0130 00", card = "4111 1111 1111 1111", own = "GB82 WEST 1234 5698 7654 32", numbers = new Numbers(() => [own]), v = new Veil(), kept = <T>(x: T) => v.over(x, "", numbers, true), all = <T>(x: T) => v.over(x, "", numbers);
  assert.deepEqual(kept({ a: [iban] }), { a: [iban] }, "before any login is used"); v.add("3704", "user name"); v.add("mySecret 4111", "password"); v.add("1111 zY", "one-time code"); v.add("x5555555555554444x", "password"); v.add("5698", "user name");
  assert.equal(kept(`3704 to ${iban}`), `<user name> to ${iban}`); assert.equal(kept(`mySecret ${card} zY`), `<password>${card}<one-time code>`); assert.equal(kept("x5555555555554444x"), "<password>"); assert.equal(kept(own), "GB82 WEST 1234 <user name> 7654 32", "one the person wrote themself is not hidden, so nothing has to be left whole");
  for (const t of [`3704 to ${iban}`, `mySecret ${card} zY`, `${card} zY`, "x5555555555554444x", own, `https://a.example/${iban.replaceAll(" ", "%20")}?u=3704`]) { assert.equal(all(kept(t)), all(t), t); assert.equal(kept(kept(t)), kept(t), t); }
  // A page can have the very sign that stands for a number meanwhile.
  const sign = "\u{100000}"; for (const t of [`Pay 0${sign} / ${iban}`, `Pay a7${sign}7 ${iban}`]) { assert.equal(kept(t), t.replace(sign, "\ufffd")); assert.equal(all(kept(t)), all(t)); assert.equal(all(t), t.replace(sign, "\ufffd").replace(iban, "<IBAN 1>")); }
});
test("the limit of model calls: 500 unless the person chose another, and what cannot be read is said", () => {
  const read = (more: object) => { const r = readSaved(JSON.stringify({ settings: DEFAULTS, keys: {}, more: { browser: { mode: "internet", only: [] }, mode: "usual", logins: [], words: [], clients: [], token: "", released: [], ...more } })); return [r.more.calls, r.lost]; };
  assert.deepEqual(read({}), [500, []]); assert.deepEqual(read({ calls: 25 }), [25, []]); assert.equal(readSaved("not a file").more.calls, 500);
  for (const calls of [0, -1, 2.5, "25", null, 100001]) assert.deepEqual(read({ calls }), [500, ["the limit of model calls"]], JSON.stringify(calls));
});
test("the limit in money is off unless the person set one, and the prices they entered come back", () => {
  const read = (more: object) => { const r = readSaved(JSON.stringify({ settings: DEFAULTS, keys: {}, more: { browser: { mode: "internet", only: [] }, mode: "usual", logins: [], words: [], clients: [], token: "", released: [], ...more } })); return [r.more.money, r.more.prices, r.lost]; };
  assert.deepEqual(read({}), [null, {}, []]); assert.deepEqual(read({ money: null }), [null, {}, []]);
  assert.deepEqual(read({ money: 2.5, prices: { "p\nm": [0.5, 2] } }), [2.5, { "p\nm": [0.5, 2] }, []]);
  for (const money of [0, -1, "2", 10001]) assert.deepEqual(read({ money }), [null, {}, ["the limit in money"]], JSON.stringify(money));
  for (const prices of [{ x: [1] }, { x: [1, -1] }, { x: "1" }, []]) assert.deepEqual(read({ prices }), [null, {}, ["the prices you entered"]], JSON.stringify(prices));
});
