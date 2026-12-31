// Schedules: the list and the form for one. A schedule starts a template once a week. Uses what window.js has.
// In a function of its own: its names must not collide with those of window.js.
(() => {
const dialog = $("schedules"), DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const HOW = { done: "Done", same: "Nothing changed", stopped: "Stopped", failed: "Failed", unclear: "Outcome unclear", interrupted: "Interrupted" };
let templates = [], editing = "", shownAs = "", looks = 0, saving = false, listed = "";
const plain = (x) => x.message.replace(/^.*?Error: /, "");
const problem = (x) => { $("s-problem").textContent = x ? plain(x) : ""; };
function page(id, title) { for (const p of ["s-list", "s-edit"]) $(p).hidden = p !== id; $("s-title").textContent = title; problem(); }
/** `then`: the list is drawn anew afterwards, unless the button leads elsewhere. */
const button = (words, click, then = list) => { const b = document.createElement("button"); b.type = "button"; b.textContent = words; b.onclick = async () => { try { await click(b); await then(); } catch (x) { problem(x); } }; return b; };
const when = (t) => new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(t);

function entry(s) {
  const li = document.createElement("li"), about = document.createElement("span"), name = document.createElement("b"); about.append(name);
  name.textContent = `${s.title}, ${DAYS[s.day]}s at ${s.time}`;
  const line = (words, warn) => { const small = document.createElement("small"); small.textContent = words; small.className = warn ? "bad" : ""; about.append(small); };
  const values = Object.values(s.values).join(", "); if (values) line(values);
  if (s.stopped) line(`Stopped: ${s.stopped}`, true);
  else if (s.hold) line(s.hold.why === "unclear" ? `Check this first. Nobody knows whether the last step happened${s.hold.step ? `: ${s.hold.step}` : "."}` : "Check this first. The last run was cut off, and earlier steps may have run.", true);
  else if (s.paused) line("Paused");
  else line(`Next: ${when(s.next)}`);
  if (s.run) line(s.run.state === "waiting" ? "Waiting for its turn" : "Running now");
  if (s.last) line(`Last: ${HOW[s.last.how]}, ${when(s.last.at)}${s.last.why ? `. ${s.last.why}` : ""}`);
  if (s.skipped) line(`Skipped ${when(s.skipped.at)}: ${s.skipped.why}`, true);
  li.append(about);
  if (s.hold) li.append(button("Checked", () => window.hangardive.scheduleChecked(s.id)));
  const job = s.hold?.job || s.last?.job;
  if (job && past.some((j) => j.id === job)) li.append(button("Show Job", () => { view(job); draw(); dialog.close(); }));
  // The run comes to the front, as a job from a template does: its question is behind this dialog otherwise.
  const run = button("Run Now", async () => { if (sending) return; hush(); sending = "job"; try { await window.hangardive.scheduleRun(s.id); dialog.close(); } finally { sending = ""; } }); run.disabled = !!(s.paused || s.stopped || s.hold || s.run); li.append(run);
  li.append(button(s.paused ? "Resume" : "Pause", () => window.hangardive.schedulePause(s.id, !s.paused)), button("Change", () => edit(s), () => {}));
  // A second press deletes: nothing is lost by one click.
  const gone = document.createElement("button"); gone.type = "button"; gone.textContent = "Delete";
  gone.onclick = async () => { if (gone.textContent === "Delete") return void (gone.textContent = "Really Delete?"); try { await window.hangardive.scheduleRemove(s.id); await list(); } catch (x) { problem(x); } };
  li.append(gone);
  return li;
}
/** Drawn again only when something changed, so that a button does not move away under the pointer. */
async function list(quiet) {
  if (!quiet) page("s-list", "Schedules");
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
  try { const p = await window.hangardive.schedulePreview(entered()); if (turn !== looks) return; $("s-job").textContent = p.job; $("s-sees").textContent = p.text; shownAs = p.shown; $("s-save").disabled = false; problem(); }
  catch (x) { if (turn === looks) problem(x); }
}
function fields(held) {
  $("s-fields").replaceChildren(...(chosenTemplate()?.fields ?? []).map((f) => { const l = document.createElement("label"), i = document.createElement("input"); i.name = f; i.maxLength = 4000; i.required = true; i.value = held[f] ?? ""; i.oninput = preview; l.append(f, i); return l; }));
  void preview();
}
async function edit(s) {
  const held = await window.hangardive.templates(); templates = held.list;
  page("s-edit", s ? "Change Schedule" : "New Schedule"); editing = s?.id ?? "";
  const none = new Option("Choose", ""); none.disabled = true;
  $("s-template").replaceChildren(none, ...templates.map((t) => new Option(t.example ? `${t.name} (example)` : t.name, t.id))); $("s-template").value = s?.template ?? ""; if ($("s-template").selectedIndex < 0) $("s-template").value = "";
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
$("s-seen").onclick = () => void window.hangardive.scheduleSeen().then(() => list()).catch(problem);
$("s-back").onclick = () => void list();
$("s-new").onclick = () => void edit(null).catch(problem);
$("s-close").onclick = () => { hush(); dialog.close(); };
$("open-schedules").onclick = () => { hush(); dialog.showModal(); void list(); };
window.hangardive.onSchedules(() => { if (dialog.open && !$("s-list").hidden) void list(true); });
})();
