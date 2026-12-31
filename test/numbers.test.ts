// Bank and card numbers: what counts as one, and that no model gets one. The numbers are the public examples of banks and card companies.
import assert from "node:assert/strict";
import { test } from "node:test";
import { HIDDEN, marked, Numbers, numbersIn } from "../src/core/numbers.ts";

const ids = (s: string) => numbersIn(s).map((f) => f.id), over = (s: string) => new Numbers(() => []).over(s);
const IBANS = ["DE89 3704 0044 0532 0130 00", "GB82 WEST 1234 5698 7654 32", "FR14 2004 1010 0505 0001 3M02 606", "NO93 8601 1117 947", "CH93 0076 2011 6238 5295 7", "AT61 1904 3002 3457 3201", "NL91 ABNA 0417 1643 00", "MT84 MALT 0110 0001 2345 MTLC AST0 01S"];
const CARDS = ["4111 1111 1111 1111", "5555 5555 5555 4444", "3782 822463 10005", "3056 930902 5904", "6011 1111 1111 1117", "3530 1113 3330 0000", "2223 0031 2200 3222", "6759 6498 2643 8453"];

test("IBANs and cards are found in every usual way to write them", () => {
  for (const [all, name] of [[IBANS, "<IBAN 1>"], [CARDS, "<card number 1>"]] as const) for (const n of all) {
    const plain = n.replaceAll(" ", "");
    for (const way of [n, plain, n.replaceAll(" ", "-"), n.replaceAll(" ", "\u00a0"), n.replaceAll(" ", "\n"), n.replaceAll(" ", "%20"), n.replaceAll(" ", "+")]) {
      assert.deepEqual(ids(`Pay to ${way}, please`), [plain], way); assert.equal(over(`Pay to ${way}, please`), `Pay to ${name}, please`);
      assert.equal(over(way), name); assert.equal(over(`https://a.example/x?to=${way}&a=1`), `https://a.example/x?to=${name}&a=1`);
    }
    assert.equal(over(`to%3D${plain}%26a`), `to%3D${name}%26a`); assert.equal(over(`a%20${plain}%20b`), `a%20${name}%20b`);
  }
  for (const n of IBANS) assert.equal(over(`iban ${n.toLowerCase()}.`), "iban <IBAN 1>.");
});
test("numbers in an address are found with every usual sign between the groups", () => {
  for (const gap of [" ", "\u00a0", "\u202f", "\u2009", "\u2011", "\t", "-", "\u00ad"]) for (const [n, name] of [[IBANS[0], "<IBAN 1>"], [CARDS[0], "<card number 1>"]]) {
    const t = n.replaceAll(" ", gap); assert.equal(over(`?a=${encodeURIComponent(t)}&b=1`), `?a=${name}&b=1`, escape(gap)); if (gap === "-") for (const code of ["%2D", "%2B", "+"]) assert.equal(over(`?a=${n.replaceAll(" ", code)}&b=1`), `?a=${name}&b=1`);
  }
});
test("what stands right beside a number does not hide it from us", () => {
  assert.equal(over("IBANDE89 3704 0044 0532 0130 00Copy"), "IBAN<IBAN 1>Copy"); assert.equal(over("DE89 3704 0044 0532 0130 00 BIC COBADEFFXXX"), "<IBAN 1> BIC COBADEFFXXX");
  assert.equal(over("DE89 3704 0044 0532 0130 00 1.250,00 EUR"), "<IBAN 1> 1.250,00 EUR"); assert.equal(over("Visa4111111111111111Copy"), "Visa<card number 1>Copy");
  assert.equal(over("4111 1111 1111 1111 12/27 123"), "<card number 1> 12/27 123"); assert.equal(over("2 4111 1111 1111 1111 3"), "2 <card number 1> 3");
});
test("the same number keeps its name, others get another one", () => {
  const n = new Numbers(() => []), x = { a: [IBANS[0], 7, null], b: { c: `${IBANS[1]} and ${CARDS[0]}` } };
  assert.deepEqual(n.over(x), { a: ["<IBAN 1>", 7, null], b: { c: "<IBAN 2> and <card number 1>" } }); assert.equal(n.over(IBANS[0].replaceAll(" ", "")), "<IBAN 1>"); assert.equal(n.over(CARDS[1]), "<card number 2>");
  assert.equal(x.a[0], IBANS[0], "what the app itself uses stays as it was"); assert.ok(n.hides(x)); assert.ok(!n.hides({ a: "nothing", b: [1] }));
});
test("other numbers stay, also those that only look alike", () => {
  for (const t of ["DE89 3704 0044 0532 0130 01", "4111 1111 1111 1112", "DE12", "Order 1234567890123456", "+49 30 901820 1234", "1767139200000", "0000 0000 0000 0000", "0.4111111111111111", "94111111111111111", "41111111111111110000", "2019 2020 2021 2022", "4111 11 1111 111111", "there is 26 of them and at 20 we go on to 1000 more",
    "ISBN 978-3-16-148410-0", "8c4c7f1e-de89-4704-a044-053201300012", "2026-12-31T02:49:41.123456789Z", ""]) assert.equal(over(t), t);
});
test("a number the person wrote into the job is not hidden, however the page writes it", () => {
  let words = [`Pay 10 EUR to ${IBANS[0]}`]; const n = new Numbers(() => words);
  assert.equal(n.over(`${IBANS[0].replaceAll(" ", "")} or ${IBANS[1]}`), `${IBANS[0].replaceAll(" ", "")} or <IBAN 1>`); words = ["Pay"]; assert.equal(n.over(IBANS[0]), "<IBAN 2>");
});
test("a text with something hidden is recognised, also in an address", () => {
  for (const t of [over(IBANS[0]), `to ${over(CARDS[0])}.`, HIDDEN, "https://a.example/?q=%3CIBAN%201%3E", "?c=%3Ccard+number+2%3E"]) assert.ok(marked(t), t);
  for (const t of ["IBAN 1", "<b>IBAN</b>", "a card number"]) assert.ok(!marked(t), t);
});
test("a long page takes no time", () => {
  const start = performance.now(); over("DE12 3456 7890 1234 4111 2222 3333 4444 be 20 ".repeat(3000)); over("1".repeat(100000)); over("DE1 ".repeat(20000));
  const iban = (n: number) => { const b = String(n).padStart(18, "0"); return `DE${String(98n - BigInt(`${b}131400`) % 97n).padStart(2, "0")}${b}`; };
  const many = over(`${"DE89370400440532013000&".repeat(15000)}${"1234567890&".repeat(15000)}${Array.from({ length: 15000 }, (_, i) => iban(i + 1)).join("&")}`); assert.match(many, /<IBAN 15001>$/); assert.ok(performance.now() - start < 1500, `${performance.now() - start}`);
});
