# Texts and languages

Every text a person sees is in `src/text/en.js`, with its German in `src/text/de.js` under the same key. English is the source. Documentation, the changelog, what goes to the models, what other programs get over MCP, log files and the problem report are English.

## How a text gets to a person

The app works with the English sentence. It compares it, logs it, saves it and hands it to models and programs. Only where a person looks is it shown in the chosen language, so no rule can depend on a translation.

| Call | Where | What it gives |
|---|---|---|
| `tr(key, args)` | `src/core`, `src/platform`, main process | the English sentence, and remembers how to say it in another language |
| `txShow(english)` | where a sentence from above is shown | that sentence in the chosen language. Anything else stays as it is |
| `tx(key, args)` | windows, menus, dialogs, notifications | the text in the chosen language |
| `data-t="key"` | HTML | the same for the text of an element, `data-t-title` and its like for attributes |

- A sentence with nothing put into it is found by its English. Two keys with the same English therefore need the same German.
- A sentence with something put into it is remembered while the app runs. A job and a schedule keep how to say their sentences in the saved record (`withTexts`, `restore`). Records written before this stay English.
- What a person or a page wrote goes in as a plain string and is never looked up. A sentence of the app that is part of another one goes in with `part(english)`.
- Sentences that belong together go through `joined`, never `.join(" ")`: what is glued together by hand is not found any more.
- A question of the core that becomes a dialog is shown with `txShow` on every part, buttons too (`boxQuestion` for the microphone).
- In a question about a step on a machine, `facts.own` names the fields the app wrote itself, as what a shortcut does. Only those are translated: what was read off the screen stays.
- A number with places is `{ dec: x }`, money `{ usd: x }`, gigabytes `{ gb: mb }`, a time `{ when: ms }`, a day `{ date: ms }`, the name of a language `{ language: id }`.
- A text with a number has the forms `one` and `other`.

## Which language

The person chooses under Settings: **As on this Mac**, English or Deutsch. As on this Mac is German for any German of the Mac and English otherwise. A change reaches open windows at once: `txPage` writes the marked texts again, and `txChanged(f)` is for what a script wrote. What is typed stays. Menus are built again.

## Outside the windows

- The window where a system is set up is a program of its own. The app hands it its texts (`helperTexts`), and `said("…")` in Swift looks them up.
- What `hangardive-remote` and `hangardive-voice` say goes through the catalogue in `src/platform`.
- What macOS asks for in the app's name comes from `InfoPlist.strings`, which `scripts/make-app.sh` makes from the catalogue. It and the other dialogs of macOS follow the language of the Mac, not the choice in the app.

## A new text

Add it to both files and use its key. `test/texts.test.ts` fails if a key is missing in one language, if the placeholders differ, or if a text is written straight into a window. Tests of what asks or warns the person run it in German too: `leftEnglish` in `test/english.ts` finds every English sentence of the catalogue that is left.

## German

Use "du", short and plain, in sentence case. HangarDive, Touch ID, Workspace and the names of other programs stay. A question, reason or warning of an approval says exactly what the English one says.

| English | German |
|---|---|
| job | Auftrag |
| machine, virtual machine | Maschine, virtuelle Maschine |
| template, schedule | Vorlage, Zeitplan |
| activity, settings | Aktivität, Einstellungen |
| saved login | gespeicherter Zugang |
| approval | Freigabe |
| provider, model | Anbieter, Modell |
| step, restore point | Schritt, Wiederherstellungspunkt |
| take over, give back | übernehmen, zurückgeben |
| Keychain | Schlüsselbund |
| finish (a job) | abschließen |

macOS words a Touch ID request as "HangarDive" möchte …, so the German reasons for it are phrases that end in a verb.
