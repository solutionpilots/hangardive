// Sign-ins that stay: from one real VM into the next, with nothing else in common. The site is played by this file.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { Guest } from "../src/core/guest.ts";
import { Relay } from "../src/core/relay.ts";
import { startVm } from "../src/platform/vm-mac.ts";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms)), work = process.env.HANGARDIVE_WORK ?? ".work";
/** Each account is one cookie of the session, which the browser would forget at its end. */
const site = createServer((q, r) => { const who = /user=(\w+)/.exec(q.headers.cookie ?? "")?.[1]; if (q.url!.startsWith("/in/")) r.setHeader("set-cookie", `user=${q.url!.slice(4)}; HttpOnly; SameSite=Lax; Path=/`); r.setHeader("content-type", "text/html"); r.end(`<title>Shop</title><p>${who ? `Hello ${who}` : "Signed out"}</p>`); });
before(() => new Promise<void>((r) => site.listen(0, "127.0.0.1", r))); after(() => { site.closeAllConnections(); site.close(); });
/** One machine from start to end. */
async function machine<T>(use: (guest: Guest, open: (path: string, seen: RegExp) => Promise<string>) => Promise<T>): Promise<T> {
  const relay = new Relay(() => {}, async (h) => { if (h !== "shop.example") throw new Error("no"); const s = connect((site.address() as AddressInfo).port, "127.0.0.1"); return new Promise((ok, no) => { s.once("connect", () => ok(s)); s.once("error", no); }); });
  await relay.ready; const vm = startVm({ root: ".", bin: ".build/release", work }, relay, 60), guest = new Guest(vm.line, vm.line, 40000, true);
  const until = async (seen: RegExp) => { for (let n = 0; n < 100; n++) { try { const v = await guest.view(); if (seen.test(v.text)) return v; } catch { /* between two pages */ } await wait(150); } throw new Error(`never came: ${seen}`); };
  const open = async (path: string, seen: RegExp) => { const v = await guest.view(); assert.equal((await guest.act(v.doc, 0, { do: "open", text: `http://shop.example${path}` }, async () => true)).result, "done"); return (await until(seen)).text; };
  try { await until(/No page is open/); return await use(guest, open); } finally { vm.end(); await vm.gone; }
}
test("two accounts stay apart: each machine knows only the sign-ins it was given, and one without any is signed out", async () => {
  const signIn = (who: string) => machine(async (g, open) => { assert.equal(await g.cookies(), ""); await open(`/in/${who}`, /Signed out/); await open("/", new RegExp(`Hello ${who}`)); return g.cookies(); });
  const [ada, bob] = await Promise.all([signIn("ada"), signIn("bob")]);
  const look = (jar: string, seen: RegExp) => machine(async (g, open) => { if (jar) await g.bring(jar); return open("/", seen); });
  assert.match(await look(ada, /Hello/), /Hello ada/);
  const [b, none] = await Promise.all([look(bob, /Hello/), look("", /Signed out|Hello/)]); assert.match(b, /Hello bob/); assert.match(none, /Signed out/);
});
