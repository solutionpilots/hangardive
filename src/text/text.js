// How a text of the catalogue becomes a sentence. The app and its windows load this file, so it is a plain script.
// See docs/development/texts.md.
(() => {
  /** A number that is put into a text is a quantity. What is not, such as a port, is put in as text. */
  const value = (x, lang) => {
    if (Array.isArray(x)) return x.map((y) => value(y, lang)).join(", ");
    if (x && typeof x === "object") {
      if (x.k !== undefined) return render(lang, x);
      if (Array.isArray(x.join)) return x.join.map((y) => value(y, lang)).join(typeof x.by === "string" ? x.by : value(x.by, lang));
      // The first part of a description of the app, in a sentence. In English it is written small there.
      if (x.head !== undefined) { const t = value(x.head, lang).split(";")[0]; return lang === "en" ? t.toLowerCase() : t; }
      if (x.dec !== undefined) return lang === "de" ? x.dec.toFixed(1).replace(".", ",") : x.dec.toFixed(1);
      if (x.language !== undefined) { const id = x.language.replace("_", "-"); return new Intl.DisplayNames([lang], { type: "language" }).of(id) ?? id; }
      if (x.gb !== undefined) return `${lang === "de" ? x.gb.toFixed(1).replace(".", ",") : x.gb.toFixed(1)} GB`;
      if (x.count !== undefined) return x.count.toLocaleString(lang === "de" ? "de-DE" : "en");
      if (x.when !== undefined) return new Date(x.when).toLocaleString(lang === "de" ? "de-DE" : "en-GB", { dateStyle: "medium", timeStyle: "short" });
      if (x.date !== undefined) return new Date(x.date).toLocaleDateString(lang === "de" ? "de-DE" : "en-GB", { dateStyle: "medium" });
      return x.usd === undefined ? "" : lang === "de" ? `${x.usd.toFixed(2).replace(".", ",")} $` : `$${x.usd.toFixed(2)}`;
    }
    return typeof x === "number" && lang === "de" ? x.toLocaleString("de-DE") : String(x);
  };
  /** `m`: { k: the key, a: what is put in }. What is put in is never looked up: only a { k } is a text of the app. */
  const render = (lang, m) => {
    const v = (lang === "de" ? globalThis.HD_DE?.[m.k] : undefined) ?? globalThis.HD_EN[m.k];
    if (v === undefined) return m.k;
    const text = typeof v === "string" ? v : m.a?.n === 1 ? v.one : v.other;
    return text.replace(/\{(\w+)\}/g, (all, name) => (m.a && Object.hasOwn(m.a, name) ? value(m.a[name], lang) : all));
  };
  let index;
  /** The key of an English sentence into which nothing is put. */
  const fixed = (english) => {
    index ??= new Map(Object.entries(globalThis.HD_EN).filter(([, v]) => typeof v === "string" && !/\{\w+\}/.test(v)).map(([k, v]) => [v, k]).reverse());      // of two, the first in the catalogue
    const k = index.get(english);
    return k === undefined ? undefined : { k };
  };
  globalThis.HD_TEXT = { render, fixed };
  // Until a page has chosen a language, and where there is no page: English. page.js replaces these.
  globalThis.tx ??= (k, a) => render("en", { k, a });
  globalThis.txShow ??= (english) => english;
  globalThis.txLang ??= () => "en";
  globalThis.txName ??= (name) => name;
globalThis.txNum ??= (x, places) => x.toFixed(places);
})();
