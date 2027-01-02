// Shows the settings and sends changes. Saved keys never come back here, only whether there is one.
const $ = (id) => document.getElementById(id);
let now;
const tabs = [...document.querySelectorAll("[data-tab]")];
for (const t of tabs) t.onclick = () => { for (const o of tabs) o.setAttribute("aria-current", String(o === t)); for (const p of document.querySelectorAll("[data-page]")) p.hidden = p.dataset.page !== t.dataset.tab; document.querySelector("main").scrollTop = 0; if (t.dataset.tab === "spaces" && now) void again(); };
const option = (value, label) => { const o = document.createElement("option"); o.value = value; o.textContent = label; return o; };
const ABOUT = { ask: "js.aboutAsk", usual: "js.aboutUsual", all: "js.aboutAll" };
const local = (url) => /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])[:/]/.test(url);
/** Draws what counts now: something else may have changed it. */
const again = async () => { const r = await window.settings.get(); if (r.ok) head(r.ok); };
const pick = (which) => async (r) => { const x = await window.settings.role(which, r); if (x.error) { await again(); $("notice").textContent = txShow(x.error); } else head(x.ok); };
const pickers = { acts: picker($("acts"), pick("acts")), checks: picker($("checks"), pick("checks")) };

function head(s) {
  now = s;
  const usable = s.providers.filter((p) => s.keys.includes(p.id) || local(p.url));
  pickers.acts(usable, s.acts, false); pickers.checks(usable, s.checks, true);
  for (const f of document.querySelectorAll("form")) f.count?.();
  rest(s); drawSpaces(s); void voice();
  $("warnings").replaceChildren(...s.warnings.map((w) => { const li = document.createElement("li"); li.textContent = txShow(w); return li; }));
  $("notice").textContent = txShow(s.notice);
}
/** The "Voice" page. */
let voiced = 0, spoken = null;
const mb = (n) => tx("js.mb", { n: `${Math.round(n / 1e6)}` });
const ABOUT_VOICE = { "": "js.voiceNone", apple: "js.voiceHere", model: "js.voiceHere", provider: "js.voiceSent" };
const fill = (id, options, value) => { $(id).replaceChildren(...options); $(id).value = value; };
async function voice(r) {
  const turn = ++voiced, v = (r ?? await window.settings.voice()).ok; if (!v || turn !== voiced) return;
  spoken = v;
  const m = v.models.find((o) => o.id === v.local), kind = v.kind;
  $("voice-kind").value = kind; $("voice-about").textContent = tx(kind === "apple" && !v.apple.os ? "js.needsMacos26" : ABOUT_VOICE[kind]);
  $("voice-lang-row").hidden = kind !== "apple" || !v.apple.os; $("voice-local-row").hidden = $("voice-load-row").hidden = kind !== "model" || !m; $("voice-to-row").hidden = $("voice-model-row").hidden = kind !== "provider";
  $("voice-far").hidden = $("voice-load-row").hidden || !m.loading;
  if (document.activeElement !== $("voice-words")) $("voice-words").value = v.words.join(", ");
  $("voice-note").textContent = txShow(v.note);
  if (kind === "apple") { const named = new Intl.DisplayNames([txLang()], { type: "language" }); fill("voice-lang", [option("", tx("js.asMacSet")), ...v.apple.languages.map((l) => option(l, named.of(l.replace("_", "-"))))], v.lang); }
  if (kind === "model" && m) {
    fill("voice-local", v.models.map((o) => option(o.id, o.name)), v.local); $("voice-local-about").textContent = tx("js.licence", { name: m.license });
    $("voice-load-about").textContent = !m.there ? tx("js.cannotRunYet") : txShow(m.problem) || tx(m.installed ? "js.installedSize" : m.loading ? "js.downloadingSize" : "js.sizeToDownload", { size: mb(m.size) });
    $("voice-get").textContent = tx(m.installed ? "js.delete" : m.loading ? "js.cancel" : "js.download"); $("voice-get").hidden = !m.there && !m.installed;
    $("voice-progress").max = m.size; $("voice-progress").value = m.done;
  }
  if (kind !== "provider") return;
  const known = v.providers.some((p) => p.id === v.to);
  fill("voice-to", [...v.providers.map((p) => option(p.id, txName(p.name))), ...(known ? [] : [option(v.to, tx(v.to ? "js.notAvailableAny" : "js.noneWithKey"))])], v.to);
  if (!known) return fill("voice-model", [], "");
  const got = await window.settings.voiceModels(v.to); if (turn !== voiced) return;
  const names = got.ok ?? [], list = v.model && !names.includes(v.model) ? [v.model, ...names] : names;
  fill("voice-model", list.map((n) => option(n, n)), v.model || list[0] || "");
  const about = $("voice-model-about"); delete about.dataset.t; about.textContent = got.error ? txShow(got.error) : tx(list.length ? "js.onlyForSpeech" : "js.noSpeechModel");
  if (!v.model && list[0]) await voiceSet({ model: list[0] });
}
const voiceSet = async (x) => { const r = await window.settings.voiceSet(x); if (r.error) { $("notice").textContent = txShow(r.error); await voice(); } else await voice(r); };
for (const [id, key] of [["voice-kind", "kind"], ["voice-lang", "lang"], ["voice-local", "local"], ["voice-to", "to"], ["voice-model", "model"]]) $(id).onchange = () => voiceSet({ [key]: $(id).value });
$("voice-words").onchange = () => voiceSet({ words: $("voice-words").value.split(/[,\n]/) });
$("voice-get").onclick = async () => { const m = spoken.models.find((o) => o.id === spoken.local), x = await (m.installed ? window.settings.voiceDelete(m.id) : m.loading ? window.settings.voiceCancel(m.id) : window.settings.voiceDownload(m.id)); if (x.error) $("notice").textContent = txShow(x.error); else await voice(x); };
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
const tell = (t, bad = false) => { $("login-notice").textContent = txShow(t); $("login-notice").classList.toggle("bad", bad); };
const done = (r, t) => { if (r.error) { tell(r.error, true); return false; } head(r.ok); tell(t); return true; };
/** Logins, own words and other programs. */
function rest(s) {
  $("logins").replaceChildren(...(s.logins.length ? s.logins.map((l) => line(l.name, loginLine(l), tx("js.remove"), async () => { if (editing?.id === l.id) clear(); done(await window.settings.logout(l.id), ""); }, [either(tx("js.asksEachTime"), tx("js.signsInAlone"), l.released, tx("js.useOf", { name: l.name }), (on) => window.settings.release(l.id, on)), editButton(l)])) : [none(tx("js.noLogins"))]));
  $("clients").replaceChildren(...(s.clients.length ? s.clients.map((c) => line(c.name, tx("js.clientAllWhere"), tx("js.remove"), async () => { const r = await window.settings.client(c.name, c.id); if (r.ok) head(r.ok); }, either(tx("js.auto"), tx("js.everythingAllowed"), c.all, tx("js.questionsFrom", { name: c.name }), (on) => window.settings.clientAll(c.name, on, c.id)))) : [none(tx("js.noPrograms"))]));
  $("browser-mode").value = s.mode; $("browser-mode-about").textContent = tx(ABOUT[s.mode]);
  $("language").value = s.language ?? "auto"; $("panel").value = s.panel ? "panel" : "note"; $("panel-about").textContent = tx(s.panel ? "js.youAnswerSmall" : "js.nothingCovers");
  if (document.activeElement !== $("words")) $("words").value = s.words.join(", ");
  if (document.activeElement !== $("calls")) $("calls").value = s.calls;
  if (document.activeElement !== $("money")) $("money").value = s.money ?? "";
  if (!$("prices").contains(document.activeElement)) drawPrices(s.prices);
  $("mcp").textContent = s.mcp; $("op-token").placeholder = tx(s.token ? "js.saved" : "js.none");
}
/** The prices anew. What is typed and not saved stays, such as one of the two while the other is still to come. */
function drawPrices(prices) {
  const fields = () => [...$("prices").querySelectorAll("input")], at = (f) => `${f.parentElement.dataset.of} ${f.dataset.side}`;
  const typed = new Map(fields().filter((f) => f.value !== f.defaultValue).map((f) => [at(f), f.value]));
  $("prices").replaceChildren(...(prices.length ? prices.map(price) : [none(tx("js.chooseModelsFirst"))]));
  for (const f of fields()) if (typed.has(at(f))) f.value = typed.get(at(f));
}
/** What a login is, in a line. */
function loginLine(l) {
  let line = tx("js.loginLine", { source: l.source === "keychain" ? tx("js.keychain") : "1Password", sites: l.sites.map((x) => x.replace("https://", "")).join(", ") });
  if (l.has) line = tx("js.loginParts", { line, parts: l.has.map((p) => tx({ user: "js.partUser", password: "js.partPassword", code: "js.partCode" }[p])).join(", ") });
  return l.released ? tx("js.loginReleased", { line }) : line;
}
/** One model and its price. Empty fields show what counts without them. */
function price(m) {
  const known = tx(m.else === "sends" ? "js.providerSays" : m.else ? "js.priceKnown" : "js.noPriceKnown");
  const field = (i, what) => { const f = document.createElement("input"); f.type = "number"; f.min = "0"; f.step = "any"; f.className = "price"; f.setAttribute("aria-label", tx(i ? "js.outPrice" : "js.inPrice", { model: m.model })); f.placeholder = Array.isArray(m.else) ? m.else[i] : tx(what); f.defaultValue = m.own?.[i] ?? ""; f.dataset.side = i; return f; };
  const into = field(0, "js.in"), out = field(1, "js.out"), row = document.createElement("div"), title = document.createElement("span"), small = document.createElement("small");
  row.className = "row"; row.dataset.of = `${m.provider} ${m.model}`; title.textContent = m.model; small.textContent = m.own ? tx("js.yourPrice", { name: txName(m.name) }) : tx("js.namedPrice", { name: txName(m.name), known }); title.append(small); row.append(title, into, out);
  into.onchange = out.onchange = async () => {
    if (!into.value !== !out.value) return;                  // the other one is still to come
    const r = await window.settings.price(m.provider, m.model, into.value ? [Number(into.value), Number(out.value)] : null);
    if (r.ok) head(r.ok); else $("notice").textContent = txShow(r.error);
  };
  return row;
}
/** The list to choose from: logins in 1Password, or those of an exported file. */
let vault = [], fromFile = "";
const addFound = async (e) => {
  if (!fromFile) { if (done(await window.settings.login({ source: "1password", name: e.name, sites: e.sites, ref: e.ref, vault: e.vault }), tx("js.added"))) closeList(); return; }
  const from = fromFile; if (done(await window.settings.importAdd(from, e.at), tx("js.inKeychainNow", { name: e.name })) && from === fromFile) { vault = vault.filter((o) => o !== e); found(); }
};
/** Nothing of a list stays behind when it is closed. */
const closeList = () => { vault = []; $("found").replaceChildren(); $("vault").hidden = true; if (fromFile) void window.settings.importEnd(fromFile, false); fromFile = ""; };
const list = (entries, file) => { fromFile = file; vault = entries; $("import-end").hidden = !file; const find = $("find"); find.dataset.tPlaceholder = find.dataset.tAriaLabel = file ? "js.searchExported" : "js.search1password"; find.placeholder = tx(find.dataset.tPlaceholder); find.setAttribute("aria-label", find.placeholder); $("vault").hidden = false; $("find").value = ""; found(); $("find").focus(); };
const found = () => {
  const q = $("find").value.toLowerCase().split(/\s+/), hits = vault.filter((e) => q.every((w) => `${e.name} ${e.user} ${e.sites.join(" ")}`.toLowerCase().includes(w)));
  $("found").replaceChildren(...(hits.length ? hits.slice(0, 50).map((e) => line(e.name, (fromFile ? [e.sites[0], e.user] : [e.user, e.sites[0], e.vaultName]).filter(Boolean).join(", "), tx("js.add"), () => addFound(e))) : [none(tx("js.nothingFound"))]));
};
$("find").oninput = found;
$("from-op").onclick = async () => {
  clear(); closeList(); $("from-op").disabled = true; tell(tx("js.waiting1password"));
  const r = await window.settings.vault(); $("from-op").disabled = false;
  $("op-help").hidden = true;
  if (r.error) { const s = (await window.settings.get()).ok; if (s) head(s); return opHelp(r.error); }
  tell(""); list(r.ok, "");
};
/** What is missing for 1Password, step by step. Other problems, such as a refused request, are told in its own words only. */
function opHelp(problem) {
  const missing = !now.op, off = /no accounts? configured|not (currently )?signed in|integrat|connect/i.test(problem);
  tell(missing ? tx("js.oneMoreStep") : problem, !missing);
  $("op-help").hidden = !missing && !off; $("op-brew").hidden = !missing; $("op-privacy").hidden = missing;
  $("op-state").textContent = tx(missing ? "js.smallExtra" : "js.installed"); document.querySelector("[data-open=op-download]").hidden = !missing;
}
for (const b of document.querySelectorAll("[data-open]")) b.onclick = async () => { const r = await window.settings.open(b.dataset.open); if (r.error) tell(r.error, true); };
$("op-again").onclick = () => $("from-op").click();
$("op-copy").onclick = async () => { await navigator.clipboard.writeText("brew install 1password-cli"); txSet($("op-copy"), "js.copied"); };
/** One form for a new login in the Keychain and for changing any login. What 1Password holds is changed there. */
let editing = null;
const fields = ["name", "site", "user", "password", "code"], clear = () => { for (const f of fields) $(`k-${f}`).value = ""; $("k-drop").checked = false; editing = null; $("fresh").hidden = true; };
const form = (l) => {
  clear(); editing = l; closeList(); $("op-help").hidden = true; $("fresh").hidden = false; tell("");
  for (const f of ["user", "password", "code"]) { $(`k-${f}`).closest("label").hidden = l?.source === "1password"; $(`k-${f}`).placeholder = l?.has?.includes(f) ? tx("js.keepEmpty") : ""; }
  $("k-drop").closest("label").hidden = !l || l.source === "1password" || !l.has?.includes("code"); $("k-there").hidden = l?.source !== "1password";
  if (l) { $("k-name").value = l.name; $("k-site").value = l.sites.join(", "); }
  $("k-name").focus(); $("fresh").scrollIntoView({ block: "nearest" });
};
const editButton = (l) => { const b = document.createElement("button"); b.textContent = tx("js.edit"); b.setAttribute("aria-label", tx("js.editNamed", { name: l.name })); b.onclick = () => form(l); return b; };
$("from-key").onclick = () => form(null);
$("from-file").onclick = async () => {
  clear(); closeList(); $("op-help").hidden = true; const r = await window.settings.import(); if (r.error) return tell(r.error, true); if (!r.ok) return;
  const { left, codes } = r.ok;
  tell([left && tx("js.leftOut", { n: left }), codes && tx("js.codesLeft", { n: codes })].filter(Boolean).join(" ")); $("import-file").textContent = tx("js.plainFile", { file: r.ok.file }); list(r.ok.entries, r.ok.id);
};
for (const [id, trash] of [["import-keep", false], ["import-trash", true]]) $(id).onclick = async () => { const id = fromFile; fromFile = ""; closeList(); done(await window.settings.importEnd(id, trash), trash ? tx("js.inTrash") : ""); };
$("k-cancel").onclick = clear;
$("k-save").onclick = async () => {
  const [name, site, user, password, code] = fields.map((f) => $(`k-${f}`).value), sites = site.split(/[\s,]+/).filter(Boolean), was = editing; $("k-save").disabled = true;
  const r = was ? await window.settings.loginEdit(was.id, { name, sites, user, password, code, dropCode: $("k-drop").checked }) : await window.settings.login({ source: "keychain", name, sites, user, password, code });
  $("k-save").disabled = false; if (done(r, tx(was ? "js.changed" : "js.savedKeychain")) && editing === was) clear();
};
$("op-save").onclick = async () => { if (done(await window.settings.token($("op-token").value), tx("js.savedPeriod"))) $("op-token").value = ""; };
$("browser-mode").onchange = async () => { const r = await window.settings.mode($("browser-mode").value); if (r.ok) head(r.ok); else rest(now); };
$("language").onchange = async () => { const r = await window.settings.language($("language").value); if (r.ok) head(r.ok); else rest(now); };
$("panel").onchange = async () => { const r = await window.settings.panel($("panel").value === "panel"); if (r.ok) head(r.ok); else rest(now); };
$("words").onchange = async () => { const r = await window.settings.words($("words").value.split(",")); if (r.ok) head(r.ok); };
$("money").onchange = async () => { const r = await window.settings.money($("money").value ? Number($("money").value) : null); if (r.ok) head(r.ok); else { $("notice").textContent = txShow(r.error); $("money").value = now.money ?? ""; } };
$("calls").onchange = async () => { const r = await window.settings.calls(Number($("calls").value)); if (r.ok) head(r.ok); else { $("notice").textContent = txShow(r.error); $("calls").value = now.calls; } };
/** Claude Code and Codex, if they are on this Mac. One press connects them. */
async function programs(answer) {
  const say = (t, bad = false) => { $("programs-notice").textContent = txShow(t); $("programs-notice").classList.toggle("bad", bad); }, r = answer ?? await window.settings.programs(); if (r.error) return say(r.error, true);
  const change = (p, on) => async () => {
    for (const b of $("programs").querySelectorAll("button")) b.disabled = true; say(tx(on ? "js.connectingTo" : "js.disconnectingFrom", { name: p.name }));
    const x = await window.settings.connect(p.id, on); await again(); await programs(x.error ? undefined : x);
    if (x.error) say(x.error, true); else say(on ? tx("js.connectedNew", { name: p.name }) : tx("js.disconnected"));
  };
  $("programs").replaceChildren(...r.ok.map((p) => {
    const d = line(p.name, tx({ missing: "js.notFoundMac", none: "js.notConnected", connected: "js.connected", plain: "js.connectedPlain", other: "js.connectedOther" }[p.state]), tx(p.state === "connected" ? "js.disconnect" : p.state === "plain" ? "js.renew" : p.state === "other" ? "js.connectThis" : "js.connect"), change(p, p.state !== "connected"));
    d.dataset.program = p.id; d.querySelector("button").hidden = p.state === "missing"; return d;
  }));
}
void programs();
$("copy").onclick = async () => { await navigator.clipboard.writeText(now.mcp); txSet($("copy"), "js.copied"); };
function card(p) {
  const f = $("provider").content.firstElementChild.cloneNode(true), e = f.elements, result = f.querySelector(".result"), test = f.querySelector(".test"), list = f.querySelector(".models");
  const say = (t, bad = false) => { result.textContent = txShow(t); result.classList.toggle("bad", bad); };
  const mine = () => now.providers.find((o) => o.id === p.id);
  /** What the last test found, until something else is typed. `turn`: an answer to older input does not count. */
  let found = null, turn = 0;
  const known = () => found ?? mine();
  const key = () => { e.key.value = ""; e.key.placeholder = tx(now.keys.includes(p.id) ? "js.keySaved" : "js.keyNone"); };
  const typed = () => (f.querySelector(".names").hidden ? [] : e.models.value.split(",").map((m) => m.trim()).filter(Boolean));
  const form = () => ({ id: p.id, name: e.name.value, style: e.style.value, url: e.url.value, models: typed() });
  f.dataset.id = p.id;
  e.style.replaceChildren(txSet(option("auto", ""), "js.findOut"), ...Object.entries(now.styles).map(([k, v]) => option(k, txShow(v))));
  e.name.value = p.name; e.style.value = p.style; e.url.value = p.url; e.models.value = p.models.join(", ");
  /** Thousands of models are possible, so only the first that fit are drawn. */
  const draw = () => {
    const { models = [], decides = [], cloud = {} } = known() ?? {}, words = e.search.value.toLowerCase().split(/\s+/).filter(Boolean), fits = models.filter((m) => words.every((w) => `${m}${decides.includes(m) ? " decision" : ""}${Object.hasOwn(cloud, m) ? " cloud" : ""}`.toLowerCase().includes(w)));
    list.querySelector("ul").replaceChildren(...fits.slice(0, 100).map((m) => { const li = document.createElement("li"); li.textContent = m; const about = [decides.includes(m) ? tx("js.onlyDecides") : "", !Object.hasOwn(cloud, m) ? "" : cloud[m] === "ollama.com" ? tx("js.ollamaCloud") : tx("js.passedOn", { where: cloud[m] })].filter(Boolean).join(", "); if (about) { const t = document.createElement("small"); t.textContent = about; li.append(t); } return li; }));
    list.querySelector("p").textContent = !fits.length ? tx("js.noModelFound") : fits.length > 100 ? tx("js.first100", { n: fits.length.toLocaleString(txLocale()) }) : "";
  };
  /** Names are only typed in where the provider has no list. */
  f.count = () => { const o = mine(), k = known(), listed = !!k?.listed, n = o?.models.length ?? 0, open = f.querySelector(".count button");
    f.querySelector("summary b").textContent = txName(o?.name || tx("js.newProvider"));
    const state = o && tx(now.keys.includes(p.id) ? "js.keyIsSaved" : local(o.url) ? "js.addressHere" : "js.noKeyYet");
    f.querySelector("summary small").textContent = !o ? tx("js.notSavedYet") : n && (now.keys.includes(p.id) || local(o.url)) ? tx("js.modelCount", { state, n }) : state; f.querySelector(".names").hidden = listed; f.querySelector(".count").hidden = !listed;
    open.textContent = listed ? tx("js.available", { n: k.models.length.toLocaleString(txLocale()) }) : ""; if (!listed) list.hidden = true; open.setAttribute("aria-expanded", String(!list.hidden)); if (!list.hidden) draw(); };
  f.querySelector(".count button").onclick = () => { list.hidden = !list.hidden; f.count(); if (!list.hidden) { e.search.value = ""; draw(); e.search.focus(); } };
  f.count(); f.querySelector(".remove").hidden = p.id === "ollama";      // it would be found again at once
  key();
  f.oninput = (ev) => { if (ev.target === e.search) return draw(); if (ev.target === e.name) return; turn++; found = null; test.disabled = false; f.count(); say(""); };
  e.search.onkeydown = (ev) => { if (ev.key === "Enter") ev.preventDefault(); };
  /** Tries what stands in the form and puts in what works. */
  async function check() {
    const at = ++turn, before = form(); test.disabled = true; say(tx("js.trying"));
    const r = await window.settings.test(before, e.key.value); if (at !== turn) return null;
    test.disabled = false;
    const t = r.ok ?? { ok: false, text: r.error };
    if (t.style) { found = t; e.style.value = t.style; e.url.value = t.url; if (!t.listed) e.models.value = t.models.join(", "); f.count(); }
    const o = mine(), other = before.style !== "auto" && t.style && t.style !== before.style ? tx("js.worksAs", { style: txShow(now.styles[t.style]) }) : "", save = t.style && (!o || o.style !== t.style || o.url !== t.url || e.key.value) ? tx("js.notSaved") : "";
    say(`${other}${txShow(t.text)}${save}`, !t.ok); return t.style ? t : null;
  }
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const auto = e.style.value === "auto"; if (auto && !(await check())) return;
    const had = now.keys.includes(p.id); turn++; f.inert = true;      // nothing is typed while the key is on its way
    const r = await window.settings.save({ ...form(), ...(found ? { models: found.models, decides: found.decides, cloud: found.cloud, listed: found.listed } : {}) }, e.key.value);
    f.inert = false;
    test.disabled = false; if (r.error) return say(r.error, true);
    found = null; head(r.ok); key(); const o = mine(); if (o) { e.url.value = o.url; e.style.value = o.style; if (!o.listed) e.models.value = o.models.join(", "); }
    say(had && !now.keys.includes(p.id) ? tx("js.keyRemoved") : r.ok.problem || (auto && o ? tx("js.savedAt", { style: txShow(now.styles[o.style]), url: o.url }) : tx("js.savedPeriod")), !!r.ok.problem);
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
/** Only if it is another one: a screen reader reads a status aloud each time it is written. */
const say = (e, text) => { if (e.textContent !== text) e.textContent = text; };
/** Updates: what is installed, what is loaded, and the switch. */
function updates(r, problem = "") {
  const u = r.ok; if (!u) return void ($("update-text").textContent = txShow(r.error));
  $("update-auto").value = u.auto ? "yes" : "no"; $("update-auto").disabled = u.phase === "off";
  $("update-version").textContent = tx("js.version", { version: u.current }); say($("update-text"), txShow(problem || u.text)); $("update-browser").textContent = txShow(u.browser);
  $("update-bar").hidden = !["loading", "checking"].includes(u.phase); drawFar($("update-bar"), $("update-far"), u.far); $("browser-bar").hidden = u.browserFar === undefined; drawFar($("browser-bar"), $("browser-far"), u.browserFar);
  const ready = u.phase === "ready", found = u.phase === "found", loading = u.phase === "loading", again = u.phase === "failed" && !!u.version, b = $("update-go"), no = $("update-skip"); b.textContent = tx(ready ? "js.restartNow" : found ? "js.downloadInstall" : again ? "js.tryAgain" : "js.checkNow"); b.classList.toggle("go", ready || found || again); no.hidden = !found && !loading; no.textContent = tx(loading ? "js.cancel" : "js.skip"); b.hidden = loading || u.phase === "checking"; b.disabled = ["off", "looking", "installing"].includes(u.phase);
  b.onclick = async () => { const x = await (ready ? window.settings.updateRestart() : found || again ? window.settings.updateLoad(u.version) : window.settings.updateLook()); if (x.error) updates(r, x.error); else updates(x); };
  // Cancel comes up where the other button was, so the second click of a double click does not count.
  no.onclick = async (e) => { if (loading && e.detail > 1) return; const x = await (loading ? window.settings.updateCancel() : window.settings.updateSkip(u.version)); if (x.error) updates(r, x.error); else updates(x); };
}
$("update-auto").onchange = async () => updates(await window.settings.updateAuto($("update-auto").value === "yes"));
const seeUpdates = () => window.settings.updates().then((r) => updates(r));
window.settings.onUpdates(seeUpdates); window.settings.onBrowserFar((now) => drawFar($("browser-bar"), $("browser-far"), now)); void seeUpdates();
// The main window can add a target. Only that page is drawn: a button elsewhere may be pressed right now.
window.settings.onSpaces(async () => { const r = await window.settings.get(); if (now && r.ok) drawSpaces((now = r.ok)); });
// Another language: what the pages have written is drawn again. What the person typed stays.
txChanged(() => { if (now) head(now); void seeUpdates(); void programs(); $("login-notice").textContent = ""; for (const p of document.querySelectorAll("form .result")) p.textContent = ""; if (!$("vault").hidden) { const typed = $("find").value; list(vault, fromFile); $("find").value = typed; found(); } });
