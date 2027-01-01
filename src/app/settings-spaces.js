// The network list that machines and workspaces share, and the "Workspaces" page.
const SAYS = { off: "The machine can reach nothing.", only: "The targets below and nothing else, with any program.", internet: "Everything public, but not your internal network.", all: "The internet and your internal network, not your Mac itself." };
/** The network row and its list. `now`: what is set. `save` sends { network }, or { targets } with the list that was `seen` before, as it may have changed elsewhere. `problem` tells what is wrong with a typed target. */
const wire = (c, now, save, problem) => {
  const e = (name) => c.querySelector(`[name=${name}]`), add = async () => {
    const typed = e("target").value.trim(); if (!typed) return;
    e("allow").disabled = true;
    const r = await window.settings.target(typed);         // looks the name up once, so it can take a moment
    e("allow").disabled = false;
    if (r.error) return problem(r.error);
    e("target").value = "";
    await save({ targets: [...now().targets, r.ok], seen: now().targets });
  };
  e("network").onchange = () => save({ network: e("network").value });
  e("allow").onclick = add; e("target").onkeydown = (k) => { if (k.key === "Enter") { k.preventDefault(); void add(); } };
};
const reach = (c, { network, targets }, during, save, says = SAYS, warn = false) => {
  c.querySelector("[name=network]").value = network; c.querySelector("small.network").textContent = says[network]; c.querySelector("small.network").classList.toggle("warn", warn);
  c.querySelector(".targets").hidden = network !== "only" && during !== "only";
  c.querySelector(".targets ul").replaceChildren(...targets.map((t) => {
    const li = $("target").content.firstElementChild.cloneNode(true), name = !/^[\d./]+$/.test(t.to), box = li.querySelector("input"), others = (f) => save({ targets: targets.flatMap((o) => (o === t ? f : [o])), seen: targets });
    li.querySelector("b").textContent = t.to; li.querySelector("small").textContent = t.ports ? `${/[-,]/.test(t.ports) ? "Ports" : "Port"} ${t.ports.replaceAll(",", ", ")}` : "All ports";
    li.querySelector(".inside").hidden = !name; li.querySelector(".inside").title = "This name leads to a computer in your internal network. Without this, such an answer is refused."; box.checked = t.inside;
    box.onchange = () => others([{ ...t, inside: box.checked }]);
    li.querySelector("button").setAttribute("aria-label", `Remove ${t.to}`); li.querySelector("button").onclick = () => others([]);
    return li;
  }));
};

/** The shared folders of a card, one row each. `says`: what a choice means there. `save` sends one change; only the main process brings in a folder. */
let aims = 0;
const shares = (c, folders, says, save, browser = false) => {
  const box = c.querySelector(".folders ul"), now = JSON.stringify(folders); if (c.foldersShown === now) return; c.foldersShown = now;
  const writable = folders.filter((f) => f.use !== "read"), group = `aim-${++aims}`;
  box.replaceChildren(...folders.map((f) => {
    const li = $("folder").content.firstElementChild.cloneNode(true), use = li.querySelector("select"), about = li.querySelector("small"), aim = li.querySelector(".aim"), at = aim.querySelector("input"), off = li.querySelector("button"), change = async (x) => { c.foldersShown = ""; await save({ folder: { path: f.path, ...x } }); };
    li.querySelector("b").textContent = f.name; li.querySelector("b").title = f.path; about.textContent = says(f); about.className = !browser && f.use === "both" ? "warn" : "";
    use.value = f.use; use.setAttribute("aria-label", `What may be done with ${f.name}`); use.onchange = () => change({ use: use.value });
    aim.hidden = !browser || f.use === "read" || writable.length < 2; at.name = group; at.checked = !!f.downloads; at.setAttribute("aria-label", `Save downloads to ${f.name}`); at.onchange = () => change({ downloads: true });
    off.setAttribute("aria-label", `Remove ${f.name}`); off.onclick = () => change({ drop: true });
    return li;
  }));
};

