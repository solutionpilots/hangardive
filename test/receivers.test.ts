// Which website gets what the agent enters: what counts as a receiver, and which addresses are the words of the person.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Facts } from "../src/core/guest.ts";
import { lasting, readReceiver, readReceivers, receivers, written } from "../src/core/receivers.ts";

const f = (x: Partial<Facts>): Facts => ({ label: "", role: "", type: "", secret: false, disabled: false, page: "https://a.example/x", query: "", href: "", submits_to: "", form: [], dialog: "", near: "", same: "", choice: "", ...x });
const type = (x: Partial<Facts>, text = "hi") => receivers(f(x), { do: "type", text }), send = (x: Partial<Facts>) => receivers(f(x), { do: "click" });

test("typing: the page of the field, and where its form sends if that is elsewhere", () => {
  assert.deepEqual(type({ goes: "" }), ["https://a.example"]); assert.deepEqual(type({ goes: "https://a.example/other" }), ["https://a.example"]);
  assert.deepEqual(type({ goes: "https://www.a.example/" }), ["https://a.example", "https://www.a.example"]); assert.deepEqual(type({ goes: "https://a.example:8443/" }), ["https://a.example", "https://a.example:8443"]);
  assert.deepEqual(type({ top: "https://b.example/", goes: "" }), ["https://a.example"], "embedded: the page of the field");
  assert.deepEqual(receivers(f({ goes: "" }), { do: "choose", text: "Berlin" }), ["https://a.example"]); assert.deepEqual(type({ goes: "" }, ""), []); for (const [choice, to] of [["", []], ["b-1", ["https://a.example"]]] as const) assert.deepEqual(receivers(f({ goes: "", choice }), { do: "choose", text: "" }), to, "an entry without a name");
  assert.deepEqual(type({ goes: "mailto:x@b.example" }), ["https://a.example", "mailto:x@b.example"]); assert.deepEqual(type({ goes: "javascript:go()" }), ["https://a.example"]);
  assert.deepEqual(type({}), ["https://a.example", "an unknown address"], "the VM did not say where: strict");
  assert.deepEqual(receivers(f({}), { do: "login", text: "Shop" }), []);
});
test("sending: only with text in the form, or if it carries anything on to another website", () => {
  assert.deepEqual(send({}), []); assert.deepEqual(send({ submits_to: "https://a.example/s", texts: [], form: [["token", "7"]] }), []);
  assert.deepEqual(send({ submits_to: "https://a.example/s", texts: [["q", "hi"]] }), ["https://a.example"]); assert.deepEqual(send({ submits_to: "https://a.example/s" }), ["https://a.example"], "no answer counts as text");
  assert.deepEqual(send({ submits_to: "https://b.example/s", texts: [], form: [["token", "7"]] }), ["https://a.example", "https://b.example"]);
  assert.deepEqual(send({ submits_to: "https://b.example/s", texts: [], form: [["token", ""], ["box", "false"]] }), []);
  assert.deepEqual(receivers(f({ submits_to: "https://b.example/s", texts: [["q", "hi"]] }), { do: "enter" }), ["https://a.example", "https://b.example"]);
  assert.deepEqual(send({ goes: "https://b.example/s", texts: [["q", "hi"]] }), ["https://a.example", "https://b.example"], "through the label of a button");
  assert.deepEqual(receivers(f({ goes: "", submits_to: "https://b.example/s" }), { do: "enter" }), [], "a form that only closes a dialog");
  assert.deepEqual(receivers(f({ href: "https://c.example/?q=1" }), { do: "open", text: "" }), ["https://c.example"]);
});
test("the list takes exact websites with https, and nothing wider", () => {
  assert.deepEqual(readReceivers([" Example.com ", "https://example.com/path", "shop.example:8443", "intranet", ""]), ["https://example.com", "https://shop.example:8443", "https://intranet"]);
  for (const x of ["*.example.com", "http://example.com", "http://localhost:3000", "", "two words", "ftp://a.example", 7, null]) assert.throws(() => readReceiver(x), /cannot be used/, String(x));
  assert.throws(() => readReceivers(Array.from({ length: 201 }, (_, i) => `a${i}.example`)), /at most 200/);
  for (const [site, is] of [["https://a.example", true], ["http://a.example", false], ["http://localhost:3000", false], ["mailto:x@a.example", false], ["an unknown address", false], ["about:srcdoc", false]] as const) assert.equal(lasting(site), is, site);
});
test("the addresses of the person are exactly those they wrote", () => {
  const all = written(["Look at https://a.example/x?q=1, then (www.b.example/y). And c.example!", "“https://d.example/z”"]);
  for (const x of ["https://a.example/x?q=1", "https://www.b.example/y", "https://c.example/", "https://d.example/z"]) assert.ok(all.has(x), x);
  for (const x of ["https://a.example/", "https://a.example/x", "https://a.example/x?q=2", "http://c.example/", "https://b.example/y", "https://x.c.example/"]) assert.ok(!all.has(x), x);
  assert.equal(written(["Ask bob@mail.example about https://u:p@a.example/ and 3.5"]).has("https://mail.example/"), false); assert.ok(!written(["https://u:p@a.example/"]).has("https://a.example/"));
});
