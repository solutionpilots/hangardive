// Shows what the main process sends. Everything from the VM is text, never markup.
const $ = (id) => document.getElementById(id);
let offered = null;      // a program that could be connected
const WORDS = { starting: "Starting the VM", running: "Running", open: "Done, still open", waiting: "Waiting for approval", takeover: "You are in control", paused: "Paused", stopping: "Ending", done: "Done", stopped: "Stopped", failed: "Failed", unclear: "Outcome unclear" };
const ENDED = ["done", "stopped", "failed", "unclear"];
let shownAnswer = "", ask = null, point = null, mine = false, agreed = "", ready = false, vm = "missing";

/** An answer with its lists, headings and bold words. Everything stays text: no markup and no links from a page. */
function rich(text) {
  const out = [], make = (tag, words) => {
    const e = document.createElement(tag);
    for (const part of words.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/)) { const m = /^(\*\*|`)(.+)\1$/.exec(part); if (m) { const b = document.createElement(m[1] === "`" ? "code" : "strong"); b.textContent = m[2]; e.append(b); } else if (part) e.append(part); }
    return e;
  };
  let list = null, block = [];
  const cells = (l) => l.trim().replace(/^\||(?<!\\)\|$/g, "").split(/(?<!\\)\|/).map((c) => c.replace(/\\\|/g, "|").trim()), rows = text.split("\n");     // `\|` is a bar inside a cell
  // A row with more cells than there are names shows a few of them, marked, and says how many more there were: one odd row does not widen all.
  const row = (tag, words, named) => { const tr = document.createElement("tr"), n = Math.max(named, Math.min(words.length, named + 5)); for (let i = 0; i < n; i++) { const c = make(tag, words[i] ?? ""); if (tag === "td") c.className = i >= named ? (words[i] === undefined ? "" : "extra") : /^[-–—]*$/.test(words[i] ?? "") ? "empty" : ""; tr.append(c); } if (words.length > n) { const c = make(tag, `… ${words.length - n} more cells`); c.className = "extra"; tr.append(c); } return tr; };
  const flush = () => { if (block.length) out.push(make("p", block.join("\n"))); block = []; };
  for (let n = 0; n < rows.length; n++) {
    const l = rows[n];
    // A table: a line of names, a line of dashes, then the rows.
    if (l.includes("|") && rows[n + 1]?.includes("|") && /^[\s|:-]*-[\s|:-]*$/.test(rows[n + 1])) {
      flush(); list = null; const head = cells(l), body = [], table = document.createElement("table");
      for (n += 2; n < rows.length && rows[n].includes("|"); n++) body.push(cells(rows[n]));
      table.append(row("th", head, head.length), ...body.map((r) => row("td", r, head.length)));
      n--; out.push(table); continue;
    }
    const h = /^#{1,4}\s+(.+)/.exec(l), li = /^\s*(?:[-*•]|(\d{1,3})[.)])\s+(.+)/.exec(l);
    if (li) { flush(); const tag = li[1] ? "ol" : "ul"; if (list?.localName !== tag) { list = document.createElement(tag); out.push(list); } const e = make("li", li[2]); if (li[1]) e.value = Number(li[1]); list.append(e); continue; }          // the numbers stay as written
    if (!l.trim()) { flush(); continue; }                  // a list goes on after an empty line
    list = null;
    if (h) { flush(); out.push(make("h3", h[1])); } else block.push(l);
  }
  flush(); return out;
}
/** What the app could check about an answer: quotes that stood on a page, and what is known of the steps with an effect. The words of a page stand in quotation marks, and an address is no link. */
function proof(p) {
  if (!p) return [];
  const add = (tag, text, name = "", ...more) => { const e = document.createElement(tag); e.textContent = text; e.className = name; e.append(...more); return e; }, out = [];
  const cite = (q) => add("q", q.text), at = (q) => (q.at ? [add("small", q.at)] : []), list = (rows) => { const l = document.createElement("ul"); l.append(...rows); return l; };
  if (p.quotes.length) out.push(add("h3", "Quotes from the pages"), list(p.quotes.map((q) => add("li", "", "", cite(q), ...at(q)))));
  else if (!p.deeds.some((d) => d.confirmed)) out.push(add("p", "No quote: the app found nothing in the text of the pages that shows where this answer comes from."));
  if (p.deeds.length) out.push(add("h3", "Steps with an effect"), list([...(p.more ? [add("li", `${p.more} earlier, see the steps above`)] : []), ...p.deeds.map((d) => add("li", d.step, "", add("p", d.sure ? "Carried out" : "Open whether it was carried out", d.sure ? "" : "unsure"),
    d.confirmed ? add("p", "Confirmed by the website: ", "", cite(d.confirmed), ...at(d.confirmed)) : add("p", "Open whether it worked: no confirmation by the website that the app could check", "unsure")))]));
  return out;
}
const item = (t, name = "") => { const li = document.createElement("li"); li.textContent = t; li.className = name; return li; };
const over = (s) => !s || ENDED.includes(s.status);
/** `cur`: the job of the moment. `past`: the ones before it, as long as the app is open. `chosen`: the one on show, or "" for the page that starts a new one. */
let cur = null, past = [], chosen = "", drawn = "", shownKept = "", shownModels = "";      // shownKept: the quotes below the earlier answers. One can go when a login comes in. shownModels: the job whose models are on show, or "" for the next one
function state(s) {
  // A new job, or one that needs the person, also to check its last step, comes to the front. Not while they write the next one, else its words would go to this job, and not if it only moved up from the queue.
  if (s?.ask && s.ask.id !== cur?.ask?.id || s?.help && !cur?.help) hush();      // a new question ends a recording
  if ((!voicing || voicing.dropped) && (sending === "job" || running() || !$("what").value.trim() && !chips.length && !asked.has(chosen)) && (s && s.id !== cur?.id && !s.queued || s?.ask && s.ask.id !== cur?.ask?.id || s?.help && !cur?.help || s?.status === "unclear" && cur?.status !== "unclear")) view(s.id);
  const ended = cur && !over(cur) && over(s), before = shownModels, mode = cur?.mode;
  cur = s && { ...s }; draw(); if (ended || before !== (running() ? cur.id : "")) void models();      // a running job may have other models than the next one
  if (running() && mode !== cur.mode) tellAbout();
}
/** What is written for one page stays there when another one is shown. */
const drafts = new Map(); let sending = "", meant = "";       // meant: the running job that the words in the field were written for
let chips = [], heldShown = "";                               // the files in the field, for the job that is being written
const asked = new Map();                                      // page → how often the app is being asked for files for its field: their names are not there yet
const copying = (id) => asked.has(id) || (id === chosen ? chips : drafts.get(id)?.[2] ?? []).some((f) => f.copying);
function view(id) { if (id === chosen) return; hush(); drafts.set(chosen, [$("what").value, meant, chips]); chosen = id; [$("what").value, meant, chips = []] = drafts.get(id) ?? ["", ""]; showHeld(); }
/** A page that is gone takes its files with it. */
const forgetPage = (id) => { for (const f of drafts.get(id)?.[2] ?? []) void window.hangardive.attachRemove(f.id); drafts.delete(id); asked.delete(id); };
/** The job before has not given its answer yet: a new one waits for it. */
const waits = () => !over(cur) && (cur.status !== "open" || ahead.keep) || ahead.paused || ahead.unclear.length > 0 || ahead.jobs.some((q) => !q.problem);
let ahead = { jobs: [], paused: false, keep: false, unclear: [] };
function queue(now) {
  ahead = now; const list = now.jobs, at = $("next").contains(document.activeElement) ? document.activeElement.dataset.does : "";
  $("next-head").hidden = !list.length && !now.paused && !now.unclear.length; $("keep").hidden = !list.length; $("keep-page").value = now.keep ? "keep" : "";
  $("next-title").textContent = now.paused ? "Next, paused" : "Next"; $("pause").textContent = now.paused ? "Continue" : "Pause"; $("pause").hidden = !list.length && !now.paused;
  // One after the other: each step has to be looked at by itself. In words of its own, as the job may not be in the list any more.
  const u = now.unclear[0]; if ($("checks-first").dataset.id !== (u?.id ?? "")) {
    $("checks-first").dataset.id = u?.id ?? ""; $("checks-first").replaceChildren(); if (u) {
      const p = document.createElement("p"), s = document.createElement("p"), b = document.createElement("button");
      p.textContent = `Stopped. Nobody knows whether the last step of “${u.title.slice(0, 80)}” happened${u.step ? ":" : "."}`; s.textContent = u.step; b.textContent = "Checked, Continue"; b.onclick = () => window.hangardive.checked(u.id); $("checks-first").append(p, s, b);
    }
  }
  $("next").replaceChildren(...list.map((q, i) => {
    const d = document.createElement("div"), b = document.createElement("button"), t = document.createElement("span"), x = document.createElement("button"); d.role = "listitem";
    t.textContent = q.title; b.append(t); b.title = `${q.title.slice(0, 300)}\n\nClick to change it`; if (q.on || q.problem || q.files) { const s = document.createElement("small"); s.textContent = q.problem || [q.on && `On ${q.on}`, q.files && `With ${q.files} ${q.files === 1 ? "file" : "files"}`].filter(Boolean).join(" · "); s.className = q.problem ? "bad" : ""; t.append(s); }
    if (q.scheduled) { const s = document.createElement("small"); s.textContent = "Scheduled"; t.append(s); }
    b.onclick = async () => { if (q.template) return window.templateAgain(q);      // filled in again: it keeps its models
      if ($("what").readOnly) return; hush(); view(""); draw(); if ($("what").value.trim() || chips.length || copying("")) return said(new Error("Send or delete the text here first. Then this job can be changed.")); $("what").readOnly = true; showHeld(); const was = await window.hangardive.unqueue(q.id, true).finally(() => { $("what").readOnly = false; showHeld(); }); if (!was) return; view(""); $("what").value = was.what; chips = was.files ?? []; showHeld(); chosenName = was.on; choosePlace(was.place); };
    x.className = "remove"; x.textContent = "×"; x.title = "Remove"; x.setAttribute("aria-label", `Remove ${q.title.slice(0, 80)}`); x.onclick = () => window.hangardive.unqueue(q.id);
    const order = document.createElement("div"); order.className = "order"; order.hidden = list.length < 2;
    for (const [up, sign] of [[true, "▴"], [false, "▾"]]) { const o = document.createElement("button"); o.textContent = sign; o.title = up ? "Move up" : "Move down"; o.setAttribute("aria-label", `${o.title}: ${q.title.slice(0, 80)}`); o.dataset.does = `${q.id} ${up}`; o.disabled = up ? !i : i === list.length - 1; o.onclick = () => window.hangardive.moveQueued(q.id, up); order.append(o); }
    d.append(b, order, x); return d;
  }));
  // The keyboard stays with the job that was moved, on the other arrow once it is at the end.
  if (at) { const o = [...$("next").querySelectorAll(".order button")].find((o) => o.dataset.does === at); (o?.disabled ? [...o.parentElement.children].find((e) => !e.disabled) : o)?.focus(); }
  draw();
}
function jobs(list) { past = list; draw(); }
/** Earlier jobs that could not be read or saved. */
function kept(text) { $("kept").textContent = text; $("kept").hidden = !text; }
/** One row for each job. It stays the same element while the job changes: a button that is replaced while it is pressed would not hear the click. */
const lines = new Map();
function line(j) {
  let l = lines.get(j.id);
  if (!l) {
    const d = document.createElement("div"), b = document.createElement("button"), t = document.createElement("span"), i = document.createElement("i"), x = document.createElement("button");
    b.append(t, i); d.append(b, x); lines.set(j.id, l = { d, b, t, i, x, does: "", pressed: "" });
    b.onclick = () => { view(j.id); draw(); void models(); };
    // Stop, Finish and × follow each other in one place. A press counts only for what stood there, and a double click never for ×.
    x.onpointerdown = () => { l.pressed = l.does; };
    x.onclick = async (e) => {
      if (e.detail && (l.pressed !== l.does || l.does === "remove" && e.detail > 1)) return;
      if (l.does !== "remove") return void window.hangardive.stop(j.id);
      try { await window.hangardive.remove(j.id); } catch (e) { return said(e); }
      const here = chosen === j.id; if (here) view(""); forgetPage(j.id); if (here) { draw(); void models(); }
    };
  }
  const { b, t, i, x } = l, live = !over(j), name = j.title.slice(0, 80); l.does = !live ? "remove" : j.status === "open" ? "finish" : "stop";
  t.textContent = j.title; b.title = j.title.slice(0, 300); b.setAttribute("aria-current", String(j.id === chosen));
  const check = j.status === "unclear"; i.hidden = !check && (!live || j.status === "open"); i.className = check || j.ask || j.help ? "waiting" : ""; i.title = i.hidden ? "" : word(j);
  x.className = live ? "end" : "remove"; x.textContent = { remove: "×", finish: "Finish", stop: "Stop" }[l.does]; x.disabled = j.status === "stopping"; x.title = live ? "" : "Delete from the list, with its answer"; x.setAttribute("aria-label", `${live ? x.textContent : "Delete"} ${name}`);
  return l.d;
}
function draw() {
  const all = [...(cur ? [cur] : []), ...past.filter((p) => p.id !== cur?.id)];
  const open = all.filter((j) => !j.archived), away = all.filter((j) => j.archived), find = $("find").value.trim().toLowerCase();
  $("jobs-title").hidden = !open.length; $("archive-box").hidden = !away.length; $("archive-box").querySelector("summary").textContent = `Archive (${away.length})`;
  const needs = !over(cur) && chosen !== cur.id && (cur.ask || cur.help); $("calls").hidden = !needs; if (needs) $("calls").querySelector("p").textContent = `“${cur.title.slice(0, 80)}” needs you`;
  for (const id of lines.keys()) if (!all.some((j) => j.id === id)) lines.delete(id);
  listRows($("jobs"), open); listRows($("archived"), away.filter((j) => !find || [j.title, j.answer, ...j.steps.map((s) => s.text)].some((t) => t.toLowerCase().includes(find))));
  show(all.find((j) => j.id === chosen) ?? null);
}
/** Rows that stay are not touched: one that is moved while its button is pressed would not hear the click. */
function listRows(box, list) {
  const now = list.map(line);
  for (const d of [...box.children]) if (!now.includes(d)) d.remove();
  now.forEach((d, i) => { if (box.children[i] !== d) box.insertBefore(d, box.children[i] ?? null); });
}
$("find").oninput = () => draw();
/** The thread in parts: a question after an answer begins a new one. */
function turns(s) {
  let turn = { asked: s?.title ?? "", steps: [], answer: "" }; const before = [];
  for (const x of s?.steps ?? []) {
    if (x.kind === "answer") { if (turn.answer) { before.push(turn); turn = { asked: "", steps: [], answer: "" }; } turn.answer = x.text; turn.proof = x.proof; }
    else if (turn.answer) { before.push(turn); turn = x.kind === "person" ? { asked: x.text, steps: [], answer: "" } : { asked: "", steps: [x], answer: "" }; }
    else turn.steps.push(x);
  }
  if (turn.answer) { before.push(turn); turn = { asked: "", steps: [], answer: "" }; }
  return { before, turn };
}
/** `note`: what this answer lacks of the table that was asked for. */
function earlier(t, note = "") {
  const d = document.createElement("div"), a = document.createElement("p"), r = document.createElement("div"); d.className = "turn"; a.className = "asked"; a.textContent = t.asked; r.className = "result"; r.append(...rich(t.answer)); if (t.asked) d.append(a);
  if (t.steps.length) { const f = document.createElement("details"), h = document.createElement("summary"), l = document.createElement("ol"), n = t.steps.filter((x) => x.kind !== "person").length; h.textContent = `${n} ${n === 1 ? "step" : "steps"}`; l.className = "steps"; l.append(...t.steps.map((x) => item(x.text, x.kind === "person" ? "person" : ""))); f.append(h, l); d.append(f); }
  const p = document.createElement("div"); p.className = "proof"; p.append(...proof(t.proof)); d.append(r); if (note) { const m = document.createElement("p"); m.className = "missing"; m.textContent = note; d.append(m); } d.append(p); return d;
}
/** What the two models of a job took so far, a line each. All requests count, also those in vain. Every amount is an estimate. */
const many = (n) => (n < 1000 ? `${n}` : n < 1e6 ? `${(n / 1000).toFixed(1)}k` : `${(n / 1e6).toFixed(1)}M`);
const cost = (t) => (t.unpriced >= t.calls ? "cost unknown" : `${t.cost > 0 && t.cost < 0.005 ? "under $0.01" : `${t.most ? "at most" : "about"} $${t.cost.toFixed(2)}`}${t.unpriced ? `, cost unknown for ${t.unpriced} ${t.unpriced === 1 ? "call" : "calls"}` : ""}`);
const took = (who, t) => (t.calls ? `${who}: ${t.calls} ${t.calls === 1 ? "call" : "calls"}${t.tokens ? `, ${t.guessed ? "about " : ""}${many(t.tokens)} tokens` : ""}, ${cost(t)}` : "");
const used = (u) => (u ? [took("Agent", u.acts), took("Checker", u.checks)].filter(Boolean).join("\n") : "");
const word = (s) => (s.help ? "Needs you" : s.status === "starting" && s.machine?.real ? "Connecting" : WORDS[s.status]);
/** What is left of a job that has ended: the browser's machine, a copy, or the machine itself. */
/** `cut`: HangarDive ended before the job did, so nobody saw what became of its machine. */
const after = (m, cut) => (m?.real ? `“${m.name}” is disconnected and keeps running. What the job changed there stays.` : cut && !m?.keep && !m?.trouble ? `Nobody checked whether ${m ? `the copy of “${m.name}”` : "the VM"} was deleted.` : !m ? "The VM and its data are deleted." : m.trouble === "unclean" ? `“${m.name}” was not shut down cleanly. Review its restore points.` : m.keep ? `Everything stays on “${m.name}”.` : m.trouble ? `The copy of “${m.name}” could not be deleted yet. HangarDive tries again.` : `The copy of “${m.name}” and its data are deleted.`);
/** What the job contacted and what it was refused. A row stays the same element while the list grows: a button that is moved or replaced while it is pressed would not hear the click. */
const rowsOf = new Map(); let rowsFor = "";
function sites(s) {
  const hosts = s?.hosts ?? [], no = hosts.filter((h) => h.endsWith(" (blocked)")).length, yes = hosts.length - no, cut = s?.unlisted ?? {}, plus = (on) => (on ? "+" : ""), box = $("sites").querySelector("ul");
  $("sites").querySelector("summary").textContent = [`${yes}${plus(cut.reached)} ${s?.machine ? "" : yes === 1 ? "site " : "sites "}contacted`, no && `${no}${plus(cut.refused)} refused`].filter(Boolean).join(", ");
  if (rowsFor !== (s?.id ?? "")) { rowsFor = s?.id ?? ""; rowsOf.clear(); box.replaceChildren(); }
  const row = (text) => { let li = rowsOf.get(text); if (!li) rowsOf.set(text, (li = item(text))); return li; }, offers = new Map((s?.offers ?? []).map((o) => [`${o.what} (blocked)`, o]));
  [...hosts, ...(cut.reached ? ["and more that were contacted"] : []), ...(cut.refused ? ["and more that were refused"] : [])].forEach((text, i) => { const li = row(text); add(li, s.id, offers.get(text)); if (box.children[i] !== li) box.insertBefore(li, box.children[i] ?? null); });
}
/** Beside a refused address: a quiet way to add it, never a suggestion. The question comes from the app itself. */
function add(li, job, o) {
  let b = li.querySelector("button"), t = li.querySelector("small"); if (!o) { b?.remove(); t?.remove(); return; }
  if (!b) {
    b = document.createElement("button"); t = document.createElement("small"); t.role = "status"; b.textContent = "Add to this workspace…"; b.setAttribute("aria-label", `Add ${o.what} to this workspace…`); li.append(b, t);
    b.onclick = async () => { b.disabled = true; t.textContent = ""; const bad = await window.hangardive.addRefused(job, o.what).catch(() => "This did not work. Nothing was added."); b.disabled = false; if (bad && !b.hidden) t.textContent = bad; };      // if it worked, the new state has said so already
  }
  if (b.hidden !== o.added) { b.hidden = o.added; t.textContent = o.added ? "Added, counts from the next job on" : ""; }
}
/** What the job downloaded. A name comes from a website: it is text, and nothing here opens a file. */
const bytes = (n) => (n < 1000 ? `${n} B` : n < 1e6 ? `${Math.round(n / 1000)} KB` : n < 1e9 ? `${(n / 1e6).toFixed(1)} MB` : `${(n / 1e9).toFixed(1)} GB`);
const can = (f) => !f.why && !f.saved && f.until > Date.now();
let filesShown = "", filesOf = "";
async function save(job, file, button) {
  button.disabled = true;
  try { $("files-said").textContent = await window.hangardive.saveFiles(job, file); } catch (e) { $("files-said").textContent = e.message.replace(/^.*?Error: /, ""); }
  button.disabled = false;
}
/** Rows are made again only if a file changes: a button that is replaced while it is pressed would not hear the click. */
function files(s) {
  const all = s?.files ?? [], unsure = !!s?.filesUnsure, now = JSON.stringify([s?.id, all, all.map(can), unsure]);
  if (filesOf !== (s?.id ?? "")) { filesOf = s?.id ?? ""; $("files-said").textContent = ""; }
  $("files").hidden = !all.length && !unsure; if (now === filesShown) return; filesShown = now;
  $("files-unsure").hidden = !unsure;
  $("save-all").hidden = all.filter(can).length < 2; $("save-all").onclick = (e) => save(s.id, undefined, e.currentTarget);
  $("files").querySelector("ul").replaceChildren(...all.map((f) => {
    const li = document.createElement("li"), text = document.createElement("span"), name = document.createElement("strong"), about = document.createElement("small"), type = /\.([^. ]{1,16})$/.exec(f.name)?.[1]?.toUpperCase() ?? "File";
    name.textContent = f.name;
    about.textContent = [type, ...(f.why ? [] : [bytes(f.size)]), ...(f.site ? [f.site] : []), f.why ? `Not fetched: ${f.why}` : f.saved ? f.folder ? `Saved to “${f.folder}”${f.as ? ` as “${f.as}”` : ""}` : "Saved" : can(f) ? `kept until ${new Date(f.until).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}` : "No longer kept"].join(" · ");
    text.append(name, about);
    if (f.risky && !f.why) { const w = document.createElement("small"); w.className = "unsure"; w.textContent = "A program or a script: open it only if you know what it does."; text.append(w); }
    if (f.stays && can(f)) { const w = document.createElement("small"); w.className = "unsure"; w.textContent = `Not in your folder: ${f.stays}`; text.append(w); }
    li.append(text);
    if (can(f)) { const b = document.createElement("button"); b.textContent = "Save…"; b.setAttribute("aria-label", `Save ${f.name}`); b.onclick = () => save(s.id, f.id, b); li.append(b); }
    return li;
  }));
}
/** For which job and website a login can be entered right now. What was typed goes away with that. */
let loginFor = "";
const LOGIN = ["user", "password", "code"], clearLogin = () => { for (const f of LOGIN) $(`login-${f}`).value = ""; $("login-problem").textContent = ""; };
function show(s) {
  const live = !!s && !over(s), open = s?.status === "open", body = document.body.classList, thread = $("thread"), low = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 60, other = drawn !== (s?.id ?? "");
  drawn = s?.id ?? "";
  body.toggle("live", live); body.toggle("idle", !live); body.toggle("ended", !!s && !live); $("hello").hidden = !!s; offer(); $("live").hidden = !live;
  $("stop").hidden = !live || open; $("stop").disabled = s?.status === "stopping"; $("machine").hidden = live; go();     // a running job cannot move
  if (live) $("what").removeAttribute("maxlength"); else $("what").maxLength = 4000;
  $("what").placeholder = open ? "Ask more about this" : live ? "Add an instruction" : s ? "Describe another job" : chosenMachine === null ? "Describe a job" : `Describe a job for ${machine()?.name ?? space()?.name ?? "the browser"}`;
  $("take").hidden = !["running", "waiting", "paused", "open"].includes(s?.status); $("give").hidden = $("paste").hidden = s?.status !== "takeover";
  $("allowed").hidden = !live || !s.allowed.length; $("sites").hidden = !live || !s.hosts.length;
  sites(s); files(s); showHeld();
  $("attached").textContent = s?.attached?.length ? `Attached: ${s.attached.map((f) => `${f.name} (${bytes(f.size)})`).join(", ")}` : "";
  const real = live ? s.machine?.real : ""; $("real").hidden = !real; $("real").textContent = real ? `A real computer, not isolated. ${real === "safe" ? "The connection is encrypted." : real === "local" ? "HangarDive cannot tell whether the connection is encrypted." : "The connection is not encrypted."}` : "";
  $("allowed").querySelector("ul").replaceChildren(...(s?.allowed ?? []).map((t) => item(t || "Button without a name")));
  $("title").textContent = s?.title ?? "HangarDive"; const { before, turn } = turns(s);
  const check = s?.status === "unclear", appears = check && $("unclear").hidden;
  const text = s ? word(s) + (s.why && !check ? `: ${s.why}` : "") : "No job yet";      // "Outcome unclear" says it, and the card says more
  if ($("status").textContent !== text) $("status").textContent = text;
  $("status").className = s?.ask || s?.help || check ? "waiting" : ""; $("from").textContent = [s?.machine && `On ${s.machine.name}${s.machine.real ? ", a real computer" : ""}`, s?.space && `In ${s.space}`, s?.client && `From ${s.client}`].filter(Boolean).join(" · ");
  $("job-activity").hidden = !s; $("mode").hidden = !live || !!s.machine?.real; $("mode").value = s?.mode ?? "usual"; $("mode").className = s?.mode === "all" ? "all" : ""; $("mode").querySelector("[value=all]").disabled = !!s?.noAll; $("mode").disabled = s?.status === "stopping";
  $("screen").alt = s?.machine ? "Screen of the machine" : "Browser in the VM";
  $("goes").textContent = `Mouse and keyboard go to the ${s?.machine?.real ? "real computer" : s?.machine ? "machine" : "browser"} while you are in the live view. The agent waits.`;
  const list = $("steps"), steps = turn.steps, kept = JSON.stringify([s?.missing, before.map((t) => t.proof ?? 0)]); if ($("earlier").children.length !== before.length || other || shownKept !== kept) { shownKept = kept; $("earlier").replaceChildren(...before.map((t, i) => earlier(t, i ? "" : s.missing))); list.replaceChildren(); } $("asked").textContent = turn.asked; if (other || steps.length < list.children.length || steps.length >= 300) list.replaceChildren();
  steps.slice(list.children.length).forEach((x) => list.append(item(x.text, x.kind === "person" ? "person" : "")));
  const n = steps.filter((x) => x.kind !== "person").length, end = s && (!live || open) ? s.answer : "", fold = !!end && (open || s.status === "done");
  $("trail").classList.toggle("none", !steps.length); $("trail").querySelector("summary").textContent = `${n} ${n === 1 ? "step" : "steps"}`;
  if (other || $("trail").dataset.fold !== String(fold)) { $("trail").open = !fold; $("trail").dataset.fold = String(fold); }        // folded once, then as the person leaves it
  $("busy").hidden = !live || !["starting", "running", "stopping"].includes(s.status); $("busy-text").textContent = s?.status === "starting" ? s.machine?.real ? "Connecting to the computer" : "Starting the virtual machine" : s?.status === "stopping" ? "Ending" : `Working${working()}`;
  $("page").textContent = s?.page || (s?.machine?.name ?? "");
  if (!live || s.status === "starting") { $("screen").hidden = true; $("screen").removeAttribute("src"); }
  $("ended").textContent = open ? `The ${s.machine?.real ? "computer stays connected" : `${s.machine ? "machine" : "page"} stays open`} for 15 minutes${ahead.keep ? "" : ", or until a waiting job starts,"} so you can ask more.${s.machine?.adds ? ` New files for ${s.machine.adds} get there once it is closed.` : ""}${ahead.keep && !ahead.paused && !ahead.unclear.length && ahead.jobs.some((q) => !q.problem) ? " Then the next job starts." : ""} Finish ${s.machine?.real ? "disconnects" : s.machine?.keep ? "shuts it down" : `deletes the ${s.machine ? "copy" : "VM"}`} now.${s.machine?.real ? " The computer keeps running." : ""}` : s && !live ? `${text}. ${after(s.machine, s.times?.started && !s.times.ended)}` : ""; $("finish").hidden = !open; $("finish").title = s?.machine?.real ? "End the job and disconnect" : s?.machine?.keep ? "End the job and shut down the machine" : "End the job and delete its virtual machine"; body.toggle("open", open); $("back").hidden = live || s?.machine?.trouble !== "unclean"; if (other || shownAnswer !== end) { shownAnswer = end; $("result").replaceChildren(...rich(end)); $("proof").replaceChildren(...proof(end ? s.proof : null)); $("copy").textContent = "Copy"; } $("copy").hidden = !end; $("put-away").hidden = !s || live || !!s.archived;
  $("to-template").hidden = !s || live && !open;
  $("missing").textContent = end && !before.length ? s.missing ?? "" : "";      // the note belongs to the first answer
  $("unclear").hidden = !check; $("unclear-step").textContent = check ? s.unclear ?? "" : ""; $("unclear-end").hidden = !check || !!s.checked && !ahead.unclear.some((u) => u.id === s.id);
  // A button of its own for each job: a press, also with the keyboard, that began on the one before never counts for a job that came forward meanwhile.
  if (check && $("checked").dataset.job !== s.id) { const b = $("checked").cloneNode(true), { id } = s; b.dataset.job = id; b.onclick = () => window.hangardive.checked(id); $("checked").replaceWith(b); }
  $("used").textContent = used(s?.used);
  if (s?.ask?.id !== (ask ?? undefined)) question(s?.ask ?? null);
  $("ask").hidden = !s?.ask;
  $("paused").querySelector(".end p").textContent = s?.machine?.real ? "Look at the screen first. The agent then looks at it again." : `The agent then looks at the ${s?.machine ? "screen" : "page"} again.`;
  $("paused").hidden = s?.status !== "paused"; $("notice").textContent = $("paused-why").textContent = s?.notice ?? "";
  $("mine").hidden = s?.status !== "takeover";
  $("help").hidden = !s?.help; $("help-text").textContent = s?.help ?? ""; const wants = s?.help && s.login ? `${s.id} ${s.login}` : "";
  if (wants !== loginFor) { loginFor = wants; clearLogin(); $("login").hidden = !wants; $("login-site").textContent = wants ? s.login : ""; }
  if (mine !== (s?.status === "takeover")) {
    mine = !mine; events = [];
    body.toggle("mine", mine);
    if (mine) $("stage").focus();
  }
  if (other) tellAbout();
  if (low || other || appears || s?.ask || s?.help) thread.scrollTop = thread.scrollHeight;
  place();
}
/** How long the step takes that runs now, so that a long answer of the model does not look like a standstill. */
let stepAt = 0, stepOf = "";
const working = () => { const now = cur ? `${cur.id} ${cur.status} ${cur.steps.length} ${cur.steps.at(-1)?.text} ${cur.page}` : ""; if (now !== stepOf) { stepOf = now; stepAt = Date.now(); } const s = Math.floor((Date.now() - stepAt) / 1000); return s < 5 ? "" : `, ${s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`} on this step`; };
setInterval(() => { if (cur?.status === "running" && drawn === cur.id) $("busy-text").textContent = `Working${working()}`; }, 1000);
function question(a) {
  ask = a?.id ?? null;
  $("facts").replaceChildren(); $("all").replaceChildren(); $("rest").open = false; $("question").textContent = $("yes").textContent = "";     // nothing stays behind
  if (!a) return;
  const { do: what } = a.act;
  $("question").textContent = headline(a); $("yes").textContent = consent(a); $("yes").disabled = false;
  $("yes").parentElement.classList.toggle("wide", !!a.to);     // “Allow for This Job” needs the room
  $("second").textContent = a.second && `Second model: ${brief(a.second, 140)}`;
  $("reasons").textContent = because(a);
  $("repeat").hidden = !a.repeat; $("repeat").lastChild.textContent = ` Allow ${a.to ? `any text to ${sitesOf(a)}` : a.group ?? "this"} for the rest of the job`; $("for-job").checked = false; $("for-job").onchange();
  if (a.heavy) $("counts").textContent = "Needs Touch ID or your password.";
  const list = (x) => x.map(([k, v]) => {
    const d = document.createElement("div"), t = document.createElement("dt"), b = document.createElement("dd");
    t.textContent = k; b.textContent = v; d.append(t, b); return d;
  });
  $("facts").replaceChildren(...list(a.to ? entering(a) : a.file ? handing(a) : glance(a.facts, a.act, a.reasons, a.has))); $("all").replaceChildren(...list(rows(a.facts, a.act, a.has)));
}
/** Puts the agent's pointer on the target, wherever the picture sits in the stage. */
function place() {
  const img = $("screen"), p = $("pointer");
  const show = ask && point && !img.hidden && img.naturalWidth;
  p.toggleAttribute("hidden", !show);                      // an SVG element has no hidden property
  if (!show) return;
  const k = Math.min(img.clientWidth / img.naturalWidth, img.clientHeight / img.naturalHeight);
  p.style.left = `${(img.clientWidth - img.naturalWidth * k) / 2 + point[0] * img.naturalWidth * k}px`;
  p.style.top = `${point[1] * img.naturalHeight * k}px`;
}
/** Takeover: mouse and keys in the live view go to the browser in the VM, and nowhere else. */
let events = [], timer = 0;
const flush = () => {
  clearTimeout(timer); timer = 0;
  while (mine && events.length) window.hangardive.input(events.splice(0, 500)).catch(() => {});
};
const push = (e) => { events.push(e); timer ||= setTimeout(flush, 16); };
const give = () => { flush(); window.hangardive.give(); };                             // the last key goes first
// Command on the Mac is Control in the VM.
const mods = (e) => (e.altKey ? 1 : 0) | (e.ctrlKey || e.metaKey ? 2 : 0) | (e.shiftKey ? 8 : 0);
function spot(e) {
  const img = $("screen"), r = img.getBoundingClientRect();
  if (img.hidden || !img.naturalWidth) return null;
  const k = Math.min(r.width / img.naturalWidth, r.height / img.naturalHeight), w = img.naturalWidth * k, h = img.naturalHeight * k;
  const x = (e.clientX - r.x - (r.width - w) / 2) / w, y = (e.clientY - r.y) / h;
  return { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)), inside: x >= 0 && x <= 1 && y >= 0 && y <= 1 };
}
let held = 0, last = { at: 0, x: 0, y: 0, n: 0 };
const mouse = (t) => (e) => {
  const s = mine && spot(e);
  if (!s || (t === "up" ? !held : !held && !s.inside)) return;
  e.preventDefault();
  if (t === "down") {
    $("stage").focus(); $("stage").setPointerCapture(e.pointerId);
    const again = e.timeStamp - last.at < 500 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 5;
    last = { at: e.timeStamp, x: e.clientX, y: e.clientY, n: again ? last.n % 3 + 1 : 1 };
  }
  held = e.buttons & 7;
  push({ t, x: s.x, y: s.y, button: t === "move" ? (held & 1 ? 0 : -1) : Math.min(2, e.button), buttons: held, clicks: t === "move" ? 0 : last.n, mods: mods(e) });
};
$("stage").addEventListener("pointerdown", mouse("down"));
$("stage").addEventListener("pointermove", mouse("move"));
$("stage").addEventListener("pointerup", mouse("up"));
$("stage").addEventListener("contextmenu", (e) => e.preventDefault());
$("stage").addEventListener("wheel", (e) => {
  const s = mine && spot(e); if (!s?.inside) return;
  e.preventDefault(); push({ t: "wheel", x: s.x, y: s.y, dx: e.deltaX, dy: e.deltaY, mods: mods(e) });
}, { passive: false });
const key = (down) => (e) => {
  if (!mine || e.metaKey && ["q", "w", "h", "m"].includes(e.key)) return;               // the Mac's own shortcuts stay
  e.preventDefault();
  if (down && e.metaKey && e.key === "Escape") return give();     // a way out without a mouse
  if (["Dead", "Meta", "Process"].includes(e.key)) return;
  let m = mods(e), text = "";
  // Option writes characters such as @ on a Mac. In the VM only the character counts.
  if ([...e.key].length === 1 && !e.ctrlKey && !e.metaKey) { text = e.key; m &= ~1; }
  if (e.key === "Enter") text = "\r";
  push({ t: "key", down, key: e.key, code: e.code, vk: Math.min(255, e.keyCode), text, repeat: e.repeat, mods: m });
};
$("stage").addEventListener("keydown", key(true));
$("stage").addEventListener("keyup", key(false));
/** A button that answers counts for what `on` named when it was pressed, not for what came up before it was let go. A click with no press at all comes from assistive technology and counts for what is there. */
function pressed(button, on, then) {
  let seen = null;
  button.onpointerdown = button.onkeydown = (e) => { if (e.repeat) return e.preventDefault(); if (e.type !== "keydown" || e.key === "Enter" || e.key === " ") seen = on(); };
  button.onclick = (e) => { const was = seen ?? (e.detail ? null : on()); seen = null; if (was !== null && was === on()) void then(); };
}
for (const id of ["take", "help-take"]) pressed($(id), () => cur?.id ?? null, () => window.hangardive.take());
pressed($("resume"), () => (cur ? `${cur.id} ${cur.pause}` : null), () => window.hangardive.resume(cur.id, cur.pause));
$("give").onclick = give;
$("paste").onclick = async () => { flush(); $("stage").focus(); $("paste").disabled = true; await window.hangardive.paste().catch(() => {}); $("paste").disabled = false; };      // keys typed meanwhile still count
$("login").onsubmit = async (e) => {
  e.preventDefault(); const { id, login } = cur, [user, password, code] = LOGIN.map((f) => $(`login-${f}`).value), was = loginFor;
  $("login-save").disabled = true; $("login-problem").textContent = "";
  const bad = await window.hangardive.addLogin(id, login, { user, password, code }).catch(() => "This did not work. The job may have ended.");
  $("login-save").disabled = false; if (was !== loginFor) return;
  if (bad) $("login-problem").textContent = bad; else clearLogin();
};
// A tab from a page would start a new cell in a spreadsheet: it is copied as a space.
$("copy").onclick = async () => { await navigator.clipboard.writeText(shownAnswer.replace(/\t/g, " ")); $("copy").textContent = "Copied"; };
window.hangardive.onState(state);
window.hangardive.onScreen((s) => { if (over(cur) || cur.status === "starting" || chosen !== cur.id) return; point = s.point; $("screen").src = `data:image/jpeg;base64,${s.jpeg}`; $("screen").hidden = false; });
$("screen").addEventListener("load", () => { const i = $("screen"), r = `${i.naturalWidth} / ${i.naturalHeight}`; if ($("stage").style.aspectRatio !== r) $("stage").style.aspectRatio = r; place(); });
addEventListener("resize", place);
/** Which models are chosen, which could be, and who gets the page content. `agreed` stands for exactly what was shown. */

const running = () => !over(cur) && chosen === cur.id;
/** Can the chosen place take a job now? */
const free = () => { const m = machine(); return m ? !m.installing && !m.blank && m.used !== "setup" && !(m.used === "job" && m.after === "keep" && cur?.status !== "open" && !waits()) : inBrowser() && vm === "ready"; };
const go = () => { $("go").disabled = !!voicing || !$("what").value.trim() || (running() ? cur.status === "stopping" : !ready || !free()); $("go").title = running() ? "Send" : waits() ? "Start after the others" : "Start"; $("go").setAttribute("aria-label", $("go").title); };
const pick = (which) => (r) => window.hangardive.role(which, r, !running(), chosenMachine ?? "").then(() => models(), async (e) => { await models(); said(e); });
const acts = picker($("acts"), pick("acts")), checks = picker($("checks"), pick("checks"));
let about = "", browserMode = "usual", browserNew = false;
/** Who gets what the agent sees, and what the job asks if that is not as usual. */
const tellAbout = () => { const mode = running() ? cur.mode : machine()?.mode ?? browserMode, on = running() ? cur.machine : machine(), sends = !on && (running() ? cur.newSites : browserNew); $("models").textContent = `${about}${on?.real ? " This is a real computer: every step asks." : mode === "all" ? ` Everything is allowed${sends ? ", text to new websites too" : ""}.${on ? "" : " Saved logins may still ask."}` : mode === "ask" ? " The job asks about every step." : ""}${lasts()}`; };
/** A first job can start without the settings having been seen. */
const lasts = () => { const m = machine(); return !running() && m?.after === "reset" ? ` Files saved inside “${m.name}” are gone after the job.` : ""; };
let asking = 0;                                           // only the last answer counts
const models = async () => {
  shownModels = running() ? cur.id : ""; const turn = ++asking, m = await window.hangardive.models(!running(), chosenMachine ?? ""); if (turn !== asking) return; mouth = m.voice ?? mouth; voiceShows();
  acts(m.providers, m.acts, false); checks(m.providers, m.checks, true);
  about = m.text; browserMode = m.mode; browserNew = m.newSites; agreed = m.agreed; ready = !m.missing; tellAbout(); go();
};
let browser = { state: "ready", text: "" };
const image = (s) => { browser = s; vm = s.state; setup(); offer(); if (newest) update(newest); };
/** What is missing before the next job can run where it is meant to. */
function setup() {
  // The browser's own setup comes first: it can run while a desktop is being built.
  const s = browser, gone = chosenMachine === null, missing = inBrowser() && vm !== "ready", working = missing ? "" : places.working;
  $("setup").hidden = !missing && !working && !gone; $("new").classList.toggle("off", missing); $("build").hidden = !!working || gone || vm === "building"; $("setup-busy").hidden = !working && (gone || vm !== "building");
  const bad = missing && !!s.text && vm !== "building" && !gone; $("build").textContent = bad ? "Try Again" : "Set Up"; $("report").hidden = !bad; $("setup-log").hidden = !bad || !s.log;
  $("setup-text").textContent = working ? `${working}.` : gone ? `“${chosenName}” ${places.damaged?.includes(goneId) ? "cannot be read right now. Its files are still there" : "was deleted"}. Choose where this job runs.` : vm === "building" ? `${s.text}. This takes a few minutes, you can keep using your Mac.` : s.text || (vm === "old" ? "This version needs a fresh virtual machine. Your settings and logins stay." : "Every job runs in its own virtual machine. Setting it up loads about 350 MB and takes a few minutes. HangarDive renews it by itself about once a month.");
  far(working ? places.far : vm === "building" && !gone ? s.far : null);
  go();
}
const far = (now) => drawFar($("setup-busy"), $("setup-far"), now);
/** The desktop and the browser can be set up at the same time. Only the one that is shown counts. */
window.hangardive.onFar((now) => { const mine = now?.step === browser.text; if (mine) browser.far = now; else places.far = now; setup(); if (mine && newest) update(newest); });
/** Where the next job runs: "" is the browser, "space:…" the browser with the settings of a workspace, else the id of a saved machine. null: that one was deleted and the person has not chosen again. */
let places = { machines: [], computers: [], spaces: [], working: "" }, chosenMachine = "", chosenName = "", goneId = "";
const machine = () => places.machines.find((m) => m.id === chosenMachine) ?? places.computers.find((m) => m.id === chosenMachine);
/** A workspace other than "Default". It runs in the browser, too. */
const space = () => places.spaces.find((w) => `space:${w.id}` === chosenMachine), inBrowser = () => chosenMachine === "" || !!space();
const menu = document.createElement("div"); menu.className = "picker places"; menu.popover = "auto"; menu.role = "menu"; menu.setAttribute("aria-label", "Where the job runs"); document.body.append(menu);
function choosePlace(id) { chosenMachine = id; draw(); drawPlaces(); tellAbout(); void models(); $("what").focus(); }
async function get() {
  try { await window.hangardive.getDesktop(); await loadPlaces(); choosePlace(places.machines.find((m) => m.ready)?.id ?? ""); }
  catch (e) { await loadPlaces(); said(e); }
}
function drawPlaces() {
  if (chosenMachine && !machine() && !space()) { goneId = chosenMachine; chosenMachine = null; }   // never the browser instead: the job was written for that machine
  else if (chosenMachine) chosenName = (machine() ?? space()).name;
  $("machine").querySelector("span").hidden = chosenMachine === null;
  $("machine").querySelector("b").textContent = chosenMachine === null ? "Choose where" : machine()?.name ?? space()?.name ?? "Browser";
  const row = (name, about, chosen, click, badge) => {
    const b = document.createElement("button"), t = document.createElement("span"), s = document.createElement("small");
    b.type = "button"; b.role = "menuitemradio"; b.setAttribute("aria-checked", String(chosen)); t.textContent = name; s.textContent = about; t.append(s); b.append(t);
    if (badge) { const e = document.createElement("em"); e.textContent = badge; b.append(e); }
    b.onclick = () => { menu.hidePopover(); click(); }; return b;
  };
  const about = (m) => (m.used === "setup" ? "Being set up" : m.unclean ? "Was not shut down cleanly" : m.installing ? "Installation disk in" : m.blank ? "Not installed yet" : m.ready ? "A whole computer, ready to use" : "Your machine");
  const own = (m) => row(m.name, about(m), m.id === chosenMachine, () => choosePlace(m.id));
  const ready = places.machines.find((m) => m.ready), offer = row("Linux desktop", places.working || "A whole computer, ready to use", false, get, "Get"), line = document.createElement("hr");
  offer.disabled = !!places.working;
  const manage = row("Manage Machines…", "", false, () => window.hangardive.settings("machines")); manage.role = "menuitem"; manage.removeAttribute("aria-checked");
  const spaces = row("Manage Workspaces…", "", false, () => window.hangardive.settings("spaces")); spaces.role = "menuitem"; spaces.removeAttribute("aria-checked");
  menu.replaceChildren(row("Browser", "For websites, built in", chosenMachine === "", () => choosePlace("")), ...places.spaces.map((w) => row(w.name, w.about, chosenMachine === `space:${w.id}`, () => choosePlace(`space:${w.id}`))), ...(places.spaces.length ? [document.createElement("hr")] : []), ready ? own(ready) : offer, ...places.machines.filter((m) => m !== ready).map(own), ...(places.computers.length ? [document.createElement("hr"), ...places.computers.map((m) => row(m.name, m.used ? "Real computer, in use" : `Real computer${m.local || m.kind === "rdp" ? "" : ", not encrypted"}`, m.id === chosenMachine, () => choosePlace(m.id)))] : []), line, ...(places.spaces.length ? [spaces] : []), manage);
  setup(); showHeld();
}
const loadPlaces = async () => { const said = lasts(); places = await window.hangardive.machines(); drawPlaces(); if (lasts() !== said) tellAbout(); };
$("machine").onclick = () => {
  if (menu.matches(":popover-open")) return menu.hidePopover();
  menu.showPopover();
  const b = $("machine").getBoundingClientRect(), up = b.top > innerHeight - b.bottom;
  menu.style.maxHeight = `${(up ? b.top : innerHeight - b.bottom) - 16}px`; menu.style.overflowY = "auto";
  menu.style.left = `${Math.max(8, Math.min(b.left, innerWidth - menu.offsetWidth - 8))}px`;
  menu.style.top = up ? "auto" : `${b.bottom + 6}px`; menu.style.bottom = up ? `${innerHeight - b.top + 6}px` : "auto";
  (menu.querySelector("[aria-checked=true]") ?? menu.querySelector("button")).focus();
};
menu.onkeydown = (e) => {
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  e.preventDefault(); const all = [...menu.querySelectorAll("button:not(:disabled)")];
  all[(all.indexOf(document.activeElement) + (e.key === "ArrowDown" ? 1 : all.length - 1)) % all.length]?.focus();
};
window.hangardive.onMachines(loadPlaces);
window.hangardive.onImage(image); void window.hangardive.image().then(image); void loadPlaces();
$("build").onclick = () => window.hangardive.build(); $("setup-log").onclick = () => window.hangardive.setupLog(); $("report").onclick = () => window.hangardive.report();
$("back").onclick = () => window.hangardive.settings("machines");
$("calls").querySelector("button").onclick = () => { view(cur.id); draw(); void models(); };
$("fresh").onclick = () => { view(""); draw(); void models(); $("what").focus(); };
$("what").oninput = () => { if (!$("what").value) meant = ""; else if (running()) meant = cur.id; go(); };       // stays when that job ends, until the field is empty or the person sends it again
$("what").onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!$("go").disabled) $("new").requestSubmit(); } };
/** Voice input. `voicing`: what is going on, or null. The words go into the field they were meant for, and nothing is sent by itself. */
let voicing = null, mouth = "", ticking = 0;
const LIMIT = 4000;
function voiceShows() {
  const v = voicing; $("mic").hidden = !v && !mouth;      // no button while voice is off
  const time = v?.since ? Math.floor((Date.now() - v.since) / 1000) : 0;
  $("mic-to").textContent = !v ? mouth : v.stage === "recording" ? `Stop · ${Math.floor(time / 60)}:${String(time % 60).padStart(2, "0")} · ${v.to}` : v.stage === "working" ? `Writing… ${v.to}` : "Preparing…";
  $("mic").classList.toggle("on", !!v); $("mic-cancel").hidden = !v; $("mic").disabled = !!v && v.stage !== "recording";
  $("mic").title = v ? "Stop and write down what was said" : `Speak. The recording goes to: ${mouth}`;
}
/** Throws the recording away. */
function hush() { if (voicing && !voicing.dropped) { voicing.dropped = true; void window.hangardive.voiceCancel(); } }
window.hangardive.onVoice((s) => { if (!voicing) return; Object.assign(voicing, s); if (s.stage === "recording") voicing.since = Date.now(); voiceShows(); });
$("mic").onclick = async () => {
  if (voicing) return void window.hangardive.voiceStop();
  const mine = voicing = { stage: "preparing" }, job = running() ? cur.id : "";      // job: the one the words are spoken for
  ticking = setInterval(voiceShows, 500); voiceShows(); go();
  try {
    const r = await window.hangardive.voice();
    if (r.error) said(new Error(r.error));
    else if (r.text && !mine.dropped) {
      const had = $("what").value, all = had && !/\s$/.test(had) ? `${had} ${r.text}` : had + r.text;
      $("what").value = running() ? all : all.slice(0, LIMIT); $("what").oninput(); if (job) meant = job; $("what").focus();      // also if that job has ended meanwhile: then one Enter starts nothing
      if (!running() && all.length > LIMIT) said(new Error("The text was cut at 4,000 characters."));
    }
  } catch (x) { said(x); }
  finally { clearInterval(ticking); voicing = null; voiceShows(); go(); }
};
$("mic-cancel").onclick = hush;
addEventListener("keydown", (e) => { if (e.key === "Escape" && voicing) { e.preventDefault(); hush(); } });
const said = (x) => { $("models").textContent = x.message.replace(/^.*?Error: /, ""); };
$("new").onsubmit = async (e) => {
  e.preventDefault(); const t = $("what").value, id = running() ? cur.id : "", from = chosen;
  if (sending || !id && chosenMachine === null) return;
  if (!id && copying(from)) return said(new Error("A file is still being copied. Press Start again when it has its size, or take it out with ×."));
  if (!id && meant) { meant = ""; return said(new Error("That job has ended. Send it again to start a new job with these words.")); }
  if (id && t.length > 4000) return said(new Error("An instruction can be at most 4,000 characters long."));
  sending = id ? "words" : "job"; const sent = id ? [] : chips.map((f) => f.id); showHeld();
  try { if (id ? await window.hangardive.instruct(t, id) : (await window.hangardive.job(t, agreed, chosenMachine, sent), true)) { gone(sent); if (chosen === from) { if ($("what").value === t) { $("what").value = ""; meant = ""; } } else if (drafts.get(from)?.[0] === t && !drafts.get(from)[2]?.length) drafts.delete(from); tellAbout(); go(); } else said(new Error("The job takes no more instructions.")); }
  catch (x) { await models(); if (!/models changed/.test(x.message)) said(x); }
  finally { sending = ""; showHeld(); }
};
/** Files for the job that is being written. Only a browser job takes them: there the app can tell which website gets one. */
function noFiles() { return running() ? "Files can be added only when a job starts." : chosenMachine === null ? "Choose where this job runs first." : inBrowser() ? "" : places.computers.some((c) => c.id === chosenMachine) ? "No files on a computer connected over VNC: there the app cannot tell which website gets one." : "No files on a machine yet: there the app cannot tell which website gets one."; }
/** Every field, also of the pages that are not on show. */
function fields(change) { chips = change(chips); for (const d of drafts.values()) if (d[2]) d[2] = change(d[2]); showHeld(); }
/** The files leave their field: they were removed, or went with their job. */
function gone(ids) { if (ids.length) fields((list) => list.filter((f) => !ids.includes(f.id))); }
/** Why the field takes no files just now: what came in would be lost, or go with another job. */
function busy() { return sending === "job" ? "The job is starting. Add files when it has started." : $("what").readOnly ? "The waiting job is being opened. Add files when it is here." : ""; }
function showHeld() {
  const no = noFiles(), list = running() ? [] : chips, stays = !!busy(), now = JSON.stringify([chosen, list, no, stays]);
  $("attach").classList.toggle("no", !!no); $("attach").setAttribute("aria-disabled", String(!!no)); $("attach").title = no || "Attach files: up to 10, 100 MB together";
  if (now === heldShown) return; heldShown = now;
  $("held").hidden = $("held-note").hidden = !list.length;
  $("held-note").textContent = no || "Up to 10 files, 100 MB together. Your model providers get their names, types and sizes. A website gets a file only after your yes."; $("held-note").className = no ? "bad" : "";
  $("held").replaceChildren(...list.map((f) => {
    const li = document.createElement("li"), name = document.createElement("span"), size = document.createElement("small"), x = document.createElement("button");
    name.textContent = name.title = f.name; size.textContent = f.copying ? "Copying…" : bytes(f.size); x.type = "button"; x.textContent = "×"; x.title = "Remove"; x.setAttribute("aria-label", `Remove ${f.name}`);
    x.disabled = stays;                                    // a job that is starting has its files already
    x.onclick = () => { void window.hangardive.attachRemove(f.id); gone([f.id]); };
    li.append(name, size, x); return li;
  }));
}
/** `add` has the app list files and begin to copy them. They belong to the page that was on show when it was asked for, and Start there waits for them. */
async function attach(add) {
  const no = noFiles() || busy(); if (no) return said(new Error(no));
  const at = chosen; let listed = { files: [], no: [] };
  asked.set(at, (asked.get(at) ?? 0) + 1);
  try { listed = await add((chosen === at ? chips : drafts.get(at)?.[2] ?? []).map((f) => f.id), at); } catch (e) { said(e); }
  const there = asked.has(at), more = listed.files.map((f) => ({ ...f, copying: true }));
  if (asked.get(at) > 1) asked.set(at, asked.get(at) - 1); else asked.delete(at);
  if (!there) return more.forEach((f) => void window.hangardive.attachRemove(f.id));      // the page is gone
  if (chosen === at) { chips = [...chips, ...more]; showHeld(); }
  else { const d = drafts.get(at) ?? ["", ""]; drafts.set(at, [d[0], d[1], [...(d[2] ?? []), ...more]]); }
  const refused = [...listed.no], tell = () => { if (refused.length) said(new Error(refused.join(" "))); };
  tell();
  await Promise.all(more.map(async (f) => {
    const { file, no } = await window.hangardive.attachCopied(f.id).catch((e) => ({ no: e.message }));
    fields((list) => (file ? list.map((x) => (x.id === f.id ? file : x)) : list.filter((x) => x.id !== f.id)));
    if (no && !refused.includes(no)) { refused.push(no); tell(); }
  }));
}
$("attach").onclick = () => attach((ids, at) => window.hangardive.attachPick(ids, at));
// Files dropped on the field are attached. Dropped anywhere else they open nothing.
const dragged = (e) => !!e.dataTransfer?.types.includes("Files");
addEventListener("dragover", (e) => { if (!dragged(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = $("new").contains(e.target) && !noFiles() && !busy() ? "copy" : "none"; });
addEventListener("drop", (e) => {
  if (!dragged(e)) return; e.preventDefault();
  const files = [...e.dataTransfer.files]; if ($("new").contains(e.target)) void attach((ids, at) => window.hangardive.attachDrop(files, ids, at));
});
window.hangardive.onModels(models);
$("open-settings").onclick = () => window.hangardive.settings();
$("open-activity").onclick = () => window.hangardive.activity(); $("job-activity").onclick = () => window.hangardive.activity(drawn);
addEventListener("focus", () => window.hangardive.look());   // Ollama may have started or got new models meanwhile
void models();
$("mode").onchange = async () => { try { await window.hangardive.mode($("mode").value, cur.id); } finally { draw(); } };   // back to what counts, if the person did not confirm
$("forget").onclick = () => window.hangardive.forget();
// The job on show leaves the list, and the start page comes.
$("put-away").onclick = async () => { try { await window.hangardive.archive(drawn); } catch (e) { return said(e); } view(""); draw(); void models(); };
$("for-job").onchange = () => { const to = cur?.ask?.to; if (to) $("yes").textContent = $("for-job").checked ? "Allow for This Job" : "Allow Once"; $("counts").textContent = $("for-job").checked && to ? "Text from other websites is included. The usual questions stay." : $("for-job").checked ? `The same step${cur?.machine ? "" : " on the same page"} then works without asking, also with other files, texts or recipients.` : "Counts for this one time only."; };
// The job that was shown when the button went down: another one may have come forward since.
let pressedFor = "";
$("finish").onpointerdown = $("stop").onpointerdown = () => { pressedFor = cur?.id ?? ""; };
$("finish").onclick = $("stop").onclick = (e) => { if (running() && (!e.detail || pressedFor === cur.id)) void window.hangardive.stop(cur.id); };
pressed($("no"), () => ask, () => window.hangardive.reply(ask, false));
pressed($("yes"), () => ask, async () => {
  const id = ask;
  $("yes").disabled = true;
  try { await window.hangardive.reply(id, true, $("for-job").checked); } catch (e) { $("counts").textContent = e.message.replace(/^.*?Error: /, ""); }
  if (ask === id) $("yes").disabled = false;               // not confirmed: the question stays open
});
$("pause").onclick = () => window.hangardive.pauseQueue(!ahead.paused);
$("keep-page").onchange = () => window.hangardive.keepPage($("keep-page").value === "keep").catch(said);
window.hangardive.onQueue(queue); void window.hangardive.queue().then(queue);
window.hangardive.onPast(jobs);
window.hangardive.past().then(jobs); window.hangardive.onKept(kept); window.hangardive.kept().then(kept); window.hangardive.state().then(state);
/** Only if it is another one: a screen reader reads a status aloud each time it is written. */
const say = (e, text) => { if (e.textContent !== text) e.textContent = text; };
/** A new version: offered, loading, loaded, and there after the restart. A failure is shown only if the person wanted to load it. */
let newest = null;
const update = (u) => {
  newest = u; const { phase, version, waits } = u, found = phase === "found", ready = phase === "ready", failed = phase === "failed" && !!version, loading = phase === "loading", checking = phase === "checking";
  const news = !!version && (found || ready || failed || loading || checking), renews = !news && vm === "building", box = $("update"), bar = box.querySelector("progress");
  box.hidden = !news && !u.updated; bar.hidden = !loading && !checking && !renews; drawFar(bar, box.querySelector("small"), loading ? u.far : renews ? browser.far : null);
  say(box.querySelector("p"), !news ? `HangarDive was updated to version ${u.updated}.${renews ? ` The browser is set up again. ${browser.text}.` : ""}` : found ? `Version ${version} is available` : ready ? u.trouble ? u.text : `Version ${version} is ready${waits ? " and is installed when you quit" : ""}` : loading ? `Loading version ${version}` : u.text);
  $("update-go").textContent = found ? "Download & Install" : ready ? "Restart Now" : failed ? "Try Again" : "OK"; $("update-go").hidden = loading || checking || ready && waits; $("update-skip").hidden = !found && !loading; $("update-skip").textContent = loading ? "Cancel" : "Skip";
};
$("update-go").onclick = () => (["found", "failed"].includes(newest.phase) && newest.version ? window.hangardive.updateLoad(newest.version) : newest.phase === "ready" ? window.hangardive.restart() : window.hangardive.updateSeen());
// Cancel comes up where the other button was, so the second click of a double click does not count.
$("update-skip").onclick = (e) => { if (newest.phase !== "loading") void window.hangardive.updateSkip(newest.version); else if (e.detail < 2) void window.hangardive.updateCancel(); };
window.hangardive.onUpdate(update); void window.hangardive.update().then(update);

/** Offered once on the start page, after the browser is set up. The settings have it too. */
function offer() { $("offer").hidden = !offered || vm !== "ready" || !$("hello") || $("hello").hidden; }
const answer = async (id) => {
  $("offer-yes").disabled = $("offer-no").disabled = true; const name = offered.name, r = await window.hangardive.answerOffer(id); $("offer-yes").disabled = $("offer-no").disabled = false;
  if (r) { $("offer").querySelector("p").textContent = r; return; }
  if (!id) { offered = null; return offer(); }
  $("offer").querySelector("p").textContent = `Connected. New sessions of ${name} can hand over jobs.`; $("offer-yes").hidden = $("offer-no").hidden = true; setTimeout(() => { offered = null; offer(); }, 8000);
};
$("offer-yes").onclick = () => answer(offered.id); $("offer-no").onclick = () => answer(null);
window.hangardive.offer().then((p) => { offered = p; if (p) $("offer").querySelector("p").textContent = `${p.name} is on this Mac. Connect it, and it can hand over jobs to HangarDive.`; offer(); });
