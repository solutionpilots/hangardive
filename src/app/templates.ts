// The templates of the person in one encrypted file, its key is in the Keychain. Nothing in here is reachable for other programs.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DAMAGED, MOST, readTemplate, type Template } from "../core/templates.ts";
import type { Crypt } from "./history.ts";

export function templateList(dir: string, crypt: Crypt) {
  const file = join(dir, "templates");
  let known: { good: Template[]; other: unknown[] } | null = null, turn: Promise<unknown> = Promise.resolve();
  /** Reading and writing take their turn: a slow first read must not bring back what was there before a change. */
  function inLine<T>(f: () => Promise<T>): Promise<T> { const done = turn.then(f); turn = done.catch(() => {}); return done; }
  /** Templates that are damaged, as they stood in the file: that is what is written back until the person changes them. */
  const asWas = new WeakMap<Template, unknown>();
  /** A file that cannot be read is left as it is and tried again next time, so nothing is ever written over it.
   *  `other`: entries this version cannot use. They stay in the file as they are. */
  async function read() {
    if (known) return known;
    if (!existsSync(file)) return (known = { good: [], other: [] });
    try {
      const list = JSON.parse(await crypt.open(readFileSync(file))) as unknown[];
      const good: Template[] = [], other: unknown[] = [];
      list.forEach((x) => { try { const t = readTemplate(x); if (t.place === DAMAGED) asWas.set(t, x); good.push(t); } catch { other.push(x); } });
      return (known = { good, other });
    } catch { throw new Error("The templates cannot be read right now. Their file stays as it is."); }
  }
  /** One change after the other. It counts only once it is on disk. */
  function change(make: (now: Template[]) => Template[]): Promise<void> {
    return inLine(async () => {
      const { good, other } = await read(), next = make(good);
      if (next.length > MOST) throw new Error(`There are ${MOST} templates already.`);
      if (!(await crypt.ready())) throw new Error("The Keychain is not available, so nothing was saved.");
      writeFileSync(`${file}.new`, await crypt.seal(JSON.stringify([...next.map((t) => asWas.get(t) ?? t), ...other])), { mode: 0o600 });
      renameSync(`${file}.new`, file);
      known = { good: next, other };
    });
  }
  return {
    all: () => inLine(async () => (await read()).good),
    save: (t: Template) => change((now) => (now.some((o) => o.id === t.id) ? now.map((o) => (o.id === t.id ? t : o)) : [...now, t])),
    remove: (id: string) => change((now) => now.filter((o) => o.id !== id)),
  };
}
