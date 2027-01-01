// The connected computers on the "Machines" page of the settings. A saved password never comes back here, and nothing is saved that was not tested.
{
  const list = $("computers"), cards = new Map(), FIELDS = ["name", "kind", "host", "port", "user", "password"], PORTS = { vnc: "5900", rdp: "3389" }; let fresh = null;
  const make = (id) => {
    const c = $("computer").content.firstElementChild.cloneNode(true), e = (n) => c.querySelector(`[name=${n}]`), q = (s) => c.querySelector(s);
    const say = (t, bad = false) => { q(".result").textContent = t; q(".result").classList.toggle("bad", bad); }, read = () => ({ id, ...Object.fromEntries(FIELDS.map((n) => [n, e(n).value])) });
    let saved = null, tried = "", renewed = false, busy = false;
    const card = {
      c, fill(x) {
        const was = saved; saved = x; if (x) { q("summary b").textContent = x.name; q("summary small").textContent = `${x.used ? "A job is using it. " : ""}Real computer, ${x.local && x.kind !== "rdp" ? "through this Mac" : x.kind === "rdp" ? "encrypted" : "not encrypted"}`; }
        else { q("summary b").textContent = "New computer"; q("summary small").textContent = "Not connected yet"; }
        if (x) for (const n of ["name", "kind", "host", "port", "user"]) if (!was || e(n).value === String(was[n])) e(n).value = String(x[n]);      // what the person is changing stays
        e("password").placeholder = x ? "Saved" : ""; card.draw();
      },
      /** Which button leads on: a new address or password has to be tested as it is typed now. */
      draw() {
        const rdp = e("kind").value === "rdp", port = PORTS[e("kind").value]; q(".user").hidden = !rdp; for (const s of c.querySelectorAll("[data-kind]")) s.hidden = s.dataset.kind !== e("kind").value; e("port").placeholder = port;
        const now = JSON.stringify(read()), other = !saved || renewed || e("kind").value !== saved.kind || rdp && e("user").value.trim() !== saved.user || e("host").value.trim() !== saved.host || (e("port").value.trim() || port) !== String(saved.port) || !!e("password").value, renamed = !!saved && e("name").value.trim() !== saved.name, ok = !!tried && tried === now;
        if (!ok) { q(".seen").hidden = true; q("img").removeAttribute("src"); }
        q(".save").disabled = busy || !!saved?.used || !(other ? ok : renamed); q(".test").disabled = busy || !!saved?.used; q(".remove").disabled = busy || !!saved?.used; q(".remove").textContent = saved ? "Remove…" : "Cancel"; for (const n of FIELDS) e(n).disabled = busy;
      },
    };
    const run = async (f) => { busy = true; card.draw(); try { return await f(); } finally { busy = false; card.draw(); } };
    c.oninput = (v) => { say(""); tried = ""; renewed = false; if (v.target === e("kind") && Object.values(PORTS).includes(e("port").value.trim())) e("port").value = ""; card.draw(); };
    q(".test").onclick = () => run(async () => {
      const x = read(); say("Connecting. HangarDive first asks you to confirm what this means."); const r = await window.settings.computerTest(x);
      if (r.error) { tried = ""; return say(r.error, true); }
      tried = JSON.stringify(x); renewed = r.ok.renewed; q("img").src = `data:image/jpeg;base64,${r.ok.picture}`; q(".seen small").textContent = `Its screen just now, ${r.ok.width} × ${r.ok.height}.`; q(".seen").hidden = false; say(id ? `The connection works.${renewed ? " Save it, so that jobs accept the new certificate." : ""}` : "The connection works. Save it to use it for jobs.");
    });
    c.onsubmit = (v) => { v.preventDefault(); if (q(".save").disabled) return; void run(async () => { const r = await window.settings.computerSave(read()); if (r.error) return say(r.error, true); e("password").value = ""; tried = ""; renewed = false; say("Saved."); if (!id) drop(); draw(r.ok); }); };
    q(".remove").onclick = () => { if (!saved) return drop(); void run(async () => { const r = await window.settings.computerRemove(id); if (r.error) say(r.error, true); else draw(r.ok); }); };
    return card;
  };
  const drop = () => { fresh?.c.remove(); fresh = null; $("computer-add").hidden = false; };
  const draw = (v) => {
    for (const [id, k] of cards) if (!v.computers.some((x) => x.id === id)) { k.c.remove(); cards.delete(id); }
    v.computers.forEach((x, i) => { let k = cards.get(x.id); if (!k) cards.set(x.id, (k = make(x.id))); if (list.children[i] !== k.c) list.insertBefore(k.c, list.children[i] ?? null); k.fill(x); });
    $("computers-problem").textContent = v.problem;
  };
  const load = async () => { const r = await window.settings.computers(); if (r.ok) draw(r.ok); };
  $("computer-add").onclick = () => { fresh = make(""); fresh.fill(null); fresh.c.querySelector("details").open = true; list.append(fresh.c); $("computer-add").hidden = true; fresh.c.querySelector("[name=name]").focus(); };
  $("computer-guide").onclick = () => window.settings.open("computers");
  window.settings.onMachines(load); void load();
}
