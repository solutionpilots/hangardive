// Shows what the main process sends. Everything from the VM is text, never markup.
const $ = (id) => document.getElementById(id);
const WORDS = { starting: "Starting the VM", running: "Running", waiting: "Waiting for approval", takeover: "You are in control", paused: "Paused", stopping: "Ending", done: "Done", stopped: "Stopped", failed: "Failed" };
const ENDED = ["done", "stopped", "failed"];
let shownAnswer = "", ask = null, point = null, mine = false, agreed = "", ready = false, vm = "missing";

const PART = { user: "User name", password: "Password", code: "One-time code" };
/** An approved sign-in uses the whole login, not only the first field. */
const uses = (has) => { const p = has?.length ? has : ["user", "password", "code"], all = p.map((x) => (x === "code" ? "one-time code if the site asks for it" : PART[x].toLowerCase())).join(", "); return all[0].toUpperCase() + all.slice(1); };
function rows(f, act, has) {
  if (act.do === "login" && f.signin) return [["Login", act.text], ["Uses", uses(has)], ["Site", f.page + f.query], ["Embedded in", f.top], ["Sends to", f.submits_to], ["Valid", "For this one sign-in, at most 3 minutes"], ["Begins with", f.label], ["Form", f.form.map(([k, v]) => (v ? `${k}: ${v}` : k)).join("\n")], ["Dialog", f.dialog], ["Nearby", f.near]].filter(([, v]) => v);
  const here = f.screen === undefined ? [["Site", f.page + f.query]] : [], out = act.do === "open" ? [["Address", f.href], ["From", f.page + f.query]] : act.do === "login" ? [["Login", act.text], ["Fills in", PART[f.choice]], ["Field", f.label], ["Site", f.page + f.query], ...(f.submits_to ? [] : [["Sends to", "The page decides, it is not visible"]])] : act.do === "enter" ? [...here, [here.length ? "Field" : "Typed", f.label]] : act.do === "confirm" ? [["Question", act.text], ["Site", f.page + f.query], ["Button", f.label]] : act.do === "click" ? [...here, ["Button", f.label]] : act.do === "press" || act.do === "drag" ? [[act.do === "press" ? "Does" : "From", f.label]] : [[act.do === "choose" ? "Choice" : "Text", act.text || "(empties the field)"], ...here, ["Field", f.label], ...(f.choice && f.choice !== act.text ? [["Value", f.choice]] : [])];
  if (act.do === "enter" && f.choice) out.push(["Presses", f.choice]);
  if (act.do === "press" || act.do === "drag") out.push([act.do === "press" ? "Keys" : "To", act.text]);
  if (f.top) out.push(["Embedded in", f.top]);
  if (f.href && act.do !== "open") out.push(["Opens", f.href]);
  if (f.submits_to) out.push(["Sends to", f.submits_to]);
  for (const [k, v] of f.form) if (v) out.push([k, v]);
  if (f.dialog) out.push(["Dialog", f.dialog]);
  if (f.near) out.push(["Nearby", f.near]);
  return here.length ? out : out.filter(([, v]) => v);
}
const brief = (t, n) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
const host = (a) => { try { return new URL(a).host || a; } catch { return a; } };
const site = (a) => { try { return new URL(a).origin; } catch { return a; } };
/** What decides at a glance. Everything, in full, is under Details. */
function glance(f, act, reasons, has) {
  const spot = (a) => { try { const u = new URL(a); return brief(u.host + (u.pathname === "/" ? "" : u.pathname) + (u.search ? " with details in the address" : ""), 120); } catch { return brief(a, 90); } }, away = f.submits_to && f.submits_to.split(/[?#]/)[0] !== f.page;
  if (act.do === "login") return [["Login", act.text], ...(f.signin ? [["Uses", uses(has)]] : [["Fills in", PART[f.choice]], ["Field", brief(f.label, 60)]]), ...(f.submits_to && site(f.submits_to) !== site(f.page) ? [["Sends to", spot(f.submits_to)]] : [])];
  const out = f.screen !== undefined ? [] : [["Site", f.top && site(f.top) !== site(f.page) ? `${host(f.page)}, embedded in ${host(f.top)}` : host(f.page)]], filled = f.form.filter(([, v]) => v && v !== "<hidden>");
  if (act.do === "open") out[0] = ["Address", brief(f.href, 120)];
  if (act.do === "type") out.push(["Text", brief(act.text || "(empties the field)", 200)]);
  if (act.do === "choose") out.push(["Choice", brief(act.text, 120)], ...(f.choice && f.choice !== act.text ? [["Value", brief(f.choice, 80)]] : []));
  if (act.do === "confirm") out.push(["Question", brief(act.text, 200)]);
  if (act.do === "enter" && f.choice) out.push(["Presses", brief(f.choice, 60)]);
  if (act.do === "press" || act.do === "drag") out.push([act.do === "press" ? "Keys" : "To", brief(act.text, 60)]);
  for (const [k, v] of filled.slice(0, 6)) out.push([brief(k, 40), brief(v, 80)]);
  if (filled.length > 6) out.push(["And", `${filled.length - 6} more fields, see Details`]);
  if (f.dialog) out.push(["Dialog", brief(f.dialog, 160)]);
  if (f.href && act.do !== "open" && f.href.split("#")[0] !== (f.page + f.query).split("#")[0]) out.push(["Opens", spot(f.href)]);
  if (away) out.push(["Sends to", spot(f.submits_to)]);
  if (f.near && !f.dialog && reasons.some((r) => /^(A button|Enter in)/.test(r))) out.push(["Nearby", brief(f.near, 160)]);
  return out;
}
/** An answer with its lists, headings and bold words. Everything stays text: no markup and no links from a page. */
function rich(text) {
  const out = [], make = (tag, words) => {
    const e = document.createElement(tag);
    for (const part of words.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/)) { const m = /^(\*\*|`)(.+)\1$/.exec(part); if (m) { const b = document.createElement(m[1] === "`" ? "code" : "strong"); b.textContent = m[2]; e.append(b); } else if (part) e.append(part); }
    return e;
  };
  let list = null, block = [];
  const flush = () => { if (block.length) out.push(make("p", block.join("\n"))); block = []; };
  for (const l of text.split("\n")) {
    const h = /^#{1,4}\s+(.+)/.exec(l), li = /^\s*(?:[-*•]|(\d{1,3})[.)])\s+(.+)/.exec(l);
    if (li) { flush(); const tag = li[1] ? "ol" : "ul"; if (list?.localName !== tag) { list = document.createElement(tag); out.push(list); } const e = make("li", li[2]); if (li[1]) e.value = Number(li[1]); list.append(e); continue; }          // the numbers stay as written
    if (!l.trim()) { flush(); continue; }                  // a list goes on after an empty line
    list = null;
    if (h) { flush(); out.push(make("h3", h[1])); } else block.push(l);
  }
  flush(); return out;
}
const item = (t, name = "") => { const li = document.createElement("li"); li.textContent = t; li.className = name; return li; };
const over = (s) => !s || ENDED.includes(s.status);
/** `cur`: the job of the moment. `past`: the ones before it, as long as the app is open. `chosen`: the one on show, or "" for the page that starts a new one. */
let cur = null, past = [], chosen = "", drawn = "";
function state(s) {
  if (s && s.id !== cur?.id || s?.ask && s.ask.id !== cur?.ask?.id || s?.help && !cur?.help) chosen = s.id;      // a new job, or one that needs the person, comes to the front
  const ended = cur && !over(cur) && over(s);
  cur = s && { ...s }; draw(); if (ended) void models();                  // a running job may have had other models
}
function jobs(list) { past = list; draw(); }
function draw() {
  const all = [...(cur ? [cur] : []), ...past.filter((p) => p.id !== cur?.id)];
  $("jobs-title").hidden = !all.length; $("fresh").disabled = !over(cur); $("fresh").title = over(cur) ? "" : "One job runs at a time";
  $("jobs").replaceChildren(...all.map((j) => {
    const b = document.createElement("button"), t = document.createElement("span"); t.textContent = j.title; b.title = j.title.slice(0, 300); b.append(t); b.setAttribute("aria-current", String(j.id === chosen));
    if (!over(j)) { const i = document.createElement("i"); i.className = j.ask || j.help ? "waiting" : ""; i.title = word(j); b.append(i); }
    b.onclick = () => { chosen = j.id; draw(); }; return b;
  }));
  show(all.find((j) => j.id === chosen) ?? null);
}
const word = (s) => (s.help ? "Needs you" : WORDS[s.status]);
/** What is left of a job that has ended: the browser's machine, a copy, or the machine itself. */
const after = (m) => (!m ? "The VM and its data are deleted." : m.trouble === "unclean" ? `“${m.name}” was not shut down cleanly. Review its restore points.` : m.keep ? `Everything stays on “${m.name}”.` : m.trouble ? `The copy of “${m.name}” could not be deleted yet. HangarDive tries again.` : `The copy of “${m.name}” and its data are deleted.`);
function show(s) {
  const live = !!s && !over(s), body = document.body.classList, thread = $("thread"), low = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 60, other = drawn !== (s?.id ?? "");
  drawn = s?.id ?? "";
  body.toggle("live", live); body.toggle("idle", !live); body.toggle("ended", !!s && !live); $("hello").hidden = !!s; $("live").hidden = !live;
  $("stop").hidden = !live; $("stop").disabled = s?.status === "stopping"; $("machine").hidden = live; go();     // a running job cannot move
  $("what").placeholder = live ? "Add an instruction" : s ? "Describe another job" : chosenMachine === null ? "Describe a job" : `Describe a job for ${machine()?.name ?? "the browser"}`; $("go").title = live ? "Send" : "Start"; $("go").setAttribute("aria-label", $("go").title);
  $("take").hidden = !["running", "waiting", "paused"].includes(s?.status); $("give").hidden = s?.status !== "takeover";
  $("allowed").hidden = !live || !s.allowed.length; $("sites").hidden = !live || !s.hosts.length;
  const no = s?.hosts.filter((h) => h.endsWith(" (blocked)")).length ?? 0, cut = s?.unlisted ?? {}, plus = (on) => (on ? "+" : "");
  $("sites").querySelector("summary").textContent = !s ? "" : s.machine ? [`${s.hosts.length - no}${plus(cut.reached)} contacted`, no && `${no}${plus(cut.refused)} refused`].filter(Boolean).join(", ") : `${s.hosts.length}${plus(cut.reached || cut.refused)} ${s.hosts.length === 1 ? "site" : "sites"} contacted`;
  $("sites").querySelector("ul").replaceChildren(...(s?.hosts ?? []).map((h) => item(h)), ...(cut.reached ? [item("and more that were contacted")] : []), ...(cut.refused ? [item("and more that were refused")] : []));
  $("allowed").querySelector("ul").replaceChildren(...(s?.allowed ?? []).map((t) => item(t || "Button without a name")));
  $("title").textContent = s?.title ?? "HangarDive"; $("asked").textContent = s?.title ?? "";
  const text = s ? word(s) + (s.why ? `: ${s.why}` : "") : "No job yet";
  if ($("status").textContent !== text) $("status").textContent = text;
  $("status").className = s?.ask || s?.help ? "waiting" : ""; $("from").textContent = [s?.machine && `On ${s.machine.name}`, s?.client && `From ${s.client}`].filter(Boolean).join(" · ");
  $("mode").hidden = !live; $("mode").value = s?.mode ?? "usual"; $("mode").className = s?.mode === "all" ? "all" : ""; $("mode").disabled = s?.status === "stopping";
  $("screen").alt = s?.machine ? "Screen of the machine" : "Browser in the VM";
  $("goes").textContent = `Mouse and keyboard go to the ${s?.machine ? "machine" : "browser"} while you are in the live view. The agent waits.`;
  const list = $("steps"), steps = s?.steps ?? []; if (other || steps.length < list.children.length || steps.length >= 300) list.replaceChildren();
  steps.slice(list.children.length).forEach((x) => list.append(item(x.text, x.kind === "person" ? "person" : "")));
  const n = steps.filter((x) => x.kind !== "person").length, end = s && !live ? s.answer : "", fold = !!end && s.status === "done";
  $("trail").classList.toggle("none", !steps.length); $("trail").querySelector("summary").textContent = `${n} ${n === 1 ? "step" : "steps"}`;
  if (other || $("trail").dataset.fold !== String(fold)) { $("trail").open = !fold; $("trail").dataset.fold = String(fold); }        // folded once, then as the person leaves it
  $("busy").hidden = !live || !["starting", "running", "stopping"].includes(s.status); $("busy-text").textContent = s?.status === "starting" ? "Starting the virtual machine" : s?.status === "stopping" ? "Ending" : "Working";
  $("page").textContent = s?.page || (s?.machine?.name ?? "");
  if (!live || s.status === "starting") { $("screen").hidden = true; $("screen").removeAttribute("src"); }
  $("ended").textContent = s && !live ? `${text}. ${after(s.machine)}` : ""; $("back").hidden = live || s?.machine?.trouble !== "unclean"; if (other || shownAnswer !== end) { shownAnswer = end; $("result").replaceChildren(...rich(end)); $("copy").textContent = "Copy"; } $("copy").hidden = !end;
  if (s?.ask?.id !== (ask ?? undefined)) question(s?.ask ?? null);
  $("ask").hidden = !s?.ask;
  $("paused").querySelector(".end p").textContent = `The agent then looks at the ${s?.machine ? "screen" : "page"} again.`;
  $("paused").hidden = s?.status !== "paused"; $("notice").textContent = $("paused-why").textContent = s?.notice ?? "";
  $("mine").hidden = s?.status !== "takeover";
  $("help").hidden = !s?.help; $("help-text").textContent = s?.help ?? "";
  if (mine !== (s?.status === "takeover")) {
    mine = !mine; events = [];
    body.toggle("mine", mine);
    if (mine) $("stage").focus();
  }
  if (other) tellAbout();
  if (low || other || s?.ask || s?.help) thread.scrollTop = thread.scrollHeight;
  place();
}
function question(a) {
  ask = a?.id ?? null;
  $("facts").replaceChildren(); $("all").replaceChildren(); $("rest").open = false; $("question").textContent = $("yes").textContent = "";     // nothing stays behind
  if (!a) return;
  const { do: what } = a.act, name = a.facts.label;
  $("question").textContent = what === "login" ? `Sign in to ${host(a.facts.page)}?` : what === "enter" ? `Press Enter in “${name}”?` : what === "confirm" ? `Answer the page’s question with OK?` : what === "click" ? `Click “${name}”?` : what === "open" ? `Open “${brief(name, 120)}”?` : what === "type" ? `Type into “${name}”?` : `Choose in “${name}”?`;
  if (a.facts.screen !== undefined && (what === "press" || what === "drag" || !name)) $("question").textContent = what === "press" ? `Press ${a.act.text}?` : what === "drag" ? `Drag ${name ? `“${name}”` : "from the marked place"}?` : what === "type" ? "Type this text?" : what === "enter" ? "Press Enter?" : "Click the marked place?";
  // As usual on a Mac, three dots mean that one more dialog follows.
  $("yes").textContent = (what === "login" ? "Sign In" : what === "enter" ? "Press Enter" : what === "confirm" ? "OK" : what === "open" ? "Open" : what === "type" ? "Type" : what === "choose" ? "Choose" : name || "Click") + (a.heavy ? "…" : ""); $("yes").disabled = false;
  if (what === "press" || what === "drag") $("yes").textContent = (what === "press" ? "Press" : "Drag") + (a.heavy ? "…" : "");
  $("second").textContent = a.second && `Second model: ${brief(a.second, 140)}`;
  $("reasons").textContent = what === "login" ? (a.facts.signin ? "Fills in the saved login and signs in. The models never see it." : "Fills in only this field. The models never see it.") : a.reasons.length ? `Asks because of: ${a.reasons.join(", ").toLowerCase()}.` : "The agent wants to do this.";
  $("repeat").hidden = !a.repeat; $("repeat").lastChild.textContent = ` Allow ${a.group ?? "this"} for the rest of the job`; $("for-job").checked = false; $("for-job").onchange();
  if (a.heavy) $("counts").textContent = "Needs Touch ID or your password.";
  const list = (x) => x.map(([k, v]) => {
    const d = document.createElement("div"), t = document.createElement("dt"), b = document.createElement("dd");
    t.textContent = k; b.textContent = v; d.append(t, b); return d;
  });
  $("facts").replaceChildren(...list(glance(a.facts, a.act, a.reasons, a.has))); $("all").replaceChildren(...list(rows(a.facts, a.act, a.has)));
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
$("take").onclick = $("help-take").onclick = () => window.hangardive.take();
$("resume").onclick = () => window.hangardive.resume();
$("give").onclick = give;
$("copy").onclick = async () => { await navigator.clipboard.writeText(shownAnswer); $("copy").textContent = "Copied"; };
window.hangardive.onState(state);
window.hangardive.onScreen((s) => { if (over(cur) || cur.status === "starting" || chosen !== cur.id) return; point = s.point; $("screen").src = `data:image/jpeg;base64,${s.jpeg}`; $("screen").hidden = false; });
$("screen").addEventListener("load", () => { const i = $("screen"), r = `${i.naturalWidth} / ${i.naturalHeight}`; if ($("stage").style.aspectRatio !== r) $("stage").style.aspectRatio = r; place(); });
addEventListener("resize", place);
/** Which models are chosen, which could be, and who gets the page content. `agreed` stands for exactly what was shown. */

const running = () => !over(cur) && chosen === cur.id;
/** Can the chosen place take a job now? */
const free = () => { const m = machine(); return m ? !m.installing && !m.blank && m.used !== "setup" && !(m.used === "job" && m.after === "keep") : chosenMachine === "" && vm === "ready"; };
const go = () => { $("go").disabled = !$("what").value.trim() || (running() ? cur.status === "stopping" : !over(cur) || !ready || !free()); };
const pick = (which) => (r) => window.hangardive.role(which, r).then(() => models(), async (e) => { await models(); said(e); });
const acts = picker($("acts"), pick("acts")), checks = picker($("checks"), pick("checks"));
let about = "", browserMode = "usual";
/** Who gets what the agent sees, and what the next job asks if that is not as usual. */
const tellAbout = () => { const mode = running() ? "usual" : machine()?.mode ?? browserMode; $("models").textContent = `${about}${mode === "all" ? " Everything is allowed: the job does not ask you." : mode === "ask" ? " The job asks about every step." : ""}${lasts()}`; };
/** A first job can start without the settings having been seen. */
const lasts = () => { const m = machine(); return !running() && m?.after === "reset" ? ` Files saved inside “${m.name}” are gone after the job.` : ""; };
const models = async () => {
  const m = await window.hangardive.models();
  acts(m.providers, m.acts, false); checks(m.providers, m.checks, true);
  about = m.text; browserMode = m.mode; agreed = m.agreed; ready = !m.missing; tellAbout(); go();
};
let browser = { state: "ready", text: "" };
const image = (s) => { browser = s; vm = s.state; setup(); };
/** What is missing before the next job can run where it is meant to. */
function setup() {
  // The browser's own setup comes first: it can run while a desktop is being built.
  const s = browser, gone = chosenMachine === null, missing = chosenMachine === "" && vm !== "ready", working = missing ? "" : places.working;
  $("setup").hidden = !missing && !working && !gone; $("new").classList.toggle("off", missing); $("build").hidden = !!working || gone || vm === "building"; $("setup-busy").hidden = !working && (gone || vm !== "building");
  $("setup-text").textContent = working ? `${working}.` : gone ? `“${chosenName}” ${places.damaged?.includes(goneId) ? "cannot be read right now. Its files are still there" : "was deleted"}. Choose where this job runs.` : vm === "building" ? `${s.text}. This takes a few minutes, you can keep using your Mac.` : s.text || (vm === "old" ? "This version needs a fresh virtual machine. Your settings and logins stay." : "Every job runs in its own virtual machine. It is set up once: a download of about 350 MB and a few minutes.");
  go();
}
/** Where the next job runs: "" is the browser, else the id of a saved machine. null: that one was deleted and the person has not chosen again. */
let places = { machines: [], working: "" }, chosenMachine = "", chosenName = "", goneId = "";
const machine = () => places.machines.find((m) => m.id === chosenMachine);
const menu = document.createElement("div"); menu.className = "picker places"; menu.popover = "auto"; menu.role = "menu"; menu.setAttribute("aria-label", "Where the job runs"); document.body.append(menu);
function choosePlace(id) { chosenMachine = id; draw(); drawPlaces(); tellAbout(); $("what").focus(); }
async function get() {
  try { await window.hangardive.getDesktop(); await loadPlaces(); choosePlace(places.machines.find((m) => m.ready)?.id ?? ""); }
  catch (e) { await loadPlaces(); said(e); }
}
function drawPlaces() {
  if (chosenMachine && !machine()) { goneId = chosenMachine; chosenMachine = null; }   // never the browser instead: the job was written for that machine
  else if (chosenMachine) chosenName = machine().name;
  $("machine").querySelector("span").hidden = chosenMachine === null;
  $("machine").querySelector("b").textContent = chosenMachine === null ? "Choose where" : machine()?.name ?? "Browser";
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
  menu.replaceChildren(row("Browser", "For websites, built in", chosenMachine === "", () => choosePlace("")), ready ? own(ready) : offer, ...places.machines.filter((m) => m !== ready).map(own), line, manage);
  setup();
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
$("build").onclick = () => window.hangardive.build();
$("back").onclick = () => window.hangardive.settings("machines");
$("fresh").onclick = () => { chosen = ""; draw(); $("what").focus(); };
$("what").oninput = go;
$("what").onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!$("go").disabled) $("new").requestSubmit(); } };
const said = (x) => { $("models").textContent = x.message.replace(/^.*?Error: /, ""); };
$("new").onsubmit = async (e) => {
  e.preventDefault(); const t = $("what").value, id = running() ? cur.id : "";
  if (!id && chosenMachine === null) return;
  try { if (id ? await window.hangardive.instruct(t, id) : (await window.hangardive.job(t, agreed, chosenMachine), true)) { $("what").value = ""; go(); } else said(new Error("The job takes no more instructions.")); }
  catch (x) { await models(); if (!/models changed/.test(x.message)) said(x); }
};
window.hangardive.onModels(models);
$("open-settings").onclick = () => window.hangardive.settings();
addEventListener("focus", () => window.hangardive.look());   // Ollama may have started or got new models meanwhile
void models();
$("mode").onchange = async () => { try { await window.hangardive.mode($("mode").value, cur.id); } finally { draw(); } };   // back to what counts, if the person did not confirm
$("forget").onclick = () => window.hangardive.forget();
$("for-job").onchange = () => { $("counts").textContent = $("for-job").checked ? `The same step${cur?.machine ? "" : " on the same page"} then works without asking, also with other files, texts or recipients.` : "Counts for this one time only."; };
$("stop").onclick = () => window.hangardive.stop();
$("no").onclick = () => window.hangardive.reply(ask, false);
$("yes").onclick = async () => {
  const id = ask;
  $("yes").disabled = true;
  try { await window.hangardive.reply(id, true, $("for-job").checked); } catch (e) { $("counts").textContent = e.message.replace(/^.*?Error: /, ""); }
  if (ask === id) $("yes").disabled = false;               // not confirmed: the question stays open
};
window.hangardive.onPast(jobs);
window.hangardive.past().then(jobs); window.hangardive.state().then(state);
