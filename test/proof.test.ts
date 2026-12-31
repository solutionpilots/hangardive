// Quotes and confirmations: only what the app really got from a page counts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Pages, type Got, readProof, safeAddress, unproven } from "../src/core/proof.ts";
import { Numbers } from "../src/core/numbers.ts";
import { matters } from "../src/core/rules.ts";
import type { Facts, View } from "../src/core/guest.ts";

const page = (text: string, address = "https://shop.example/help", more: Partial<View> = {}) => ({ title: "", page: address, query: "?key=secret", doc: "d", text, elements: [], above: false, below: false, ...more }) as View;
/** The app got the page, and the model read it. */
const see = (p: Pages, v: View, got?: Got) => { p.saw(v); p.read(v, got); }, SHOP = ["https://shop.example"];
const quotes = (p: Pages, ...texts: string[]) => p.proof(texts.map((text) => ({ text, action: 0 }))).quotes;

test("a quote counts only if it stood on a page, and is shown as the page has it", () => {
  const p = new Pages(); see(p, page("Opening hours. Open on Sunday from 10 am – 6 pm, “last entry” at 5 pm.")); see(p, page("Tickets cost 15 € for adults", "https://shop.example/tickets"));
  assert.deepEqual(quotes(p, 'Open on Sunday  from 10 am - 6 pm, "last entry"', "Closed on Monday", "Tickets cost 15 €"), [{ text: "Open on Sunday from 10 am – 6 pm, “last entry”", at: "shop.example/help" }, { text: "Tickets cost 15 €", at: "shop.example/tickets" }]);
  assert.deepEqual(quotes(p, "Open on Sunday … at 5 pm", "", "at", "...."), []);
  assert.deepEqual(quotes(p, '"Tickets cost 15 € for adults."').map((q) => q.text), ["Tickets cost 15 € for adults"]);
});
test("a part of a word or of a number is no quote", () => {
  const p = new Pages(); see(p, page("Total 1,250.75 € unavailable at -15 degrees, 1 250 € for two, 3\u00a0100\u00a0000 people, ١٬٢٥٠ € 東京都庁の営業時間は九時から"));
  for (const no of ["250.75 €", "available at", "Total 1,250", "15 degrees", "250 € for two", "for two, 3", "100 000 people", "٢٥٠ €"]) assert.deepEqual(quotes(p, no), [], no);
  for (const yes of ["Total 1,250.75 €", "-15 degrees", "1 250 € for two", "3 100 000 people", "営業時間は九時"]) assert.equal(quotes(p, yes)[0]?.text, yes);
});
test("at most three quotes, none inside another one, and a long one is cut", () => {
  const p = new Pages(); see(p, page(`One two three. Four five six. Seven eight nine. Ten eleven twelve. ${"word ".repeat(80)}`));
  assert.deepEqual(quotes(p, "Not there at all", "One two three", "two three", "Four five six", "Seven eight nine", "Ten eleven").map((q) => q.text), ["One two three", "Four five six", "Seven eight nine"]);
  const [q] = quotes(p, "word ".repeat(60)); assert.ok(q.text.length <= 200 && q.text.endsWith("word…"));
});
test("a quote from an embedded page has its address, and signs nobody sees are gone", () => {
  const p = new Pages(); see(p, page("Around", "https://shop.example/", { frames: [{ page: "https://pay.example/terms", text: "Re\u00adturns within\u202e 30 days" }] }));
  assert.deepEqual(quotes(p, "Returns within 30 days"), [{ text: "Returns within 30 days", at: "pay.example/terms" }]);
});
test("what the agent typed is not the word of the website", () => {
  const p = new Pages(); p.wrote("Your order was placed"); p.did("Clicked “Send”", true, SHOP); see(p, page("You wrote: Your order was placed"));
  assert.deepEqual(p.proof([{ text: "your order was placed", action: 0 }, { text: "order was placed", action: 1 }, { text: "Your order was placed", action: 0 }]), { quotes: [], deeds: [{ step: "Clicked “Send”", sure: true, confirmed: null }], more: 0 });
});
test("carried out, confirmed and open are three things", () => {
  const p = new Pages(); see(p, page("Contact us")); assert.deepEqual(p.open(), []); p.did("Clicked “Send”", true, SHOP); see(p, page("Your message was sent"));
  p.did("Clicked “Save”", true, SHOP); see(p, page("Settings")); p.did("Pressed Enter in “Name”, but the form was not sent", false, SHOP); see(p, page("Settings of the shop"));
  assert.deepEqual(p.open().map((a) => a.n), [1, 2, 3]);
  const all = p.proof([{ text: "Your message was sent.", action: 1 }, { text: "Your settings were saved", action: 2 }]);
  assert.deepEqual(all.deeds.map((d) => [d.sure, d.confirmed?.text ?? null]), [[true, "Your message was sent"], [true, null], [false, null]]); assert.equal(unproven(all), false);
  assert.deepEqual(p.open(), []); assert.deepEqual(p.proof(), { quotes: [], deeds: [], more: 0 }); assert.equal(unproven(p.proof()), true);      // the next answer has its own
});
test("words confirm a step only if they are new after it and belong to no later one", () => {
  const says = (text: string, ...course: ((p: Pages) => void)[]) => { const p = new Pages(); for (const f of course) f(p); return p.proof([{ text, action: 1 }]).deeds[0].confirmed?.text ?? null; };
  const saw = (t: string, address?: string, more?: Partial<View>) => (p: Pages) => see(p, page(t, address, more)), did = (p: Pages) => p.did("Clicked “Order”", true, SHOP), handed = (p: Pages) => p.moved();
  assert.equal(says("Order placed", saw("Cart"), did, saw("Cart"), saw("Order placed")), "Order placed");
  assert.equal(says("Order placed", saw("Order placed", "https://shop.example/old"), did, saw("Order placed")), null);
  assert.equal(says("Order placed", saw("ORDER PLACED"), did, saw("Order placed")), null);
  assert.equal(says("Order placed", saw("Cart"), did, did, saw("Order placed")), null);
  assert.equal(says("Order placed", saw("Cart"), did, handed, handed, saw("Order placed")), null);
  assert.equal(says("Order placed", handed, saw("Cart"), did, saw("Order placed"), handed), "Order placed");
  assert.equal(says("Order placed", saw("Cart", undefined, { cut: true }), did, saw("Order placed")), null);            // it may have stood further down
  assert.equal(says("Order placed", saw("Cart", undefined, { cut: true }), did, saw("Order placed", "https://shop.example/done", { doc: "e" })), "Order placed");
  assert.equal(says("Order placed", saw("Cart", undefined, { cut: true }), did, saw("Order placed", "https://shop.example/done")), null);      // the same document under another address
  assert.equal(says("Order placed", saw("Cart"), (p) => p.did("Clicked “Order”, but the form was not sent", false, SHOP), saw("Order placed")), null);
  assert.equal(says("Order placed", saw("Cart"), (p) => p.did("Clicked “Order”", true, null), saw("Order placed")), null);      // nobody knows what the page said right before
  assert.equal(says("Order placed", saw("Cart"), did, (p) => p.saw(page("Order placed")), handed, saw("Order placed")), "Order placed");      // it was there before the next step, the model read it later
  assert.equal(says("Order placed", saw("Cart"), did, (p) => p.saw(page("Order placed"))), null);      // the model never read it
});
test("another website confirms nothing, unless the step leads there", () => {
  const run = (...sites: string[]) => { const p = new Pages(); see(p, page("Cart")); p.did("Clicked “Pay”", true, sites); see(p, page("Order placed", "https://pay.example/order", { doc: "e" })); return p.proof([{ text: "Order placed", action: 1 }]).deeds[0].confirmed?.at ?? null; };
  assert.equal(run(...SHOP), null); assert.equal(run(...SHOP, "https://pay.example"), "pay.example/order");
});
test("an embedded page of another website confirms nothing, one of the same website does", () => {
  const run = (frame: string) => { const p = new Pages(); see(p, page("Cart")); p.did("Clicked “Pay”", true, SHOP); see(p, page("Payment failed", undefined, { frames: [{ page: frame, text: "Order placed" }] })); return p.proof([{ text: "Order placed", action: 1 }]).deeds[0].confirmed; };
  assert.equal(run("https://forum.example/demo"), null); assert.deepEqual(run("https://shop.example/status"), { text: "Order placed", at: "shop.example/status" });
});
test("words with something the agent typed do not confirm a step", () => {
  const p = new Pages(); p.wrote("Order placed"); p.wrote("Anna"); p.did("Clicked “Send”", true, SHOP); see(p, page("You entered: Order placed. Message sent to Anna. Preview: autoOrder placed"));
  const says = (text: string) => { const q = Object.assign(Object.create(Pages.prototype), structuredClone({ ...p })) as Pages; return q.proof([{ text, action: 1 }]).deeds[0].confirmed?.text ?? null; };
  assert.equal(says("You entered: Order placed"), null); assert.equal(says("Order placed"), null); assert.equal(says("Preview: autoOrder placed"), null); assert.equal(says("Message sent to Anna"), null); assert.equal(says("Message sent"), "Message sent");
});
test("only what the model read is a quote", () => {
  const p = new Pages(); see(p, page("The first part. The second part"), { text: "The first part. " }); assert.deepEqual(quotes(p, "The second part", "The first part").map((q) => q.text), ["The first part"]);
  const f = page("Shop", undefined, { sight: "On the screen only", frames: [{ page: "https://a.example/", text: "In a frame" }] }), l = new Pages(); see(l, f, { text: "Shop" }); assert.deepEqual(quotes(l, "On the screen only", "In a frame"), []);
  see(l, f, {}); assert.deepEqual(quotes(l, "On the screen only", "In a frame"), []); see(l, f); assert.equal(quotes(l, "On the screen only", "In a frame").length, 2);
  const o = new Pages(); o.saw(page("Tickets cost 15 €")); assert.deepEqual(quotes(o, "Tickets cost 15 €"), []); o.read(page("Tickets cost 15 €")); assert.equal(quotes(o, "Tickets cost 15 €").length, 1);
});
test("the same words on several pages have the address they share, and none on several websites", () => {
  const p = new Pages(); for (const a of ["https://shop.example/tickets/day", "https://shop.example/tickets/week"]) see(p, page(`Refunds within 30 days ${a}`, a));
  assert.deepEqual(quotes(p, "Refunds within 30 days"), [{ text: "Refunds within 30 days", at: "shop.example/tickets" }]);
  see(p, page("Hotel. Refunds within 30 days", "https://hotel.example/terms")); assert.deepEqual(quotes(p, "Refunds within 30 days"), []); assert.equal(quotes(p, "Hotel. Refunds within 30 days")[0].at, "hotel.example/terms");
});
test("a login that comes in later is gone from the pages before it, also a piece of it", () => {
  const p = new Pages(); see(p, page("The password is s3cret-Abcd1234-xyz for now")); p.cover((t) => t.replaceAll("s3cret-Abcd1234-xyz", "<password>"));
  assert.deepEqual(quotes(p, "Abcd1234", "s3cret-Abcd1234-xyz"), []); assert.equal(quotes(p, "The password is <password>").length, 1);
  const long = "x1".repeat(40), o = new Pages(); see(o, page(`Code ${long} here. Read this. Hidden from the model`), { text: `Code ${long} here. Read this. ` }); assert.ok(o.cover((t) => t.replaceAll(long, "<password>")));
  assert.deepEqual(quotes(o, "Hidden from the model", "Hidden", "Read this").map((q) => q.text), ["Read this"]); assert.equal(o.cover((t) => t), null);
});
test("a quote below an earlier answer goes, too, if it was a piece of a login", () => {
  const p = new Pages(); see(p, page("The password is s3cret-Abcd1234-xyz for now. Open on Sunday")); p.did("Clicked “Send”", true, SHOP); see(p, page("Sent with Abcd1234 today"));
  const was = p.proof([{ text: "Abcd1234", action: 0 }, { text: "Open on Sunday", action: 0 }, { text: "Sent with", action: 1 }]); assert.equal(was.quotes.length, 2);
  see(p, page("Abcd1234 stands here, too", "https://news.example/")); const now = p.cover((t) => t.replaceAll("s3cret-Abcd1234-xyz", "<password>"))!(was); assert.deepEqual(now.quotes.map((q) => q.text), ["Open on Sunday"]); assert.equal(now.deeds[0].confirmed!.text, "Sent with");
});
test("words further down that the model never read do not save an earlier quote", () => {
  const p = new Pages(); see(p, page("The password is berry-2026-plum. Read this. Copyright 2026"), { text: "The password is berry-2026-plum. Read this." }); const was = p.proof([{ text: "2026", action: 0 }, { text: "Read this", action: 0 }]); assert.equal(was.quotes.length, 2);
  assert.deepEqual(p.cover((t) => t.replaceAll("berry-2026-plum", "<password>"))!(was).quotes.map((q) => q.text), ["Read this"]);
});
test("a search that does not come to its end shows nothing, and two websites that look alike are two", () => {
  const p = new Pages(); see(p, page("Order placed today", "https://one.example/")); see(p, page("xOrder placed todayx ".repeat(100_001), "https://two.example/")); assert.deepEqual(quotes(p, "Order placed today"), []);
  const o = new Pages(); for (const h of ["abc123def456", "def456abc123"]) see(o, page("Refunds within 30 days", `https://${h}.files.example/`)); assert.deepEqual(quotes(o, "Refunds within 30 days"), []);
});
test("a page with endless places for a quote does not hold up the app", () => {
  const p = new Pages(); for (let i = 0; i < 400; i++) see(p, page(`${i} ${"xabcdx abcdx ".repeat(900)}`, `https://shop.example/${i}`));
  const start = performance.now(); assert.deepEqual(quotes(p, ...Array.from({ length: 25 }, (_, i) => ["abcd", "bcdx a", "abcdx x", "cdx ab", "bcdx"][i % 5] + (i > 4 ? `${i}` : ""))), []); assert.ok(performance.now() - start < 2500, `${performance.now() - start} ms`);
});
test("a claim for a step that is not there is an ordinary quote, and long lists are cut", () => {
  const p = new Pages(); see(p, page("Open on Sunday")); assert.equal(p.proof([{ text: "Open on Sunday", action: 4 }]).quotes.length, 1);
  for (let i = 0; i < 25; i++) p.did(`Step ${i}`, true, SHOP); const { deeds, more } = p.proof(); assert.deepEqual([deeds.length, more, deeds.at(-1)!.step], [20, 5, "Step 24"]);
});
const IBAN = "DE89 3704 0044 0532 0130 00", OTHER = "GB82 WEST 1234 5698 7654 32", CARD = "4111 1111 1111 1111";
/** The app gets the page with its numbers, the model the same with names for them. */
const both = (words: string[] = []) => { const n = new Numbers(() => words), p = new Pages(n); return { n, p, see: (v: View, got?: (v: View) => Got) => { const given = n.over(v); p.saw(v); p.read(v, got?.(given), given); } }; };
test("a quote with the name of a hidden number is looked up in the page as it is, and the person sees the number", () => {
  const { n, p, see } = both(); see(page(`Pay to ${IBAN} by Friday. Or by ${CARD}. Not to ${OTHER}`));
  assert.deepEqual(quotes(p, "Pay to <IBAN 1> by Friday", "by <card number 1>.", "Not to <IBAN 2>").map((q) => q.text), [`Pay to ${IBAN} by Friday`, `by ${CARD}.`, `Not to ${OTHER}`]);
  assert.deepEqual(quotes(p, "Pay to <IBAN 2> by Friday", "Pay to <IBAN 7> by Friday", "Pay to <card number 1>", "3704 0044 0532"), [], "another number, or a part of one, did not stand there");
  assert.deepEqual(quotes(p, `Pay to ${IBAN.replaceAll(" ", "")} by`).map((q) => q.text), [`Pay to ${IBAN} by`], "however it is written");
  assert.deepEqual(n.over(p.proof([{ text: "Pay to <IBAN 1>", action: 0 }])).quotes[0].text, "Pay to <IBAN 1>");
  const own = both([IBAN]); own.see(page(`Pay to ${IBAN} by Friday`)); assert.deepEqual(quotes(own.p, `Pay to ${IBAN} by`).map((q) => q.text), [`Pay to ${IBAN} by`], "one the person wrote themself has no name");
});
test("a quote never begins where the number in it would no longer be known as one", () => {
  for (const [code, number] of [["%20", IBAN], ["%09", CARD]]) {
    const { n, p, see } = both(); see(page("Bill")); p.did("Clicked “Send”", true, SHOP); see(page(`Open pay?to=${code}${number} to pay`)); const name = n.over(number), claim = (text: string) => p.proof([{ text, action: 0 }, { text, action: 1 }]);
    const bad = claim(`${code.slice(1)}${name} to pay`); assert.deepEqual(bad.quotes, []); assert.equal(bad.deeds[0].confirmed, null);
    for (const [quote, is] of [[`pay?to=${code}${name} to pay`, `pay?to=${code}${number} to pay`], [`${name} to pay`, `${number} to pay`]]) { const [q] = claim(quote).quotes; assert.equal(q.text, is); assert.ok(!n.over(q.text).includes(number)); }
  }
});
test("a page with endless places where a number would be cut does not hold up the app", () => {
  const { p, see } = both(); for (let i = 0; i < 8; i++) see(page(`${i} ${`%20${CARD} `.repeat(550)}`, `https://shop.example/${i}`)); const text = `${"20<card number 1> %".repeat(40)}20<card number 1>`;
  const start = performance.now(); assert.deepEqual(quotes(p, ...Array.from({ length: 25 }, () => text)), []); assert.ok(performance.now() - start < 1000, `${performance.now() - start} ms`);
});
test("a page that writes such a name itself is no source for the number, and hides nothing the model has not read", () => {
  const { p, see } = both(); see(page(`Pay to ${IBAN}`)); see(page("We confirm <IBAN 1> as paid", "https://shop.example/fake")); assert.deepEqual(quotes(p, "We confirm <IBAN 1>"), []);
  const cut = both(); cut.see(page(`${IBAN} and ${CARD} first. Then the rest`), (v) => ({ text: v.text.slice(0, v.text.indexOf(" Then")) })); assert.deepEqual(quotes(cut.p, "Then the rest", "<card number 1> first", "the rest").map((q) => q.text), [`${CARD} first`]);
});
test("a number that was there before in another writing confirms nothing, a new one does, and typed ones do not", () => {
  const says = (before: string, after: string, text: string, typed = "") => { const { p, see } = both(typed ? [typed] : []); see(page(before)); if (typed) p.wrote(typed); p.did("Clicked “Send”", true, SHOP); see(page(after)); return p.proof([{ text, action: 1 }]).deeds[0].confirmed?.text ?? null; };
  assert.equal(says("Bill", `Sent to ${IBAN}`, "Sent to <IBAN 1>"), `Sent to ${IBAN}`); assert.equal(says(`Sent to ${IBAN.replaceAll(" ", "")}`, `Sent to ${IBAN}`, "Sent to <IBAN 1>"), null);
  assert.equal(says("Bill", `Sent to ${IBAN}`, `Sent to ${IBAN}`, IBAN.replaceAll(" ", "")), null); assert.equal(says("Bill", `Sent to ${IBAN}`, "Sent to", IBAN), "Sent to");
});
test("a long quote is never cut inside a number, so that it can still be hidden, and one with a number goes with a login, too", () => {
  for (let n = 150; n < 200; n++) { const { n: numbers, p, see } = both(), long = `${"a".repeat(n)} ${IBAN} and so on, much longer than a quote may be`; see(page(long)); const [q] = quotes(p, numbers.over(long)); assert.ok(q.text.length <= 200 && q.text.endsWith("…"), q.text); assert.ok(!/DE89/.test(numbers.over(q.text)), q.text); }
  const { p, see } = both(); see(page(`${IBAN} is safe. The password is berry-2026-plum, or ${CARD}`)); const was = p.proof([{ text: "<IBAN 1> is safe", action: 0 }, { text: "2026", action: 0 }, { text: "or <card number 1>", action: 0 }]); assert.equal(was.quotes.length, 3);
  assert.deepEqual(p.cover((t) => t.replaceAll("berry-2026-plum", "<password>"))!(was).quotes.map((q) => q.text), [`${IBAN} is safe`, `or ${CARD}`]); assert.equal(quotes(p, "or <card number 1>").length, 1);
});
test("of an address only the safe parts are shown", () => {
  for (const [a, b] of [
    ["https://www.example.com/opening-hours/2026/index.html?token=abc#x", "www.example.com/opening-hours/2026/index.html"], ["https://example.com/", "example.com"], ["http://example.com:8080/a", "example.com:8080/a"],
    ["https://example.com/reset/550e8400-e29b-41d4-a716-446655440000/form", "example.com/reset/…"], ["https://example.com/token/abcdefghijklmnop", "example.com/token/…"], ["https://example.com/en/invite/correct-horse-battery-staple/open", "example.com/en/invite/…"], ["https://example.com/share", "example.com/share"], ["https://example.com/reset-password/correct-horse-battery", "example.com/reset-password/…"], ["https://example.com/accessToken/correct-horse", "example.com/accessToken/…"], ["https://example.com/vitamin-d/dose", "example.com/vitamin-d/dose"], ["https://example.com/orders/1234567890", "example.com/orders/…"], ["https://example.com/call/0176-1234-5678", "example.com/call/…"],
    ["https://example.com/user/jane-doe/posts", "example.com/user/…/posts"], ["https://example.com/m/jane%40doe.example", "example.com/m/…"], ["https://example.com/s/dQwWgXcQ/aXbYcZdQ", "example.com/s/…"], ["https://example.com/x/%E0%A4%A", "example.com/x/…"],
    ["https://a1b2c3d4e5f6.files.example.com/x", "….files.example.com/x"], ["https://jane:pw@example.com/b", "example.com/b"], ["https://de.wikipedia.org/wiki/K%C3%B6ln", "de.wikipedia.org/wiki/Köln"], ["https://example.com/a/b/c/e/f/g/h", "example.com/a/b/c/e/f/g/…"],
    ["file:///work/fixture.html", ""], ["data:text/html,secret", ""], ["nonsense", ""]]) { assert.equal(safeAddress(a), b); assert.equal(readProof({ quotes: [{ text: "Sent", at: b }], deeds: [] })!.quotes[0].at, b); }
});
test("a saved list gives back only what has the right form", () => {
  const good = { quotes: [{ text: "a", at: "b" }], deeds: [{ step: "s", sure: true, confirmed: { text: "c", at: "" } }, { step: "t", sure: false, confirmed: null }], more: 2 };
  assert.deepEqual(readProof(JSON.parse(JSON.stringify(good))), good);
  assert.deepEqual(readProof({ quotes: [{ text: 5, at: "" }, null], deeds: [{ step: "s", sure: "yes", confirmed: { text: "x" } }, {}], more: "9" }), { quotes: [], deeds: [{ step: "s", sure: false, confirmed: null }], more: 0 });
  const q = (text: string, at: string) => readProof({ quotes: [{ text, at }], deeds: [{ step: "s", sure: false, confirmed: { text: "Sent", at: "a.example" } }] })!;
  for (const [t, a] of [["", "a.example"], [" ", "a.example"], ["x".repeat(201), "a.example"], ["Sent", "https://a.example/x?token=secret"], ["Sent", "a.example/x?token=secret"], ["Sent", "jane@a.example"]]) assert.deepEqual(q(t, a).quotes, [], a);
  assert.deepEqual(q("Sent", "a.example/…/Köln"), { quotes: [{ text: "Sent", at: "a.example/…/Köln" }], deeds: [{ step: "s", sure: false, confirmed: null }], more: 0 });
  assert.equal(q("Sent", "a.example/reset/correct-horse-battery").quotes[0].at, "a.example/reset/…");
  for (const no of [undefined, null, "x", {}, { quotes: [] }]) assert.equal(readProof(no), undefined);
});
test("which steps have an effect", () => {
  const f = (x: Partial<Facts>) => ({ label: "", role: "button", type: "", page: "https://a.example/", query: "", href: "", submits_to: "", form: [], dialog: "", near: "", same: "", choice: "", ...x }) as Facts, click = { do: "click" } as const;
  assert.equal(matters(f({ label: "Pay" }), click, ["Paying"], "harmless"), true); assert.equal(matters(f({ label: "Send" }), click, ["Sending"], null), true); assert.equal(matters(f({ label: "Go" }), click, [], "important"), true);
  assert.equal(matters(f({ label: "Search" }), click, ["Sending"], "harmless"), false); assert.equal(matters(f({ label: "Next" }), click, ["A button that only says “Next”"], null), false); assert.equal(matters(f({ label: "More" }), click, [], "harmless"), false);
  assert.equal(matters(f({ label: "Accept all", dialog: "We use cookies" }), click, ["Accepting"], "important"), false); assert.equal(matters(f({ label: "Accept the offer" }), click, ["Accepting"], "important"), true);
  assert.equal(matters(f({ label: "Log in" }), click, ["Signing in", "Using a password"], "severe"), false); assert.equal(matters(f({ label: "Next", signin: "w:1" }), click, ["Using a password"], "severe"), false); assert.equal(matters(f({ label: "Register" }), click, ["Signing in"], "important"), true);
  for (const label of ["Register", "Sign up", "Registrieren"]) assert.equal(matters(f({ label, signin: "w:1" }), click, ["Signing in", "Using a password"], "severe"), true, label);      // e-mail and one password, as in a form for signing in
  assert.equal(matters(f({ label: "Note" }), { do: "type", text: "pay" }, [], "important"), false); assert.equal(matters(f({ label: "a.example" }), { do: "open", text: "https://a.example/" }, [], "important"), false); assert.equal(matters(f({ label: "a.example" }), { do: "open", text: "https://a.example/delete" }, ["Deleting"], "important"), true);
});
