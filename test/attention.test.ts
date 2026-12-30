// Where a question appears, and which clicks in the panel count.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Attention, SETTLE, type Request, type Scene } from "../src/app/attention.ts";

const away: Scene = { front: false, locked: false, answering: false, panel: true }, ask = (id: string): Request => ({ id, kind: "step" });
function made() { const log: string[] = [], t = { now: 1000 }; return { log, t, a: new Attention({ panel: (r) => log.push(`panel ${r?.id ?? "-"}`), note: (r) => log.push(`note ${r?.id ?? "-"}`), now: () => t.now }) }; }

test("a question appears in the panel, once, and goes away with its answer", () => {
  const { a, log } = made(); a.look(ask("1"), away); a.look(ask("1"), away); assert.deepEqual(log, ["panel 1"]); a.look(null, away); a.look(null, away); assert.deepEqual(log, ["panel 1", "panel -"]);
});
test("a click counts only for the question on show, and only after a moment", () => {
  const { a, t } = made(); a.look(ask("1"), away); assert.equal(a.counts("1"), false); t.now += 5000; assert.equal(a.counts("1"), false);      // not drawn yet
  a.drawn("0"); a.drawn("1"); t.now += SETTLE - 1; assert.equal(a.counts("1"), false); t.now += 1; assert.equal(a.counts("1"), true); assert.equal(a.counts("0"), false);
  a.drawn("1"); assert.equal(a.counts("1"), true);                                      // drawn again, for example when the picture came
  a.look(ask("2"), away); assert.equal(a.counts("1"), false); assert.equal(a.counts("2"), false); a.drawn("1"); t.now += 5000; assert.equal(a.counts("2"), false); a.drawn("2"); t.now += SETTLE; assert.equal(a.counts("2"), true);
  a.look(null, away); assert.equal(a.counts("2"), false);
});
test("in front of the window there is no panel; leaving it brings the panel, with a new moment to wait", () => {
  const { a, log, t } = made(); a.look(ask("1"), { ...away, front: true }); assert.deepEqual(log, []); a.look(ask("1"), away); a.drawn("1"); t.now += SETTLE; assert.equal(a.counts("1"), true);
  a.look(ask("1"), { ...away, front: true }); assert.equal(a.counts("1"), false); a.look(ask("1"), away); assert.equal(a.counts("1"), false); assert.deepEqual(log, ["panel 1", "panel -", "panel 1"]);
});
test("confirming in the window with Touch ID brings no panel", () => { const { a, log } = made(); a.look(ask("1"), { ...away, front: true }); a.look(ask("1"), { ...away, answering: true }); assert.deepEqual(log, []); });
test("closed: a notification instead, once; the next question comes in the panel again", () => {
  const { a, log } = made(); a.look(ask("1"), away); a.close("0"); a.look(ask("1"), away); a.close("1"); a.look(ask("1"), away); a.look(ask("1"), away); assert.deepEqual(log, ["panel 1", "panel -", "note 1"]);
  a.look(ask("2"), away); assert.deepEqual(log.slice(3), ["panel 2", "note -"]);
});
test("locked: no panel and no answer, one notification; unlocked: the panel is there again", () => {
  const { a, log, t } = made(); a.look(ask("1"), away); a.drawn("1"); t.now += SETTLE; a.look(ask("1"), { ...away, front: true, locked: true }); assert.equal(a.counts("1"), false); assert.deepEqual(log, ["panel 1", "panel -", "note 1"]);
  a.again(); a.look(ask("1"), away); assert.deepEqual(log.slice(3), ["panel 1", "note -"]);
});
test("only notifications wanted: never a panel", () => { const { a, log } = made(); a.look(ask("1"), { ...away, panel: false }); a.look(null, { ...away, panel: false }); assert.deepEqual(log, ["note 1", "note -"]); });
