// Shows the settings and sends changes. Saved keys never come back here, only whether there is one.
const $ = (id) => document.getElementById(id);
let now;
const tabs = [...document.querySelectorAll("[data-tab]")];
for (const t of tabs) t.onclick = () => { for (const o of tabs) o.setAttribute("aria-current", String(o === t)); for (const p of document.querySelectorAll("[data-page]")) p.hidden = p.dataset.page !== t.dataset.tab; document.querySelector("main").scrollTop = 0; if (t.dataset.tab === "spaces" && now) void again(); };
const option = (value, label) => { const o = document.createElement("option"); o.value = value; o.textContent = label; return o; };
const ABOUT = { ask: "Every step that does more than look or scroll waits for you.", usual: "Harmless steps run by themselves. A second model checks the rest, and what matters asks you.", all: "No questions and no second model. The agent also deletes, sends and pays by itself." };
const local = (url) => /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])[:/]/.test(url);
/** Draws what counts now: something else may have changed it. */
const again = async () => { const r = await window.settings.get(); if (r.ok) head(r.ok); };
const pick = (which) => async (r) => { const x = await window.settings.role(which, r); if (x.error) { await again(); $("notice").textContent = x.error; } else head(x.ok); };
const pickers = { acts: picker($("acts"), pick("acts")), checks: picker($("checks"), pick("checks")) };

