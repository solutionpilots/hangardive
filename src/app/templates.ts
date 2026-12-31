// The templates of the person in one encrypted file, its key is in the Keychain. Nothing in here is reachable for other programs.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MOST, readTemplate, type Template } from "../core/templates.ts";
import type { Crypt } from "./history.ts";

export function templateList(dir: string, crypt: Crypt) {
  const file = join(dir, "templates");
  let known: Template[] | null = null, turn: Promise<unknown> = Promise.resolve();
  /** A file that cannot be read is left as it is and tried again next time, so nothing is ever written over it. */
  async function all(): Promise<Template[]> {
    if (known) return known;
    if (!existsSync(file)) return (known = []);
    try {
      const list = JSON.parse(await crypt.open(readFileSync(file))) as unknown[];
      return (known = list.flatMap((x) => { try { return [readTemplate(x)]; } catch { return []; } }));
    } catch { throw new Error("The templates cannot be read right now. Their file stays as it is."); }
  }
  /** One change after the other. It counts only once it is on disk. */
  function change(make: (now: Template[]) => Template[]): Promise<void> {
    const done = turn.then(async () => {
      const next = make(await all());
      if (next.length > MOST) throw new Error(`There are ${MOST} templates already.`);
      if (!(await crypt.ready())) throw new Error("The Keychain is not available, so nothing was saved.");
      writeFileSync(`${file}.new`, await crypt.seal(JSON.stringify(next)), { mode: 0o600 });
      renameSync(`${file}.new`, file);
      known = next;
    });
    turn = done.catch(() => {});
    return done;
  }
  return {
    all,
    save: (t: Template) => change((now) => (now.some((o) => o.id === t.id) ? now.map((o) => (o.id === t.id ? t : o)) : [...now, t])),
    remove: (id: string) => change((now) => now.filter((o) => o.id !== id)),
  };
}
