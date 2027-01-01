// The network list that machines and workspaces share, and the "Workspaces" page.
const SAYS = { off: "js.netOff", only: "js.netOnly", internet: "js.netInternet", all: "js.netAll" };
/** The network row and its list. `now`: what is set. `save` sends { network }, or { targets } with the list that was `seen` before, as it may have changed elsewhere. `problem` tells what is wrong with a typed target. */
const wire = (c, now, save, problem) => {
  const e = (name) => c.querySelector(`[name=${name}]`), add = async () => {
    const typed = e("target").value.trim(); if (!typed) return;
    e("allow").disabled = true;
    const r = await window.settings.target(typed);         // looks the name up once, so it can take a moment
    e("allow").disabled = false;
    if (r.error) return problem(r.error);                   // shown by `problem`
    e("target").value = "";
    await save({ targets: [...now().targets, r.ok], seen: now().targets });
  };
  e("network").onchange = () => save({ network: e("network").value });
  e("allow").onclick = add; e("target").onkeydown = (k) => { if (k.key === "Enter") { k.preventDefault(); void add(); } };
};
const reach = (c, { network, targets }, during, save, says = SAYS, warn = false) => {
  c.querySelector("[name=network]").value = network; c.querySelector("small.network").textContent = tx(says[network]); c.querySelector("small.network").classList.toggle("warn", warn);
  c.querySelector(".targets").hidden = network !== "only" && during !== "only";
  c.querySelector(".targets ul").replaceChildren(...targets.map((t) => {
    const li = $("target").content.firstElementChild.cloneNode(true), name = !/^[\d./]+$/.test(t.to), box = li.querySelector("input"), others = (f) => save({ targets: targets.flatMap((o) => (o === t ? f : [o])), seen: targets });
    li.querySelector("b").textContent = t.to; li.querySelector("small").textContent = t.ports ? tx(/[-,]/.test(t.ports) ? "js.ports" : "js.port", { ports: t.ports.replaceAll(",", ", ") }) : tx("js.allPorts");
    li.querySelector(".inside").hidden = !name; li.querySelector(".inside").title = tx("js.insideHelp"); box.checked = t.inside;
    box.onchange = () => others([{ ...t, inside: box.checked }]);
    li.querySelector("button").setAttribute("aria-label", tx("js.removeNamed", { name: t.to })); li.querySelector("button").onclick = () => others([]);
    return li;
  }));
};

/** The shared folders of a card, one row each. `says`: what a choice means there. `save` sends one change; only the main process brings in a folder. */
let aims = 0;
const shares = (c, folders, says, save, browser = false) => {
  const box = c.querySelector(".folders ul"), now = folders && JSON.stringify([txLang(), folders]); if (c.foldersShown === now) return; c.foldersShown = now;
  const writable = folders.filter((f) => f.use !== "read"), group = `aim-${++aims}`;
  box.replaceChildren(...folders.map((f) => {
    const li = $("folder").content.firstElementChild.cloneNode(true), use = li.querySelector("select"), about = li.querySelector("small"), aim = li.querySelector(".aim"), at = aim.querySelector("input"), off = li.querySelector("button"), change = async (x) => { c.foldersShown = ""; await save({ folder: { path: f.path, ...x } }); };
    li.querySelector("b").textContent = f.name; li.querySelector("b").title = f.path; about.textContent = says(f); about.className = !browser && f.use === "both" ? "warn" : "";
    use.value = f.use; use.setAttribute("aria-label", tx("js.mayDoWith", { name: f.name })); use.onchange = () => change({ use: use.value });
    aim.hidden = !browser || f.use === "read" || writable.length < 2; at.name = group; at.checked = !!f.downloads; at.setAttribute("aria-label", tx("js.downloadsTo", { name: f.name })); at.onchange = () => change({ downloads: true });
    off.setAttribute("aria-label", tx("js.removeNamed", { name: f.name })); off.onclick = () => change({ drop: true });
    return li;
  }));
};

