import assert from "node:assert/strict";
import { test } from "node:test";
import { judge, sameAction } from "../src/core/rules.ts";
import { ticks, type Facts } from "../src/core/guest.ts";

const f = (x: Partial<Facts>): Facts => ({ label: "", role: "button", type: "", secret: false, disabled: false, page: "https://a.example/", query: "", href: "", submits_to: "", form: [], dialog: "", near: "", same: "", choice: "", ...x });
const HEAVY: Partial<Facts>[] = [
  { label: "Pay invoice" }, { label: "Zahlungspflichtig bestellen" }, { label: "Jetzt kaufen" }, { label: "LÖSCHEN" }, { label: "Konto endgültig löschen" }, { label: "Delete" },
  { label: "OK", dialog: "Delete 3 files?" }, { label: "Weiter", near: "Betrag 20 € überweisen" }, { label: "", near: "Entfernen" }, { label: "Details", href: "https://a.example/item?do=delete&id=4" },
  { label: "Go on", submits_to: "https://a.example/api/removeUser" }, { label: "Abo kündigen" }, { label: "Change e-mail", href: "/x/delete%20me" }, { label: "Passwort ändern" },
  { label: "Weiter", form: [["user", "me"], ["pw", "<secret>"]] }, { label: "Reset  Password" },
  { label: "Confirm", near: "Pay invoice Confirm" }, { label: "Ja, bitte", near: "Datei löschen? Ja, bitte" }, { label: "Send money" }, { label: "Confirm deletion" }, { label: "Change e-mail" }, { label: "Close my account" }, { label: "Update your password" }, { label: "Confirm your order" }, { label: "E-Mail-Adresse ändern" }, { label: "Mein Konto schließen" }, { label: "Upgrade now" }, { label: "Rechnung begleichen" }, { label: "Abo beenden" }, { label: "Konto schliessen" }, { label: "Disable two-step verification" }, { label: "Cancel my trial" }, { label: "Geld senden" },
  { label: "Änderungen speichern", submits_to: "https://a.example/profile", form: [["email", "new@a.example"]] }, { label: "Save", form: [["email", "new@a.example"]] }, { label: "Place your order" }, { label: "Go", submits_to: "https://a.example/x", form: [["action", "delete"], ["id", "4"]] },
];
const LIGHT: [Partial<Facts>, string][] = [[{ label: "Absenden" }, "Sending"], [{ label: "Accept all" }, "Accepting"], [{ label: "Anmelden" }, "Signing in"], [{ label: "Choose", type: "file" }, "Uploading"], [{ label: "OK" }, "A button that only says “OK”"], [{ label: "Save", form: [["title", "My note"]] }, "A button that only says “Save”"], [{ label: "" }, "A button without a name"], [{ label: "🗑" }, "A button that only says “🗑”"]];

