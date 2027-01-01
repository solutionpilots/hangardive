// Schedules: the list and the form for one. A schedule starts a template once a week. Uses what window.js has.
// In a function of its own: its names must not collide with those of window.js.
(() => {
const dialog = $("schedules"), DAYS = ["sched.sunday", "sched.monday", "sched.tuesday", "sched.wednesday", "sched.thursday", "sched.friday", "sched.saturday"];
const HOW = { done: "sched.done", same: "sched.same", stopped: "sched.stopped", failed: "sched.failed", unclear: "sched.unclear", interrupted: "sched.interrupted" };
let templates = [], editing = "", shownAs = "", looks = 0, saving = false, listed = "";
const plain = (x) => x.message.replace(/^.*?Error: /, "");
const problem = (x) => { $("s-problem").textContent = x ? txShow(plain(x)) : ""; };
function page(id, title) { for (const p of ["s-list", "s-edit"]) $(p).hidden = p !== id; txSet($("s-title"), title); problem(); }
/** `then`: the list is drawn anew afterwards, unless the button leads elsewhere. */
const button = (words, click, then = list) => { const b = document.createElement("button"); b.type = "button"; b.textContent = words; b.onclick = async () => { try { await click(b); await then(); } catch (x) { problem(x); } }; return b; };
const when = (t) => new Intl.DateTimeFormat(txLocale(), { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(t);

function entry(s) {
  const li = document.createElement("li"), about = document.createElement("span"), name = document.createElement("b"); about.append(name);
  name.textContent = tx("sched.weekly", { title: s.title, day: tx(DAYS[s.day]), time: s.time });
  const line = (words, warn) => { const small = document.createElement("small"); small.textContent = words; small.className = warn ? "bad" : ""; about.append(small); };
  const values = Object.values(s.values).join(", "); if (values) line(values);
  if (s.stopped) line(tx("sched.stoppedBecause", { why: txShow(s.stopped) }), true);
  else if (s.hold) line(s.hold.why !== "unclear" ? tx("sched.checkCut") : s.hold.step ? tx("sched.checkStep", { step: txShow(s.hold.step) }) : tx("sched.checkStepNone"), true);
  else if (s.paused) line(tx("sched.paused"));
  else line(tx("sched.next", { when: when(s.next) }));
  if (s.run) line(tx(s.run.state === "waiting" ? "sched.waiting" : "sched.running"));
  if (s.last) line(tx(s.last.why ? "sched.lastWhy" : "sched.last", { how: tx(HOW[s.last.how]), when: when(s.last.at), why: txShow(s.last.why) }));
  if (s.skipped) line(tx("sched.skipped", { when: when(s.skipped.at), why: txShow(s.skipped.why) }), true);
  li.append(about);
  if (s.hold) li.append(button(tx("sched.checked"), () => window.hangardive.scheduleChecked(s.id)));
  const job = s.hold?.job || s.last?.job;
  if (job && past.some((j) => j.id === job)) li.append(button(tx("sched.showJob"), () => { view(job); draw(); dialog.close(); }));
  // The run comes to the front, as a job from a template does: its question is behind this dialog otherwise.
  const run = button(tx("sched.runNow"), async () => { if (sending) return; hush(); sending = "job"; try { await window.hangardive.scheduleRun(s.id); dialog.close(); } finally { sending = ""; } }); run.disabled = !!(s.paused || s.stopped || s.hold || s.run); li.append(run);
  li.append(button(tx(s.paused ? "sched.resume" : "sched.pause"), () => window.hangardive.schedulePause(s.id, !s.paused)), button(tx("sched.change"), () => edit(s), () => {}));
  // A second press deletes: nothing is lost by one click.
  const gone = document.createElement("button"); gone.type = "button"; gone.textContent = tx("sched.delete");
  gone.onclick = async () => { if (!gone.dataset.sure) { gone.dataset.sure = "yes"; return void (gone.textContent = tx("sched.reallyDelete")); } try { await window.hangardive.scheduleRemove(s.id); await list(); } catch (x) { problem(x); } };
  li.append(gone);
  return li;
}
/** Drawn again only when something changed, so that a button does not move away under the pointer. */
async function list(quiet) {
  if (!quiet) page("s-list", "sched.schedules");
  try {
    const now = await window.hangardive.schedules(), as = JSON.stringify(now);
    if (quiet && as === listed) return; listed = as;
    $("s-own").replaceChildren(...now.list.map(entry)); $("s-none").hidden = !!now.list.length || !!now.problem;
    $("s-lost").hidden = !(now.lost && now.list.length);
    if (now.problem) problem(new Error(now.problem));
  } catch (x) { problem(x); }
}

const chosenTemplate = () => templates.find((t) => t.id === $("s-template").value);
const values = () => Object.fromEntries([...$("s-fields").querySelectorAll("input")].map((i) => [i.name, i.value]));
const entered = () => ({ id: editing, template: $("s-template").value, values: values(), day: Number($("s-day").value), time: $("s-time").value });
/** What a run would do, shown before it is saved. Only the last look counts. */
async function preview() {
  const turn = ++looks; shownAs = ""; $("s-save").disabled = true; $("s-job").textContent = $("s-sees").textContent = "";
  if (!chosenTemplate() || !$("s-time").value || [...$("s-fields").querySelectorAll("input")].some((i) => !i.value.trim())) return problem();
  try { const p = await window.hangardive.schedulePreview(entered()); if (turn !== looks) return; $("s-job").textContent = p.job; $("s-sees").textContent = txShow(p.text); shownAs = p.shown; $("s-save").disabled = false; problem(); }
  catch (x) { if (turn === looks) problem(x); }
}
function fields(held) {
  $("s-fields").replaceChildren(...(chosenTemplate()?.fields ?? []).map((f) => { const l = document.createElement("label"), i = document.createElement("input"); i.name = f; i.maxLength = 4000; i.required = true; i.value = held[f] ?? ""; i.oninput = preview; l.append(f, i); return l; }));
  void preview();
}
async function edit(s) {
  const held = await window.hangardive.templates(); templates = held.list;
  page("s-edit", s ? "sched.changeTitle" : "sched.newTitle"); editing = s?.id ?? "";
  const none = txSet(new Option("", ""), "sched.choose"); none.disabled = true;
  $("s-template").replaceChildren(none, ...templates.map((t) => new Option(t.example ? tx("sched.example", { name: txShow(t.name) }) : t.name, t.id))); $("s-template").value = s?.template ?? ""; if ($("s-template").selectedIndex < 0) $("s-template").value = "";
  $("s-day").value = String(s?.day ?? 1); $("s-time").value = s?.time ?? "09:00";
  fields(s?.values ?? {});
}
$("s-template").onchange = () => fields({});
$("s-day").onchange = $("s-time").oninput = () => void preview();
$("s-edit").onsubmit = async (e) => {
  e.preventDefault(); if (!shownAs || saving) return;
  saving = true; $("s-save").disabled = true;
  try { await window.hangardive.scheduleSave(entered(), shownAs); await list(); }
  catch (x) { await preview(); problem(x); }
  finally { saving = false; }
};
dialog.addEventListener("close", () => hush());
txChanged(() => { problem(); if (!dialog.open) return; if (!$("s-list").hidden) { listed = ""; void list(true); } else void preview(); });
$("s-seen").onclick = () => void window.hangardive.scheduleSeen().then(() => list()).catch(problem);
$("s-back").onclick = () => void list();
$("s-new").onclick = () => void edit(null).catch(problem);
$("s-close").onclick = () => { hush(); dialog.close(); };
$("open-schedules").onclick = () => { hush(); dialog.showModal(); void list(); };
window.hangardive.onSchedules(() => { if (dialog.open && !$("s-list").hidden) void list(true); });
})();