function head(s) {
  now = s;
  const usable = s.providers.filter((p) => s.keys.includes(p.id) || local(p.url));
  pickers.acts(usable, s.acts, false); pickers.checks(usable, s.checks, true);
  for (const f of document.querySelectorAll("form")) f.count?.();
  rest(s); drawSpaces(s); void voice();
  $("warnings").replaceChildren(...s.warnings.map((w) => { const li = document.createElement("li"); li.textContent = w; return li; }));
  $("notice").textContent = s.notice;
}
/** The "Voice" page. */
let voiced = 0, spoken = null;
const mb = (n) => `${Math.round(n / 1e6)} MB`;
const ABOUT_VOICE = { "": "There is no button for speaking", apple: "Your recordings stay on this Mac", model: "Your recordings stay on this Mac", provider: "Your recordings and your words are sent to this provider. HangarDive asks before the first recording" };
const fill = (id, options, value) => { $(id).replaceChildren(...options); $(id).value = value; };
async function voice(r) {
  const turn = ++voiced, v = (r ?? await window.settings.voice()).ok; if (!v || turn !== voiced) return;
  spoken = v;
  const m = v.models.find((o) => o.id === v.local), kind = v.kind;
  $("voice-kind").value = kind; $("voice-about").textContent = kind === "apple" && !v.apple.os ? "Apple's recognition needs macOS 26" : ABOUT_VOICE[kind];
  $("voice-lang-row").hidden = kind !== "apple" || !v.apple.os; $("voice-local-row").hidden = $("voice-load-row").hidden = kind !== "model" || !m; $("voice-to-row").hidden = $("voice-model-row").hidden = kind !== "provider";
  $("voice-far").hidden = $("voice-load-row").hidden || !m.loading;
  if (document.activeElement !== $("voice-words")) $("voice-words").value = v.words.join(", ");
  $("voice-note").textContent = v.note;
  if (kind === "apple") { const named = new Intl.DisplayNames(["en"], { type: "language" }); fill("voice-lang", [option("", "As this Mac is set"), ...v.apple.languages.map((l) => option(l, named.of(l.replace("_", "-"))))], v.lang); }
  if (kind === "model" && m) {
    fill("voice-local", v.models.map((o) => option(o.id, o.name)), v.local); $("voice-local-about").textContent = `Licence ${m.license}`;
    $("voice-load-about").textContent = !m.there ? "This version cannot run it yet" : m.problem || (m.installed ? `Installed, ${mb(m.size)}` : m.loading ? `Downloading ${mb(m.size)}` : `${mb(m.size)} to download`);
    $("voice-get").textContent = m.installed ? "Delete" : m.loading ? "Cancel" : "Download"; $("voice-get").hidden = !m.there && !m.installed;
    $("voice-progress").max = m.size; $("voice-progress").value = m.done;
  }
  if (kind !== "provider") return;
  const known = v.providers.some((p) => p.id === v.to);
  fill("voice-to", [...v.providers.map((p) => option(p.id, p.name)), ...(known ? [] : [option(v.to, v.to ? "Not available any more" : "None set up with a key")])], v.to);
  if (!known) return fill("voice-model", [], "");
  const got = await window.settings.voiceModels(v.to); if (turn !== voiced) return;
  const names = got.ok ?? [], list = v.model && !names.includes(v.model) ? [v.model, ...names] : names;
  fill("voice-model", list.map((n) => option(n, n)), v.model || list[0] || "");
  $("voice-model-about").textContent = got.error ?? (list.length ? "Only for speech. It never acts or checks" : "This provider names no model for speech");
  if (!v.model && list[0]) await voiceSet({ model: list[0] });
}
const voiceSet = async (x) => { const r = await window.settings.voiceSet(x); if (r.error) { $("notice").textContent = r.error; await voice(); } else await voice(r); };
for (const [id, key] of [["voice-kind", "kind"], ["voice-lang", "lang"], ["voice-local", "local"], ["voice-to", "to"], ["voice-model", "model"]]) $(id).onchange = () => voiceSet({ [key]: $(id).value });
$("voice-words").onchange = () => voiceSet({ words: $("voice-words").value.split(/[,\n]/) });
$("voice-get").onclick = async () => { const m = spoken.models.find((o) => o.id === spoken.local), x = await (m.installed ? window.settings.voiceDelete(m.id) : m.loading ? window.settings.voiceCancel(m.id) : window.settings.voiceDownload(m.id)); if (x.error) $("notice").textContent = x.error; else await voice(x); };
$("voice-source").onclick = () => window.settings.voiceAbout(spoken.local);
window.settings.onVoiceProgress((n) => { $("voice-progress").value = n; });
window.settings.onVoiceChanged(() => void voice());
const line = (title, small, label, click, choice) => {
  const d = document.createElement("div"), t = document.createElement("span"), m = document.createElement("small"), b = document.createElement("button");
  d.className = "row"; t.textContent = title; m.textContent = small; t.append(m); b.textContent = label; b.onclick = click; d.append(t, ...[choice ?? []].flat(), b); return d;
};
/** Two answers, saved at once. What the person does not confirm goes back. */
const either = (no, yes, now, what, change) => { const s = document.createElement("select"); s.setAttribute("aria-label", what); s.append(option("no", no), option("yes", yes)); s.value = now ? "yes" : "no"; s.onchange = async () => { const r = await change(s.value === "yes"); if (r.error) { tell(r.error, true); s.value = now ? "yes" : "no"; } else head(r.ok); }; return s; };
const none = (t) => { const d = document.createElement("div"); d.className = "row soft"; d.textContent = t; return d; };
const tell = (t, bad = false) => { $("login-notice").textContent = t; $("login-notice").classList.toggle("bad", bad); };
const done = (r, t) => { if (r.error) { tell(r.error, true); return false; } head(r.ok); tell(t); return true; };
/** Logins, own words and other programs. */
function rest(s) {
  $("logins").replaceChildren(...(s.logins.length ? s.logins.map((l) => line(l.name, `${l.source === "keychain" ? "Keychain" : "1Password"}, ${l.sites.map((x) => x.replace("https://", "")).join(", ")}${l.has ? ` · ${l.has.map((p) => ({ user: "user name", password: "password", code: "one-time code" })[p]).join(", ")}` : ""}${l.released ? ". Without you, unless the job asks about everything or, with Auto, comes from another program" : ""}`, "Remove", async () => { if (editing?.id === l.id) clear(); done(await window.settings.logout(l.id), ""); }, [either("Asks each time", "Signs in without asking", l.released, `Use of ${l.name}`, (on) => window.settings.release(l.id, on)), editButton(l)])) : [none("No logins yet")]));
  $("clients").replaceChildren(...(s.clients.length ? s.clients.map((c) => line(c.name, "“Everything allowed” counts where you chose it, in the browser or for a machine", "Remove", async () => { const r = await window.settings.client(c.name, c.id); if (r.ok) head(r.ok); }, either("Auto", "Everything allowed", c.all, `Questions in jobs from ${c.name}`, (on) => window.settings.clientAll(c.name, on, c.id)))) : [none("No program may hand over jobs yet")]));
  $("browser-mode").value = s.mode; $("browser-mode-about").textContent = ABOUT[s.mode];
  $("panel").value = s.panel ? "panel" : "note"; $("panel-about").textContent = s.panel ? "You answer in a small window, without leaving your work" : "Nothing covers your screen, for example while you share it";
  if (document.activeElement !== $("words")) $("words").value = s.words.join(", ");
  if (document.activeElement !== $("calls")) $("calls").value = s.calls;
  if (document.activeElement !== $("money")) $("money").value = s.money ?? "";
  if (!$("prices").contains(document.activeElement)) $("prices").replaceChildren(...(s.prices.length ? s.prices.map(price) : [none("Choose your models first")]));
  $("mcp").textContent = s.mcp; $("op-token").placeholder = s.token ? "Saved" : "None";
}
/** One model and its price. Empty fields show what counts without them. */
function price(m) {
  const known = m.else === "sends" ? "The provider says the cost with each answer" : m.else ? "Price known" : "No price known";
  const field = (i, what) => { const f = document.createElement("input"); f.type = "number"; f.min = "0"; f.step = "any"; f.className = "price"; f.setAttribute("aria-label", `${what} price of ${m.model}`); f.placeholder = Array.isArray(m.else) ? m.else[i] : what; f.value = m.own?.[i] ?? ""; return f; };
  const into = field(0, "In"), out = field(1, "Out"), row = document.createElement("div"), title = document.createElement("span"), small = document.createElement("small");
  row.className = "row"; title.textContent = m.model; small.textContent = `${m.name}. ${m.own ? "Your price" : known}`; title.append(small); row.append(title, into, out);
  into.onchange = out.onchange = async () => {
    if (!into.value !== !out.value) return;                  // the other one is still to come
    const r = await window.settings.price(m.provider, m.model, into.value ? [Number(into.value), Number(out.value)] : null);
    if (r.ok) head(r.ok); else $("notice").textContent = r.error;
  };
  return row;
}
/** The list to choose from: logins in 1Password, or those of an exported file. */
let vault = [], fromFile = "";
const addFound = async (e) => {
  if (!fromFile) { if (done(await window.settings.login({ source: "1password", name: e.name, sites: e.sites, ref: e.ref, vault: e.vault }), "Added.")) closeList(); return; }
  const from = fromFile; if (done(await window.settings.importAdd(from, e.at), `“${e.name}” is in the Keychain now.`) && from === fromFile) { vault = vault.filter((o) => o !== e); found(); }
};
/** Nothing of a list stays behind when it is closed. */
const closeList = () => { vault = []; $("found").replaceChildren(); $("vault").hidden = true; if (fromFile) void window.settings.importEnd(fromFile, false); fromFile = ""; };
const list = (entries, file) => { fromFile = file; vault = entries; $("import-end").hidden = !file; $("find").placeholder = file ? "Search the exported logins" : "Search your 1Password logins"; $("find").setAttribute("aria-label", $("find").placeholder); $("vault").hidden = false; $("find").value = ""; found(); $("find").focus(); };
const found = () => {
  const q = $("find").value.toLowerCase().split(/\s+/), hits = vault.filter((e) => q.every((w) => `${e.name} ${e.user} ${e.sites.join(" ")}`.toLowerCase().includes(w)));
  $("found").replaceChildren(...(hits.length ? hits.slice(0, 50).map((e) => line(e.name, (fromFile ? [e.sites[0], e.user] : [e.user, e.sites[0], e.vaultName]).filter(Boolean).join(", "), "Add", () => addFound(e))) : [none("Nothing found")]));
};
$("find").oninput = found;
$("from-op").onclick = async () => {
  clear(); closeList(); $("from-op").disabled = true; tell("Waiting for 1Password. It may ask for your permission.");
  const r = await window.settings.vault(); $("from-op").disabled = false;
  $("op-help").hidden = true;
  if (r.error) { const s = (await window.settings.get()).ok; if (s) head(s); return opHelp(r.error); }
  tell(""); list(r.ok, "");
};
/** What is missing for 1Password, step by step. Other problems, such as a refused request, are told in its own words only. */
function opHelp(problem) {
  const missing = !now.op, off = /no accounts? configured|not (currently )?signed in|integrat|connect/i.test(problem);
  tell(missing ? "One more step for 1Password: its command line tool is not installed on this Mac." : problem, !missing);
  $("op-help").hidden = !missing && !off; $("op-brew").hidden = !missing; $("op-privacy").hidden = missing;
  $("op-state").textContent = missing ? "A small extra program from 1Password. It does not come with the app. Open the downloaded package to install it." : "Installed."; document.querySelector("[data-open=op-download]").hidden = !missing;
}
for (const b of document.querySelectorAll("[data-open]")) b.onclick = async () => { const r = await window.settings.open(b.dataset.open); if (r.error) tell(r.error, true); };
$("op-again").onclick = () => $("from-op").click();
$("op-copy").onclick = async () => { await navigator.clipboard.writeText("brew install 1password-cli"); $("op-copy").textContent = "Copied"; };
/** One form for a new login in the Keychain and for changing any login. What 1Password holds is changed there. */
let editing = null;
const fields = ["name", "site", "user", "password", "code"], clear = () => { for (const f of fields) $(`k-${f}`).value = ""; $("k-drop").checked = false; editing = null; $("fresh").hidden = true; };
const form = (l) => {
  clear(); editing = l; closeList(); $("op-help").hidden = true; $("fresh").hidden = false; tell("");
  for (const f of ["user", "password", "code"]) { $(`k-${f}`).closest("label").hidden = l?.source === "1password"; $(`k-${f}`).placeholder = l?.has?.includes(f) ? "Saved. Leave empty to keep it" : ""; }
  $("k-drop").closest("label").hidden = !l || l.source === "1password" || !l.has?.includes("code"); $("k-there").hidden = l?.source !== "1password";
  if (l) { $("k-name").value = l.name; $("k-site").value = l.sites.join(", "); }
  $("k-name").focus(); $("fresh").scrollIntoView({ block: "nearest" });
};
const editButton = (l) => { const b = document.createElement("button"); b.textContent = "Edit…"; b.setAttribute("aria-label", `Edit ${l.name}`); b.onclick = () => form(l); return b; };
$("from-key").onclick = () => form(null);
$("from-file").onclick = async () => {
  clear(); closeList(); $("op-help").hidden = true; const r = await window.settings.import(); if (r.error) return tell(r.error, true); if (!r.ok) return;
  const { left, codes } = r.ok, some = (n) => `${n} ${n === 1 ? "entry" : "entries"}`;
  tell([left && `${some(left)} cannot be used here, for example without a website.`, codes && `The one-time code of ${some(codes)} cannot be read and is left out.`].filter(Boolean).join(" ")); $("import-file").textContent = `“${r.ok.file}” holds all your passwords in plain text.`; list(r.ok.entries, r.ok.id);
};
for (const [id, trash] of [["import-keep", false], ["import-trash", true]]) $(id).onclick = async () => { const id = fromFile; fromFile = ""; closeList(); done(await window.settings.importEnd(id, trash), trash ? "The file is in the Trash. Empty it to delete the file for good." : ""); };
$("k-cancel").onclick = clear;
$("k-save").onclick = async () => {
  const [name, site, user, password, code] = fields.map((f) => $(`k-${f}`).value), sites = site.split(/[\s,]+/).filter(Boolean), was = editing; $("k-save").disabled = true;
  const r = was ? await window.settings.loginEdit(was.id, { name, sites, user, password, code, dropCode: $("k-drop").checked }) : await window.settings.login({ source: "keychain", name, sites, user, password, code });
  $("k-save").disabled = false; if (done(r, was ? "Changed." : "Saved in the Keychain.") && editing === was) clear();
};
$("op-save").onclick = async () => { if (done(await window.settings.token($("op-token").value), "Saved.")) $("op-token").value = ""; };
$("browser-mode").onchange = async () => { const r = await window.settings.mode($("browser-mode").value); if (r.ok) head(r.ok); else rest(now); };
$("panel").onchange = async () => { const r = await window.settings.panel($("panel").value === "panel"); if (r.ok) head(r.ok); else rest(now); };
$("words").onchange = async () => { const r = await window.settings.words($("words").value.split(",")); if (r.ok) head(r.ok); };
$("money").onchange = async () => { const r = await window.settings.money($("money").value ? Number($("money").value) : null); if (r.ok) head(r.ok); else { $("notice").textContent = r.error; $("money").value = now.money ?? ""; } };
$("calls").onchange = async () => { const r = await window.settings.calls(Number($("calls").value)); if (r.ok) head(r.ok); else { $("notice").textContent = r.error; $("calls").value = now.calls; } };
/** Claude Code and Codex, if they are on this Mac. One press connects them. */
async function programs(answer) {
  const say = (t, bad = false) => { $("programs-notice").textContent = t; $("programs-notice").classList.toggle("bad", bad); }, r = answer ?? await window.settings.programs(); if (r.error) return say(r.error, true);
  const change = (p, on) => async () => {
    for (const b of $("programs").querySelectorAll("button")) b.disabled = true; say(on ? `Connecting ${p.name}…` : `Disconnecting ${p.name}…`);
    const x = await window.settings.connect(p.id, on); await again(); await programs(x.error ? undefined : x);
    if (x.error) say(x.error, true); else say(on ? `Connected. New sessions of ${p.name} can hand over jobs. The first time, HangarDive asks you.` : "Disconnected.");
  };
  $("programs").replaceChildren(...r.ok.map((p) => {
    const d = line(p.name, { missing: "Not found on this Mac", none: "Not connected", connected: "Connected", plain: "Connected without a key of its own. With one it can use workspaces", other: "Connected to another copy of HangarDive" }[p.state], p.state === "connected" ? "Disconnect" : p.state === "plain" ? "Renew" : p.state === "other" ? "Connect to This One" : "Connect", change(p, p.state !== "connected"));
    d.dataset.program = p.id; d.querySelector("button").hidden = p.state === "missing"; return d;
  }));
}
void programs();
$("copy").onclick = async () => { await navigator.clipboard.writeText(now.mcp); $("copy").textContent = "Copied"; };
function card(p) {
  const f = $("provider").content.firstElementChild.cloneNode(true), e = f.elements, result = f.querySelector(".result"), test = f.querySelector(".test"), list = f.querySelector(".models");
  const say = (t, bad = false) => { result.textContent = t; result.classList.toggle("bad", bad); };
  const mine = () => now.providers.find((o) => o.id === p.id);
  /** What the last test found, until something else is typed. `turn`: an answer to older input does not count. */
  let found = null, turn = 0;
  const known = () => found ?? mine();
  const key = () => { e.key.value = ""; e.key.placeholder = now.keys.includes(p.id) ? "Saved" : "None"; };
  const typed = () => (f.querySelector(".names").hidden ? [] : e.models.value.split(",").map((m) => m.trim()).filter(Boolean));
  const form = () => ({ id: p.id, name: e.name.value, style: e.style.value, url: e.url.value, models: typed() });
  f.dataset.id = p.id;
  e.style.replaceChildren(option("auto", "Find out automatically"), ...Object.entries(now.styles).map(([k, v]) => option(k, v)));
  e.name.value = p.name; e.style.value = p.style; e.url.value = p.url; e.models.value = p.models.join(", ");
  /** Thousands of models are possible, so only the first that fit are drawn. */
  const draw = () => {
    const { models = [], decides = [], cloud = {} } = known() ?? {}, words = e.search.value.toLowerCase().split(/\s+/).filter(Boolean), fits = models.filter((m) => words.every((w) => `${m}${decides.includes(m) ? " decision" : ""}${Object.hasOwn(cloud, m) ? " cloud" : ""}`.toLowerCase().includes(w)));
    list.querySelector("ul").replaceChildren(...fits.slice(0, 100).map((m) => { const li = document.createElement("li"); li.textContent = m; const about = [decides.includes(m) ? "Only decides" : "", !Object.hasOwn(cloud, m) ? "" : cloud[m] === "ollama.com" ? "In Ollama’s cloud" : `Passed on to ${cloud[m]}`].filter(Boolean).join(", "); if (about) { const t = document.createElement("small"); t.textContent = about; li.append(t); } return li; }));
    list.querySelector("p").textContent = !fits.length ? "No model found." : fits.length > 100 ? `The first 100 of ${fits.length.toLocaleString("en")}. Type to find others.` : "";
  };
  /** Names are only typed in where the provider has no list. */
  f.count = () => { const o = mine(), k = known(), listed = !!k?.listed, n = o?.models.length ?? 0, open = f.querySelector(".count button");
    f.querySelector("summary b").textContent = o?.name || "New provider";
    f.querySelector("summary small").textContent = !o ? "Not saved yet" : `${now.keys.includes(p.id) ? "Key saved" : local(o.url) ? "Address on this Mac" : "No key yet"}${n && (now.keys.includes(p.id) || local(o.url)) ? `, ${n} ${n === 1 ? "model" : "models"}` : ""}`; f.querySelector(".names").hidden = listed; f.querySelector(".count").hidden = !listed;
    open.textContent = listed ? `${k.models.length.toLocaleString("en")} available` : ""; if (!listed) list.hidden = true; open.setAttribute("aria-expanded", String(!list.hidden)); if (!list.hidden) draw(); };
  f.querySelector(".count button").onclick = () => { list.hidden = !list.hidden; f.count(); if (!list.hidden) { e.search.value = ""; draw(); e.search.focus(); } };
  f.count(); f.querySelector(".remove").hidden = p.id === "ollama";      // it would be found again at once
  key();
  f.oninput = (ev) => { if (ev.target === e.search) return draw(); if (ev.target === e.name) return; turn++; found = null; test.disabled = false; f.count(); say(""); };
  e.search.onkeydown = (ev) => { if (ev.key === "Enter") ev.preventDefault(); };
  /** Tries what stands in the form and puts in what works. */
  async function check() {
    const at = ++turn, before = form(); test.disabled = true; say("Trying it with small requests. Local models may have to load first.");
    const r = await window.settings.test(before, e.key.value); if (at !== turn) return null;
    test.disabled = false;
    const t = r.ok ?? { ok: false, text: r.error };
    if (t.style) { found = t; e.style.value = t.style; e.url.value = t.url; if (!t.listed) e.models.value = t.models.join(", "); f.count(); }
    const o = mine(), other = before.style !== "auto" && t.style && t.style !== before.style ? `Works as ${now.styles[t.style]}. ` : "", save = t.style && (!o || o.style !== t.style || o.url !== t.url || e.key.value) ? " Not saved yet." : "";
    say(`${other}${t.text}${save}`, !t.ok); return t.style ? t : null;
  }
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const auto = e.style.value === "auto"; if (auto && !(await check())) return;
    const had = now.keys.includes(p.id); turn++; f.inert = true;      // nothing is typed while the key is on its way
    const r = await window.settings.save({ ...form(), ...(found ? { models: found.models, decides: found.decides, cloud: found.cloud, listed: found.listed } : {}) }, e.key.value);
    f.inert = false;
    test.disabled = false; if (r.error) return say(r.error, true);
    found = null; head(r.ok); key(); const o = mine(); if (o) { e.url.value = o.url; e.style.value = o.style; if (!o.listed) e.models.value = o.models.join(", "); }
    say(had && !now.keys.includes(p.id) ? "Saved. The key was removed, because it belonged to another server." : r.ok.problem || (auto && o ? `Saved. ${now.styles[o.style]} at ${o.url}` : "Saved."), !!r.ok.problem);
  };
  test.onclick = () => void check();
  f.querySelector(".remove").onclick = async () => {
    if (mine()) { const r = await window.settings.remove(p.id); if (r.error) return say(r.error, true); head(r.ok); }
    f.remove();
  };
  return f;
}
const add = (p) => { const f = card({ id: crypto.randomUUID(), ...p }); $("providers").append(f); f.querySelector("details").open = true; f.scrollIntoView(); f.elements.name.focus(); };
$("add").onclick = () => add({ name: "", style: "auto", url: "https://", models: [] });
const show = (r) => { head(r.ok); for (const p of now.providers) if (![...document.forms].some((f) => f.dataset.id === p.id)) $("providers").append(card(p)); };
// Only once the scripts after this one are there: they draw parts of the page.
addEventListener("DOMContentLoaded", () => void window.settings.get().then((r) => { show(r); return window.settings.look().then(show); }));
/** Local models: one button that goes from looking to loading. While Ollama is not there yet, it is looked for again and again. */
let onMac = { state: "idle" };
function drawLocal(v) {
  const was = onMac.state; onMac = v;
  $("local-text").textContent = v.text; const b = $("local-go"); b.textContent = v.button; b.hidden = !v.button; b.disabled = false; b.classList.toggle("go", v.state === "offer");
  $("local-busy").hidden = v.state !== "busy"; if (v.state === "busy") { $("local-busy").querySelector("progress").value = v.done; $("local-busy").querySelector("small").textContent = `${Math.floor(v.done * 100)} %`; }
  if (was === "busy" && v.state !== "busy") void window.settings.get().then(show);
}
const answered = (r) => drawLocal(r.ok ?? { state: "failed", text: r.error, button: "Check Again" });
$("local-go").onclick = async () => {
  const v = onMac, b = $("local-go");
  if (v.state === "ollama") return void window.settings.open("ollama-download").then((r) => { if (r.error) $("local-text").textContent = r.error; });
  b.disabled = true;
  answered(await (v.state === "busy" ? window.settings.localStop() : v.state === "offer" ? window.settings.localGet(v.key) : window.settings.local(true)));
};
setInterval(async () => { if (onMac.state !== "ollama" || document.hidden) return; const r = await window.settings.local(true); if (onMac.state === "ollama") answered(r); }, 3000);
window.settings.onLocal(drawLocal); void window.settings.local(false).then(answered);
/** Updates: what is installed, what is loaded, and the switch. */
function updates(r, problem = "") {
  const u = r.ok; if (!u) return void ($("update-text").textContent = r.error);
  $("update-auto").value = u.auto ? "yes" : "no"; $("update-auto").disabled = u.phase === "off";
  $("update-version").textContent = `HangarDive ${u.current}`; $("update-text").textContent = problem || u.text; $("update-browser").textContent = u.browser;
  const ready = u.phase === "ready", found = u.phase === "found", b = $("update-go"), no = $("update-skip"); b.textContent = ready ? "Restart Now" : found ? "Download & Install" : "Check Now"; b.classList.toggle("go", ready || found); no.hidden = !found; b.disabled = ["off", "looking", "loading"].includes(u.phase);
  b.onclick = async () => { const x = await (ready ? window.settings.updateRestart() : found ? window.settings.updateLoad(u.version) : window.settings.updateLook()); if (x.error) updates(r, x.error); else updates(x); };
  no.onclick = async () => { const x = await window.settings.updateSkip(u.version); if (x.error) updates(r, x.error); else updates(x); };
}
$("update-auto").onchange = async () => updates(await window.settings.updateAuto($("update-auto").value === "yes"));
const seeUpdates = () => window.settings.updates().then((r) => updates(r));
window.settings.onUpdates(seeUpdates); void seeUpdates();
// The main window can add a target. Only that page is drawn: a button elsewhere may be pressed right now.
window.settings.onSpaces(async () => { const r = await window.settings.get(); if (now && r.ok) drawSpaces((now = r.ok)); });
