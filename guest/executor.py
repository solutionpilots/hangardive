#!/usr/bin/python3
"""The only thing in the VM that touches the browser. It acts only on a permission from the host.

A step (click, type into a field, choose from a list, Enter, a part of a saved login) takes two messages. `prepare` looks at the element again and returns what it is now. `commit` must follow
within a second, works once, and acts only if the element is still exactly that. Everything is signed and numbered.
"""
import base64, hashlib, hmac, json, os, re, secrets, select, signal, socket, subprocess, sys, time, unicodedata, urllib.parse

COMMIT_S = 1.0
READ_S = 3.0                                             # less than the host waits for an answer
BROWSER_S = 8.0                                          # a stuck browser must not take the channel with it
FRAME_S = 1.0                                            # an embedded page that hangs must not hold up the page around it
FRAMES_S = 1.5                                           # for all of them together, when the page is read
SPAN = 10 ** 6                                           # ids of elements: number of the embedded page times this, plus the id in there
QUESTION = 4000                                          # letters of a question of the page. A longer one cannot be shown whole, so it cannot be approved
OPEN_S = 20.0                                            # sites may be slow; still well below what the host waits
PART = 256 * 1024                                        # of a downloaded file in one reply; the same size fits into a line from the host
LISTED = 300                                             # downloads reported; a job fetches fewer
JS = r"""
(() => {
  if (globalThis.hangardive) return;
  const nodes = new Map(), ids = new WeakMap(); let next = 1;
  // As a person reads it: without signs nobody sees, such as soft hyphens, which would hide a word from the rules (`visible` in rules.ts does the same). What is cut ends with "…".
  const clean = (s, n = 200) => { const t = (s || '').replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}]|[^\P{Cc}\s]/gu, '').normalize('NFKC').replace(/\s+/g, ' ').trim(); return (t.length > n ? t.slice(0, n - 1) + '…' : t).toWellFormed(); };      // half an emoji cannot be sent
  // Web components keep their content in a tree of their own. It is part of the page, so all searches and all ways up cross its border.
  const parent = e => e.parentElement || (e.getRootNode() instanceof ShadowRoot ? e.getRootNode().host : null);
  const every = (s, root = document) => { const out = []; for (const e of root.querySelectorAll('*')) { if (e.matches(s)) out.push(e); if (e.shadowRoot) out.push(...every(s, e.shadowRoot)); } return out; };
  const closest = (e, s) => { for (let q = e; q; q = parent(q)) if (q.matches(s)) return q; return null; };
  // What a click on it reaches on its way up. Content put into a component passes through the place it is shown in.
  const above = (e, s) => { for (let q = e; q; q = q.assignedSlot || parent(q)) if (q.matches(s)) return q; return null; };
  const holds = (a, b) => { for (let q = b; q; q = q.assignedSlot || parent(q)) if (q === a) return true; return false; };
  const topAt = (x, y) => { let t = document.elementFromPoint(x, y); while (t && t.shadowRoot) { const r = t.shadowRoot, i = r.elementsFromPoint(x, y).find(q => q.getRootNode() === r); if (!i) break; t = i; } return t; };
  // What an element says, with what is in web components inside it. `slots`: also what is put into a component from outside, which the text of the page has already.
  const inside = (root, slots) => [...root.children].filter(c => !c.matches('style,script,template') && c.checkVisibility()).map(c => words0(c, slots)).join(' ');
  const words0 = (e, slots) => [e.innerText || '', slots ? [e, ...e.querySelectorAll('slot')].filter(s => s instanceof HTMLSlotElement).flatMap(s => s.assignedNodes().length ? s.assignedNodes({flatten: true}) : []).map(n => n.innerText ?? n.textContent).join(' ') : '',
    ...[e, ...e.querySelectorAll('*')].filter(x => x.shadowRoot && x.checkVisibility()).map(x => inside(x.shadowRoot, slots))].filter(t => t && t.trim()).join(' ');
  const here = () => location.origin === 'null' ? location.protocol + location.pathname : location.origin + location.pathname;
  // Text fields with formatting, as in messages and notes. They have no value, only content.
  const edit = '[contenteditable=""],[contenteditable=true],[contenteditable=plaintext-only]', val = x => x.matches(edit) ? x.innerText : x.value;
  const sel = edit + ',a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=menuitem],[role=tab],[role=checkbox],[onclick]';
  // Passwords, codes and cards: by kind, by hidden characters, or by name. Once secret, always secret: "show password" changes the kind.
  const hidden = new WeakSet();
  const words = /(?<!\p{L})(pin|puk|tan|otp|totp|mfa|2fa|cvv2?|cvc2?|csc)(?!\p{L})|pass ?(word|wort|code|phrase)|kennwort|passwd|(?<!\p{L})pwd|one ?time|einmal|(security|secret|verification|confirmation|authenti\p{L}*|login|access|recovery|backup|sms|digit)[ -]?(code|key|number)|(sicherheits|bestätigungs|prüf|verifizierungs|zugangs|sms|freigabe|wiederherstellungs)[ -]?(code|nummer|ziffer|schlüssel|zahl)|stellige\p{L}* code|(card|karten?|kreditkarten?|cc) ?(number|nummer|num|no|nr)(?!\p{L})|(credit|debit) ?card|kreditkarte|(api|private|secret) ?key|seed phrase/iu;
  const secret = e => { if (hidden.has(e)) return true; if (!e.matches('input,textarea,select')) return false;
    let yes = e.type === 'password' || /one-time-code|(^|\s)cc-(?!name|type)|password/i.test(e.getAttribute('autocomplete') || '');
    if (!yes && (e.matches(typed) || e.type === 'hidden')) { const css = getComputedStyle(e).webkitTextSecurity;
      const names = [e.name, e.id, e.placeholder, e.title, ...texts(e)].map(s => clean(s, 5000).replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2').replace(/[_.\[\]-]+/g, ' ').trim());
      yes = !!css && css !== 'none' || names.some(s => words.test(s) || /^code$/i.test(s)); }
    if (yes) hidden.add(e); return yes; };
  // What an element shows, what its <label> says and what it tells screen readers. They can differ, and then all of them count. Left out is what another one says already
  // in its first 400 characters, because a question always shows those,
  // and beside a name also signs such as "×" or "3" and the name of a sign in an icon font, such as "arrow_back".
  const icon = x => !x.children.length && /^\s*[a-z\d_]+\s*$/.test(x.innerText || '') && /icon|symbol|glyph/i.test(getComputedStyle(x).fontFamily.split(',')[0]);
  const texts = (e, own) => { const said = e.getAttribute('aria-label') || (e.getAttribute('aria-labelledby') || '').split(/\s+/).map(i => i && e.getRootNode().getElementById?.(i)?.innerText || '').join(' ').trim(), field = e.matches('select,textarea');
    const shown = own ?? (e.matches('input') ? (/^(submit|button|reset)$/.test(e.type) ? e.value : e.type === 'image' ? e.alt : '') : field || e.matches(edit) ? '' : words0(e, true));
    const read = said && shown ? [e, ...e.querySelectorAll('*')].filter(icon).reduce((t, x) => t.replace(x.innerText, ' '), shown) : shown;
    return [read, [...e.labels || []].map(l => field ? l.innerText.replace(e.innerText, '') : l.innerText).join(' '), said].map(t => clean(t, 5000)).filter(Boolean); };
  const told = (e, own) => { const all = texts(e, own), names = all.filter(t => /\p{L}/u.test(t) && !/^[a-z]$/i.test(t)), key = t => ' ' + t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() + ' ';
    return names.length ? names.filter((t, i) => !names.some((o, j) => i !== j && (key(o) === key(t) ? j > i : key(clean(o, 400).replace(/\S*…$/, '')).includes(key(t))))) : all.slice(-1); };
  // A long visible text is cut before what follows in brackets, or that would be gone. Only a cut leaves a "…": one that the page wrote is "..." by now.
  const LABEL = 1000, label = (e, n = LABEL, own) => { const [first, ...more] = told(e, own), rest = more.length ? ` (${clean(more.join(', '), n >> 1)})` : ''; if (first) return clean(first, n - rest.length) + rest;
    return clean((e.matches(edit) ? e.title || e.getAttribute('aria-placeholder') || e.getAttribute('data-placeholder') || e.getAttribute('placeholder') || 'Text' : e.matches('select,textarea') ? clean(words0(e, true)) : '') || e.title || e.placeholder || (e.querySelector('img') || {}).alt || e.name, n); };
  const choice = o => clean(o.label, LABEL);
  const seen = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && e.checkVisibility({visibilityProperty: true, opacityProperty: true}); };
  // A field called "action" hides form.action. So these two are read past the page's own names.
  const formGet = name => { const g = Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, name).get; return f => g.call(f); };
  const formAction = formGet('action'), formFields = formGet('elements');
  const inputs = 'input:not([type=submit]):not([type=button]):not([type=reset]):not([type=image]),select,textarea,' + edit;
  const up = (e, n, ok) => { for (let q = e; q && q !== document.body && q !== document.documentElement && n-- > 0; q = parent(q)) if (ok(q)) return q; return null; };
  // The text around the element: its row or section, or a parent further up, once there is more than buttons in it.
  const around = e => { const says = q => clean(words0(q), 5000).length - every(sel, q.shadowRoot || q).reduce((n, x) => n + clean(x.innerText).length + 1, 0) > 3;
    const box = closest(e, 'li,tr,section,article,form'), p = up(box || parent(e), 6, says) || box; return p ? clean(words0(p), 400) : ''; };
  const named = x => { const made = /^([:«_]r[\da-z]*[:»_]|.*[\da-f]{12,}.*)$/i.test(x.id), n = clean(x.name || (made ? '' : x.id), 80) || label(x) || x.type; return /^(email|tel)$/.test(x.type) && !n.toLowerCase().includes(x.type) ? n + ' (' + x.type + ')' : n; };
  // The fields that belong to it: those of its form, or without a form those next to it.
  const fields = (e, f) => { if (f) return [...[...formFields(f)].filter(x => x === e ? !!x.name : x.matches(inputs)), ...f.querySelectorAll(edit)];
    const all = q => [...every(inputs, q), ...(q.shadowRoot ? every(inputs, q.shadowRoot) : [])], p = e.matches('a[href]') ? null : up(parent(e), 4, q => all(q).length); return p ? all(p).slice(0, 40) : []; };
  // Where the element sits, and everything around it that was chosen or preset rather than typed. For approvals that cover the same action again.
  const typed = 'input:not([type]),input[type=text],input[type=search],input[type=email],input[type=tel],input[type=url],input[type=number],input[type=date],input[type=time],input[type=month],input[type=week],input[type=datetime-local],input[type=file],textarea';
  const place = e => { const out = []; for (let q = e; q && q !== document.documentElement; q = parent(q)) {
      let n = 1; for (let s = q.previousElementSibling; s; s = s.previousElementSibling) if (s.tagName === q.tagName) n++;
      out.unshift(q.tagName + n + (q.id ? '#' + q.id : '')); } return out.join('>'); };
  const same = (e, f) => JSON.stringify([place(e), e.name || '', e.matches(typed) && !e.readOnly || secret(e) ? '' : String(e.value || ''), ...fields(e, f).filter(x => !x.matches(edit) && (!x.matches(typed) || x.readOnly || x.matches(":disabled")) && (!secret(x) || x.type === 'hidden') && !/csrf|xsrf|authenticity_token|nonce/i.test(x.name))
    .map(x => [x.name || x.id, x.type === 'checkbox' || x.type === 'radio' ? [x.value, x.checked] : x.multiple ? [...x.selectedOptions].map(o => o.value) : x.value])]);
  // For the question before text goes to a new website: what a form sends, exactly as it goes out. Nothing, if nobody entered anything and it stays on this website: then the site only gets back what it wrote itself.
  // To another website everything counts, also hidden fields and the button `b`. Not what a saved login filled in, nor a password; a form of a login has its own approval.
  // Signs nobody sees are named, so that nothing is approved unseen.
  const plain = s => String(s).replace(/\r\n?/g, '\n').replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}]|[^\P{Cc}\n\t]/gu, c => `‹U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}›`).toWellFormed();
  const wrote = new WeakSet(), elsewhere = a => { try { return new URL(a).origin !== location.origin; } catch { return true; } };
  const entered = (f, b, to) => { let left = 100000, more = false; const all = fields(b || f, f).filter(x => x !== b && !secret(x) && !filled.has(x) && !x.matches(':disabled')), login = [...formFields(f)].some(x => filled.has(x)), away = elsewhere(to) && !login;
    const own = new Set(all.filter(x => (wrote.has(x) || (x.matches(typed) || x.matches(edit)) && seen(x)) && val(x))); if (!own.size && !away) return [[], false];
    const out = all.filter(x => own.has(x) || x.name && (!/^(checkbox|radio)$/.test(x.type) || x.checked) && (away || x.type !== 'hidden'))
      .map(x => [named(x), x.matches('select') ? [...x.selectedOptions].map(o => o.label === o.value || !o.value ? o.value : `${o.label} (${o.value})`).join(', ') : val(x)]);
    if (b && b.name && b.value && !login) out.push([named(b), b.value]);
    return [out.filter(x => x[1]).map(([k, v]) => { const t = plain(v); if (t.length > left) more = true; const cut = t.slice(0, left).toWellFormed(); left -= cut.length; return [k, cut]; }), more]; };
  // The button that sends a form if this element is clicked: itself, or one around it, or the one it is the label of.
  const sender = e => { const q = above(e, 'button,input,label'), b = q && q.matches('label') ? q.control : q; return b && b.form && (b.type === 'submit' || b.type === 'image') ? b : null; };
  // What else a click on it sets off, as clicks go up through the page: the buttons and links around it, and the button or box it is the label of, with what is around that.
  // Not a label around something that takes the click for itself, such as a link.
  const press = 'button,[role=button],[role=menuitem],[role=checkbox]', lead = 'a[href],area[href],[role=link],[onclick]:not(html,body,form)';
  const reached = e => { const out = [], go = from => { let free = true;
      for (let q = from; q; q = q.assignedSlot || parent(q)) {
        if (q !== e && !out.includes(q) && (q === from || q.matches(press + ',' + lead))) out.push(q);
        const c = free && q.matches('label') && q.control; if (c && c !== e && !c.matches(':disabled') && !out.includes(c) && /^(submit|image|button|reset|file|checkbox|radio)$/.test(c.type)) go(c);
        if (q.matches('a[href],button,input,select,textarea,label')) free = false; } }; go(e); return out; };
  // The button that sends a form by a click on this element: itself, or the first one the click reaches.
  const submits = x => !!x.form && (x.type === 'submit' || x.type === 'image'), sentBy = e => submits(e) ? e : reached(e).find(x => submits(x) && method(x.form, x) !== 'dialog');
  // What is in it as it is shown, also what is put into a component from outside.
  const kids = e => [...(e.shadowRoot || (e instanceof HTMLSlotElement && e.assignedNodes().length ? { childNodes: e.assignedNodes() } : e)).childNodes], hasField = e => kids(e).some(c => c.nodeType === 1 && (c.matches(inputs) || hasField(c)));
  // Its words as they are seen. Where a button or link in it begins or ends, so does a word. Left out is what `skip` fits.
  const solo = (e, skip) => { const css = getComputedStyle(e); if (css.display === 'none') return '';
    const t = kids(e).map(c => c.nodeType === 3 ? css.visibility === 'visible' ? c.data : '' : c.nodeType !== 1 || c.matches('style,script,template') ? '' : c.matches('br') || skip && c.matches(skip) ? ' ' : solo(c, skip)).join('');
    return /^(inline|contents)/.test(css.display) && !e.matches(sel) ? t : ` ${t} `; };
  // Kind and words of each. A real button counts with all it says, also a hidden one that has a label. Anything else around it can be a row or a card with buttons of its own in it: those are left out,
  // and of a link or a place with a click of its own also headings, paragraphs and longer texts. With fields in it, such a place counts only by its name. If nothing is left, its title or its picture says what it is.
  const also = (e, all) => all.flatMap(q => { if (q.matches('button,input')) return [[q.type === 'file' ? 'file' : 'button', label(q, LABEL, !q.matches('button') ? undefined : solo(q).trim() || seen(q) || getComputedStyle(q).display === 'contents' ? solo(q) : q.textContent)]];
    const b = q.matches(press), field = !b && hasField(q);
    const own = field ? '' : solo(q, b ? sel : sel + ',label,p,h1,h2,h3,h4,h5,h6,ul,ol,dl,table,blockquote,figcaption'), pic = !field && every('img[alt]', q).find(i => closest(i, sel) === q && seen(i));
    const says = !told(q, own)[0] ? [clean(q.getAttribute('title') || pic && pic.alt)] : b ? [label(q, LABEL, own)] : told(q, own);
    return says.filter(t => b || t.length <= 80).map(t => [b ? 'button' : 'link', t]); }).filter(([kind, t]) => t && (kind === 'file' || t !== label(e)));
  const filledIn = (e, f) => fields(e, f).map(x => [named(x), secret(x) ? (!x.value ? '' : x.type === 'hidden' ? '<hidden>' : '<secret>') : clean(x.type === 'checkbox' || x.type === 'radio' ? String(x.checked) : val(x))]);
  const facts = e => {
    const f = e.form || closest(e, 'form'), d = closest(e, 'dialog,[role=dialog],[role=alertdialog]');
    return { label: label(e), role: e.getAttribute('role') || e.tagName.toLowerCase(), type: e.type || '', secret: secret(e), disabled: !!e.disabled,
      page: here(), query: location.search + location.hash, // The step is e.click(): it also follows a link around the element, unless the element sends a form.
      href: e.href || !((e.type === 'submit' || e.type === 'image') && f) && (above(e, 'a[href],area[href]') || {}).href || '',
      submits_to: f && (e.type === 'submit' || e.type === 'image') && method(f, e) !== 'dialog' ? (e.hasAttribute('formaction') ? e.formAction : formAction(f)) : '',
      form: filledIn(e, f),
      dialog: d ? clean(words0(d), 600) : '', near: around(e), same: same(e, f), choice: '', signin: '', entry: entry(), alone: false };
  };
  const hit = e => { e.scrollIntoView({block: 'nearest', behavior: 'instant'}); const r = e.getBoundingClientRect();
    const t = topAt(r.x + r.width / 2, r.y + r.height / 2); return !!t && (holds(e, t) || holds(t, e) && t.tagName === 'LABEL'); };
  const lists = e => e.matches('select') ? [...e.options].filter(o => !o.disabled && !(o.parentElement.matches('optgroup') && o.parentElement.disabled)) : [];
  // The part of the page in the middle of the window that can still move in this direction, or the page itself.
  const moves = (q, d) => d < 0 ? q.scrollTop > 1 : q.scrollTop + q.clientHeight < q.scrollHeight - 1;
  const scroller = d => { const page = document.scrollingElement || document.documentElement;
    for (let q = topAt(innerWidth / 2, innerHeight / 2); q && q !== page && q !== document.body; q = parent(q))
      if (/auto|scroll/.test(getComputedStyle(q).overflowY) && moves(q, d)) return q;
    return moves(page, d) ? page : null; };
  // The part of the page around an element that can move, such as a list at the side. Not the page itself.
  const region = (e, d) => { const page = document.scrollingElement || document.documentElement;
    for (let q = parent(e); q && q !== page && q !== document.body; q = parent(q)) if (q.scrollHeight > q.clientHeight + 1 && moves(q, d) && /auto|scroll/.test(getComputedStyle(q).overflowY)) return q;
    return null; };
  // Which part of a saved login belongs into this field.
  // Only where it is clear; new passwords, PINs and codes that release a payment are left to the person.
  const words2 = (e, n = 200) => [e.name, e.id, e.placeholder, e.title, ...texts(e)].map(s => clean(s, n).replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2').replace(/[_.\[\]-]+/g, ' ').trim()).join(' | ');
  const entry = () => /log-?in|sign-?(in|on)|auth|sso|anmeld|2fa|mfa/i.test(location.pathname + ' ' + clean(document.title));
  const own = e => e.form ? [...formFields(e.form)] : every('input,select,textarea').filter(x => !x.form);
  const part = e => { const auto = ' ' + (e.getAttribute('autocomplete') || '').toLowerCase() + ' ', says = words2(e);
    if (/(?<!\p{L})(pin|puk|tan|cvv2?|cvc2?)(?!\p{L})|transa[ck]tion|payment|zahlung|überweis|new pass|neues? (pass|kenn)/iu.test(words2(e, 5000))) return '';      // what speaks against it counts wherever it stands
    if (e.type === 'password') return auto.includes(' new-password ') || own(e).filter(x => x.type === 'password' && seen(x)).length > 1 ? '' : 'password';
    if (auto.includes(' one-time-code ') || /(?<!\p{L})(otp|totp|mfa|2fa)(?!\p{L})|one ?time|einmal|authenticator|(verification|security|login|authentication)[ -]?code|(bestätigungs|sicherheits|anmelde)[ -]?code/iu.test(says) || /(?<!\p{L})code(?!\p{L})/iu.test(says) && entry()) return 'code';
    if (e.type === 'search' || /searchbox|combobox/.test(e.getAttribute('role') || '')) return '';
    return / (username|email) /.test(auto) || e.type === 'email' || /user|e-?mail|log ?in|benutzer|kennung|konto|account|kunden|member|mitglied/iu.test(says) ? 'user' : ''; };
  // Names a form that does nothing but sign in: a user name, a password or a code, each at most once, and perhaps "stay signed in". Otherwise ''.
  const forms = new WeakMap(), world = Math.random().toString(36).slice(2); let count = 0;
  const only = (all, f) => { const parts = [];
    for (const x of all) { if (!x.matches(inputs) || x.type === 'hidden' || !seen(x)) continue;
      if (!f && (x.type === 'search' || /search|such/i.test(words2(x)) || /searchbox|combobox/.test(x.getAttribute('role') || ''))) continue;
      if (x.type === 'checkbox') { if (/remember (me|this|my|user|login)|remember_?me|(stay|keep me) (signed|logged)|angemeldet bleiben|eingeloggt bleiben|(benutzer\p{L}*|login|mich) merken/iu.test(words2(x))) continue; return false; }
      const p = (x.matches(typed) || x.type === 'password') && !x.matches('textarea') ? part(x) : ''; if (!p || parts.includes(p)) return false; parts.push(p); }
    const says = every('h1,h2').map(h => label(h, 200)).join(' ') + ' ' + (f ? [...formFields(f)].filter(x => x.type === 'submit').map(x => label(x, 200)).join(' ') : '');
    return parts.length > 0 && (parts.join() !== 'user' || entry() || /log ?in|sign ?in|anmeld|einlogg/i.test(says)); };
  const signin = f => { if (!f || !only(formFields(f), f)) return '';
    if (!forms.has(f)) forms.set(f, world + ':' + ++count); return forms.get(f); };
  // Is it the only form for signing in that can be seen? Then an earlier one is gone.
  const alone = f => !every('form').some(o => o !== f && [...formFields(o)].some(seen) && only(formFields(o), o));
  // Where and with what a form goes out through this button.
  const sends = (f, b) => JSON.stringify([target(f, b), method(f, b), [...formFields(f)].map(x => [x.name, x.disabled, x.type === 'checkbox' || x.type === 'radio' ? x.checked : x.multiple && x.selectedOptions ? [...x.selectedOptions].map(o => o.value) : x.value])]);
  // The method the browser will really use, whatever the page wrote.
  const method = (f, b) => b && b.hasAttribute('formmethod') ? b.formMethod : formGet('method')(f), filled = new WeakSet();
  const target = (f, b) => b && b.hasAttribute('formaction') ? b.formAction : formAction(f);
  const cards = e => /(^|\s)cc-/.test(e.autocomplete || '') || /card|karte|cvv|cvc|iban/i.test([e.name, e.id, e.placeholder, e.title, ...texts(e)].map(s => clean(s, 5000)).join(' '));
  // The files this app has put into fields. Only those stay when one more goes into a field that takes several.
  const ours = new WeakSet(), stays = (e, name) => e.multiple ? [...e.files].filter(x => ours.has(x) && x.name !== name) : [];
  // Everything that says where and how a form goes out, through whichever of its buttons.
  const submitters = f => every('button,input').filter(b => b.form === f && (b.type === 'submit' || b.type === 'image'));
  const route = f => f ? [formAction(f), formGet('method')(f), formGet('target')(f), formGet('enctype')(f), document.querySelector('base[target]')?.getAttribute('target') ?? '',
    ...submitters(f).map(b => [...['formaction', 'formmethod', 'formtarget', 'formenctype'].map(n => b.getAttribute(n)), b.hasAttribute('formaction') ? b.formAction : ''])] : [];
  // How a form sends, now: where, by which method, into which window, and where buttons of their own would send it. One more plain button changes nothing.
  const way = f => f ? JSON.stringify([formAction(f), formGet('method')(f), formGet('target')(f), formGet('enctype')(f), document.querySelector('base[target]')?.getAttribute('target') ?? '',
    [...new Set(submitters(f).map(b => [b.getAttribute('formaction') === null ? null : b.formAction, ...['formmethod', 'formtarget', 'formenctype'].map(n => b.getAttribute(n))]).filter(a => a.some(x => x !== null)).map(a => JSON.stringify(a)))].sort()]) : '';
  // Other websites than this one that the form can send to.
  const others = f => f ? [...new Set([formAction(f), ...submitters(f).filter(b => b.hasAttribute('formaction')).map(b => b.formAction)].filter(u => !/^javascript:/i.test(u))
    .map(u => { let o = 'null'; try { o = new URL(u).origin; } catch {} return o === 'null' ? u.slice(0, 80) : o; }).filter(o => o !== self.origin))] : [];
  // The button that Enter presses in this field.
  const main = e => { const f = e.form; return f ? [...formFields(f)].find(x => x.type === 'submit' || x.type === 'image') || null : null; };
  // Why this step cannot be done with this element, or ''.
  const unfit = (e, act) => { if (act.do === 'attach') return !e.matches('input[type=file]') ? 'this is not a field for a file: attach works only with an element of the type "file"' : e.webkitdirectory ? 'this field takes a whole folder' : '';
    const b = act.do === 'enter' ? main(e) : e.type === 'submit' || e.type === 'image' ? e : sentBy(e), o = b && b.form || e.form;
    if (['click', 'confirm', 'enter'].includes(act.do) && (b || act.do === 'enter') && o && [...formFields(o)].some(x => filled.has(x)) && method(o, b) !== 'post') return 'this form would put the login into the address; the person has to sign in';
    const outer = act.do === 'click' || act.do === 'confirm' ? above(e, 'button') : null;
    if (outer && outer !== e && outer.form && outer.type !== 'button') return 'it lies inside another button; click that one';
    if (act.do === 'click' || act.do === 'confirm') return '';
    if (act.do === 'enter') return e.matches(typed) && !e.matches('textarea') && e.type !== 'file' || e.type === 'password' ? '' : 'Enter works in text fields with one line only';
    if (act.do === 'login') return !(e.matches(typed) || e.type === 'password') || e.matches('textarea') || e.type === 'file' ? 'this is not a field for a login' : e.readOnly ? 'the field is read-only' : cards(e) ? 'saved logins do not go into card or bank fields' : !part(e) || !only(own(e), e.form) ? 'it is not clear that this is a sign-in and which part belongs here; the person has to fill it in'
        : e.form && (e.form.hasAttribute('method') && method(e.form) !== 'post' || [...formFields(e.form)].some(x => x.hasAttribute('formmethod') && x.formMethod !== 'post')) ? 'this form would put the login into the address; the person has to sign in' : '';
    if (secret(e)) return 'the agent does not fill in passwords, codes or cards';
    if (act.do === 'choose') { const n = lists(e).filter(o => choice(o) === act.text).length;
      return !e.matches('select') ? 'this is not a list' : e.multiple ? 'this list takes several choices' : n === 1 ? '' : n ? 'the list has this choice more than once' : 'the list has no such choice'; }
    if (e.matches(edit)) return '';
    if (!e.matches(typed) || e.type === 'file') return 'this is not a text field';
    if (e.readOnly) return 'the field is read-only';
    return e.maxLength >= 0 && act.text.length > e.maxLength ? `the field takes at most ${e.maxLength} characters` : ''; };
  const perform = (e, act) => { if (act.do === 'type' || act.do === 'choose') wrote.add(e);
    if (act.do === 'click' || act.do === 'confirm') { const tab = !!closest(e, 'a[target]:not([target=""]):not([target=_self]):not([target=_top]):not([target=_parent])'); e.click(); return tab ? { done: true, tab } : { done: true }; }
    if (act.do === 'enter') { const f = e.form, b = main(e), was = f && sends(f, b), key = t => e.dispatchEvent(new KeyboardEvent(t, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, composed: true, cancelable: true }));
      // The page may use the key itself. If not, the form goes out as usual, unless the page has just changed anything about it.
      let note = '';
      if (key('keydown') && key('keypress') && f) { if (e.form !== f || main(e) !== b || sends(f, b) !== was) note = 'the page changed the form when the key was pressed, so the form was not sent'; else if (b) b.click(); else HTMLFormElement.prototype.requestSubmit.call(f); }
      key('keyup'); return { done: true, note }; }
    if (act.do === 'type' && e.matches(edit)) {              // these only take text the way a keyboard gives it
      const plain = s => s.replace(/\s+/g, ''); e.focus(); const s = getSelection(), r = document.createRange(); r.selectNodeContents(e); s.removeAllRanges(); s.addRange(r);
      document.execCommand(act.text ? 'insertText' : 'delete', false, act.text);
      return { done: true, note: plain(e.innerText) === plain(act.text) ? '' : 'the field now holds something else than the text' }; }
    // No focus(): the page could react to it and change the field before the text is in.
    const before = e.value; if (act.do === 'login') { hidden.add(e); filled.add(e);       // from now on nobody is told what is in it
      // Without a method a form would write the login into the address, should the page not send it by itself.
      if (e.form && !e.form.hasAttribute('method')) e.form.setAttribute('method', 'post'); }
    if (act.do === 'choose') { const o = lists(e).find(o => choice(o) === act.text); if (!o) return { gone: 'the list changed' }; o.selected = true; }
    else { e.value = act.text; if (e.value !== act.text) { e.value = before; return { gone: 'the field does not take this text' }; } }
    e.dispatchEvent(new InputEvent('input', act.do !== 'choose' ? { bubbles: true, composed: true, inputType: 'insertText', data: act.text } : { bubbles: true, composed: true }));
    e.dispatchEvent(new Event('change', { bubbles: true }));
    return { done: true }; };
  // What the window shows right now, for a page with more text than fits. Hidden and covered parts are left out, and what is typed is never text.
  const sight = most => { let t = '', last = null; const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), r = document.createRange();
    while (t.length < most && w.nextNode()) { const n = w.currentNode, p = n.parentElement; if (!p || !n.data.trim() || p.closest('script,style,noscript,textarea,select')) continue;
      r.selectNodeContents(n); const b = r.getBoundingClientRect(); if (!b.width || b.bottom <= 0 || b.top >= innerHeight || b.right <= 0 || b.left >= innerWidth) continue;
      const x = Math.min(innerWidth - 1, Math.max(0, (Math.max(0, b.left) + Math.min(innerWidth, b.right)) / 2)), y = (Math.max(0, b.top) + Math.min(innerHeight, b.bottom)) / 2, e = topAt(x, y); if (!e || !(p.contains(e) || e.contains(p))) continue;
      const css = getComputedStyle(p); if (css.visibility !== 'visible') continue;
      const c = up(p, 30, q => /auto|scroll|hidden|clip/.test(getComputedStyle(q).overflowY)), k = c && c.getBoundingClientRect(); if (k && (y < k.top || y > k.bottom)) continue;
      // One long text, such as a log: only the lines in the window.
      let from = 0, to = n.length; const top = Math.max(0, k ? k.top : 0), low = Math.min(innerHeight, k ? k.bottom : innerHeight);
      if (b.top < top || b.bottom > low) { const spot = (x, y) => { const c = n.getRootNode() === document && document.caretRangeFromPoint(x, y); return c && c.startContainer === n ? c.startOffset : -1; }, a = Math.max(0, b.left) + 1;
        if (b.top < top) from = Math.max(0, spot(a, top + 2)); if (b.bottom > low) { const o = spot(Math.min(innerWidth, b.right) - 1, low - 2); if (o > from) to = o; } }
      t += (last && last !== p ? '\n' : ' ') + n.data.slice(from, to).replace(/\s+/g, ' ').trim(); last = p; }
    return t.trim().slice(0, most).toWellFormed(); };
  globalThis.hangardive = {
    view(most = 400, chars = 12000, attach = false) { const far = e => { const r = e.getBoundingClientRect(); return Math.max(0, r.top - innerHeight, -r.bottom); };
      // With files to attach, a file field counts also where the page hides it behind a button of its own.
      let found = every(sel).filter(e => seen(e) || attach && e.matches('input[type=file]'));
      // Too many: those near what is on the screen, still in the order of the page.
      if (found.length > most) { const near = new Set(found.map(e => [far(e), e]).sort((a, b) => a[0] - b[0]).slice(0, most).map(x => x[1])); found = found.filter(e => near.has(e)); }
      const out = found.map(e => { if (!ids.has(e)) { ids.set(e, next); nodes.set(next++, new WeakRef(e)); }
        const x = { id: ids.get(e), label: label(e, 200), role: e.getAttribute('role') || e.tagName.toLowerCase(), type: e.type || '', href: e.href || '' };
        if (e.disabled) x.disabled = true;
        if (region(e, 1)) x.more = true;
        if (secret(e)) x.secret = true;
        else if (e.type === 'checkbox' || e.type === 'radio') x.checked = e.checked;
        else if (e.matches('select')) { x.value = [...e.selectedOptions].map(o => clean(o.label)).join(', '); x.options = lists(e).slice(0, 100).map(choice); }
        else if (e.matches(typed) || e.matches(edit)) x.value = clean(val(e), 500);
        return x; });
      return { title: clean(document.title), page: here(), query: location.search + location.hash, loading: document.readyState !== "complete", text: document.body ? clean(words0(document.body), chars) : '', ...(() => { const n = document.body ? clean(words0(document.body), chars + 1).length : 0; return { cut: n > chars, ...(n > 6000 ? { sight: sight(4000) } : {}) }; })(),
        above: !!scroller(-1), below: !!scroller(1), elements: out }; },
    scroll(d, id = 0) { const e = id && nodes.get(id) && nodes.get(id).deref(), q = e && region(e, d) || scroller(d); if (!q) return false; q.scrollBy({ top: d * q.clientHeight * 0.8, behavior: 'instant' }); return true; },
    look(id, act = { do: 'click' }) { const e = nodes.get(id) && nodes.get(id).deref();
      if (!e || !e.isConnected) return { gone: 'the element is no longer there' };
      if (act.do !== 'attach' && (!seen(e) || !hit(e))) return { gone: 'the element is hidden or covered' };      // nothing is clicked for a file
      const no = unfit(e, act); if (no) return { gone: no }; const f = facts(e);
      // What decides about this step, if it was cut: the element, the entry of a list, or the button that Enter presses.
      const says = act.do === 'choose' ? lists(e).find(o => choice(o) === act.text) : act.do === 'enter' ? main(e) : e;
      if (says && (act.do === 'choose' ? choice(says) : label(says)).includes('…')) f.long = true;
      if (act.do === 'choose') f.choice = says.value.toWellFormed();      // what the page gets, not only what it shows
      if (act.do === 'login') { f.choice = part(e); f.submits_to = e.form ? target(e.form, main(e)) : ''; f.signin = signin(e.form); }
      const from = act.do === 'enter' ? main(e) : act.do === 'click' || act.do === 'confirm' ? e : null, all = from ? reached(from) : [], sent = from && from === e && sentBy(e);
      // An approval counts only for exactly these: where they are and lead, and what the one that sends the form sends with it.
      if (all.length) { f.also = also(from, all); f.same = JSON.stringify([...JSON.parse(f.same), JSON.stringify([all.map(q => [place(q), String((q.href && q.href.baseVal) ?? q.href ?? ''), q.getAttribute('target')]), (document.querySelector('base[target]') || {}).target || '', sent ? [same(sent, sent.form), method(sent.form, sent), target(sent.form, sent), sent.getAttribute('formtarget'), sent.form.getAttribute('target')] : ''])]); if (f.also.some(([kind, t]) => kind !== 'link' && t.includes('…'))) f.long = true; }
      // The form that goes out through a button elsewhere, as if that one had been clicked.
      if (sent && sent !== e) { if (!f.submits_to) f.submits_to = target(sent.form, sent); if (sent.form !== (e.form || closest(e, 'form'))) f.form.push(...filledIn(sent, sent.form)); }
      if (from === e && !submits(e) && !f.href) f.href = all.map(q => q.href).find(h => h && typeof h === 'string') || '';
      if (act.do === 'click' && main(e) === e) f.signin = signin(e.form);
      // Which files the field holds counts: a change between question and step is a change of the page.
      // `origin`: the website of this frame as the browser counts it, whatever its address is. "null" means none.
      if (act.do === 'attach') { f.submits_to = e.form && method(e.form, main(e)) !== 'dialog' ? target(e.form, main(e)) : ''; f.origin = self.origin; f.sends_to = others(e.form).join(' '); f.stays = JSON.stringify(stays(e, act.text).map(x => x.name));
        f.same = JSON.stringify([f.same, e.multiple, route(e.form), [...e.files].map(x => [x.name, x.size, x.lastModified])]); }
      if (act.do === 'enter') { const b = main(e); f.choice = b ? label(b) : ''; f.submits_to = e.form ? target(e.form, b) : ''; f.same = JSON.stringify([f.same, e.form ? JSON.parse(sends(e.form, b))[1] : '']); f.signin = signin(e.form); }
      if (f.signin) f.alone = alone(e.form);
      // Only for who wants to be asked before text goes to a new website: where it goes, and what.
      if (act.sites && (act.do === 'type' || act.do === 'choose')) { const o = e.form || closest(e, 'form'); f.goes = o && method(o, main(e)) !== 'dialog' ? target(o, main(e)) : ''; }
      if (act.sites && /^(click|confirm|enter)$/.test(act.do)) { const b = act.do === 'enter' ? main(e) : sent || sender(e), o = b ? b.form : act.do === 'enter' ? e.form : null;
        f.goes = o && method(o, b) !== 'dialog' ? target(o, b) : ''; if (f.goes) [f.texts, f.more] = entered(o, b, f.goes); }
      return f; },
    size() { return [innerWidth, innerHeight]; },
    at() { return [here(), location.search + location.hash]; },
    where(id) { const e = nodes.get(id) && nodes.get(id).deref(); if (!e || !e.isConnected || !seen(e)) return null;
      const r = e.getBoundingClientRect(); return [(r.x + r.width / 2) / innerWidth, (r.y + r.height / 2) / innerHeight]; },
    // For the page around an embedded page: where a point of it (as fractions) is in this window, and whether the embedded page is on top there.
    holder(e, x, y, move) { if (!e.isConnected || !seen(e) || e.clientWidth < 10 || e.clientHeight < 10) return null;
      const at = () => { const r = e.getBoundingClientRect(); return [r.x + e.clientLeft + x * e.clientWidth, r.y + e.clientTop + y * e.clientHeight]; }, out = (p, n) => p < 0 || p >= n;
      let [px, py] = at(); if (move && (out(px, innerWidth) || out(py, innerHeight))) { scrollBy({ left: out(px, innerWidth) ? px - innerWidth / 2 : 0, top: out(py, innerHeight) ? py - innerHeight / 2 : 0, behavior: 'instant' }); [px, py] = at(); }
      return { at: [px / innerWidth, py / innerHeight], open: topAt(px, py) === e }; },
    act(id, act, expected, until) { const f = this.look(id, act);
      if (Date.now() > until) return { gone: 'the permission expired' };   // last check, however long the way here took
      if (f.gone) return f; if (f.disabled) return { gone: 'the element is disabled' };
      if (JSON.stringify(f) !== expected) return { gone: 'the page changed' };
      const e = nodes.get(id).deref();
      // A file needs the browser first, see `choose_files`.
      return act.do === 'attach' ? { into: true } : perform(e, act); },
    // A field of its own, on no page: the browser fills it, and `hand` moves the file on.
    spare() { const s = document.createElement('input'); s.type = 'file'; return s; },
    /** The last look and the file go into the field in one run of this script, so no script of the page comes between them. */
    hand(spare, id, act, expected, until) { const f = this.look(id, act);
      if (Date.now() > until) return { gone: 'the permission expired' };
      if (f.gone) return f; if (f.disabled) return { gone: 'the element is disabled' };
      if (JSON.stringify(f) !== expected) return { gone: 'the page changed' };
      const e = nodes.get(id).deref(), was = way(e.form), page = location.href, all = new DataTransfer();
      for (const x of [...stays(e, act.text), ...spare.files]) all.items.add(x);
      e.files = all.files; const put = [...e.files]; for (const x of put) ours.add(x);
      // The page hears of it as if the person had chosen it. What its scripts do with that runs here and now.
      e.dispatchEvent(new Event('input', { bubbles: true, composed: true })); e.dispatchEvent(new Event('change', { bubbles: true }));
      // Then the field itself: still there, with exactly these files, and its form of now sends the same way.
      const moved = !e.isConnected ? 'gone' : !e.files || e.files.length !== put.length || put.some((x, i) => e.files[i] !== x) ? 'files' : way(e.form) !== was ? 'form' : location.href !== page ? 'address' : '';
      if (!moved) return {};
      e.value = '';
      return { moved }; } };
})()
"""


