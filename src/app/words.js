// The words of a question, the same in the window and in the panel. Everything from the VM is text, never markup.
const PART = { user: "a.userName", password: "a.password", code: "a.oneTimeCode" }, IN = { user: "a.inUser", password: "a.inPassword", code: "a.inCode" };
const first = (t) => t[0].toUpperCase() + t.slice(1);
/** An approved sign-in uses the whole login, not only the first field. */
const uses = (has) => first((has?.length ? has : ["user", "password", "code"]).map((x) => tx(IN[x])).join(", "));
/** On a machine: which click, if it is not a single one with the left button. A double click opens what a single one only selects. */
const clicks = (f, act) => (act.do === "click" && f.screen !== undefined && (f.type || f.role) ? [f.role.replace(" mouse button", ""), f.type || "click"].filter(Boolean).join(" ") : "");
const KINDS = { click: "a.click", "double click": "a.doubleClick", "triple click": "a.tripleClick", "right click": "a.rightClick", "middle click": "a.middleClick", "right double click": "a.rightDoubleClick", "middle double click": "a.middleDoubleClick", "right triple click": "a.rightTripleClick", "middle triple click": "a.middleTripleClick" };
const bare = (a) => a.split("#")[0];
const typed = (f, text) => f.screen === undefined ? text : text.replaceAll("\n", "⏎\n");
/** What the app itself wrote into a step, as what a shortcut does, is said in the chosen language. What was read off the screen stays. */
function ownWords(f, act) {
  if (!f.own) return [f, act];
  const own = Object.fromEntries(f.own.filter((k) => k !== "text").map((k) => [k, txShow(f[k])]));
  return [{ ...f, ...own }, f.own.includes("text") ? { ...act, text: txShow(act.text) } : act];
}
function rows(of, doing, has) {
  const [f, act] = ownWords(of, doing);
  if (act.do === "attach") return [[tx("a.file"), act.text], [tx("a.website"), f.origin], [tx("a.address"), f.page + f.query], [tx("a.embeddedIn"), f.top], [tx("a.field"), f.label], [tx("a.formSendsTo"), f.submits_to], [tx("a.dialog"), f.dialog], [tx("a.nearby"), f.near]].filter(([, v]) => v);
  if (act.do === "login" && f.signin) return [[tx("a.login"), act.text], [tx("a.uses"), uses(has)], [tx("a.site"), f.page + f.query], [tx("a.embeddedIn"), f.top], [tx("a.sendsTo"), f.submits_to], [tx("a.valid"), tx("a.validOnce")], [tx("a.beginsWith"), f.label], [tx("a.form"), f.form.map(([k, v]) => (v ? `${k}: ${v}` : k)).join("\n")], [tx("a.dialog"), f.dialog], [tx("a.nearby"), f.near]].filter(([, v]) => v);
  const here = f.screen === undefined ? [[tx("a.site"), f.page + f.query]] : [], out = act.do === "open" ? [[tx("a.address"), f.href], [tx("a.from"), f.page + f.query]] : act.do === "login" ? [[tx("a.login"), act.text], [tx("a.fillsIn"), tx(PART[f.choice])], [tx("a.field"), f.label], [tx("a.site"), f.page + f.query], ...(f.submits_to ? [] : [[tx("a.sendsTo"), tx("a.pageDecides")]])] : act.do === "enter" ? [...here, [tx(here.length ? "a.field" : "a.typed"), f.label]] : act.do === "confirm" ? [[tx("a.question"), act.text], [tx("a.site"), f.page + f.query], [tx("a.button"), f.label]] : act.do === "click" ? [...here, [tx("a.button"), f.label]] : act.do === "press" || act.do === "drag" ? [[tx(act.do === "press" ? "a.does" : "a.from"), f.label]] : act.do === "scroll" || act.do === "move" ? [[tx("a.place"), f.label], [tx("a.turnsTheWheel"), txShow(act.text)]] : [[tx(act.do === "choose" ? "a.choice" : "a.text"), typed(f, act.text || tx("a.empties"))], ...here, [tx("a.field"), f.label], ...(f.choice && f.choice !== act.text ? [[tx("a.value"), f.choice]] : [])];
  if (clicks(f, act)) out.push([tx("a.clickRow"), tx(KINDS[clicks(f, act)])]);
  if (act.do === "enter" && f.choice) out.push([tx("a.presses"), f.choice]);
  if (act.do === "press" || act.do === "drag") out.push([tx(act.do === "press" ? "a.keys" : "a.to"), act.text]);
  if (f.also?.length) out.push([tx("a.alsoPresses"), f.also.map(([, t]) => t).join("\n")]);
  if (f.top) out.push([tx("a.embeddedIn"), f.top]);
  if (f.href && act.do !== "open") out.push([tx("a.opens"), f.href]);
  if (f.submits_to) out.push([tx("a.sendsTo"), f.submits_to]);
  for (const [k, v] of f.form) if (v) out.push([k, v]);
  if (f.dialog) out.push([tx("a.dialog"), f.dialog]);
  if (f.near) out.push([tx("a.nearby"), f.near]);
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
function glance(of, doing, reasons, has) {
  const [f, act] = ownWords(of, doing);
  const spot = (a) => { try { const u = new URL(a); return brief(u.host + (u.pathname === "/" ? "" : u.pathname) + (u.search ? ((shortened = true), tx("a.withDetails")) : ""), 120); } catch { return brief(a, 90); } }, away = f.submits_to && bare(f.submits_to) !== bare(f.page + f.query);
  const hidden = f.form.filter(([, v]) => v === "<hidden>").length;
  const fields = hidden ? [[tx("a.form"), tx("a.hiddenFields", { n: hidden })]] : [];
  if (act.do === "login") return [[tx("a.login"), act.text], ...(f.top && site(f.top) !== site(f.page) ? [[tx("a.embeddedIn"), spot(f.top)]] : []), ...(f.signin ? [[tx("a.uses"), uses(has)]] : [[tx("a.fillsIn"), tx(PART[f.choice])], [tx("a.field"), brief(f.label, 60)]]), ...fields, ...(away ? [[tx("a.sendsTo"), spot(f.submits_to)]] : [])];
  const out = f.screen !== undefined ? [] : [[tx("a.site"), f.top && site(f.top) !== site(f.page) ? tx("a.embedded", { site: host(f.page), top: host(f.top) }) : host(f.page)]], filled = f.form.filter(([, v]) => v && v !== "<hidden>");
  if (act.do === "open") out[0] = [tx("a.address"), brief(f.href, 120)];
  if (act.do === "type") out.push([tx("a.text"), typed(f, brief(act.text || tx("a.empties"), 200))]);
  if (act.do === "choose") out.push([tx("a.choice"), brief(act.text, 120)], ...(f.choice && f.choice !== act.text ? [[tx("a.value"), brief(f.choice, 80)]] : []));
  if (act.do === "confirm") out.push([tx("a.question"), brief(act.text, 200)]);
  if (act.do === "enter" && f.choice) out.push([tx("a.presses"), brief(f.choice, 60)]);
  if (f.also?.length) out.push([tx("a.alsoPresses"), brief(f.also.map(([, t]) => t).join(", "), 120)]);
  if (act.do === "press" || act.do === "drag") out.push([tx(act.do === "press" ? "a.keys" : "a.to"), brief(act.text, 60)]);
  if (act.do === "scroll") out.push([tx("a.turnsTheWheel"), txShow(act.text)]);
  for (const [k, v] of filled.slice(0, 6)) out.push([brief(k, 40), brief(v, 80)]);
  if (filled.length > 6) shortened = true, out.push([tx("a.and"), tx("a.moreFields", { n: filled.length - 6 })]);
  out.push(...fields);
  if (f.dialog) out.push([tx("a.dialog"), brief(f.dialog, 160)]);
  if (f.href && act.do !== "open" && bare(f.href) !== bare(f.page + f.query)) out.push([tx("a.opens"), spot(f.href)]);
  if (away) out.push([tx("a.sendsTo"), spot(f.submits_to)]);
  if (f.near && !f.dialog && reasons.some((r) => /^(A button|Enter in)/.test(r))) out.push([tx("a.nearby"), brief(f.near, 160)]);
  return out;
}
/** Websites that may get text, as the question names them. Only one without https shows how it begins. */
const sitesOf = (a) => a.to.map((s) => s.replace("https://", "")).join(tx("a.andJoin"));
/** A file of the person and who gets it: the website of the frame that receives it. From `file`, which is never shown with the words for saved logins. */
function handing({ facts: f, file }) {
  return [[tx("a.file"), file.name], ...(file.folder ? [[tx("a.fromYourFolder"), file.folder]] : []), [tx("a.size"), file.size < 1000 ? `${file.size} B` : file.size < 1e6 ? `${Math.round(file.size / 1000)} KB` : `${txNum(file.size / 1e6, 1)} MB`], [tx("a.website"), file.top && site(file.top) !== site(file.site) ? tx("a.embedded", { site: web(file.site), top: web(file.top) }) : web(file.site)], [tx("a.field"), f.label || tx("a.noName")],
    ...(file.to ? [[tx("a.formSendsTo"), otherSites(file.to)]] : []), ...(file.also ? [[tx("a.alsoStays"), file.also.join(", ")]] : [])];
}
const otherSites = (to) => to.map((s) => (/^https?:/.test(s) ? web(s) : s)).join(tx("a.andJoin"));
/** Signs nobody sees are written out, as `plain` in the executor does it for a form. */
const unseen = (t) => t.replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}]|[^\P{Cc}\n\t]/gu, (c) => `‹U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}›`);
/** Everything a website would get, never shortened: that is what the question is about. */
function entering({ facts: f, act }) {
  if (act.do === "open") return [[tx("a.address"), f.href]];
  const enters = act.do === "type" || act.do === "choose", to = f.goes ?? f.submits_to, out = [[tx("a.site"), f.top && site(f.top) !== site(f.page) ? tx("a.embedded", { site: host(f.page), top: host(f.top) }) : host(f.page)]];
  if (to && site(to) !== site(f.page) && !/^javascript:/i.test(to)) out.push([tx("a.formSendsTo"), /^https?:/.test(to) ? host(to) : to]);
  if (enters) return [...out, [tx(act.do === "type" ? "a.text" : "a.choice"), unseen(act.text)], ...(f.choice && f.choice !== act.text ? [[tx("a.value"), unseen(f.choice)]] : []), [tx("a.field"), f.label]];
  const hidden = f.form.filter(([, v]) => v === "<hidden>").length, texts = f.texts?.length ? f.texts : f.form.filter(([, v]) => v && v !== "false" && v !== "<hidden>");
  const secret = f.texts?.length ? f.form.filter(([, v]) => v === "<secret>") : [];
  return [...out, ...texts, ...secret, ...(hidden ? [[tx("a.form"), tx("a.hiddenFields", { n: hidden })]] : []), [tx("a.button"), act.do === "enter" ? f.choice || "Enter" : f.label], ...(f.also?.length ? [[tx("a.alsoPresses"), unseen(f.also.map(([, t]) => t).join("\n"))]] : [])];
}
/** The question itself. */
function headline(q) {
  const [facts, act] = ownWords(q.facts, q.act), a = { ...q, facts, act };
  if (a.to) return tx(a.act.do === "open" ? "a.letReceiveAddress" : "a.letReceiveText", { sites: sitesOf(a) });
  if (a.file) return tx("a.giveFileTo", { file: a.file.name, site: web(a.file.site) });
  const { do: what } = a.act, name = a.facts.label, kind = first(tx(KINDS[clicks(a.facts, a.act) || "click"]));
  const target = name ? tx("a.quoted", { name }) : tx("a.markedPlace");
  if (what === "type" && a.facts.screen !== undefined) { const enter = a.act.text.includes("\n"); return name ? tx(enter ? "a.typeIntoEnter" : "a.typeInto", { name }) : tx(enter ? "a.typeThisEnter" : "a.typeThis"); }
  if (what === "scroll" || what === "move") return what === "scroll" ? tx("a.scrollAt", { how: txShow(a.act.text), target }) : tx("a.movePointerTo", { target });
  if (a.facts.screen !== undefined && (what === "press" || what === "drag" || !name)) return what === "press" ? tx("a.pressKeys", { keys: a.act.text }) : what === "drag" ? (name ? tx("a.drag", { name }) : tx("a.dragMarked")) : what === "enter" ? tx("a.pressEnter") : tx("a.headClick", { kind, target: tx("a.markedPlace") });
  const named = name.trim() ? tx("a.quoted", { name }) : "";
  return what === "login" ? tx("a.signInTo", { host: host(a.facts.page) }) : what === "enter" ? tx("a.pressEnterIn", { target: named || tx("a.fieldNoName") }) : what === "confirm" ? tx("a.answerOk") : what === "click" ? tx("a.headClick", { kind, target: named || tx(a.facts.href ? "a.linkNoName" : "a.buttonNoName") }) : what === "open" ? tx("a.open", { name: brief(name, 120) }) : what === "type" ? tx("a.typeIntoAt", { target: named || tx("a.fieldNoName") }) : tx("a.chooseIn", { target: named || tx("a.listNoName") });
}
/** The button that says yes. As usual on a Mac, three dots mean that one more dialog follows. */
const YES = { login: "a.yesSignIn", enter: "a.yesEnter", confirm: "a.yesOk", open: "a.yesOpen", type: "a.yesType", choose: "a.yesChoose", press: "a.yesPress", drag: "a.yesDrag", scroll: "a.yesScroll", move: "a.yesMove" };
const consent = (a) => a.to ? tx("a.allowOnce") : a.file ? `${tx("a.giveFile")}${a.heavy ? "…" : ""}` : (YES[a.act.do] ? tx(YES[a.act.do]) : a.facts.label || tx("a.yesClick")) + (a.heavy ? "…" : "");
/** The reasons of a question, as a part of a sentence. In English they are written small there. */
const named = (reasons) => { const all = reasons.map(txShow).join(", "); return txLang() === "en" ? all.toLowerCase() : all; };
const because = (a) => {
  if (a.file) { const other = a.reasons.filter((r) => r !== "Uploading"); return `${tx("a.fileWhole")}${a.file.to ? tx("a.fileFormAlso", { sites: otherSites(a.file.to) }) : ""}${other.length ? tx("a.asksBecause", { reasons: named(other) }) : ""}`; }
  if (a.to) return `${a.act.do === "open" ? tx("a.ownAddress") : ""}${tx("a.noTextYet")}`;
  return a.act.do === "login" ? tx(a.facts.signin ? "a.signsIn" : "a.onlyThisField") : a.reasons.length ? tx("a.asksBecauseFirst", { reasons: named(a.reasons) }) : tx("a.agentWants");
};
