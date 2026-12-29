// Shows the settings and sends changes. Saved keys never come back here, only whether there is one.
const $ = (id) => document.getElementById(id);
let now;
const tabs = [...document.querySelectorAll("[data-tab]")];
for (const t of tabs) t.onclick = () => { for (const o of tabs) o.setAttribute("aria-current", String(o === t)); for (const p of document.querySelectorAll("[data-page]")) p.hidden = p.dataset.page !== t.dataset.tab; document.querySelector("main").scrollTop = 0; };
const option = (value, label) => { const o = document.createElement("option"); o.value = value; o.textContent = label; return o; };
const ABOUT = { ask: "Every step that does more than look or scroll waits for you.", usual: "Harmless steps run by themselves, the others ask you.", all: "No questions and no second model. The agent also deletes, sends and pays by itself." };
const local = (url) => /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])[:/]/.test(url);
const pick = (which) => async (r) => { const x = await window.settings.role(which, r); if (x.error) $("notice").textContent = x.error; else head(x.ok); };
const pickers = { acts: picker($("acts"), pick("acts")), checks: picker($("checks"), pick("checks")) };

function head(s) {
  now = s;
  const usable = s.providers.filter((p) => s.keys.includes(p.id) || local(p.url));
  pickers.acts(usable, s.acts, false); pickers.checks(usable, s.checks, true);
  for (const f of document.querySelectorAll("form")) f.count?.();
  rest(s);
  $("warnings").replaceChildren(...s.warnings.map((w) => { const li = document.createElement("li"); li.textContent = w; return li; }));
  $("notice").textContent = s.notice;
}
const line = (title, small, label, click, choice) => {
  const d = document.createElement("div"), t = document.createElement("span"), m = document.createElement("small"), b = document.createElement("button");
  d.className = "row"; t.textContent = title; m.textContent = small; t.append(m); b.textContent = label; b.onclick = click; d.append(t, ...(choice ? [choice] : []), b); return d;
};
/** Two answers, saved at once. What the person does not confirm goes back. */
const either = (no, yes, now, what, change) => { const s = document.createElement("select"); s.setAttribute("aria-label", what); s.append(option("no", no), option("yes", yes)); s.value = now ? "yes" : "no"; s.onchange = async () => { const r = await change(s.value === "yes"); if (r.error) { tell(r.error, true); s.value = now ? "yes" : "no"; } else head(r.ok); }; return s; };
const none = (t) => { const d = document.createElement("div"); d.className = "row soft"; d.textContent = t; return d; };
const tell = (t, bad = false) => { $("login-notice").textContent = t; $("login-notice").classList.toggle("bad", bad); };
const done = (r, t) => { if (r.error) { tell(r.error, true); return false; } head(r.ok); tell(t); return true; };
/** Logins, own words and other programs. */
function rest(s) {
  $("logins").replaceChildren(...(s.logins.length ? s.logins.map((l) => line(l.name, `${l.source === "keychain" ? "Keychain" : "1Password"}, ${l.sites.map((x) => x.replace("https://", "")).join(", ")}${l.has ? ` · ${l.has.map((p) => ({ user: "user name", password: "password", code: "one-time code" })[p]).join(", ")}` : ""}`, "Remove", async () => done(await window.settings.logout(l.id), ""), either("Asks each time", "Released", l.released, `Use of ${l.name}`, (on) => window.settings.release(l.id, on)))) : [none("No logins yet")]));
  $("clients").replaceChildren(...(s.clients.length ? s.clients.map((c) => line(c.name, "“Everything allowed” counts where you chose it, in the browser or for a machine", "Remove", async () => { const r = await window.settings.client(c.name); if (r.ok) head(r.ok); }, either("Asks as usual", "Everything allowed", c.all, `Questions in jobs from ${c.name}`, (on) => window.settings.clientAll(c.name, on)))) : [none("No program may hand over jobs yet")]));
  $("browser-mode").value = s.mode; $("browser-mode-about").textContent = ABOUT[s.mode];
  if (document.activeElement !== $("words")) $("words").value = s.words.join(", ");
  $("mcp").textContent = s.mcp; $("op-token").placeholder = s.token ? "Saved" : "None";
}
let vault = [];
const found = () => {
  const q = $("find").value.toLowerCase().split(/\s+/), hits = vault.filter((e) => q.every((w) => `${e.name} ${e.user} ${e.sites.join(" ")}`.toLowerCase().includes(w)));
  $("found").replaceChildren(...(hits.length ? hits.slice(0, 50).map((e) => line(e.name, [e.user, e.sites[0], e.vaultName].filter(Boolean).join(", "), "Add", async () => { if (done(await window.settings.login({ source: "1password", name: e.name, sites: e.sites, ref: e.ref, vault: e.vault }), "Added.")) $("vault").hidden = true; })) : [none("Nothing found")]));
};
$("find").oninput = found;
$("from-op").onclick = async () => {
  $("fresh").hidden = true; $("from-op").disabled = true; tell("Waiting for 1Password. It may ask for your permission.");
  const r = await window.settings.vault(); $("from-op").disabled = false;
  if (r.error) return tell(r.error, true);
  tell(""); vault = r.ok; $("vault").hidden = false; $("find").value = ""; found(); $("find").focus();
};
const fields = ["name", "site", "user", "password", "code"], clear = () => { for (const f of fields) $(`k-${f}`).value = ""; $("fresh").hidden = true; };
$("from-key").onclick = () => { $("vault").hidden = true; $("fresh").hidden = false; tell(""); $("k-name").focus(); };
$("k-cancel").onclick = clear;
$("k-save").onclick = async () => { const [name, site, user, password, code] = fields.map((f) => $(`k-${f}`).value); if (done(await window.settings.login({ source: "keychain", name, sites: [site], user, password, code }), "Saved in the Keychain.")) clear(); };
$("op-save").onclick = async () => { if (done(await window.settings.token($("op-token").value), "Saved.")) $("op-token").value = ""; };
$("browser-mode").onchange = async () => { const r = await window.settings.mode($("browser-mode").value); if (r.ok) head(r.ok); else rest(now); };
$("words").onchange = async () => { const r = await window.settings.words($("words").value.split(",")); if (r.ok) head(r.ok); };
$("copy").onclick = async () => { await navigator.clipboard.writeText(now.mcp); $("copy").textContent = "Copied"; };
function card(p) {
  const f = $("provider").content.firstElementChild.cloneNode(true), e = f.elements, result = f.querySelector(".result");
  const say = (t, bad = false) => { result.textContent = t; result.classList.toggle("bad", bad); };
  const saved = () => now.providers.some((o) => o.id === p.id);
  const button = () => { f.querySelector(".test").disabled = !saved() || f.dataset.changed === "yes"; };
  const key = () => { e.key.value = ""; e.key.placeholder = now.keys.includes(p.id) ? "Saved" : "None"; };
  f.dataset.id = p.id;
  e.style.replaceChildren(...Object.entries(now.styles).map(([k, v]) => option(k, v)));
  e.name.value = p.name; e.style.value = p.style; e.url.value = p.url; e.models.value = p.models.join(", ");
  /** Names are only typed in where the provider has no list. */
  f.count = () => { const o = now.providers.find((x) => x.id === p.id), listed = !!o?.listed, n = o?.models.length ?? 0;
    f.querySelector("summary b").textContent = o?.name || "New provider";
    f.querySelector("summary small").textContent = !o ? "Not saved yet" : `${now.keys.includes(p.id) ? "Key saved" : local(o.url) ? "On this Mac" : "No key yet"}${n && (now.keys.includes(p.id) || local(o.url)) ? `, ${n} ${n === 1 ? "model" : "models"}` : ""}`; f.querySelector(".names").hidden = listed; f.querySelector(".count").hidden = !listed; f.querySelector("output").textContent = listed ? `${o.models.length} available` : ""; };
  f.count(); f.querySelector(".remove").hidden = p.id === "ollama";      // it would be found again at once
  key(); button();
  f.oninput = () => { f.dataset.changed = "yes"; button(); say(""); };
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const had = now.keys.includes(p.id);
    const r = await window.settings.save({ id: p.id, name: e.name.value, style: e.style.value, url: e.url.value, models: f.querySelector(".names").hidden ? [] : e.models.value.split(",").map((m) => m.trim()).filter(Boolean) }, e.key.value);
    if (r.error) return say(r.error, true);
    head(r.ok); key(); f.dataset.changed = ""; button();
    say(had && !now.keys.includes(p.id) ? "Saved. The key was removed, because it belonged to another address." : r.ok.problem || "Saved.", !!r.ok.problem);
  };
  f.querySelector(".test").onclick = async (ev) => {
    const chosen = [now.acts, now.checks].filter((r) => r?.provider === p.id).map((r) => r.model), { models } = now.providers.find((o) => o.id === p.id);
    const tests = chosen.length ? [...new Set(chosen)] : models.slice(0, 1), lines = []; let bad = false;
    ev.target.disabled = true; say("Sending one small request. Local models may have to load first.");
    for (const m of tests) { const r = await window.settings.test(p.id, m), t = r.ok ?? { ok: false, text: r.error }; bad ||= !t.ok; lines.push(`${m}: ${t.text}`); }
    say(lines.join(" "), bad); button();
  };
  f.querySelector(".remove").onclick = async () => {
    if (saved()) { const r = await window.settings.remove(p.id); if (r.error) return say(r.error, true); head(r.ok); }
    f.remove();
  };
  return f;
}
const add = (p) => { const f = card({ id: crypto.randomUUID(), ...p }); $("providers").append(f); f.querySelector("details").open = true; f.dataset.changed = "yes"; f.scrollIntoView(); f.elements.name.focus(); };
$("add").onclick = () => add({ name: "", style: "chat", url: "https://", models: [] });
const show = (r) => { head(r.ok); for (const p of now.providers) if (![...document.forms].some((f) => f.dataset.id === p.id)) $("providers").append(card(p)); };
void window.settings.get().then((r) => { show(r); return window.settings.look().then(show); });
