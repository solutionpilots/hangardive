// The "Machines" page of the settings. It shows what the main process says and sends what the person chooses; dialogs open there.
// Everything is a constant: a function declared in a block would still replace one of the same name in settings.js.
{
  const page = document.querySelector("[data-page=machines]"), list = $("machines"), cards = new Map();
  const SIZES = [[1024, 768], [1280, 800], [1440, 900], [1920, 1080]], GIGABYTES = [2, 4, 8, 16, 32], PROCESSORS = [1, 2, 4, 6, 8, 12];
  let view = null, failed = "";
  const wireHere = (c, now, save) => wire(c, now, save, (t) => { failed = t; draw(view); });

  /** Runs one action and shows what there is afterwards, also after a refusal. */
  const act = async (action, ...a) => {
    failed = "";
    const r = await window.settings[action](...a);
    if (r.ok) return draw(r.ok);
    failed = r.error;
    await load();
  };
  const load = async () => { const r = await window.settings.machines(); if (r.ok) draw(r.ok); };
  /** What the machines take on the disk. A browser job does not report to this page, so it is also read when the page is opened. Not while another page is shown. */
  const drawStorage = async () => {
    if (page.hidden) return;
    const r = await window.settings.storage();
    if (!r.ok) { $("storage").hidden = false; $("storage-total").textContent = r.error; return $("storage").querySelector("section").replaceChildren(); }
    const size = (b) => (b >= 1e8 ? tx("js.gigabytes", { n: txNum(b / 1e9, 1) }) : tx("js.megabytes", { n: `${Math.ceil(b / 1e6)}` }));
    $("storage").hidden = !r.ok.length;
    $("storage-total").textContent = tx("js.upTo", { size: size(r.ok.reduce((all, x) => all + x.bytes, 0)) });
    $("storage").querySelector("section").replaceChildren(...r.ok.map((x) => {
      const row = document.createElement("div"), text = document.createElement("span"), about = document.createElement("small"), much = document.createElement("b");
      row.className = "row"; row.dataset.id = x.id; text.textContent = txShow(x.title); about.textContent = txShow(x.about); about.className = x.id.startsWith("copy:") ? "warn" : ""; much.textContent = x.bytes ? size(x.bytes) : tx("js.sizeUnknown");
      text.append(about); row.append(text, much);
      if (x.show) { const b = document.createElement("button"); b.type = "button"; b.textContent = tx("js.showFinder"); b.onclick = () => act("showSpace", x.id); row.append(b); }
      return row;
    }));
  };
  document.querySelector("[data-tab=machines]").addEventListener("click", () => void drawStorage());
  /** Values to choose from, always with the one that is set. */
  const choices = (select, values, now, label) => {
    const all = [...new Set([...values, now])].sort((a, b) => parseInt(a) - parseInt(b));
    select.replaceChildren(...all.map((v) => option(String(v), label(v)))); select.value = String(now);
  };
  const SAYS_OF = ({ use }) => tx({ write: "js.machineWrite", read: "js.machineRead", both: "js.machineBoth" }[use]);
  const spec = (id) => view.machines.find((m) => m.id === id);
  const machineCard = (id) => {
    const c = $("machine").content.firstElementChild.cloneNode(true), e = (name) => c.querySelector(`[name=${name}]`);
    c.dataset.id = id;
    e("name").onchange = () => act("update", id, { name: e("name").value });
    e("name").onkeydown = (k) => { if (k.key === "Enter") e("name").blur(); };
    e("after").onchange = () => act("update", id, { after: e("after").value });
    wireHere(c, () => spec(id), (x) => act("update", id, x)); e("during").onchange = () => fill(c, spec(id));
    for (const k of ["memoryMb", "cpus"]) e(k).onchange = () => act("update", id, { [k]: Number(e(k).value) });
    e("others").onchange = () => act("update", id, { others: e("others").value === "yes" });
    e("mode").onchange = () => act("update", id, { mode: e("mode").value });
    e("controls").onchange = () => act("update", id, { controls: e("controls").value === "yes" });
    e("screen").onchange = () => { const [width, height] = e("screen").value.split("x").map(Number); void act("update", id, { width, height }); };
    e("share").onclick = () => act("share", id);
    e("eject").onclick = () => act("eject", id);
    e("attach").onclick = () => act("attach", id);
    e("remove").onclick = () => act("trash", id);
    e("setup").onclick = () => (c.dataset.used === "setup" ? act("show", id) : act("setUp", id, e("during").value));
    e("back").onchange = () => { const at = Number(e("back").value); e("back").value = ""; if (at) void act("restore", id, at); };
    return c;
  };
  const fill = (c, m) => {
    const e = (name) => c.querySelector(`[name=${name}]`), say = (name, t) => { c.querySelector(`small.${name}`).textContent = t; }, busy = m.used !== "";
    c.dataset.used = m.used;
    const state = m.used === "setup" ? tx("js.stateSetup") : m.used === "job" ? tx("js.stateJob") : m.unclean ? m.dates.length ? tx("js.stateUncleanReview", { date: txShow(m.dates[0].text) }) : tx("js.stateUnclean") : m.installing ? tx("js.stateInstalling") : m.blank ? tx("js.stateBlank") : tx("js.stateLine", { after: tx(m.after === "reset" ? "js.resetAfter" : "js.keeps"), network: tx({ off: "js.noNetwork", only: "js.chosenTargets", internet: "js.internet", all: "js.internetInternal" }[m.network]) });
    c.querySelector("summary b").textContent = m.name;
    const small = c.querySelector("summary small"); small.textContent = state; small.className = m.unclean && !busy ? "warn" : "";
    if (document.activeElement !== e("name")) e("name").value = m.name;
    e("after").value = m.after; say("after", tx(m.after === "reset" ? "js.afterReset" : "js.afterKeep"));
    reach(c, m, e("during").value, (x) => act("update", m.id, x));
    e("others").value = m.others ? "yes" : "no";
    e("mode").value = m.mode; say("mode", tx(ABOUT[m.mode]));
    e("controls").value = m.controls ? "yes" : "no"; c.querySelector(".reads").hidden = !m.ready;
    const [low, high] = view.limits.memoryMb, [, most] = view.limits.cpus;
    choices(e("memoryMb"), GIGABYTES.map((g) => g * 1024).filter((v) => v >= low && v <= high), m.memoryMb, (v) => tx("js.gigabytes", { n: +(v / 1024).toFixed(1) }));
    choices(e("cpus"), PROCESSORS.filter((v) => v <= most), m.cpus, String);
    choices(e("screen"), SIZES.map(([w, h]) => `${w}x${h}`), `${m.width}x${m.height}`, (v) => v.replace("x", " × "));
    shares(c, m.folders, SAYS_OF, (x) => act("update", m.id, x));
    c.querySelector(".installing").hidden = !m.installing; c.querySelector(".blank").hidden = !m.blank || m.installing;
    e("back").replaceChildren(option("", tx("js.goBack")), ...m.dates.map((d) => option(String(d.at), txShow(d.text)))); e("back").hidden = !m.dates.length;
    for (const x of c.querySelectorAll("input, select, button")) x.disabled = busy;
    e("setup").textContent = tx(m.used === "setup" ? "js.showWindow" : "js.setUpDots"); e("setup").disabled = m.used === "job" && m.after === "keep" || m.blank && !m.installing || !!view.working;
  };
  const draw = (v) => {
    view = v;
    for (const [id, c] of cards) if (!v.machines.some((m) => m.id === id)) { c.remove(); cards.delete(id); }
    v.machines.forEach((m, i) => {
      let c = cards.get(m.id); const fresh = !c;
      if (fresh) cards.set(m.id, (c = machineCard(m.id)));
      if (list.children[i] !== c) list.insertBefore(c, list.children[i] ?? null);
      fill(c, m);
      // A new one of the person's own, or one that needs a look, opens by itself.
      if (fresh && shown && (!m.ready || m.unclean)) c.querySelector("details").open = true;
    });
    shown = true;
    const { mode, only } = v.browser, b = $("browser"), now = { network: mode, targets: only };
    b.querySelector("summary small").textContent = tx({ internet: "js.reachesPublic", only: "js.reachesOnly", all: "js.reachesAll" }[mode]);
    reach(b, now, "", (x) => act("browser", x), { internet: "js.browserInternet", only: "js.browserOnly", all: "js.browserAll" }, mode === "all");
    const status = $("machine-status"), text = v.working || failed || v.problem;
    status.hidden = !text; status.querySelector("p").textContent = txShow(text); status.querySelector("p").classList.toggle("bad", !v.working); status.querySelector("progress").hidden = !v.working; drawFar(status.querySelector("progress"), $("machine-far"), v.working ? v.far : null); $("machine-report").hidden = !!v.working || !text;
    $("machine-log").hidden = !!v.working || !v.log || !!failed && failed !== v.problem;      // not beside a sentence about something else
    $("ready").hidden = v.machines.some((m) => m.ready);
    $("renew").hidden = v.desktop !== "old" || !v.machines.some((m) => m.ready);
    const found = [...v.damaged.map((id) => [id, tx("js.unreadableMachine"), tx("js.filesStill")]),
      ...v.spare.map((s) => [s.id, tx("js.unusedFiles", { name: s.name }), tx("js.unusedMore")]),
      ...v.left.map((s) => [s.id, tx("js.leftFiles", { name: s.name }), tx("js.leftMore")])];
    $("damaged").hidden = !found.length;
    $("damaged").replaceChildren(...found.map(([id, title, more]) => {
      const row = document.createElement("div"), text = document.createElement("span"), about = document.createElement("small"), show = document.createElement("button");
      row.className = "row"; text.textContent = title; about.textContent = more; text.append(about);
      show.type = "button"; show.textContent = tx("js.showFinder"); show.onclick = () => act("reveal", id);
      row.append(text, show); return row;
    }));
    for (const x of page.querySelectorAll("#get, #newer, [data-add]")) x.disabled = !!v.working;
    void drawStorage();
  };
  window.settings.onFar((now) => { if (view?.working) { view.far = now; drawFar($("machine-status").querySelector("progress"), $("machine-far"), now); } });
  let shown = false;                                        // the first drawing opens nothing
  wireHere($("browser"), () => ({ targets: view.browser.only }), (x) => act("browser", x));
  $("machine-log").onclick = () => act("log");
  $("machine-report").onclick = () => window.settings.report(failed || view.problem);
  $("get").onclick = $("newer").onclick = () => act("add", "ready");
  for (const b of page.querySelectorAll("[data-add]")) b.onclick = () => act("add", b.dataset.add);
  window.settings.onMachines(load);
  txChanged(() => { failed = ""; void load(); });
  window.settings.onTab((name) => tabs.find((t) => t.dataset.tab === name)?.click());
  void load();
}
