// The catalogue of texts: English stays what the app works with, a person sees the chosen language.
import assert from "node:assert/strict";
import { test } from "node:test";
import { language, languageFor, phrase, remembered, render, restore, setLanguage, tr, tx, txShow , joined } from "../src/text/index.ts";

// Entries of their own, so that the tests do not depend on what the app says.
const EN = (globalThis as any).HD_EN, DE = (globalThis as any).HD_DE;
Object.assign(EN, { "t.open": "Opened {site}", "t.plain": "Halt the test job", "t.files": { one: "{n} file", other: "{n} files" }, "t.two": "{a}. {b}", "t.cost": "About {much} so far", "t.list": "Because: {why}" });
Object.assign(DE, { "t.open": "{site} geöffnet", "t.plain": "Auftrag anhalten", "t.files": { one: "{n} Datei", other: "{n} Dateien" }, "t.two": "{a}. {b}", "t.cost": "Bisher etwa {much}", "t.list": "Weil: {why}" });
const english = () => setLanguage("en"), german = () => setLanguage("de");

test("a text is filled in, with the plural of its number", () => {
  english();
  assert.equal(render("en", { k: "t.open", a: { site: "example.com" } }), "Opened example.com");
  assert.equal(render("de", { k: "t.open", a: { site: "example.com" } }), "example.com geöffnet");
  assert.equal(render("en", { k: "t.files", a: { n: 1 } }), "1 file");
  assert.equal(render("de", { k: "t.files", a: { n: 1500 } }), "1.500 Dateien");
  assert.equal(render("en", { k: "t.files", a: { n: 1500 } }), "1500 files");
  assert.equal(render("en", { k: "t.cost", a: { much: { usd: 0.5 } } }), "About $0.50 so far");
  assert.equal(render("de", { k: "t.cost", a: { much: { usd: 0.5 } } }), "Bisher etwa 0,50 $");
  assert.equal(render("de", { k: "t.list", a: { why: [{ k: "t.plain" }, "x"] } }), "Weil: Auftrag anhalten, x");
});

test("what is put into a text is never read as a text of the app", () => {
  assert.equal(render("de", { k: "t.open", a: { site: "Halt the test job {site} $&" } }), "Halt the test job {site} $& geöffnet");
});

test("the app works with English, a person sees the chosen language", () => {
  german();
  const said = tr("t.open", { site: "a.example" });
  assert.equal(said, "Opened a.example");
  assert.equal(txShow(said), "a.example geöffnet");
  assert.equal(tx("t.plain"), "Auftrag anhalten");
  assert.equal(txShow(tr("t.plain")), "Auftrag anhalten");
  assert.equal(txShow("Halt the test job"), "Auftrag anhalten");      // a text without anything to fill in is known by itself
  assert.equal(txShow("Something a page says"), "Something a page says");
  english();
  assert.equal(language(), "en");
  assert.equal(txShow(said), said);
});

test("a sentence made of two can still be shown", () => {
  german();
  const both = tr("t.two", { a: phrase(tr("t.open", { site: "b.example" })), b: phrase("Halt the test job") });
  assert.equal(both, "Opened b.example. Halt the test job");
  assert.equal(txShow(both), "b.example geöffnet. Auftrag anhalten");
  english();
});

test("what is saved brings its translation along, and nothing else", () => {
  german();
  const a = tr("t.open", { site: "c.example", password: "not in the sentence" }), b = tr("t.open", { site: "d.example" });
  const pairs = remembered({ steps: [{ text: a }], note: "typed by the person" });
  assert.deepEqual(pairs, [[a, { k: "t.open", a: { site: "c.example" } }]]);
  assert.ok(!JSON.stringify(pairs).includes("not in the sentence") && !JSON.stringify(pairs).includes(b));
  // A new start knows none of it until it is read again. A pair that does not give its sentence is not taken.
  restore([["Opened e.example", { k: "t.open", a: { site: "e.example" } }], ["Opened f.example", { k: "t.open", a: { site: "other" } }], ["x"], null]);
  assert.equal(txShow("Opened e.example"), "e.example geöffnet");
  assert.equal(txShow("Opened f.example"), "Opened f.example");
  english();
});

test("sentences put together are shown as one, and a date is written in the language", () => {
  const whole = joined([tr("act.didNotWork"), "Ada said so.", tr("act.noTime")], " ");
  assert.equal(whole, `${render("en", { k: "act.didNotWork" })} Ada said so. ${render("en", { k: "act.noTime" })}`);
  setLanguage("de");
  assert.equal(txShow(whole), `${render("de", { k: "act.didNotWork" })} Ada said so. ${render("de", { k: "act.noTime" })}`);
  setLanguage("en");
  const at = Date.UTC(2026, 2, 5, 12);
  assert.equal(render("en", { k: "main.madeOn", a: { date: { date: at }, failed: "" } }).slice(0, 16), "From 5 Mar 2026.");
  assert.match(render("de", { k: "main.madeOn", a: { date: { date: at }, failed: "" } }), /05\.03\.2026|5\. März 2026/);
});

test("a number with places and the name of a language are written in the chosen language", () => {
  Object.assign(EN, { "t.took": "Done after {s} s, spoken in {name}" }); Object.assign(DE, { "t.took": "Fertig nach {s} s, gesprochen auf {name}" });
  const m = { k: "t.took", a: { s: { dec: 2 }, name: { language: "de_DE" } } };
  assert.equal(render("en", m), `Done after 2.0 s, spoken in ${new Intl.DisplayNames(["en"], { type: "language" }).of("de-DE")}`);
  assert.equal(render("de", m), `Fertig nach 2,0 s, gesprochen auf ${new Intl.DisplayNames(["de"], { type: "language" }).of("de-DE")}`);
  assert.equal(render("de", { k: "image.minutes", a: { n: 3 } }), "noch etwa 3 Minuten");
});

test("names in a list are quoted the way the language does it", () => {
  const said = tr("job.attachedFiles", { names: { join: ["a.pdf", "b.pdf"].map((t) => ({ k: "text.quoted", a: { t } })), by: ", " } });
  assert.equal(said, "Attached: “a.pdf”, “b.pdf”");
  german();
  assert.equal(txShow(said), "Angehängt: „a.pdf“, „b.pdf“");
  assert.equal(txShow("Ollama on this Mac"), "Ollama auf diesem Mac");
  assert.equal(txShow("System One (decision models)"), "System One (Entscheidungsmodelle)");
  english();
});

test("the language of the Mac counts, German for any German one, unless the person chose one", () => {
  for (const mac of ["de", "de-DE", "de-AT", "de-CH", "DE-de", "de_DE"]) assert.equal(languageFor("auto", mac), "de", mac);
  for (const mac of ["en-US", "en-DE", "fr-FR", "den-CA", ""]) assert.equal(languageFor("auto", mac), "en", mac);
  assert.equal(languageFor("de", "en-US"), "de"); assert.equal(languageFor("en", "de-DE"), "en"); assert.equal(languageFor(undefined, "de-DE"), "de");
});
