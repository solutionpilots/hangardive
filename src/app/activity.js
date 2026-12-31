// Shows the lines the main process sends. Everything is text, never markup.
const $ = (id) => document.getElementById(id), PAGE = 500, MOST = 20000;
let most = PAGE, turn = 0, late = 0;
const when = new Intl.DateTimeFormat(undefined, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" }), clock = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });
function row(r, one) {
  const li = document.createElement("li"), t = document.createElement("time"), p = document.createElement("p"), more = [r.by, !one && r.title && `Job: ${r.title.slice(0, 80)}`].filter(Boolean).join(" · ");
  if (r.at) { t.dateTime = new Date(r.at).toISOString(); t.textContent = when.format(r.at); t.title = new Date(r.at).toLocaleString(); } else t.textContent = "No time kept";
  if (r.until) t.textContent += ` – ${clock.format(r.until)}`;
  p.textContent = r.text; li.className = r.what; li.append(t, p); if (more) { const s = document.createElement("small"); s.textContent = more; li.append(s); } return li;
}
async function draw() {
  const mine = ++turn, job = $("job").value, x = await window.activity.get({ job, what: $("what").value, find: $("find").value, most }); if (mine !== turn) return;
  // A job that is gone takes the choice with it.
  const all = x.jobs.map((j) => { const o = document.createElement("option"); o.value = j.id; o.textContent = `${j.title}${j.archived ? " (archived)" : ""}`; return o; }), known = !job || x.jobs.some((j) => j.id === job);
  if (JSON.stringify([...$("job").options].slice(1).map((o) => [o.value, o.textContent])) !== JSON.stringify(all.map((o) => [o.value, o.textContent]))) { $("job").replaceChildren($("job").options[0], ...all); $("job").value = known ? job : ""; }
  if (!known) return draw();
  $("save").hidden = !job; $("rows").replaceChildren(...x.rows.map((r) => row(r, !!job))); $("none").hidden = !!x.rows.length; $("more").hidden = !x.more; $("more").disabled = most >= MOST; $("more").textContent = most >= MOST ? `${x.more} more. Choose a job or search to see them` : `Show More (${x.more})`;
}
const fresh = () => { most = PAGE; $("result").textContent = ""; void draw(); };
const only = async (id) => { $("what").value = $("find").value = ""; if (id && ![...$("job").options].some((o) => o.value === id)) $("job").append(Object.assign(document.createElement("option"), { value: id })); $("job").value = id; fresh(); };
$("job").onchange = $("what").onchange = fresh; $("find").oninput = () => { clearTimeout(late); late = setTimeout(fresh, 150); };
$("more").onclick = () => { most += PAGE; void draw(); };
$("save").onclick = async () => { $("save").disabled = true; try { $("result").textContent = await window.activity.save($("job").value); } catch { $("result").textContent = "That did not work."; } $("save").disabled = false; };
// While text is marked, or the person reads further down, the lines stay where they are.
let waits = false; const main = document.querySelector("main"), still = () => main.scrollTop > 20 || !!String(getSelection());
const catchUp = () => { if (waits && !still()) { waits = false; void draw(); } };
window.activity.onChanged((now) => { if (!now && still()) waits = true; else void draw(); });
main.onscroll = document.onselectionchange = catchUp;
window.activity.onJob(only); window.activity.first().then(only);
