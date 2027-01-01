// The connected computers on the "Machines" page of the settings. A saved password never comes back here, and nothing is saved that was not tested.
{
  const list = $("computers"), cards = new Map(), FIELDS = ["name", "host", "port", "password"]; let fresh = null;
  const make = (id) => {
    const c = $("computer").content.firstElementChild.cloneNode(true), e = (n) => c.querySelector(`[name=${n}]`), q = (s) => c.querySelector(s);
    const say = (t, bad = false) => { q(".result").textContent = txShow(t); q(".result").classList.toggle("bad", bad); }, read = () => ({ id, ...Object.fromEntries(FIELDS.map((n) => [n, e(n).value])) });
    let saved = null, tried = "", busy = false;
    const card = {
      c, fill(x) {
        const was = saved; saved = x; if (x) { q("summary b").textContent = x.name; q("summary small").textContent = tx(x.local ? "js.realVia" : "js.realPlain", { used: x.used ? tx("js.used") : "" }); }
        else { q("summary b").textContent = tx("js.newComputer"); q("summary small").textContent = tx("js.notConnectedYet"); }
        if (x) for (const n of ["name", "host", "port"]) if (!was || e(n).value === String(was[n])) e(n).value = String(x[n]);      // what the person is changing stays
        e("password").placeholder = x ? tx("js.saved") : ""; card.draw();
      },
      /** Which button leads on: a new address or password has to be tested as it is typed now. */
      draw() {
        const now = JSON.stringify(read()), other = !saved || e("host").value.trim() !== saved.host || (e("port").value.trim() || "5900") !== String(saved.port) || !!e("password").value, renamed = !!saved && e("name").value.trim() !== saved.name, ok = !!tried && tried === now;
        if (!ok) { q(".seen").hidden = true; q("img").removeAttribute("src"); }
        q(".save").disabled = busy || !!saved?.used || !(other ? ok : renamed); q(".test").disabled = busy || !!saved?.used; q(".remove").disabled = busy || !!saved?.used; q(".remove").textContent = tx(saved ? "js.removeDots" : "js.cancel"); for (const n of FIELDS) e(n).disabled = busy;
      },
    };
    const run = async (f) => { busy = true; card.draw(); try { return await f(); } finally { busy = false; card.draw(); } };
    c.oninput = () => { say(""); tried = ""; card.draw(); };
    q(".test").onclick = () => run(async () => {
      const x = read(); say(tx("js.connectingConfirm")); const r = await window.settings.computerTest(x);
      if (r.error) { tried = ""; return say(r.error, true); }
      tried = JSON.stringify(x); q("img").src = `data:image/jpeg;base64,${r.ok.picture}`; q(".seen small").textContent = tx("js.screenNow", { width: String(r.ok.width), height: String(r.ok.height) }); q(".seen").hidden = false; say(tx(id ? "js.works" : "js.worksSave"));
    });
    c.onsubmit = (v) => { v.preventDefault(); if (q(".save").disabled) return; void run(async () => { const r = await window.settings.computerSave(read()); if (r.error) return say(r.error, true); e("password").value = ""; tried = ""; say(tx("js.savedPeriod")); if (!id) drop(); draw(r.ok); }); };
    q(".remove").onclick = () => { if (!saved) return drop(); void run(async () => { const r = await window.settings.computerRemove(id); if (r.error) say(r.error, true); else draw(r.ok); }); };
    return card;
  };
  const drop = () => { fresh?.c.remove(); fresh = null; $("computer-add").hidden = false; };
  const draw = (v) => {
    for (const [id, k] of cards) if (!v.computers.some((x) => x.id === id)) { k.c.remove(); cards.delete(id); }
    v.computers.forEach((x, i) => { let k = cards.get(x.id); if (!k) cards.set(x.id, (k = make(x.id))); if (list.children[i] !== k.c) list.insertBefore(k.c, list.children[i] ?? null); k.fill(x); });
    $("computers-problem").textContent = txShow(v.problem);
  };
  txChanged(() => { for (const k of cards.values()) k.c.querySelector(".result").textContent = ""; fresh?.fill(null); void load(); });
  const load = async () => { const r = await window.settings.computers(); if (r.ok) draw(r.ok); };
  $("computer-add").onclick = () => { fresh = make(""); fresh.fill(null); fresh.c.querySelector("details").open = true; list.append(fresh.c); $("computer-add").hidden = true; fresh.c.querySelector("[name=name]").focus(); };
  $("computer-guide").onclick = () => window.settings.open("computers");
  window.settings.onMachines(load); void load();
}
