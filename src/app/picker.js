/** claude-haiku-5-5 is Claude Haiku 5.5. Other names stay as the provider writes them, without the maker in front. */
const nice = (m) => { const n = m.split("/").pop(), c = /^claude-([a-z]+)-(\d{1,2})(?:[-.](\d{1,2}))?$/.exec(n); return c ? `Claude ${c[1][0].toUpperCase()}${c[1].slice(1)} ${c[2]}${c[3] ? `.${c[3]}` : ""}` : n; };
/** So many rows are drawn at most. A gateway may have thousands of models. */
const ROWS = 200;
// A button that opens a list of models with a search field. Used in both windows.
function picker(button, choose) {
  const box = document.createElement("div"), search = document.createElement("input"), list = document.createElement("div");
  box.className = "picker"; box.popover = "auto"; list.role = "listbox"; list.id = `${button.id}-list`;
  search.type = "text"; search.dataset.tPlaceholder = search.dataset.tAriaLabel = "pick.search"; search.spellcheck = false; search.placeholder = tx("pick.search"); search.setAttribute("aria-label", tx("pick.search"));
  search.role = "combobox"; search.setAttribute("aria-controls", list.id); search.setAttribute("aria-expanded", "true");
  box.append(search, list); document.body.append(box);
  button.setAttribute("aria-haspopup", "listbox");
  let groups = [], chosen = null, at = 0;
  const items = () => [...list.querySelectorAll("[role=option]")];
  const mark = (n) => { const all = items(); at = Math.max(0, Math.min(all.length - 1, n)); all.forEach((o, i) => { o.classList.toggle("at", i === at); }); if (all[at]) { search.setAttribute("aria-activedescendant", all[at].id); all[at].scrollIntoView({ block: "nearest" }); } };
  const text = (tag, words, name = "") => { const e = document.createElement(tag); e.textContent = words; e.className = name; return e; };
  function draw() {
    const words = search.value.toLowerCase().split(/\s+/).filter(Boolean); let n = 0, all = 0;
    list.replaceChildren(...groups.flatMap((g) => {
      const fits = g.models.filter((m) => words.every((w) => `${m} ${nice(m)} ${g.name}${g.decides.includes(m) ? " decision" : ""}`.toLowerCase().includes(w)));
      const room = ROWS - n, first = fits.slice(0, room), own = chosen?.provider === g.id && fits.includes(chosen.model) && !first.includes(chosen.model) ? [chosen.model] : []; all += fits.length;
      if (!first.length && !own.length) return [];
      const rows = [...own, ...first].map((m) => {
        const o = text("div", ""), mine = chosen?.provider === g.id && chosen.model === m;
        o.role = "option"; o.id = `${list.id}-${n++}`; o.setAttribute("aria-selected", String(mine));
        o.append(text("span", nice(m))); o.title = m; if (g.decides.includes(m)) o.append(text("small", tx("pick.decision")));
        o.onclick = () => { box.hidePopover(); button.focus(); choose({ provider: g.id, model: m }); };
        return o;
      });
      return [text("h3", txName(g.name)), ...rows];
    }));
    if (all > n) list.append(text("p", tx("pick.more", { n: (all - n).toLocaleString(txLocale()) })));
    if (!n) list.append(text("p", tx(groups.length ? "pick.none" : "pick.addProvider")));
    mark(words.length ? 0 : Math.max(0, items().findIndex((o) => o.ariaSelected === "true")));
  }
  search.oninput = draw;
  search.onkeydown = (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); mark(at + (e.key === "ArrowDown" ? 1 : -1)); }
    if (e.key === "Enter") { e.preventDefault(); items()[at]?.click(); }
  };
  button.onclick = () => {
    if (box.matches(":popover-open")) return box.hidePopover();
    search.value = ""; box.showPopover(); draw();
    const b = button.getBoundingClientRect(), up = b.top > innerHeight - b.bottom;
    box.style.maxHeight = `${Math.min(380, (up ? b.top : innerHeight - b.bottom) - 16)}px`;
    box.style.left = `${Math.max(8, Math.min(b.left, innerWidth - box.offsetWidth - 8))}px`;
    box.style.top = up ? "auto" : `${b.bottom + 6}px`; box.style.bottom = up ? `${innerHeight - b.top + 6}px` : "auto";
    mark(at); search.focus();
  };
  /** `deciding`: also offer models that only decide, first in the list. */
  return (providers, role, deciding) => {
    chosen = role;
    groups = providers.map((p) => ({ ...p, decides: p.decides ?? [], models: deciding ? [...(p.decides ?? []), ...p.models.filter((m) => !p.decides?.includes(m))] : p.models.filter((m) => !p.decides?.includes(m)) })).filter((p) => p.models.length);
    button.querySelector("b").textContent = role ? nice(role.model) : tx("pick.choose");
    button.title = role ? tx("pick.title", { model: role.model, provider: txName(providers.find((p) => p.id === role.provider)?.name ?? tx("pick.notAvailable")) }) : "";
    if (box.matches(":popover-open")) draw();
  };
}
/** How far a setup is: a bar that fills if somebody can tell, else one that only moves. */
const drawFar = (bar, text, now) => { if (typeof now?.part === "number") { bar.max = 1; bar.value = now.part; } else bar.removeAttribute("value"); text.textContent = now?.more ?? ""; text.hidden = !now?.more; };