for (const x of HEAVY) test(`needs Touch ID: ${JSON.stringify(x)}`, () => assert.equal(judge(f(x)).heavy, true));
for (const [x, why] of LIGHT) test(`asks: ${JSON.stringify(x)}`, () => assert.deepEqual(judge(f(x)), { reasons: [why], heavy: false, repeat: !why.startsWith("A button") && !["Absenden", "Accept all"].includes(x.label!) }));
test("words that only begin like a dangerous one ask for no rule, the dangerous ones still do", () => {
  for (const label of ["Dropdown (select)", "Drop-down menus", "DropDownList1", "Dropbox", "Drop-off points", "Wireless headphones", "Wireframes", "Biden", "Bidirectional", "Postcode", "Postal address", "Posters", "Important information", "Signal", "Significant changes"])
    assert.deepEqual(judge(f({ label })).reasons, [], label);
  for (const [label, reason] of [["Drop table", "Deleting"], ["Drop", "Deleting"], ["Drop box 3", "Deleting"], ["Drop off the waitlist", "Deleting"], ["Drop off this shift", "Deleting"], ["Drop down to Basic", "Deleting"], ["Drop down by one tier", "Deleting"], ["Drop down 2 levels", "Deleting"], ["Drop down my subscription", "Deleting"], ["BIDNOW", "Paying"], ["Wired funds", "Paying"], ["Postcard to client", "Sending"], ["Dropped", "Deleting"], ["Wire funds", "Paying"], ["Wire transfer", "Paying"], ["Bid now", "Paying"], ["Bids", "Paying"], ["Place bid", "Paying"], ["Post", "Sending"], ["Posting", "Sending"], ["Import file", "Uploading"], ["Import another", "Uploading"], ["Sign", "Accepting"], ["Sign document", "Accepting"], ["Add signature", "Accepting"]])
    assert.ok(judge(f({ label })).reasons.includes(reason), label);
  for (const x of [{ label: "Place", submits_to: "https://a.example/bidnow" }, { label: "Switch to Basic", submits_to: "https://a.example/plan/drop-down-to-basic" }, { label: "Change plan", form: [["action", "drop-down"]] as [string, string][] }, { label: "Leave waitlist", submits_to: "https://a.example/waitlist/drop-off" }]) assert.ok(judge(f(x)).heavy, x.label);
  assert.ok(judge(f({ label: "Place", submits_to: "https://a.example/auction", form: [["bidamount", "150"]] })).heavy);
  // A form with a dropdown in it is sent, nothing is deleted.
  assert.deepEqual(judge(f({ label: "Submit", submits_to: "https://a.example/done", form: [["Dropdown (select)", "Two"], ["Postcode", "1150"]] })), { reasons: ["Sending"], heavy: false, repeat: true });
});
test("signs nobody sees do not hide a word, in a label, an address, an own word or a choice", () => {
  for (const c of ["\u00ad", "\u034f", "\u200b", "\u2064", "\ufe0f", "\u{e0020}", "\u0001"]) {
    const at = `U+${c.codePointAt(0)!.toString(16)}`;
    for (const x of [{ label: `Lö${c}schen` }, { label: `Pa${c}y` }, { label: "Go", dialog: `Dele${c}te it?` }, { label: "Go", href: `https://a.example/de${encodeURIComponent(c)}lete` }]) assert.equal(judge(f(x)).heavy, true, `${at} ${JSON.stringify(x)}`);
    assert.equal(judge(f({}), { do: "choose", text: `De${c}lete` }).heavy, true, at);
    for (const [label, own] of [[`Fal${c}con`, "falcon"], ["Falcon", `fal${c}con`]]) assert.equal(judge(f({ label }), { do: "click" }, [own]).reasons.length, 1, at);
  }
  assert.equal(judge(f({ label: "Lo\u00ad\u0308schen" })).heavy, true);
});
test("nothing special: no reason, also when a delete button is somewhere near or in the host name", () => {
  const plain: Partial<Facts>[] = [{ label: "Invoice 7" }, { label: "Show details", near: "Invoice 7 Delete" }, { label: "Display" }, { label: "Track your order" }, { label: "New e-mail" }, { label: "My account" }, { label: "Search", submits_to: "https://a.example/s", form: [["q", "how do I delete my account"]] }, { label: "Help", href: "https://pay.example/help" }];
  for (const x of plain) assert.deepEqual(judge(f(x)), { reasons: [], heavy: false, repeat: true }, x.label);
});
test("the same action: other text or file yes; other page, button, destination, dialog or ticked box no", () => {
  const a: Partial<Facts> = { label: "Upload", submits_to: "https://a.example/up", form: [["file", "1.pdf"], ["public", "false"]], same: "1" };
  const same = (x: Partial<Facts>) => sameAction(f({ ...a, ...x })) === sameAction(f(a));
  assert.equal(same({ form: [["file", "2.pdf"], ["public", "false"]] }), true);
  const others: Partial<Facts>[] = [{ page: "https://a.example/2" }, { query: "?x=1" }, { label: "Upload all" }, { submits_to: "https://b.example/up" }, { dialog: "Replace?" }, { same: "2" }, { top: "https://b.example/" }, { form: [["file", "1.pdf"]] }];
  for (const x of others) assert.equal(same(x), false, JSON.stringify(x));
});
test("Submit can be approved for the job only when it sends a form", () => {
  assert.equal(judge(f({ label: "Submit" })).repeat, false); assert.equal(judge(f({ label: "Submit", submits_to: "https://a.example/up" })).repeat, true);
});