def whole(t):
    """Half an emoji, which a page can hold, cannot be sent."""
    return t.encode("utf-16", "surrogatepass").decode("utf-16", "replace")


def visible(t):
    """A question of the page in one line, without signs nobody sees. The same signs as in `clean`."""
    t = re.sub("[\u034f\u115f\u1160\u17b4\u17b5\u180b-\u180f\u2065\u3164\ufe00-\ufe0f\uffa0\ufff0-\ufff8\U000e0000-\U000e0fff]", "", whole(t))
    return " ".join("".join(c for c in t if c.isspace() or unicodedata.category(c) not in ("Cf", "Cc")).split())


def source(url):
    """The website a download came from, without path and query: more the app does not need."""
    u = urllib.parse.urlsplit(url[5:] if url.startswith("blob:") else url)
    return f"{u.scheme}://{u.netloc.rsplit('@', 1)[-1]}/" if u.scheme in ("http", "https") else ""


class Refused(Exception):
    """Certain: nothing was done."""


class NoWorld(Refused):
    """The page went away underneath us."""


class NotYet(Refused):
    """A page that has only just begun has nothing to read yet, not even an empty body."""


class Unsure(Exception):
    """The step was sent, but we cannot tell whether it happened."""


class Browser:
    """Chromium over a private pipe. No debugging port is ever opened."""
    def __init__(self, argv):
        to_r, self.w = os.pipe(); self.r, from_w = os.pipe()
        def fds():
            a, b = os.dup(to_r), os.dup(from_w)          # the pipes may already sit on 3 or 4
            os.dup2(a, 3); os.dup2(b, 4)
        self.proc = subprocess.Popen(argv + ["--remote-debugging-pipe"], preexec_fn=fds, close_fds=False,
                                     stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        os.close(to_r); os.close(from_w)
        self.n, self.buf, self.session, self.world = 0, b"", None, None
        self.tab, self.tabs = None, set()
        self.kids, self.numbers = {}, {}
        self.asked, self.accept = [], None               # what the page asked in dialogs, and the one that may get an OK

    def call(self, method, params=None, session=None, limit=None):
        self.n += 1
        msg = {"id": self.n, "method": method, "params": params or {}}
        if session: msg["sessionId"] = session
        data = json.dumps(msg).encode() + b"\0"
        until = time.monotonic() + (limit or BROWSER_S)
        def ready(r, w):
            if not any(select.select(r, w, [], max(0, until - time.monotonic()))): raise Refused(f"the browser did not answer ({method})")
        while data:
            ready([], [self.w]); data = data[os.write(self.w, data[:select.PIPE_BUF]):]
        while True:
            while b"\0" not in self.buf:
                ready([self.r], []); part = os.read(self.r, 1 << 16)
                if not part: raise Refused("the browser is gone")
                self.buf += part
            if time.monotonic() > until: raise Refused(f"the browser answered too late ({method})")
            raw, self.buf = self.buf.split(b"\0", 1)
            got = json.loads(raw)
            if got.get("method") == "Page.javascriptDialogOpening": self.dialog(got)
            if got.get("method") == "Target.attachedToTarget": self.kid(got)
            if got.get("method") == "Target.detachedFromTarget":
                self.kids.pop(got["params"].get("sessionId"), None)
                # Some commands to a tab that closes meanwhile are never answered.
                if session and got["params"].get("sessionId") == session: raise NoWorld("the tab is gone")
            if str(got.get("method", "")).startswith("Browser.download"): self.download(got["method"], got["params"])
            if got.get("id") == self.n:                  # a late answer to an earlier call is skipped
                if "error" in got:
                    why = got["error"]["message"]
                    # A tab that only started a download closes itself: like a page that went away, this is read again.
                    raise (NoWorld if re.search("context|no target with given id|session with given id", why, re.I) else Refused)("browser: " + why)
                return got["result"]

    downloads, folder, beyond = {}, None, 0              # what the browser has downloaded, by its own id, and where to

    def keep_downloads(self, folder):
        """Every file goes into this folder under a name the browser makes up, and the browser says what happens."""
        os.makedirs(folder, mode=0o700, exist_ok=True)
        self.call("Browser.setDownloadBehavior", {"behavior": "allowAndName", "downloadPath": folder, "eventsEnabled": True})
        self.folder, self.downloads, self.beyond = folder, {}, 0

    def download(self, what, p):
        if what == "Browser.downloadWillBegin" and len(self.downloads) >= 1000: self.beyond += 1
        elif what == "Browser.downloadWillBegin":
            name = whole(str(p.get("suggestedFilename", "")))
            self.downloads[p["guid"]] = {"id": p["guid"], "name": name if len(name) <= 300 else name[:250] + name[-50:], "url": source(str(p.get("url", ""))), "of": hash(str(p.get("url", ""))), "size": 0, "got": 0, "state": "running"}
        d = self.downloads.get(p.get("guid"))
        if what != "Browser.downloadProgress" or not d: return
        d.update(size=max(0, int(p.get("totalBytes", 0))), got=max(0, int(p.get("receivedBytes", 0))), state={"completed": "done", "canceled": "failed"}.get(p.get("state"), "running"))
        if d["state"] == "done":                         # the size that counts is that of the file
            try: d["size"] = d["got"] = os.path.getsize(os.path.join(self.folder, d["id"]))
            except OSError: d["state"] = "failed"

    def dialog(self, got):
        """The page waits until its dialog is answered. Plain messages get an OK, questions a Cancel, unless the person approved this very text."""
        p = got["params"]; asks = visible(p.get("message", "")); cut = {"cut": True} if len(asks) > QUESTION else {}
        yes = p["type"] in ("alert", "beforeunload")
        if p["type"] == "confirm" and self.accept and self.accept[0] == asks and got.get("sessionId") == self.session and time.monotonic() < self.accept[1]: yes, self.accept = True, None
        if p["type"] != "beforeunload": self.asked = (self.asked + [{"kind": p["type"], "text": asks[:QUESTION], "answer": "OK" if yes else "Cancel", **cut}])[-5:]
        self.tell("Page.handleJavaScriptDialog", {"accept": yes}, got.get("sessionId", self.session))

    def tell(self, method, params, session):
        """Without waiting for an answer: for use while an answer to something else is awaited."""
        data = json.dumps({"id": 10 ** 9 + self.n, "method": method, "params": params, "sessionId": session}).encode() + b"\0"
        while data: data = data[os.write(self.w, data):]

    kids, numbers = {}, {}                               # sessions of embedded pages of other websites; and the number and world of every embedded document
    INNER = {"autoAttach": True, "waitForDebuggerOnStart": False, "flatten": True, "filter": [{"type": "iframe"}]}

    def kid(self, got):
        """The browser runs embedded pages of other websites apart and reports each one. They can hold more of them."""
        p = got["params"]
        if p["targetInfo"]["type"] == "iframe" and (got.get("sessionId") == self.session or got.get("sessionId") in self.kids):
            self.kids[p["sessionId"]] = p["targetInfo"]["targetId"]; self.tell("Target.setAutoAttach", self.INNER, p["sessionId"])

    def inner(self):
        """All embedded pages: frame -> (frame, document, session, frame around it)."""
        rows = {}
        def walk(session, tree):
            for c in tree.get("childFrames", []):
                f = c["frame"]; rows[f["id"]] = (f["id"], f["loaderId"], session, tree["frame"]["id"]); walk(session, c)
        walk(self.session, self.call("Page.getFrameTree", session=self.session)["frameTree"])
        for s in list(self.kids):
            try: tree = self.call("Page.getFrameTree", None, s, FRAME_S)["frameTree"]
            except Refused: continue
            f = tree["frame"]; rows[f["id"]] = (f["id"], f["loaderId"], s, f.get("parentId")); walk(s, tree)
        return rows

    def inside(self, row):
        """Number and world of our code in this embedded document. A new document in the same place gets a new number, so old ids mean nothing in it."""
        if row[:2] not in self.numbers:
            ctx = self.call("Page.createIsolatedWorld", {"frameId": row[0], "worldName": "hangardive"}, row[2], FRAME_S)["executionContextId"]
            if self.inner().get(row[0]) != row: raise NoWorld("the embedded page changed")
            self.call("Runtime.evaluate", {"expression": JS, "contextId": ctx}, row[2], FRAME_S)
            Browser.count += 1; self.numbers[row[:2]] = (Browser.count, ctx)
        return self.numbers[row[:2]]
    count = 0

    def read(self, row, expression):
        try: out = self.call("Runtime.evaluate", {"expression": expression, "contextId": self.inside(row)[1], "returnByValue": True}, row[2], FRAME_S)
        except NoWorld: self.numbers.pop(row[:2], None); raise
        if "exceptionDetails" in out: raise Refused("the embedded page could not be read")
        return out["result"].get("value")

    def place(self, row, rows, x, y, move=False):
        """Where a point of an embedded page is in the window, through all pages around it, or None. With `move` it is brought into view and must not be covered."""
        self.on_top = True                               # also a page around it further out must show it
        while row:
            around = rows.get(row[3])
            if not around and (not self.world or row[3] != self.world[0][0]): return None
            session, ctx = (around[2], self.inside(around)[1]) if around else (self.session, self.world[1])
            self.call("DOM.enable", None, session, FRAME_S)
            node = self.call("DOM.getFrameOwner", {"frameId": row[0]}, session, FRAME_S)["backendNodeId"]
            thing = self.call("DOM.resolveNode", {"backendNodeId": node, "executionContextId": ctx}, session, FRAME_S)["object"]["objectId"]
            got = self.call("Runtime.callFunctionOn", {"objectId": thing, "functionDeclaration": "function (x, y, move) { return hangardive.holder(this, x, y, move); }",
                            "arguments": [{"value": v} for v in (x, y, move)], "returnByValue": True}, session, FRAME_S)["result"].get("value")
            if not got or move and not got["open"]: return None
            (x, y), row = got["at"], around; self.on_top = self.on_top and got["open"]
        return [x, y]

    def embedded(self, attach=False):
        """What the embedded pages show that can be seen. One that cannot be read is left out."""
        out, until = [], time.monotonic() + FRAMES_S
        try: rows = self.inner()
        except Refused: return out
        self.numbers = {k: v for k, v in self.numbers.items() if any(r[:2] == k for r in rows.values())}
        for row in rows.values():
            if len(out) == 12 or time.monotonic() > until: break
            try:
                if self.place(row, rows, 0.5, 0.5) is None: continue
                shown = self.on_top; v = self.read(row, "hangardive.view(60, 1500, true)" if attach else "hangardive.view(60, 1500)")
            except Refused: continue
            if v["elements"] or v["text"]: out.append((not shown, self.numbers[row[:2]][0], v))
        return [(n, v, away) for away, n, v in sorted(out, key=lambda o: o[0])]      # those on the screen first

    def find(self, n, doc):
        """The embedded document with this number, if it is still there and the page around it is still the same."""
        self.enter(doc); rows = self.inner()
        for row in rows.values():
            if self.numbers.get(row[:2], (0,))[0] == n: return row, rows
        raise Refused("the element is no longer there")

    def look_inside(self, n, id, act, doc):
        row, rows = self.find(n, doc)
        facts = self.read(row, f"hangardive.look({id}, {json.dumps(act)})")
        if "gone" in facts or act["do"] == "attach": return facts, doc      # nothing is clicked there, so the field need not be seen
        at = self.read(row, f"hangardive.where({id})")
        if not at or self.place(row, rows, *at, move=True) is None: return {"gone": "the element is hidden or covered"}, doc
        return facts, doc

    def act_inside(self, n, expression, doc, expires):
        """Sent at most once, like `run` with `expires`."""
        row, _ = self.find(n, doc); ctx = self.numbers[row[:2]][1]
        if time.monotonic() > expires: raise Refused("the permission expired")
        try:
            out = self.call("Runtime.evaluate", {"expression": expression, "contextId": ctx, "returnByValue": True, "userGesture": True}, row[2])
            if "exceptionDetails" in out: raise Refused("the embedded page could not be read")
            return out["result"].get("value"), doc
        except Exception as e: raise Unsure(str(e) or type(e).__name__)

    def choose_files(self, id, act, files, session, context, expected, until, expires):
        """Puts a file into a file field: the browser chooses it for a spare field, and the page script compares and moves it. Sent at most once."""
        spare = self.call("Runtime.evaluate", {"expression": "hangardive.spare()", "contextId": context}, session)["result"].get("objectId")
        if not spare: raise Refused("the element is no longer there")
        self.call("DOM.setFileInputFiles", {"objectId": spare, "files": files}, session)      # on no page yet: nothing has happened if this fails
        if time.monotonic() > expires: raise Refused("the permission expired")
        try:
            out = self.call("Runtime.callFunctionOn", {"objectId": spare, "functionDeclaration": "function(id, act, expected, until) { return hangardive.hand(this, id, act, expected, until) }",
                "arguments": [{"value": v} for v in (id, act, expected, until)], "returnByValue": True, "userGesture": True}, session)
            if "exceptionDetails" in out: raise Unsure("the page could not take the file")
            return out["result"].get("value")
        except Refused as e:
            if str(e).startswith("browser: "): raise          # its own answer: nothing was put in
            raise Unsure(str(e))

    def attach(self):
        for _ in range(100):
            pages = [t for t in self.call("Target.getTargets")["targetInfos"] if t["type"] == "page"]
            if pages: break
            time.sleep(0.1)
        else: raise Refused("no page")
        # A link may open a new tab: that is the page from then on. When it closes, the last one that is left.
        ids = [t["targetId"] for t in pages]; new = [i for i in ids if i not in self.tabs]
        want = new[0] if new else self.tab if self.tab in ids else ids[0]
        self.tabs = set(ids)
        if want != self.tab:
            self.session = self.call("Target.attachToTarget", {"targetId": want, "flatten": True})["sessionId"]
            self.tab, self.world, self.kids, self.numbers = want, None, {}, {}
            self.call("Page.enable", session=self.session)
            self.call("Target.setAutoAttach", self.INNER, self.session)
            self.call("Target.activateTarget", {"targetId": want})

    def new_tab(self):
        start = time.monotonic()
        try:
            while True:
                new = [t.get("url") for t in self.call("Target.getTargets", limit=2)["targetInfos"] if t["type"] == "page" and t["targetId"] not in self.tabs]
                # Two seconds for a tab to appear, eight for it to have an address.
                if any(u not in ("", "about:blank") for u in new) or time.monotonic() - start > (8 if new else 2): return
                time.sleep(0.05)
        except Refused: pass                             # the step itself was done

    def picture(self):
        self.attach()
        return self.call("Page.captureScreenshot", {"format": "jpeg", "quality": 70}, self.session)["data"]

    def document(self):
        f = self.call("Page.getFrameTree", session=self.session)["frameTree"]["frame"]
        return f["id"], f["loaderId"]

    def enter(self, doc=None):
        """Makes sure our code is in the current document, and with `doc` only in that one."""
        self.attach()
        now = self.document()
        if doc and now[1] != doc: raise Refused("another page is open")
        if self.world and self.world[0] == now: return
        self.world = None
        ctx = self.call("Page.createIsolatedWorld", {"frameId": now[0], "worldName": "hangardive"}, self.session)["executionContextId"]
        # The page may have changed between the two calls. Then this world belongs to a document we cannot name.
        if self.document() != now: raise NoWorld("the page changed")
        self.call("Runtime.evaluate", {"expression": JS, "contextId": ctx}, self.session)
        self.world = (now, ctx)

    def run(self, expression, doc=None, expires=None):
        """Our code runs in its own world: the page cannot see or change it. With `doc`, only in that document.

        Reading is repeated for a while if the page goes away. With `expires` the expression is an action: it is sent
        at most once and not after that time, and any failure after sending is Unsure. The browser gives the same
        error whether the page went away before or during the click."""
        until = expires or time.monotonic() + READ_S
        while True:
            try:
                self.enter(doc)
                if expires and time.monotonic() > expires: raise Refused("the permission expired")
                # A world dies with its document, so this can never run in a later page.
                try:
                    out = self.call("Runtime.evaluate", {"expression": expression, "contextId": self.world[1], "returnByValue": True, "userGesture": bool(expires)}, self.session)     # an approved click counts as one of a person, or links into a new tab are blocked
                    if "exceptionDetails" in out: raise NotYet("the page could not be read")
                    return out["result"].get("value"), self.world[0][1]
                except Exception as e:
                    if expires: raise Unsure(str(e) or type(e).__name__)
                    raise
            except NotYet:
                if time.monotonic() > until: raise
                time.sleep(0.05)
            except NoWorld as e:
                self.world = None
                if time.monotonic() > until: raise Refused(f"the page keeps changing ({e})")
                time.sleep(0.05)


def event(e, w, h):
    """One mouse or key event from the person as the browser's own command."""
    mods = int(e.get("mods", 0))
    if e["t"] == "key":
        p = {"type": "keyUp" if not e["down"] else "keyDown" if e.get("text") else "rawKeyDown", "modifiers": mods, "key": str(e["key"]),
             "code": str(e["code"]), "windowsVirtualKeyCode": int(e["vk"]), "autoRepeat": bool(e.get("repeat"))}
        if e["down"] and e.get("text"): p["text"] = str(e["text"])
        return "Input.dispatchKeyEvent", p
    p = {"x": float(e["x"]) * w, "y": float(e["y"]) * h, "modifiers": mods}
    if e["t"] == "wheel": return "Input.dispatchMouseEvent", {**p, "type": "mouseWheel", "deltaX": float(e["dx"]), "deltaY": float(e["dy"])}
    kind = {"move": "mouseMoved", "down": "mousePressed", "up": "mouseReleased"}[e["t"]]
    button = {0: "left", 1: "middle", 2: "right"}.get(e.get("button"), "none")
    return "Input.dispatchMouseEvent", {**p, "type": kind, "button": button, "buttons": int(e.get("buttons", 0)), "clickCount": int(e.get("clicks", 0))}


def upload_folder(folder):
    """Beside the downloads, so inside the profile, too."""
    return folder and os.path.join(os.path.dirname(folder), "hd-uploads")


def download_folder(args):
    """Inside the profile of the browser, never a folder of whoever runs this: the tests run the guest on the Mac itself."""
    return next((os.path.join(a.split("=", 1)[1], "hd-downloads") for a in args if a.startswith("--user-data-dir=")), None)


class Executor:
    def __init__(self, browser, folder=None):
        self.b, self.ready, self.used, self.folder = browser, None, set(), folder
        self.followed = {}                               # (page, link) clicked, with the number of downloads there were before
        self.uploads, self.given = upload_folder(folder), {}     # where attached files arrive, and which is where

    def downloads(self):
        all = [{k: v for k, v in d.items() if k != "of"} for d in self.b.downloads.values()]      # `of` is for on_its_way only
        return {"downloads": all[:LISTED], "more": max(0, len(all) - LISTED) + self.b.beyond}

    def on_its_way(self, doc, href):
        """Whether the download that a click on this link of this page started is still running: a second click would fetch the file twice."""
        since = self.followed.get((doc, href))
        return since is not None and any(d["of"] == hash(href) and d["state"] == "running" for d in list(self.b.downloads.values())[since:])

    def give(self, m):
        """A part of a file the person attached. The host sends one only after their yes to the website that gets it."""
        if not self.uploads: raise Refused("this browser takes no files")
        data = base64.b64decode(str(m["data"]), validate=True)
        try:
            if "token" not in m:
                name = str(m["name"])
                if name in ("", ".", "..") or "/" in name or "\0" in name: raise Refused("this is not the name of a file")
                token = secrets.token_hex(16); folder = os.path.join(self.uploads, token)
                os.makedirs(folder, mode=0o700); path = os.path.join(folder, name)
                open(path, "xb").close()
                self.given[token] = path
            else: token = str(m["token"]); path = self.given[token]
            if len(data) > PART or os.path.getsize(path) != int(m["at"]): raise Refused("the file did not arrive in order")
            with open(path, "ab") as f: f.write(data)
        except OSError: raise Refused("the file cannot be written")
        return {"token": token}

    def put(self, ready, act, path, expected, until, expires):
        """The second half of `attach`, after the field was looked at and was as approved."""
        n, id = divmod(ready[1], SPAN)
        if n:
            row, _ = self.b.find(n, ready[2]); session, context = row[2], self.b.numbers[row[:2]][1]
        else: session, context = self.b.session, self.b.world[1]
        out = self.b.choose_files(id, act, [path], session, context, expected, until, expires)
        if not isinstance(out, dict): raise Unsure("no answer from the step")
        if "gone" in out: raise Refused(out["gone"])
        return out

    def handle(self, m):
        do = m.get("do")
        if self.folder:                                  # once, before the first look at a page
            self.b.keep_downloads(self.folder); self.folder = None
        if do == "files":
            self.b.call("Browser.getVersion")            # reads what the browser has said meanwhile
            return self.downloads()
        if do == "fetch":
            d = self.b.downloads.get(str(m["id"]))
            if not d or d["state"] != "done": raise Refused("there is no such finished download")
            try:
                with open(os.path.join(self.b.folder, d["id"]), "rb") as f:
                    f.seek(int(m["at"])); return {"data": base64.b64encode(f.read(PART)).decode()}
            except OSError: raise Refused("the file cannot be read")
        if do == "give": return self.give(m)
        if do == "view":
            attach = m.get("attach") is True
            v, doc = self.b.run("hangardive.view(400, 12000, true)" if attach else "hangardive.view()"); v["frames"] = []
            for n, f, away in self.b.embedded(attach):
                v["frames"].append({"page": f["page"], "text": f["text"]})
                v["elements"] += [{**e, "id": n * SPAN + e["id"], "frame": f["page"], **({"away": True} if away else {})} for e in f["elements"]]
            return {**v, "doc": doc, "asked": self.b.asked, **(self.downloads() if self.b.downloads else {})}
        if do == "screen":                               # looks only; an open permission stays as it is
            point = None
            if "id" in m:
                n, id = divmod(int(m["id"]), SPAN)
                try:
                    if n:
                        row, rows = self.b.find(n, str(m["doc"])); point = self.b.read(row, f"hangardive.where({id})"); point = point and self.b.place(row, rows, *point)
                    else: point, _ = self.b.run(f"hangardive.where({id})", str(m["doc"]))
                except Refused: pass
            return {"jpeg": self.b.picture(), "point": point}
        if do == "cookies":                              # to be kept for the next job of the same workspace
            keys = ("name", "value", "domain", "path", "secure", "httpOnly", "sameSite", "expires", "priority", "sourceScheme", "sourcePort", "partitionKey")
            # Without an end they belong to this browser. The browser says -1 then, but does not take that back.
            return {"cookies": [{k: c[k] for k in keys if k in c and (k != "expires" or c[k] > 0)} for c in self.b.call("Storage.getCookies")["cookies"]]}
        if do == "bring":
            cookies, refused = m["cookies"], 0
            try: self.b.call("Storage.setCookies", {"cookies": cookies})
            except Refused:                              # one that is refused takes no other with it
                for c in cookies:
                    try: self.b.call("Storage.setCookies", {"cookies": [c]})
                    except Refused: refused += 1
            return {"refused": refused}
        if do == "input":                                # the person has taken over; the host sends this in no other case
            self.ready = None                            # whatever was looked at before is out of date
            events = m["events"]
            (w, h), _ = self.b.run("hangardive.size()")
            for method, params in [event(e, w, h) for e in events]: self.b.call(method, params, self.b.session)
            return {}
        if do == "scroll":                               # only moves the view
            self.ready = None
            n, id = divmod(int(m.get("id", 0)), SPAN); move = f"hangardive.scroll({1 if m['down'] is True else -1}, {id})"
            if n: out = self.b.read(self.b.find(n, str(m["doc"]))[0], move)
            else: out, _ = self.b.run(move, str(m["doc"]), time.monotonic() + READ_S)
            if out is not True: raise Refused("there is nothing more in this direction")
            return {}
        if do == "open":                                 # one signed request; the host has checked and asked about the address
            self.ready = None
            url = str(m["url"]); self.b.asked = []
            if not url.startswith(("https://", "http://")): raise Refused("not a web address")
            at, _ = self.b.run("hangardive.at()", str(m["doc"]))       # only from the page the agent was looking at
            if at != m["from"]: raise Refused("the page has another address now")
            try: got = self.b.call("Page.navigate", {"url": url}, self.b.session, OPEN_S)
            except Refused as e: raise Unsure(str(e))
            if got.get("errorText") and not got.get("isDownload"): raise Refused("the page did not open: " + str(got["errorText"])[:200])
            return {}
        if do == "prepare":
            self.ready = None
            act = m.get("act", {"do": "click"})
            if act["do"] not in ("click", "type", "choose", "enter", "login", "confirm", "attach") or not isinstance(act.get("text", ""), str): raise Refused("unknown step")
            if act["do"] == "confirm" and any(q.get("cut") and q["text"][:200] == visible(act["text"])[:200] for q in self.b.asked): raise Refused("the question of the page is too long to be answered with OK")
            # json.dumps writes ASCII only, so it is safe inside the expression
            n, id = divmod(int(m["id"]), SPAN)
            facts, doc = self.b.look_inside(n, id, act, str(m["doc"])) if n else self.b.run(f"hangardive.look({id}, {json.dumps(act)})", str(m["doc"]))
            if "gone" in facts: raise Refused(facts["gone"])
            if act["do"] == "click" and self.on_its_way(doc, facts.get("href")): raise Refused("this file is already being downloaded: wait for it")
            top = {"top": "".join(self.b.run("hangardive.at()", doc)[0])} if n else {}
            nonce = secrets.token_hex(16)
            self.ready = (nonce, int(m["id"]), doc, facts, time.monotonic(), act)
            return {"nonce": nonce, "facts": {**facts, **top}}
        if do == "commit":
            ready, self.ready = self.ready, None         # one try, whatever comes out of it
            action = str(m["action"])
            if action in self.used: raise Refused("this permission was already used")
            if not ready or not hmac.compare_digest(ready[0], str(m["nonce"])): raise Refused("unknown permission")
            if time.monotonic() - ready[4] > COMMIT_S: raise Refused("the permission expired")
            self.used.add(action)
            act = ready[5]
            if act["do"] == "login": act = {**act, "text": str(m["text"])}       # arrives with the permission, never before it
            path = None
            if act["do"] == "attach":
                path = self.given.get(str(m["text"]))           # the upload that arrived for this step
                if not path or os.path.basename(path) != act["text"]: raise Refused("the file has not arrived")
            self.b.asked, self.b.accept = [], (visible(act["text"]), time.monotonic() + 5) if act["do"] == "confirm" else None
            shown = json.dumps(ready[3], ensure_ascii=False, separators=(",", ":")); expected = json.dumps(shown)
            expires = min(ready[4] + COMMIT_S, time.monotonic() + float(m.get("within", 60000)) / 1000)      # an approved sign-in may end earlier
            until = int((time.time() + expires - time.monotonic()) * 1000)
            before = len(self.b.downloads)
            try:
                n, id = divmod(ready[1], SPAN); step = f"hangardive.act({id}, {json.dumps(act)}, {expected}, {until})"
                out, doc = self.b.act_inside(n, step, ready[2], expires) if n else self.b.run(step, ready[2], expires)
                unasked = act["do"] == "confirm" and self.b.accept is not None
            finally: self.b.accept = None                # an OK belongs to this step only
            if not isinstance(out, dict): raise Unsure("no answer from the step")
            if "gone" in out: raise Refused(out["gone"])
            moved = self.put(ready, act, path, shown, until, expires) if path else {}
            if act["do"] == "click" and ready[3].get("href"): self.followed[(ready[2], ready[3]["href"])] = before
            if out.get("tab"): self.b.new_tab()          # or the next look would still show the old page
            return {"done": action, "note": "the page did not ask this question" if unasked else str(out.get("note", "")), **moved}
        raise Refused("unknown request")


def mac(key, side, run, seq, body):
    return hmac.new(key, f"{side}|{run}|{seq}|{body}".encode(), hashlib.sha256).hexdigest()


def serve(lines, write, key, run, executor):
    """One line in, one line out. A line that is not signed, or not the next in order, ends the connection."""
    seq = 0
    for line in lines:
        if len(line) > 1 << 20: return
        try:
            m = json.loads(line)
            good = m["seq"] == seq + 1 and m["run"] == run and hmac.compare_digest(m["mac"], mac(key, "host", run, m["seq"], m["body"]))
        except (ValueError, KeyError, TypeError): return
        if not good: return
        seq += 1
        try: body = {"ok": True, **executor.handle(json.loads(m["body"]))}
        except Refused as e: body = {"ok": False, "why": str(e)}
        except Unsure as e: body = {"ok": False, "unsure": True, "why": str(e)}
        except (ValueError, KeyError, TypeError): body = {"ok": False, "why": "bad request"}
        text = whole(json.dumps(body, ensure_ascii=False))
        write(json.dumps({"run": run, "seq": seq, "body": text, "mac": mac(key, "guest", run, seq, text)}) + "\n")


if __name__ == "__main__":
    # First line: the key and run ID for this job. In the VM it comes over the private channel right after boot.
    if os.environ.get("HANGARDIVE_STDIO"):
        lines, out = sys.stdin, sys.stdout
    else:
        s = socket.socket(socket.AF_VSOCK, socket.SOCK_STREAM); s.connect((2, 5001))
        lines, out = s.makefile("r", encoding="utf-8"), s.makefile("w", encoding="utf-8")
    hello = json.loads(lines.readline())
    args = sys.argv[1:]
    if hello.get("blank"): args[-1] = args[-1].replace("fixture.html", "start.html")
    browser, stopping = None, False
    def stop(*_):
        # While the browser is being started this only takes a note. Afterwards the browser goes first, then we do.
        global stopping
        stopping = True
        if browser:
            signal.signal(signal.SIGTERM, signal.SIG_IGN)      # a second one in the middle of this could leave a lock behind that nobody opens
            browser.proc.kill()
            sys.exit(0)
    signal.signal(signal.SIGTERM, stop)
    def write(t): out.write(t); out.flush()
    try:
        browser = Browser(args)
        if not stopping: serve(iter(lines.readline, ""), write, bytes.fromhex(hello["key"]), hello["run"], Executor(browser, download_folder(args)))
    finally:
        if browser: browser.proc.kill(); browser.proc.wait()
