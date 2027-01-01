// The small window that stays above everything while the agent waits for the person. It shows one question and sends back one click.
const $ = (id) => document.getElementById(id), body = document.querySelector("section");
let now = null, timer = 0, seen = false, busy = false, late = false, turn = 0;
/** What the person cannot see at once they cannot allow here either. */
const whole = () => {
  if (!now || $("yes").hidden || now.kind === "help" || now.kind === "paused" || [$("from"), $("question"), $("why"), $("facts")].every((e) => e.scrollHeight <= e.clientHeight + 1)) return;
  $("yes").hidden = true; $("said").textContent = tx("panel.moreToSee");
};
const fit = () => (whole(), now ? window.panel.drawn(now.id, Math.ceil(body.getBoundingClientRect().height)) : null);
/** On a machine the picture is part of the question: without it nobody can say yes here. */
const ready = () => { $("yes").disabled = busy || !late || !!now?.ask && now.ask.facts.screen !== undefined && !seen; $("no").disabled = busy || !late; };
function ask(r) {
  now = r; turn++; clearTimeout(timer); late = busy = seen = false; body.hidden = !r; $("picture").hidden = true;
  $("facts").replaceChildren(); for (const id of ["from", "question", "why", "job", "said", "yes", "no"]) $(id).textContent = "";      // nothing stays behind
  if (!r) return;
  $("from").textContent = [r.machine && tx(r.real ? "panel.onReal" : "panel.onMachine", { machine: r.machine }), r.space && tx("panel.inSpace", { space: r.space }), r.client && tx("panel.fromClient", { client: r.client })].filter(Boolean).join(" · ");
  $("job").textContent = r.job ? tx("panel.job", { job: r.job }) : ""; $("review").textContent = tx(r.kind === "help" || r.kind === "paused" && r.real ? "panel.open" : "panel.reviewIt"); $("no").hidden = r.kind === "help" || r.kind === "paused"; $("yes").hidden = r.kind === "paused" && !!r.real;      // the person looks at the screen of a real computer first
  if (r.ask) {
    shortened = false; const a = r.ask, facts = a.to ? entering(a) : a.file ? handing(a) : glance(a.facts, a.act, a.reasons, a.has); $("question").textContent = headline(a);
    // Something left out: here the person can only refuse, or look at the whole in the window.
    $("why").textContent = a.file ? tx("panel.everyHandOver", { why: because(a) }) : because(a); $("yes").hidden = shortened; if (shortened) $("said").textContent = tx("panel.moreToSee");
    $("facts").replaceChildren(...facts.map(([k, v]) => { const d = document.createElement("div"), t = document.createElement("dt"), b = document.createElement("dd"); t.textContent = k; b.textContent = v; d.append(t, b); return d; }));
    $("no").textContent = tx("panel.refuse"); $("yes").textContent = a.heavy ? tx(a.act.do === "login" ? "panel.signInTouch" : "panel.allowTouch") : tx(a.file ? "a.giveFile" : "a.allowOnce");
  } else { $("question").textContent = txShow(r.title); $("why").textContent = txShow(r.text); $("no").textContent = tx("panel.dontAllow"); const yes = { help: "panel.takeOver", paused: "panel.continue", program: "panel.allow" }[r.kind]; $("yes").textContent = yes ? tx(yes) : ""; }
  $("cut").hidden = $("job").scrollHeight <= $("job").clientHeight + 1;
  ready(); picture(r.picture);
  const mine = turn; void fit().then(() => { if (mine === turn) timer = setTimeout(() => { late = true; ready(); }, 700); });
}
/** The part of the picture around the place in question, in its own size. */
function picture(s) {
  if (!s || !now?.ask) return; now.picture = s; const mine = turn, img = new Image();
  img.onload = () => {
    if (mine !== turn) return; const c = $("picture"), w = Math.min(img.naturalWidth, 640), h = Math.min(img.naturalHeight, 250), [x, y] = s.point ? [s.point[0] * img.naturalWidth, s.point[1] * img.naturalHeight] : [img.naturalWidth / 2, h / 2];
    const left = Math.round(Math.max(0, Math.min(img.naturalWidth - w, x - w / 2))), top = Math.round(Math.max(0, Math.min(img.naturalHeight - h, y - h / 2))), g = c.getContext("2d"), first = c.hidden;
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } g.drawImage(img, left, top, w, h, 0, 0, w, h);
    if (s.point) { g.lineWidth = 3; for (const [r, k] of [[17, "#fff"], [14, "#0068d6"]]) { g.strokeStyle = k; g.beginPath(); g.arc(x - left, y - top, r, 0, 7); g.stroke(); } }
    c.hidden = false; seen = true; ready(); if (first) void fit();
  };
  img.src = `data:image/jpeg;base64,${s.jpeg}`;
}
async function answer(what) {
  if (!now || busy) return; const { id } = now; busy = true; ready(); $("said").textContent = what === "yes" && now.ask?.heavy ? tx("panel.waitingTouch") : ""; void fit();
  let r = false; try { r = await window.panel.answer(id, what); } catch { /* the question is gone, or it was too early */ }
  if (now?.id !== id) return; busy = false; ready(); $("said").textContent = r || what !== "yes" ? "" : tx("panel.notConfirmed"); void fit();
}
// Never the keyboard: whoever is typing somewhere must never say yes by accident.
// A click counts only for the question that was there when the button went down: another one may have come up under the pointer.
for (const [id, what] of [["yes", "yes"], ["no", "no"], ["review", "open"], ["close", "close"]]) {
  let pressed = 0;
  $(id).addEventListener("pointerdown", (e) => { if (e.isTrusted) pressed = turn; });
  $(id).addEventListener("click", (e) => { const mine = pressed; pressed = 0; if (e.isTrusted && mine === turn) void answer(what); });
}
addEventListener("keydown", (e) => e.preventDefault());
txChanged(() => { if (now) { const r = now; ask(r); } });
window.panel.onAsk(ask); window.panel.onPicture(picture); void window.panel.get().then((r) => { if (r && !now) ask(r); });
