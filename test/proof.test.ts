// Quotes and confirmations: only what the app really got from a page counts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Pages, readProof, safeAddress, unproven } from "../src/core/proof.ts";
import { matters } from "../src/core/rules.ts";
import type { Facts, View } from "../src/core/guest.ts";

const page = (text: string, address = "https://shop.example/help", more: Partial<View> = {}) => ({ title: "", page: address, query: "?key=secret", doc: "d", text, elements: [], above: false, below: false, ...more }) as View;
const quotes = (p: Pages, ...texts: string[]) => p.proof(texts.map((text) => ({ text, action: 0 }))).quotes;

test("a quote counts only if it stood on a page, and is shown as the page has it", () => {
  const p = new Pages(); p.saw(page("Opening hours. Open on Sunday from 10 am – 6 pm, “last entry” at 5 pm.")); p.saw(page("Tickets cost 15 € for adults", "https://shop.example/tickets"));
  assert.deepEqual(quotes(p, 'Open on Sunday  from 10 am - 6 pm, "last entry"', "Closed on Monday", "Tickets cost 15 €"), [{ text: "Open on Sunday from 10 am – 6 pm, “last entry”", at: "shop.example/help" }, { text: "Tickets cost 15 €", at: "shop.example/tickets" }]);
  assert.deepEqual(quotes(p, "Open on Sunday … at 5 pm", "", "at", "...."), []);
  assert.deepEqual(quotes(p, '"Tickets cost 15 € for adults."').map((q) => q.text), ["Tickets cost 15 € for adults"]);
});
test("a part of a word or of a number is no quote", () => {
  const p = new Pages(); p.saw(page("Total 1,250.75 € unavailable at -15 degrees 東京都庁の営業時間は九時から"));
  for (const no of ["250.75 €", "available at", "Total 1,250", "15 degrees"]) assert.deepEqual(quotes(p, no), [], no);
  for (const yes of ["Total 1,250.75 €", "-15 degrees", "営業時間は九時"]) assert.equal(quotes(p, yes)[0]?.text, yes);
});
test("at most three quotes, none inside another one, and a long one is cut", () => {
  const p = new Pages(); p.saw(page(`One two three. Four five six. Seven eight nine. Ten eleven twelve. ${"word ".repeat(80)}`));
  assert.deepEqual(quotes(p, "Not there at all", "One two three", "two three", "Four five six", "Seven eight nine", "Ten eleven").map((q) => q.text), ["One two three", "Four five six", "Seven eight nine"]);
  const [q] = quotes(p, "word ".repeat(60)); assert.ok(q.text.length <= 200 && q.text.endsWith("word…"));
});
test("a quote from an embedded page has its address, and signs nobody sees are gone", () => {
  const p = new Pages(); p.saw(page("Around", "https://shop.example/", { frames: [{ page: "https://pay.example/terms", text: "Re\u00adturns within\u202e 30 days" }] }));
  assert.deepEqual(quotes(p, "Returns within 30 days"), [{ text: "Returns within 30 days", at: "pay.example/terms" }]);
});
test("what the agent typed is not the word of the website", () => {
  const p = new Pages(); p.wrote("Your order was placed"); p.did("Clicked “Send”", true); p.saw(page("You wrote: Your order was placed"));
  assert.deepEqual(p.proof([{ text: "your order was placed", action: 0 }, { text: "order was placed", action: 1 }, { text: "Your order was placed", action: 0 }]), { quotes: [], deeds: [{ step: "Clicked “Send”", sure: true, confirmed: null }], more: 0 });
});
test("carried out, confirmed and open are three things", () => {
  const p = new Pages(); p.saw(page("Contact us")); assert.deepEqual(p.open(), []); p.did("Clicked “Send”", true); p.saw(page("Your message was sent"));
  p.did("Clicked “Save”", true); p.saw(page("Settings")); p.did("Pressed Enter in “Name”, but the form was not sent", false); p.saw(page("Settings of the shop"));
  assert.deepEqual(p.open().map((a) => a.n), [1, 2, 3]);
  const all = p.proof([{ text: "Your message was sent.", action: 1 }, { text: "Your settings were saved", action: 2 }]);
  assert.deepEqual(all.deeds.map((d) => [d.sure, d.confirmed?.text ?? null]), [[true, "Your message was sent"], [true, null], [false, null]]); assert.equal(unproven(all), false);
  assert.deepEqual(p.open(), []); assert.deepEqual(p.proof(), { quotes: [], deeds: [], more: 0 }); assert.equal(unproven(p.proof()), true);      // the next answer has its own
});
test("words confirm a step only if they are new after it and belong to no later one", () => {
  const says = (text: string, ...course: ((p: Pages) => void)[]) => { const p = new Pages(); for (const f of course) f(p); return p.proof([{ text, action: 1 }]).deeds[0].confirmed?.text ?? null; };
  const saw = (t: string, address?: string, more?: Partial<View>) => (p: Pages) => p.saw(page(t, address, more)), did = (p: Pages) => p.did("Clicked “Order”", true), handed = (p: Pages) => p.handed();
  assert.equal(says("Order placed", saw("Cart"), did, saw("Cart"), saw("Order placed")), "Order placed");
  assert.equal(says("Order placed", saw("Order placed", "https://shop.example/old"), did, saw("Order placed")), null);
  assert.equal(says("Order placed", saw("ORDER PLACED"), did, saw("Order placed")), null);
  assert.equal(says("Order placed", saw("Cart"), did, did, saw("Order placed")), null);
  assert.equal(says("Order placed", saw("Cart"), did, handed, handed, saw("Order placed")), null);
  assert.equal(says("Order placed", handed, saw("Cart"), did, saw("Order placed"), handed), "Order placed");
  assert.equal(says("Order placed", saw("Cart", undefined, { cut: true }), did, saw("Order placed")), null);            // it may have stood further down
  assert.equal(says("Order placed", saw("Cart", undefined, { cut: true }), did, saw("Order placed", "https://shop.example/done")), "Order placed");
});
test("a claim for a step that is not there is an ordinary quote, and long lists are cut", () => {
  const p = new Pages(); p.saw(page("Open on Sunday")); assert.equal(p.proof([{ text: "Open on Sunday", action: 4 }]).quotes.length, 1);
  for (let i = 0; i < 25; i++) p.did(`Step ${i}`, true); const { deeds, more } = p.proof(); assert.deepEqual([deeds.length, more, deeds.at(-1)!.step], [20, 5, "Step 24"]);
});
test("of an address only the safe parts are shown", () => {
  for (const [a, b] of [
    ["https://www.example.com/opening-hours/2026/index.html?token=abc#x", "www.example.com/opening-hours/2026/index.html"], ["https://example.com/", "example.com"], ["http://example.com:8080/a", "example.com:8080/a"],
    ["https://example.com/reset/550e8400-e29b-41d4-a716-446655440000/form", "example.com/reset/…/form"], ["https://example.com/orders/1234567890", "example.com/orders/…"], ["https://example.com/call/0176-1234-5678", "example.com/call/…"],
    ["https://example.com/user/jane-doe/posts", "example.com/user/…/posts"], ["https://example.com/m/jane%40doe.example", "example.com/m/…"], ["https://example.com/s/dQwWgXcQ/aXbYcZdQ", "example.com/s/…"], ["https://example.com/x/%E0%A4%A", "example.com/x/…"],
    ["https://a1b2c3d4e5f6.files.example.com/x", "….files.example.com/x"], ["https://jane:pw@example.com/b", "example.com/b"], ["https://de.wikipedia.org/wiki/K%C3%B6ln", "de.wikipedia.org/wiki/Köln"], ["https://example.com/a/b/c/d/e/f/g", "example.com/a/b/c/d/e/f/…"],
    ["file:///work/fixture.html", ""], ["data:text/html,secret", ""], ["nonsense", ""]]) assert.equal(safeAddress(a), b);
});
test("a saved list gives back only what has the right form", () => {
  const good = { quotes: [{ text: "a", at: "b" }], deeds: [{ step: "s", sure: true, confirmed: { text: "c", at: "" } }, { step: "t", sure: false, confirmed: null }], more: 2 };
  assert.deepEqual(readProof(JSON.parse(JSON.stringify(good))), good);
  assert.deepEqual(readProof({ quotes: [{ text: 5, at: "" }, null], deeds: [{ step: "s", sure: "yes", confirmed: { text: "x" } }, {}], more: "9" }), { quotes: [], deeds: [{ step: "s", sure: false, confirmed: null }], more: 0 });
  for (const no of [undefined, null, "x", {}, { quotes: [] }]) assert.equal(readProof(no), undefined);
});
test("which steps have an effect", () => {
  const f = (x: Partial<Facts>) => ({ label: "", role: "button", type: "", page: "https://a.example/", query: "", href: "", submits_to: "", form: [], dialog: "", near: "", same: "", choice: "", ...x }) as Facts, click = { do: "click" } as const;
  assert.equal(matters(f({ label: "Pay" }), click, ["Paying"], "harmless"), true); assert.equal(matters(f({ label: "Send" }), click, ["Sending"], null), true); assert.equal(matters(f({ label: "Go" }), click, [], "important"), true);
  assert.equal(matters(f({ label: "Search" }), click, ["Sending"], "harmless"), false); assert.equal(matters(f({ label: "Next" }), click, ["A button that only says “Next”"], null), false); assert.equal(matters(f({ label: "More" }), click, [], "harmless"), false);
  assert.equal(matters(f({ label: "Accept all", dialog: "We use cookies" }), click, ["Accepting"], "important"), false); assert.equal(matters(f({ label: "Accept the offer" }), click, ["Accepting"], "important"), true);
  assert.equal(matters(f({ label: "Log in" }), click, ["Signing in", "Using a password"], "severe"), false); assert.equal(matters(f({ label: "Next", signin: "w:1" }), click, ["Using a password"], "severe"), false); assert.equal(matters(f({ label: "Register" }), click, ["Signing in"], "important"), true);
  assert.equal(matters(f({ label: "Note" }), { do: "type", text: "pay" }, [], "important"), false); assert.equal(matters(f({ label: "a.example" }), { do: "open", text: "https://a.example/" }, [], "important"), false); assert.equal(matters(f({ label: "a.example" }), { do: "open", text: "https://a.example/delete" }, ["Deleting"], "important"), true);
});