{
  const list = $("spaces"), cards = new Map(), say = (t) => { $("space-notice").textContent = t; }; let state = null, opened = "";
  /** What was refused goes back to what counts. */
  const act = async (action, ...a) => { say(""); const r = await window.settings[action](...a); if (r.error) { await again(); say(r.error); } else head(r.ok); return r; };
  const spec = (id) => (id ? state.spaces.find((w) => w.id === id) : { id: "", name: "Default", ...state.base });
  const unchosen = (w) => !!w.models && !(w.models.acts && w.models.checks);
  const NETS = { internet: "Public websites", all: "Public and internal websites" }, ASKS = { ask: "asks about everything", usual: "Auto", all: "everything allowed" };
  const select = (what, values, now, change) => { const s = document.createElement("select"); s.setAttribute("aria-label", what); s.append(...Object.entries(values).map(([k, v]) => option(k, v))); s.value = now; s.onchange = () => change(s.value); return s; };
  const row = (title, small, control) => { const d = document.createElement("div"), t = document.createElement("span"), m = document.createElement("small"); d.className = "row"; t.textContent = title; m.textContent = small; t.append(m); d.append(t, control); return d; };
  let made = 0;
  const SEES = "Jobs see the names of the files that lie directly in it, and so does your model provider. A website gets a file only after your yes.", PUTS = (f) => (f.downloads ? "Downloads are saved here by themselves, under a new name if one is taken." : "Nothing goes here now: downloads go to another folder.");
  const says = (f) => (f.use === "read" ? SEES : f.use === "write" ? `${PUTS(f)} Jobs do not see what is in it.` : `${SEES} ${PUTS(f)} No file is changed or deleted.`);
  const card = (id) => {
    const c = $("space").content.firstElementChild.cloneNode(true), e = (n) => c.querySelector(`[name=${n}]`), save = (x) => act("spaceUpdate", id, x); c.dataset.id = id;
    e("name").onchange = () => save({ name: e("name").value }); e("name").onkeydown = (k) => { if (k.key === "Enter") e("name").blur(); };
    e("instructions").onchange = () => save({ instructions: e("instructions").value }); e("words").onchange = () => save({ words: e("words").value.split(",") });
    e("mode").onchange = () => save({ mode: e("mode").value }); e("receivers").onchange = () => save({ receivers: e("receivers").value.split(",") }); for (const k of ["stay", "remember", "hide", "newSites", "own"]) e(k).onchange = () => save({ [k]: e(k).value === "yes" });
    e("share").onclick = () => act("spaceShare", id); e("forget").onclick = () => act("spaceForget", id); e("remove").onclick = () => act("spaceRemove", id);
    for (const x of c.querySelectorAll(".more")) if (!id) x.remove();
    if (id) {
      c.querySelector(".base").remove(); wire(c, () => ({ targets: spec(id).browser.only }), save, (t) => { say(t); drawSpaces(state); });
      c.pickers = Object.fromEntries(["acts", "checks"].map((k) => { const b = c.querySelector(`.${k}`); b.id = `space-${k}-${++made}`; return [k, picker(b, (r) => act("role", k, r, id))]; }));
    }
    return c;
  };
  const fill = (c, w, s) => {
    const e = (n) => c.querySelector(`[name=${n}]`), text = (n, t) => { c.querySelector(`small.${n}`).textContent = t; }, put = (n, v) => { if (document.activeElement !== e(n)) e(n).value = v; };
    c.querySelector("summary b").textContent = w.name; put("instructions", w.instructions);
    e("stay").value = w.stay ? "yes" : "no"; e("remember").value = w.remember ? "yes" : "no"; e("hide").value = w.hide ? "yes" : "no"; e("forget").hidden = !w.kept;
    text("stay", w.stay ? "The next job is signed in without asking, also one from another program you allow here. Kept encrypted on this Mac." : w.kept ? "Each job begins signed out. Older sign-ins are still on this Mac and may count again when you keep them. Sign Out Everywhere deletes them." : "Each job begins signed out.");
    text("hide", w.hide ? "IBANs and card numbers in the text of a page are replaced before a model gets it. It is a help, not a guarantee: pictures the agent asks for can still show them. Switch it off for jobs that have to copy or tell such a number." : "The models get IBANs and card numbers as they stand in a page.");
    e("newSites").value = w.newSites ? "yes" : "no"; put("receivers", w.receivers.map((x) => x.replace("https://", "")).join(", ")); c.querySelector(".receivers").hidden = !w.newSites;
    text("newSites", !w.newSites ? "What the agent enters is checked like any other step." : (w.id ? w.mode : s.mode) === "all" ? "Off for now, because everything is allowed here. Text goes to any website without a question." : "You see the website and the whole text before the agent enters or sends something there for the first time in a job, or opens an address it wrote itself.");
    shares(c, w.folders, says, (x) => act("spaceUpdate", w.id, x), true);
    if (!w.id) { c.querySelector("summary small").textContent = w.stay ? "For the browser. Sign-ins are kept" : "For the browser, as long as you choose no other"; return; }
    const on = s.logins.filter((l) => w.logins[l.id]).length;
    c.querySelector("summary small").classList.toggle("warn", unchosen(w)); c.querySelector("summary small").textContent = unchosen(w) ? "Choose its models again" : `${NETS[w.browser.mode] ?? `Only ${w.browser.only.length} ${w.browser.only.length === 1 ? "address" : "addresses"}`}, ${on ? `${on} ${on === 1 ? "login" : "logins"}` : "no logins"}, ${ASKS[w.mode]}`;
    put("name", w.name); put("words", w.words.join(", ")); e("mode").value = w.mode; text("mode", ABOUT[w.mode]);
    reach(c, { network: w.browser.mode, targets: w.browser.only }, "", (x) => act("spaceUpdate", w.id, x), { internet: "Public websites, but nothing in your internal network.", only: "The targets below and nothing else.", all: "Any page the browser opens can then send requests to the devices in your internal network. Not to your Mac itself." }, w.browser.mode === "all");
    c.querySelector(".logins").replaceChildren(...s.logins.map((l) => row(l.name, `Login for ${l.sites.map((x) => x.replace("https://", "")).join(", ")}${w.logins[l.id] === "alone" ? w.mode === "ask" ? ". Still asks, because this workspace asks about everything" : ". Jobs from other programs still ask, unless everything is allowed for them" : ""}`, select(`Use of ${l.name}`, { off: "Off", ask: "Asks each time", alone: "Signs in without asking" }, w.logins[l.id] ?? "off", (use) => act("spaceUpdate", w.id, { login: l.id, use })))));
    c.querySelector(".others").replaceChildren(...w.others.map((o) => row(o.name, "Whether it may hand over jobs here. The first time, HangarDive asks you.", select(`Jobs from ${o.name}`, { no: "Not this workspace", yes: "May use it" }, o.on ? "yes" : "no", (v) => act("spaceUpdate", w.id, { other: o.id, on: v === "yes" })))));
    e("own").value = w.models ? "yes" : "no"; text("models-about", unchosen(w) ? "One is missing or not available any more. No job starts here until you choose both." : w.models ? "Only for jobs here." : "The same as everywhere.");
    for (const r of c.querySelectorAll(".roles")) r.hidden = !w.models;
    if (w.models) { const usable = s.providers.filter((p) => s.keys.includes(p.id) || local(p.url)); c.pickers.acts(usable, w.models.acts, false); c.pickers.checks(usable, w.models.checks, true); }
  };
  var drawSpaces = (s) => {
    state = s; const all = [spec(""), ...s.spaces];
    for (const [id, c] of cards) if (!all.some((w) => w.id === id)) { c.remove(); cards.delete(id); }
    all.forEach((w, i) => { let c = cards.get(w.id); if (!c) cards.set(w.id, (c = card(w.id))); if (list.children[i] !== c) list.insertBefore(c, list.children[i] ?? null); fill(c, w, s); if (opened && opened === w.id) { opened = ""; c.querySelector("details").open = true; } });
  };
  const typed = $("space-new").querySelector("input"), more = async () => {
    const n = typed; if (!n.value.trim()) return;
    say(""); const r = await window.settings.spaceAdd(n.value); if (r.error) return say(r.error);
    n.value = ""; opened = r.ok.added; head(r.ok);
  };
  $("space-new").querySelector("button").onclick = more; typed.onkeydown = (k) => { if (k.key === "Enter") void more(); };
}
