// Templates: the list, the form to write one, and the fields to fill in before a start. Uses what window.js has.
// In a function of its own: its names must not collide with those of window.js.
(() => {
const dialog = $("templates"), PAGES = ["t-list", "t-edit", "t-use"];
let held = { list: [], places: [], providers: [], chosen: {} }, editing = "", using = null, replaces = null, shownAs = "", looks = 0, saving = false;
const plain = (x) => x.message.replace(/^.*?Error: /, "");
const problem = (x) => { $("t-problem").textContent = x ? txShow(plain(x)) : ""; };
/** `title`: the key of the heading, or the name of a template. */
function page(id, title, name) { for (const p of PAGES) $(p).hidden = p !== id; if (title) txSet($("t-title"), title); else { delete $("t-title").dataset.t; $("t-title").textContent = name; } problem(); }
const button = (words, click) => { const b = document.createElement("button"); b.type = "button"; b.textContent = words; b.onclick = click; return b; };

/** An example is a text of the app, what the person wrote is not. */
const shownName = (t) => (t.example ? txShow(t.name) : t.name);
function entry(t) {
  const li = document.createElement("li"), name = document.createElement("span"), why = document.createElement("small");
  name.textContent = shownName(t); why.textContent = txShow(t.why); name.append(why);
  const use = button(tx("tpl.use"), () => fillIn(t)); use.className = "go"; use.disabled = !!t.why;
  li.append(name, use);
  if (!t.example) li.append(button(tx("tpl.change"), () => edit(t)));
  li.append(button(tx("tpl.duplicate"), () => { const c = t.example ? { ...t, text: txShow(t.text), want: txShow(t.want), columns: t.columns.map(txShow) } : t; edit({ ...c, id: "", name: tx("tpl.copyName", { name: shownName(t) }).slice(0, 60) }); }));
  // A second press deletes: nothing is lost by one click.
  if (!t.example) li.append(button(tx("tpl.delete"), async (e) => { if (!e.target.dataset.sure) { e.target.dataset.sure = "yes"; return void (e.target.textContent = tx("tpl.reallyDelete")); } try { await window.hangardive.templateRemove(t.id); await list(); } catch (x) { problem(x); } }));
  return li;
}
async function list() {
  page("t-list", "tpl.templates");
  try { held = await window.hangardive.templates(); } catch (x) { $("t-own").replaceChildren(); $("t-examples").replaceChildren(); return problem(x); }
  $("t-own").replaceChildren(...held.list.filter((t) => !t.example).map(entry));
  $("t-examples").replaceChildren(...held.list.filter((t) => t.example).map(entry));
}

/** A list of choices. What is not there any more is not replaced: the person has to choose. */
function choose(select, options, value) {
  const none = txSet(new Option("", ""), "tpl.choose"); none.disabled = true;
  select.replaceChildren(none, ...options); select.value = value; if (select.selectedIndex < 0) select.value = "";
}
function models(select, role, deciding) {
  const groups = held.providers.map((p) => { const g = document.createElement("optgroup"); g.label = p.name; g.append(...[...new Set([...p.models, ...(deciding ? p.decides : [])])].filter((m) => deciding || !p.decides.includes(m)).map((m) => new Option(nice(m), JSON.stringify([p.id, m])))); return g; });
  choose(select, groups.filter((g) => g.children.length), role ? JSON.stringify([role.provider, role.model]) : "");
}
function edit(t) {
  page("t-edit", t.id ? "tpl.changeTitle" : "tpl.newTitle"); editing = t.id;
  $("t-name").value = t.name; $("t-text").value = t.text; $("t-want").value = t.want; $("t-columns").value = t.columns.join(", ");
  choose($("t-place"), held.places.map((p) => new Option(p.name, p.id || "browser")), t.place === null ? "" : t.place || "browser");
  models($("t-acts"), t.acts, false); models($("t-checks"), t.checks, true);
}
$("t-edit").onsubmit = async (e) => {
  e.preventDefault();
  const role = (id) => { const [provider, model] = JSON.parse($(id).value); return { provider, model }; }, place = $("t-place").value;
  if (saving) return; saving = true;                 // a second press is not a second template
  try { await window.hangardive.templateSave({ id: editing, name: $("t-name").value, text: $("t-text").value, place: place === "browser" ? "" : place, acts: role("t-acts"), checks: role("t-checks"), want: $("t-want").value, columns: $("t-columns").value.split(",") }); await list(); }
  catch (x) { problem(x); }
  finally { saving = false; }
};

const values = () => Object.fromEntries([...$("t-fields").querySelectorAll("input")].map((i) => [i.name, i.value]));
/** The finished text, as far as every field is filled in. Only the last look counts. */
async function preview() {
  const turn = ++looks; shownAs = ""; $("t-start").disabled = true;
  if ([...$("t-fields").querySelectorAll("input")].some((i) => !i.value.trim())) { $("t-finished").textContent = $("t-sees").textContent = ""; return problem(); }
  try { const p = await window.hangardive.templatePreview(using, values()); if (turn !== looks) return; $("t-finished").textContent = p.text; $("t-sees").textContent = txShow(p.sees); shownAs = p.shown; $("t-start").disabled = false; problem(); }
  catch (x) { if (turn !== looks) return; $("t-finished").textContent = $("t-sees").textContent = ""; problem(x); }
}
/** `held`: what a waiting job was filled in with. */
function fillIn(t, held = {}, waiting = null) {
  page("t-use", "", shownName(t)); using = t.id; replaces = waiting;
  $("t-fields").replaceChildren(...t.fields.map((f) => { const l = document.createElement("label"), i = document.createElement("input"); i.name = f; i.maxLength = 4000; i.required = true; i.value = held[f] ?? ""; i.oninput = preview; l.append(t.example ? txShow(f) : f, i); return l; }));
  void preview(); $("t-fields").querySelector("input")?.focus();
}
$("t-use").onsubmit = async (e) => {
  e.preventDefault(); if (!shownAs || sending) return;
  hush();                                                        // and the new job may come to the front
  sending = "job"; $("t-start").disabled = true;                // the new job comes to the front, as one written by hand does
  try {
    const queued = await window.hangardive.templateStart(using, values(), shownAs, replaces); dialog.close();
    // The answer can be here before the news of the new job. That is then fetched now, while a new job still comes to the front with words in the field.
    if (!queued) { const now = await window.hangardive.state().catch(() => null); if (now && now.id !== cur?.id) state(now); }
  }
  catch (x) { await preview(); problem(x); }
  finally { sending = ""; }
};

// Like any dialog: opening it, starting from it and closing it end a recording. Its words were meant for the field behind.
const open = () => { hush(); dialog.showModal(); };
dialog.addEventListener("close", () => hush());
txChanged(() => { problem(); if (!dialog.open) return; if (!$("t-list").hidden) void list(); else if (!$("t-use").hidden) void preview(); });
for (const b of dialog.querySelectorAll(".back")) b.onclick = () => void list();
$("t-new").onclick = () => edit({ id: "", name: "", text: "", want: "", columns: [], place: chosenMachine, ...held.chosen });
window.templateAgain = (q) => { open(); fillIn({ id: q.id, ...q.template }, q.template.values, q.id); };
$("t-close").onclick = () => { hush(); dialog.close(); };      // at once: the event below comes a little later, and for Escape too
$("open-templates").onclick = () => { open(); void list(); };
$("to-template").onclick = async () => {
  const id = chosen; open(); await list();
  try { edit(await window.hangardive.templateFrom(id)); } catch (x) { problem(x); }
};
})();