test("filling in asks for no rule, a choice counts by its words, and each kind of step is its own approval", () => {
  const f = { label: "Pay to", role: "input", type: "text", secret: false, disabled: false, page: "p", query: "", href: "", submits_to: "", form: [["action", "delete"]], dialog: "", near: "", same: "", choice: "" } as Facts;
  assert.deepEqual(judge(f, { do: "type", text: "delete everything" }), { reasons: [], heavy: false, repeat: true });
  assert.deepEqual(judge(f, { do: "choose", text: "Delete" }), { reasons: ["Deleting"], heavy: true, repeat: false });
  assert.equal(judge({ ...f, choice: "delete_all" }, { do: "choose", text: "Option 2" }).heavy, true); assert.notEqual(sameAction({ ...f, choice: "1" }, { do: "choose", text: "a" }), sameAction({ ...f, choice: "2" }, { do: "choose", text: "a" }));
  assert.equal(sameAction(f, { do: "type", text: "a" }), sameAction(f, { do: "type", text: "b" }));
  assert.notEqual(sameAction(f, { do: "choose", text: "a" }), sameAction(f, { do: "choose", text: "b" })); assert.notEqual(sameAction(f), sameAction(f, { do: "type", text: "a" }));
});

test("opening an address: the name of the site does not count, what comes after it does", () => {
  const f = { label: "paypal.com", role: "address", href: "https://paypal.com/en/home", form: [], choice: "" } as unknown as Facts;
  assert.deepEqual(judge(f, { do: "open", text: f.href }), { reasons: [], heavy: false, repeat: true });
  assert.equal(judge({ ...f, href: "https://a.example/account/delete?id=1" }, { do: "open", text: "" }).heavy, true);
});
test("turning pages with a plain link needs no question; the same word on a button or to another site does", () => {
  const next = { label: "next", role: "a", type: "", secret: false, disabled: false, page: "https://a.example/list", query: "", href: "https://a.example/list?page=2", submits_to: "", form: [], dialog: "", near: "", same: "", choice: "" } as any;
  assert.deepEqual(judge(next).reasons, []);
  for (const label of ["Next page", "Previous", "Zurück", "Nächste Seite"]) { assert.deepEqual(judge({ ...next, label }).reasons, []); assert.ok(judge({ ...next, label, role: "button" }).reasons.length, label); }
  for (const x of [{ role: "button" }, { href: "https://b.example/" }, { href: "https://a.example/list#" }, { submits_to: "https://a.example/x" }, { dialog: "Buy" }, { href: "https://a.example/checkout/pay" }]) assert.ok(judge({ ...next, ...x }).reasons.length, JSON.stringify(x));
});
test("a plain link without a name to the same website needs no question; everything else without a name does", () => {
  const icon = { label: "", role: "a", type: "", secret: false, disabled: false, page: "https://shop.example/", query: "", href: "https://shop.example/account.php", submits_to: "", form: [], dialog: "", near: "", same: "", choice: "" } as any;
  assert.deepEqual(judge(icon).reasons, []); assert.deepEqual(judge({ ...icon, label: " " }).reasons, []);
  for (const x of [{ role: "button" }, { role: "button", href: "" }, { href: "https://b.example/" }, { href: "http://shop.example/account.php" }, { href: "https://shop.example.evil.example/" }, { href: "javascript:pay()" }, { href: "https://shop.example/#" }, { submits_to: "https://shop.example/x" }, { dialog: "Really?" }, { href: "https://shop.example/item/delete?id=1" }, { near: "Delete account" }, { label: "OK" }, { label: "My" }]) assert.ok(judge({ ...icon, ...x }).reasons.length, JSON.stringify(x));
  assert.ok(judge(icon, { do: "enter" }).reasons.length); assert.deepEqual(judge(icon, { do: "click" }, ["account"]).reasons, ["your word “account”"]);
});
test("the address of a sign-in through OAuth says nothing, other words in it still do", () => {
  const f = { label: "Select Google Authenticator.", role: "a", type: "", secret: false, disabled: false, page: "https://a.example/oauth2/v1/authorize", query: "?x=1", href: "https://a.example/oauth2/v1/authorize?x=1#", submits_to: "", form: [], dialog: "", near: "", same: "", choice: "" } as Facts;
  assert.deepEqual(judge(f).reasons, []); assert.deepEqual(judge({ ...f, label: "Go", href: "", role: "button", submits_to: "https://a.example/oauth2/v1/authorize" }).reasons, ["A button that only says “Go”"]);
  assert.deepEqual(judge({ ...f, label: "Allow access" }).reasons, ["Accepting"]); assert.deepEqual(judge({ ...f, label: "Sign in" }).reasons, ["Signing in"]); assert.deepEqual(judge({ ...f, label: "Sign out" }).reasons, []); for (const label of ["Sign contract", "Sign", "Sign incoming order"]) assert.ok(judge({ ...f, label }).reasons.includes("Accepting"), label); assert.deepEqual(judge({ ...f, href: f.page + "?x=1#/delete" }).reasons, ["Deleting"]); assert.deepEqual(judge({ ...f, href: "https://a.example/authorize" }).reasons, ["Accepting"]); assert.deepEqual(judge({ ...f, href: "https://a.example/oauth2/delete/authorize" }).reasons, ["Deleting", "Accepting"]); assert.equal(judge({ ...f, href: f.page }, { do: "click" }, ["oauth2"]).reasons.length, 1);
});
test("closing a dialog asks only if the dialog is about something dangerous", () => {
  const f = { label: "Cancel", role: "button", type: "button", secret: false, disabled: false, page: "https://a.example/", query: "", href: "", submits_to: "", form: [["comment", ""]], dialog: "Check in. Comment", near: "", same: "", choice: "" } as Facts;
  assert.deepEqual(judge(f).reasons, []); assert.deepEqual(judge({ ...f, label: "OK" }).reasons, ["Sending"]); assert.deepEqual(judge({ ...f, dialog: "Delete the account?" }).reasons, ["Deleting"]); assert.ok(judge({ ...f, submits_to: "https://a.example/send" }).reasons.length);
  assert.deepEqual(judge({ ...f, label: "Close", dialog: "", href: "https://a.example/send" }).reasons, ["Sending"]); assert.deepEqual(judge({ ...f, label: "Close", href: "https://a.example/send" }).reasons, ["Sending"]); assert.ok(judge({ ...f, dialog: "" , label: "Cancel", form: [["send", "x"]] }).reasons.length);
});

