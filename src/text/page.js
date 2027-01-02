// The texts of a window: tx(key) gives one in the chosen language, txShow(sentence) shows a sentence of the app in it,
// and what the page itself says carries its key in data-t. Loaded after text.js.
(() => {
  let lang = window.texts?.language() ?? new URLSearchParams(location.search).get("lang") ?? "en";
  /** What the app has already told about a sentence with something in it. Asked once each. */
  const asked = new Map(), redraw = [];
  const phrase = (english) => {
    const known = HD_TEXT.fixed(english); if (known) return known;
    if (!asked.has(english)) { if (asked.size > 5000) asked.clear(); asked.set(english, window.texts?.phrase(english) ?? null); }
    return asked.get(english);
  };
  globalThis.tx = (k, a) => HD_TEXT.render(lang, { k, a });
  globalThis.txShow = (english) => { if (lang === "en" || !english) return english; const m = phrase(english); return m ? HD_TEXT.render(lang, m) : english; };
  /** The key of a sentence the app sent, to tell it from another one. */
  globalThis.txLang = () => lang;
  /** For dates and numbers. */
  globalThis.txLocale = () => (lang === "de" ? "de-DE" : "en-GB");
  /** A number with so many places after the point. */
  globalThis.txNum = (x, places) => { const s = x.toFixed(places); return lang === "de" ? s.replace(".", ",") : s; };
  /** A provider is named by the person; only the name the app itself gave one is said in the language. */
  globalThis.txName = (name) => (name === "Ollama on this Mac" ? tx("model.ollamaHere") : name);
  globalThis.txPage = (root = document) => {
    for (const e of root.querySelectorAll("[data-t]")) e.textContent = tx(e.dataset.t, e.dataset.tA && JSON.parse(e.dataset.tA));
    for (const name of ["title", "aria-label", "placeholder", "alt", "label", "data-short"]) for (const e of root.querySelectorAll(`[data-t-${name}]`)) e.setAttribute(name, tx(e.getAttribute(`data-t-${name}`)));
    for (const e of root.querySelectorAll("template")) txPage(e.content);
  };
  /** A text that stays as it is until the language changes. */
  globalThis.txSet = (e, k) => { e.dataset.t = k; e.textContent = tx(k); return e; };
  /** `f` draws again what a script has written. */
  globalThis.txChanged = (f) => redraw.push(f);
  document.documentElement.lang = lang; txPage();
  window.texts?.onLanguage((to) => { lang = to; document.documentElement.lang = to; txPage(); for (const f of redraw) f(); });
})();
