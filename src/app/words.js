// The words of a question, the same in the window and in the panel. Everything from the VM is text, never markup.
const PART = { user: "User name", password: "Password", code: "One-time code" };
/** An approved sign-in uses the whole login, not only the first field. */
const uses = (has) => { const p = has?.length ? has : ["user", "password", "code"], all = p.map((x) => (x === "code" ? "one-time code if the site asks for it" : PART[x].toLowerCase())).join(", "); return all[0].toUpperCase() + all.slice(1); };
/** On a machine: which click, if it is not a single one with the left button. A double click opens what a single one only selects. */
const clicks = (f, act) => (act.do === "click" && f.screen !== undefined && (f.type || f.role) ? [f.role.replace(" mouse button", ""), f.type || "click"].filter(Boolean).join(" ") : "");
const bare = (a) => a.split("#")[0];
const typed = (f, text) => f.screen === undefined ? text : text.replaceAll("\n", "⏎\n");
function rows(f, act, has) {
  if (act.do === "attach") return [["File", act.text], ["Website", f.origin], ["Address", f.page + f.query], ["Embedded in", f.top], ["Field", f.label], ["Form sends to", f.submits_to], ["Dialog", f.dialog], ["Nearby", f.near]].filter(([, v]) => v);
  if (act.do === "login" && f.signin) return [["Login", act.text], ["Uses", uses(has)], ["Site", f.page + f.query], ["Embedded in", f.top], ["Sends to", f.submits_to], ["Valid", "For this one sign-in, at most 3 minutes"], ["Begins with", f.label], ["Form", f.form.map(([k, v]) => (v ? `${k}: ${v}` : k)).join("\n")], ["Dialog", f.dialog], ["Nearby", f.near]].filter(([, v]) => v);
  const here = f.screen === undefined ? [["Site", f.page + f.query]] : [], out = act.do === "open" ? [["Address", f.href], ["From", f.page + f.query]] : act.do === "login" ? [["Login", act.text], ["Fills in", PART[f.choice]], ["Field", f.label], ["Site", f.page + f.query], ...(f.submits_to ? [] : [["Sends to", "The page decides, it is not visible"]])] : act.do === "enter" ? [...here, [here.length ? "Field" : "Typed", f.label]] : act.do === "confirm" ? [["Question", act.text], ["Site", f.page + f.query], ["Button", f.label]] : act.do === "click" ? [...here, ["Button", f.label]] : act.do === "press" || act.do === "drag" ? [[act.do === "press" ? "Does" : "From", f.label]] : act.do === "scroll" || act.do === "move" ? [["Place", f.label], ["Turns the wheel", act.text]] : [[act.do === "choose" ? "Choice" : "Text", typed(f, act.text || "(empties the field)")], ...here, ["Field", f.label], ...(f.choice && f.choice !== act.text ? [["Value", f.choice]] : [])];
  if (clicks(f, act)) out.push(["Click", clicks(f, act)]);
  if (act.do === "enter" && f.choice) out.push(["Presses", f.choice]);
  if (act.do === "press" || act.do === "drag") out.push([act.do === "press" ? "Keys" : "To", act.text]);
  if (f.also?.length) out.push(["Also presses", f.also.map(([, t]) => t).join("\n")]);
  if (f.top) out.push(["Embedded in", f.top]);
  if (f.href && act.do !== "open") out.push(["Opens", f.href]);
  if (f.submits_to) out.push(["Sends to", f.submits_to]);
  for (const [k, v] of f.form) if (v) out.push([k, v]);
  if (f.dialog) out.push(["Dialog", f.dialog]);
  if (f.near) out.push(["Nearby", f.near]);
  return here.length ? out : out.filter(([, v]) => v);
}
/** Set when something was left out, so that whoever shows it can point to the whole. */
let shortened = false;
const brief = (t, n) => (t.length > n ? ((shortened = true), `${t.slice(0, n - 1)}…`) : t);
const host = (a) => { try { return new URL(a).host || a; } catch { return a; } };
const site = (a) => { try { return new URL(a).origin; } catch { return a; } };
/** For who gets a file: a website without https is shown with http:// in front. */
const web = (a) => (/^http:/i.test(a) ? `http://${host(a)}` : host(a));
/** What decides at a glance. Everything, in full, is under Details. */
function glance(f, act, reasons, has) {
  const spot = (a) => { try { const u = new URL(a); return brief(u.host + (u.pathname === "/" ? "" : u.pathname) + (u.search ? ((shortened = true), " with details in the address") : ""), 120); } catch { return brief(a, 90); } }, away = f.submits_to && bare(f.submits_to) !== bare(f.page + f.query);
  const hidden = f.form.filter(([, v]) => v === "<hidden>").length;
  const fields = hidden ? [["Form", `${hidden} hidden secret field${hidden === 1 ? "" : "s"}`]] : [];
  if (act.do === "login") return [["Login", act.text], ...(f.top && site(f.top) !== site(f.page) ? [["Embedded in", spot(f.top)]] : []), ...(f.signin ? [["Uses", uses(has)]] : [["Fills in", PART[f.choice]], ["Field", brief(f.label, 60)]]), ...fields, ...(away ? [["Sends to", spot(f.submits_to)]] : [])];
  const out = f.screen !== undefined ? [] : [["Site", f.top && site(f.top) !== site(f.page) ? `${host(f.page)}, embedded in ${host(f.top)}` : host(f.page)]], filled = f.form.filter(([, v]) => v && v !== "<hidden>");
  if (act.do === "open") out[0] = ["Address", brief(f.href, 120)];
  if (act.do === "type") out.push(["Text", typed(f, brief(act.text || "(empties the field)", 200))]);
  if (act.do === "choose") out.push(["Choice", brief(act.text, 120)], ...(f.choice && f.choice !== act.text ? [["Value", brief(f.choice, 80)]] : []));
  if (act.do === "confirm") out.push(["Question", brief(act.text, 200)]);
  if (act.do === "enter" && f.choice) out.push(["Presses", brief(f.choice, 60)]);
  if (f.also?.length) out.push(["Also presses", brief(f.also.map(([, t]) => t).join(", "), 120)]);
  if (act.do === "press" || act.do === "drag") out.push([act.do === "press" ? "Keys" : "To", brief(act.text, 60)]);
  if (act.do === "scroll") out.push(["Turns the wheel", act.text]);
  for (const [k, v] of filled.slice(0, 6)) out.push([brief(k, 40), brief(v, 80)]);
  if (filled.length > 6) shortened = true, out.push(["And", `${filled.length - 6} more fields, see Details`]);
  out.push(...fields);
  if (f.dialog) out.push(["Dialog", brief(f.dialog, 160)]);
  if (f.href && act.do !== "open" && bare(f.href) !== bare(f.page + f.query)) out.push(["Opens", spot(f.href)]);
  if (away) out.push(["Sends to", spot(f.submits_to)]);
  if (f.near && !f.dialog && reasons.some((r) => /^(A button|Enter in)/.test(r))) out.push(["Nearby", brief(f.near, 160)]);
  return out;
}
/** Websites that may get text, as the question names them. Only one without https shows how it begins. */
const sitesOf = (a) => a.to.map((s) => s.replace("https://", "")).join(" and ");
/** A file of the person and who gets it: the website of the frame that receives it. From `file`, which is never shown with the words for saved logins. */
function handing({ facts: f, file }) {
  return [["File", file.name], ...(file.folder ? [["From your folder", file.folder]] : []), ["Size", file.size < 1000 ? `${file.size} B` : file.size < 1e6 ? `${Math.round(file.size / 1000)} KB` : `${(file.size / 1e6).toFixed(1)} MB`], ["Website", file.top && site(file.top) !== site(file.site) ? `${web(file.site)}, embedded in ${web(file.top)}` : web(file.site)], ["Field", f.label || "without a name"],
    ...(file.to ? [["Form sends to", otherSites(file.to)]] : []), ...(file.also ? [["Also stays in the field", file.also.join(", ")]] : [])];
}
const otherSites = (to) => to.map((s) => (/^https?:/.test(s) ? web(s) : s)).join(" and ");
/** Signs nobody sees are written out, as `plain` in the executor does it for a form. */
const unseen = (t) => t.replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}]|[^\P{Cc}\n\t]/gu, (c) => `‹U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}›`);
/** Everything a website would get, never shortened: that is what the question is about. */
function entering({ facts: f, act }) {
  if (act.do === "open") return [["Address", f.href]];
  const enters = act.do === "type" || act.do === "choose", to = f.goes ?? f.submits_to, out = [["Site", f.top && site(f.top) !== site(f.page) ? `${host(f.page)}, embedded in ${host(f.top)}` : host(f.page)]];
  if (to && site(to) !== site(f.page) && !/^javascript:/i.test(to)) out.push(["Form sends to", /^https?:/.test(to) ? host(to) : to]);
  if (enters) return [...out, [act.do === "type" ? "Text" : "Choice", unseen(act.text)], ...(f.choice && f.choice !== act.text ? [["Value", unseen(f.choice)]] : []), ["Field", f.label]];
  const hidden = f.form.filter(([, v]) => v === "<hidden>").length, texts = f.texts?.length ? f.texts : f.form.filter(([, v]) => v && v !== "false" && v !== "<hidden>");
  const secret = f.texts?.length ? f.form.filter(([, v]) => v === "<secret>") : [];
  return [...out, ...texts, ...secret, ...(hidden ? [["Form", `${hidden} hidden secret field${hidden === 1 ? "" : "s"}`]] : []), ["Button", act.do === "enter" ? f.choice || "Enter" : f.label], ...(f.also?.length ? [["Also presses", unseen(f.also.map(([, t]) => t).join("\n"))]] : [])];
}
/** The question itself. */
function headline(a) {
  if (a.to) return `Let ${sitesOf(a)} receive this ${a.act.do === "open" ? "address" : "text"}?`;
  if (a.file) return `Give “${a.file.name}” to ${web(a.file.site)}?`;
  const { do: what } = a.act, name = a.facts.label, kind = clicks(a.facts, a.act) || "click", click = kind[0].toUpperCase() + kind.slice(1);
  if (what === "type" && a.facts.screen !== undefined) return `Type ${name ? `into “${name}”` : "this text"}${a.act.text.includes("\n") ? " and press Enter" : ""}?`;
  if (what === "scroll" || what === "move") return `${what === "scroll" ? `Scroll ${a.act.text} at` : "Move the pointer to"} ${name ? `“${name}”` : "the marked place"}?`;
  if (a.facts.screen !== undefined && (what === "press" || what === "drag" || !name)) return what === "press" ? `Press ${a.act.text}?` : what === "drag" ? `Drag ${name ? `“${name}”` : "from the marked place"}?` : what === "enter" ? "Press Enter?" : `${click} the marked place?`;
  const named = name.trim() ? `“${name}”` : "";
  return what === "login" ? `Sign in to ${host(a.facts.page)}?` : what === "enter" ? `Press Enter in ${named || "a field without a name"}?` : what === "confirm" ? "Answer the page’s question with OK?" : what === "click" ? `${click} ${named || (a.facts.href ? "a link without a name" : "a button without a name")}?` : what === "open" ? `Open “${brief(name, 120)}”?` : what === "type" ? `Type into ${named || "a field without a name"}?` : `Choose in ${named || "a list without a name"}?`;
}
/** The button that says yes. As usual on a Mac, three dots mean that one more dialog follows. */
const consent = (a) => a.to ? "Allow Once" : a.file ? `Give File${a.heavy ? "…" : ""}` : ({ login: "Sign In", enter: "Press Enter", confirm: "OK", open: "Open", type: "Type", choose: "Choose", press: "Press", drag: "Drag", scroll: "Scroll", move: "Move" }[a.act.do] ?? (a.facts.label || "Click")) + (a.heavy ? "…" : "");
const because = (a) => a.file ? `The website can read the whole file at once.${a.file.to ? ` Its form can send to ${otherSites(a.file.to)}, which then gets the file, too.` : ""}${a.reasons.some((r) => r !== "Uploading") ? ` Asks because of: ${a.reasons.filter((r) => r !== "Uploading").join(", ").toLowerCase()}.` : ""}` : a.to ? `${a.act.do === "open" ? "The agent wrote this address itself, and it can carry something from the job. " : ""}No text has been allowed to go there yet. This is only about the website: the step itself is checked as usual.` : (a.act.do === "login" ? (a.facts.signin ? "Fills in the saved login and signs in. The models never see it." : "Fills in only this field. The models never see it.") : a.reasons.length ? `Asks because of: ${a.reasons.join(", ").toLowerCase()}.` : "The agent wants to do this.");