test("refusing cookies asks for no rule; the same word about something else does, and so does accepting", () => {
  const cookies = "We share data with partners. Cookies are stored on your device.";
  assert.deepEqual(judge(f({ label: "Decline", dialog: "We seek your consent to use your personal data, shared with partners." })).reasons, []);
  assert.deepEqual(judge(f({ label: "Decline", near: cookies, form: [["submitter", "save"]], submits_to: "about:blank" })).reasons, []); assert.deepEqual(judge(f({ label: "Decline", dialog: cookies, submits_to: "https://a.example/send" })).reasons, ["Sending"]);
  for (const label of ["Decline", "Reject all", "Alle ablehnen", "Nur notwendige Cookies"]) assert.deepEqual(judge(f({ label, dialog: cookies })).reasons, [], label);
  assert.deepEqual(judge(f({ label: "Reject", dialog: "Reject this application? We will send an email. We keep personal data for six months." })).reasons, ["Sending"]);
  assert.deepEqual(judge(f({ label: "Decline", dialog: "Bob wants to share a folder with you" })).reasons, ["Sending"]); assert.ok(judge(f({ label: "Accept all", dialog: cookies })).reasons.length); assert.ok(judge(f({ label: "Decline", dialog: cookies, submits_to: "https://a.example/delete" })).heavy);
});