{
  const list = $("spaces"), cards = new Map(), say = (t) => { $("space-notice").textContent = txShow(t); }; let state = null, opened = "";
  /** What was refused goes back to what counts. */
  const act = async (action, ...a) => { say(""); const r = await window.settings[action](...a); if (r.error) { await again(); say(r.error); } else head(r.ok); return r; };
  const spec = (id) => (id ? state.spaces.find((w) => w.id === id) : { id: "", name: tx("js.default"), ...state.base });
  const unchosen = (w) => !!w.models && !(w.models.acts && w.models.checks);
  const NETS = { internet: "js.publicSites", all: "js.publicInternal" }, ASKS = { ask: "js.asksAll", usual: "js.auto", all: "js.allAllowedLow" };
  const select = (what, values, now, change) => { const s = document.createElement("select"); s.setAttribute("aria-label", what); s.append(...Object.entries(values).map(([k, v]) => option(k, v))); s.value = now; s.onchange = () => change(s.value); return s; };
  const row = (title, small, control) => { const d = document.createElement("div"), t = document.createElement("span"), m = document.createElement("small"); d.className = "row"; t.textContent = title; m.textContent = small; t.append(m); d.append(t, control); return d; };
  let made = 0;
  const SEES = () => tx("js.seesNames"), PUTS = (f) => tx(f.downloads ? "js.downloadsHere" : "js.nothingHereNow");
  const says = (f) => (f.use === "read" ? SEES() : f.use === "write" ? tx("js.writeOnly", { puts: PUTS(f) }) : tx("js.readWrite", { sees: SEES(), puts: PUTS(f) }));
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
    text("stay", tx(w.stay ? "js.stayNext" : w.kept ? "js.stayOld" : "js.stayOut"));
    text("hide", tx(w.hide ? "js.hideOn" : "js.hideOff"));
    e("newSites").value = w.newSites ? "yes" : "no"; put("receivers", w.receivers.map((x) => x.replace("https://", "")).join(", ")); c.querySelector(".receivers").hidden = !w.newSites;
    text("newSites", tx(!w.newSites ? "js.enteredChecked" : (w.id ? w.mode : s.mode) === "all" ? "js.offEverything" : "js.youSeeSite"));
    shares(c, w.folders, says, (x) => act("spaceUpdate", w.id, x), true);
    if (!w.id) { c.querySelector("summary small").textContent = tx(w.stay ? "js.browserStay" : "js.browserChoose"); return; }
    const on = s.logins.filter((l) => w.logins[l.id]).length;
    c.querySelector("summary small").classList.toggle("warn", unchosen(w)); c.querySelector("summary small").textContent = unchosen(w) ? tx("js.chooseAgain") : [NETS[w.browser.mode] ? tx(NETS[w.browser.mode]) : tx("js.onlyAddresses", { n: w.browser.only.length }), on ? tx("js.loginCount", { n: on }) : tx("js.noLoginsLow"), tx(ASKS[w.mode])].join(", ");
    put("name", w.name); put("words", w.words.join(", ")); e("mode").value = w.mode; text("mode", tx(ABOUT[w.mode]));
    reach(c, { network: w.browser.mode, targets: w.browser.only }, "", (x) => act("spaceUpdate", w.id, x), { internet: "js.spaceInternet", only: "js.spaceOnly", all: "js.spaceAll" }, w.browser.mode === "all");
    c.querySelector(".logins").replaceChildren(...s.logins.map((l) => row(l.name, loginFor(l, w), select(tx("js.useOf", { name: l.name }), { off: tx("js.off"), ask: tx("js.asksEachTime"), alone: tx("js.signsInAlone") }, w.logins[l.id] ?? "off", (use) => act("spaceUpdate", w.id, { login: l.id, use })))));
    c.querySelector(".others").replaceChildren(...w.others.map((o) => row(o.name, tx("js.mayHandOver"), select(tx("js.jobsFrom", { name: o.name }), { no: tx("js.notThisSpace"), yes: tx("js.mayUse") }, o.on ? "yes" : "no", (v) => act("spaceUpdate", w.id, { other: o.id, on: v === "yes" })))));
    e("own").value = w.models ? "yes" : "no"; text("models-about", tx(unchosen(w) ? "js.oneMissing" : w.models ? "js.onlyHere" : "js.sameAll"));
    for (const r of c.querySelectorAll(".roles")) r.hidden = !w.models;
    if (w.models) { const usable = s.providers.filter((p) => s.keys.includes(p.id) || local(p.url)); c.pickers.acts(usable, w.models.acts, false); c.pickers.checks(usable, w.models.checks, true); }
  };
  const loginFor = (l, w) => { const line = tx("js.loginFor", { sites: l.sites.map((x) => x.replace("https://", "")).join(", ") }); return w.logins[l.id] !== "alone" ? line : tx(w.mode === "ask" ? "js.stillAsksSpace" : "js.othersStillAsk", { line }); };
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