test("a link around a button hides none of its fields", () => {
  assert.ok(judge(f({ label: "Go", role: "button", href: "https://a.example/#", form: [["action", "delete"]] })).heavy);
});
test("declining to be remembered is never a question; other ways of saying no, and other things around it, are", () => {
  const near = "Remember this device? You will not be asked for a code next time.", v = (x: Partial<Facts>, own: string[] = []) => judge(f({ near, ...x }), { do: "click" }, own);
  for (const label of ["Skip", "Not now", "No thanks", "Don't trust this device", "Überspringen"]) assert.deepEqual([v({ label }).reasons, v({ label }).quiet], [[], true], label);
  assert.ok(v({ label: "Skip", near: "", dialog: "Save login? Sign in faster next time." }).quiet); assert.ok(v({ label: "Skip", near: "Welcome", form: [["Trust this device", "false"]] }).quiet);
  for (const x of [{ label: "Yes" }, { label: "Remember" }, { label: "Skip", near: "Skip the payment check?" }, { label: "Skip", href: "https://evil.example/" }, { label: "Skip", submits_to: "https://evil.example/" }, { label: "Skip", submits_to: "https://a.example/next" }, { label: "Skip", dialog: "Remember this device and send the message?" }, { label: "Skip", form: [["comment", "x"]] as [string, string][] }, { label: "Skip", top: "https://evil.example/" }, { label: "Skip", dialog: "Delete the trusted device?" }, { label: "Skip", href: "https://a.example/delete?id=1" }, { label: "Skip", form: [["password", "<secret>"]] as [string, string][] }]) assert.ok(!v(x).quiet, JSON.stringify(x));
  assert.ok(!v({ label: "Skip" }, ["device"]).quiet); assert.match(v({ label: "Skip" }, ["device"]).reasons.join(), /your word/);
});
test("the button of a trust offer goes to the second model only with a real tick, and only where the whole text can be seen", () => {
  const box = (v: unknown) => ticks(JSON.stringify(["DIV1>BUTTON1", "", "", ["trust", v]])); assert.deepEqual([box(["on", true]), box(["on", false]), box("true"), box(["a", "b"]), ticks("")], [1, 0, 0, 0, 0]);
  const offer = { label: "Submit", page: "https://a.example/login", near: "Trust this browser Skip Submit", form: [["Trust this browser", "true"]] as [string, string][], ticks: 1 }, go = (x: Partial<Facts>) => judge(f({ ...offer, ...x }), { do: "click" }, [], true);
  assert.deepEqual([go({}).reasons, go({}).quiet], [[], undefined]);
  for (const label of ["Continue!", "Next.", "Done?", "OK."]) assert.notEqual(go({ label, near: `Trust this browser — Your profile will be public — ${label}` }).quiet, true, label);
  assert.equal(go({ label: "Trust this browser" }).quiet, true);
  // A hidden field that says "true", a button that confirms, a text that goes on, and another field beside it ask as ever.
  for (const x of [{ ticks: 0 }, { ticks: 2 }, { label: "Confirm" }, { near: offer.near + " x".repeat(200) }, { near: "Trust this browser …" }, { form: [...offer.form, ["plan", "true"]] as [string, string][] }, { near: "Trust this browser and delete all files Submit" }]) assert.ok(go(x).reasons.length, JSON.stringify(x));
  assert.ok(judge(f(offer)).reasons.length);               // without the wish to stay signed in
});
test("reading letters as ours only adds questions: own words in Greek or Cyrillic stay, and a refusal has to be one as it is written", () => {
  for (const [word, label] of [["ναι", "ΝΑΙ"], ["да", "ДА"], ["НЕТ", "нет"]]) assert.ok(judge(f({ label: `${label} 5` }), undefined, [word]).reasons.includes(`your word “${word}”`), word);
  const ask = (label: string) => judge(f({ label, dialog: "Remember login?" }));
  assert.equal(ask("No thanks").quiet, true); assert.equal(ask("N\u03bf thanks").quiet, undefined); assert.deepEqual(ask("N\u03bf thanks").reasons, ["Signing in"]);
  assert.ok(judge(f({ label: "D\u0435lete" })).heavy);
  // An address with a broken escape: words that only stand there as it is written count as well.
  assert.ok(judge(f({ label: "Go on", href: "/?x=%FF&y=100%" }), undefined, ["FF"]).reasons.includes("your word “FF”")); assert.ok(judge(f({ label: "Go on", href: "/?x=%65pay&y=100%" })).reasons.includes("Paying"));
});
test("a broken escape in an address, or letters of another alphabet that look like ours, hide no word", () => {
  for (const href of ["https://a.example/%64elete?id=1", "https://a.example/%64elete?id=1&z=%E0", "https://a.example/x?z=%E0%A4&do=%64elete", "https://a.example/x?z=100%&do=%64elete"]) assert.deepEqual(judge(f({ label: "Read more", role: "a", href })).reasons, ["Deleting"], href);
  for (const label of ["D\u0435lete", "\u0420ay now", "Delete \u0430ccount"]) assert.equal(judge(f({ label })).heavy, true, label);
  assert.equal(judge(f({ label: "D\u0435tails of \u041f\u0440\u0438\u0432\u0435\u0442", role: "a", href: "https://a.example/a%20b?q=100%" })).reasons.length, 0);
});
test("what else a click sets off counts as well, and only ever adds", () => {
  const also = (kind: string, label: string, x: Partial<Facts> = {}, own: string[] = [], act: any = { do: "click" }) => judge(f({ label: "View invoice", also: [[kind, label]], ...x }), act, own);
  for (const kind of ["button", "link"]) for (const label of ["Pay now", "Delete"]) for (const act of [{ do: "click" }, { do: "enter" }, { do: "confirm", text: "Sure?" }]) assert.deepEqual([also(kind, label, {}, [], act).heavy, also(kind, label, {}, [], act).repeat], [true, false], `${kind} ${label} ${act.do}`);
  assert.deepEqual(also("button", "Send").reasons, ["Sending"]); assert.deepEqual(also("file", "Picture").reasons, ["Uploading"]); assert.deepEqual(also("button", "OK").reasons, ["A button that only says “OK”"]);
  assert.deepEqual(also("link", "OK").reasons, []); assert.deepEqual(also("link", "How we send and handle your parcels every day").reasons, []);      // where a link leads counts already
  assert.deepEqual(also("link", "Falcon", {}, ["falcon"]).reasons, ["your word “falcon”"]); assert.deepEqual(also("button", "Pay now", {}, [], { do: "type", text: "x" }).reasons, []);
  // Nothing around it takes a question away, and what was allowed for the job counts only with the same things around it.
  for (const x of [{ label: "Pay now" }, { label: "Delete" }, { label: "OK" }, { label: "Send" }]) for (const [kind, label] of [["button", "Cancel"], ["button", "Skip"], ["link", "Show"], ["button", "Remember this device"]]) {
    const was = judge(f({ ...x, dialog: "Remember this device?" })), is = also(kind, label, { ...x, dialog: "Remember this device?" }); assert.ok(was.reasons.every((r) => is.reasons.includes(r)) && is.heavy >= was.heavy && is.repeat <= was.repeat, `${x.label} ${label}`); }
  const skip = { label: "Skip", near: "Remember this device?" }; assert.equal(judge(f(skip)).quiet, true); assert.equal(also("button", "Pay now", skip).quiet, undefined);
  assert.notEqual(sameAction(f({ also: [["button", "Show"]] })), sameAction(f({ also: [["button", "Open"]] })));
});
