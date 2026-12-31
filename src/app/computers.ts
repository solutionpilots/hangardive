// Connected computers: real ones, or machines that somebody else runs, controlled over VNC. The list, the questions before the first connection, and the way to one for a job.
// Other programs never see them. The password is encrypted with a key from the Keychain and goes to nobody but the helper that connects.
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import type { MessageBoxOptions } from "electron";
import type { Machine } from "../core/machine.ts";
import type { Address, Guard } from "../platform/remote-mac.ts";

export const NOTICE = "This is a real computer, not an isolated machine. HangarDive cannot reset it, undo changes or limit its network. The agent can reach everything the signed-in account can reach. You are responsible for securing the computer and the connection, and for backups.";
/** `kind`: how it is reached. "rdp" may follow, see issue 19. `password`: sealed together with the address it was tested with, and good for no other. */
export type Computer = { id: string; kind: "vnc"; name: string; host: string; port: number; password: string };
export type Entered = { id?: unknown; name?: unknown; host?: unknown; port?: unknown; password?: unknown };
export type Crypt = { ready: () => Promise<boolean>; seal: (text: string) => Promise<string>; open: (sealed: string) => Promise<string> };
const PRE = "computer:", MOST = 30;
export const isComputer = (id: unknown): id is string => typeof id === "string" && id.startsWith(PRE);
export const isHere = (host: string) => /^(localhost|::1)$/i.test(host) || /^127(\.(0|[1-9]\d{0,2})){3}$/.test(host) && host.split(".").every((n) => Number(n) < 256);
const at = ({ host, port }: { host: string; port: number }) => `${host.toLowerCase()} ${port}`;

export function readAddress(x: Entered): { host: string; port: number } {
  const host = String(x.host ?? "").trim().replace(/^\[(.+)\]$/, "$1"), port = Number(String(x.port ?? "").trim() || 5900);
  if (!host) throw new Error("Enter the name or address of the computer.");
  if (/^[^:]+:\d+$/.test(host)) throw new Error("Enter the port in its own field.");
  if (host.length > 253 || !/^[a-z\d]([a-z\d._%-]*[a-z\d])?$|^[a-f\d:]*:[a-f\d:.]*(%[a-z\d]+)?$/i.test(host)) throw new Error("This is no name or address of a computer. Enter it without vnc:// and without a user name.");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("The port is a number from 1 to 65535, usually 5900.");
  return { host, port };
}
const readName = (x: unknown, host: string) => { const n = String(x ?? "").replace(/\p{C}/gu, "").trim().slice(0, 50); return n || host; };
function read(c: any): Computer[] {
  try { return typeof c.id === "string" && c.id.startsWith(PRE) && c.kind === "vnc" && typeof c.password === "string" ? [{ id: c.id, kind: "vnc", name: readName(c.name, c.host), ...readAddress(c), password: c.password }] : []; } catch { return []; }
}

/** `connect`: the real way there. `ask`: a dialog where the person is. `used`: the computer the running job works on. */
export function computerDesk(file: string, o: { crypt: Crypt; connect: (to: () => Promise<Address>, guard: () => Guard) => Machine; guard: () => Guard; ask: (q: MessageBoxOptions) => Promise<{ response: number }>; used: () => string; changed: () => void }) {
  let list: Computer[] = [], problem = "", testing: Machine | null = null, busy = false;
  let tested: { id: string; at: string; password: string } | null = null;
  const agreed = new Set<string>();                        // confirmed since the app started, for a test that failed and is tried again
  if (existsSync(file)) {
    let all: any; try { all = JSON.parse(readFileSync(file, "utf8")).computers; } catch { /* told below */ }
    list = Array.isArray(all) ? all.flatMap(read) : [];
    if (!Array.isArray(all) || list.length < all.length) { problem = "Some connected computers could not be read. Add them again."; try { renameSync(file, `${file}.broken`); if (list.length) save(list); } catch { /* the next change writes it */ } }
  }
  function save(next: Computer[]) { writeFileSync(`${file}.new`, JSON.stringify({ computers: next }, null, 1), { mode: 0o600 }); renameSync(`${file}.new`, file); list = next; }
  const get = (id: unknown) => { const c = list.find((x) => x.id === id); if (!c) throw new Error("This computer was removed."); return c; };
  const secret = async (c: Computer) => { try { const [to, password] = JSON.parse(await o.crypt.open(c.password)); if (to === at(c) && typeof password === "string") return password; } catch { /* told below */ } throw new Error(`The saved password of “${c.name}” cannot be read any more. Enter it again in the settings.`); };
  const free = (name: string, id: string) => { if (list.some((c) => c.id !== id && c.name.toLowerCase() === name.toLowerCase())) throw new Error("There is already a computer with this name."); return name; };
  const idle = (id: string) => { if (id && o.used() === id) throw new Error("A job is using this computer."); };

  /** The notice, once for each computer and address, and outside this Mac the question whether the network can be trusted. */
  async function confirm(name: string, to: { host: string; port: number }) {
    const here = isHere(to.host);
    const { response } = await o.ask({ type: "warning", message: `Connect to “${name}”?`, detail: `${NOTICE}${here ? "\n\nThe address leads to this Mac itself, as with an SSH tunnel or a virtual machine. HangarDive cannot tell whether an encrypted tunnel stands behind it." : ""}`, buttons: ["I Understand", "Cancel"], defaultId: 1, cancelId: 1 });
    if (response !== 0) return false;
    return here || (await o.ask({ type: "warning", message: "This connection is not encrypted", detail: `VNC sends everything to ${to.host} in the open: each picture, and each key you or the agent press, also passwords. Anybody in between can read and change it.\n\nGo on only if you trust the whole network in between, such as your own at home or a VPN. Never use it over the internet or a public Wi-Fi. The guide shows how to use an SSH tunnel instead.`, buttons: ["I Trust This Network", "Cancel"], defaultId: 1, cancelId: 1 })).response === 0;
  }
  async function entered(x: Entered) {
    const id = isComputer(x.id) ? x.id : "", old = id ? get(id) : null, to = readAddress(x), name = free(readName(x.name, to.host), id), same = !!old && at(old) === at(to), typed = String(x.password ?? "");
    if (typed.length > 200 || /[\r\n\0]/.test(typed)) throw new Error("This is no VNC password.");
    return { id, old, to, name, same, typed };
  }
  return {
    get, problem: () => problem,
    /** For both windows. No password and no address leaves in the short form. */
    view: () => ({ computers: list.map(({ id, name, host, port }) => ({ id, name, host, port, local: isHere(host), used: o.used() === id })), problem }),
    places: () => list.map(({ id, name, host }) => ({ id, name, mode: "ask" as const, after: "keep" as const, used: o.used() === id ? "job" : "", real: true, local: isHere(host) })),
    /** Words that must not get into a report. */
    words: () => list.flatMap((c) => [c.name, c.host]),
    /** Connects once and brings back the picture, so that the person sees whether it is the right computer. */
    async test(x: Entered) {
      if (busy) throw new Error("Wait until the other connection is tested.");
      busy = true; tested = null;
      try {
        const { id, old, to, name, same, typed } = await entered(x); idle(id);
        if (!typed && !same) throw new Error(old ? "Enter the password again: the address is another one." : "Enter the VNC password of the computer.");
        const key = `${id} ${at(to)}`;
        if (!agreed.has(key) && !(same && await secret(old!).then(() => true, () => false))) { if (!await confirm(name, to)) throw new Error("Not connected."); agreed.add(key); }
        const password = typed || await secret(old!);
        const m = testing = o.connect(async () => ({ ...to, password, local: isHere(to.host) }), o.guard); m.link!.checked.catch(() => {});
        try { await m.link!.checked; const p = await m.frame(); tested = { id, at: at(to), password }; return { picture: p.jpeg.toString("base64"), width: p.width, height: p.height }; }
        finally { m.end(); await m.gone; testing = null; }
      } finally { busy = false; }
    },
    /** Another name is saved at once. Anything else only as it was just tested. */
    async save(x: Entered) {
      const { id, old, to, name, same, typed } = await entered(x); idle(id);
      if (old && same && !typed) { free(name, id); if (get(id) !== old) throw new Error("The list changed meanwhile. Try again."); save(list.map((c) => (c === old ? { ...c, name } : c))); }
      else {
        const t = tested, password = typed || (same ? await secret(old!) : "");
        if (!t || t.id !== id || t.at !== at(to) || t.password !== password) throw new Error("Test the connection first.");
        if (!old && list.length >= MOST) throw new Error(`There can be at most ${MOST} connected computers.`);
        if (!await o.crypt.ready()) throw new Error("The Keychain is not available, so nothing was saved.");
        const made: Computer = { id: id || PRE + randomUUID(), kind: "vnc", name, ...to, password: await o.crypt.seal(JSON.stringify([at(to), password])) };
        // The Keychain took a moment, and another card may have been saved meanwhile.
        if (tested !== t || old && get(id) !== old || !old && list.length >= MOST) throw new Error("The list changed meanwhile. Test the connection again.");
        free(name, id); idle(id);
        save(old ? list.map((c) => (c.id === id ? made : c)) : [...list, made]); tested = null; agreed.delete(` ${at(to)}`); problem = "";
      }
      o.changed();
    },
    async remove(id: unknown) {
      const c = get(id); idle(c.id);
      if ((await o.ask({ type: "question", message: `Remove “${c.name}”?`, detail: "HangarDive forgets its address and password. Nothing changes on the computer itself.", buttons: ["Remove", "Cancel"], defaultId: 1, cancelId: 1 })).response !== 0) return;
      idle(c.id); save(list.filter((o) => o.id !== c.id)); o.changed();
    },
    /** Which address the person means when they choose it now. */
    address: (id: string) => at(get(id)),
    /** The way to it for one job, exactly as it was when the job was prepared. It cannot change while a job uses it. */
    open: (c: Computer): Machine => { if (get(c.id) !== c) throw new Error(`“${c.name}” was changed just now. Send the job again.`); return o.connect(async () => ({ host: c.host, port: c.port, password: await secret(c), local: isHere(c.host) }), o.guard); },
    close: () => testing?.end(),
  };
}
export type ComputerDesk = ReturnType<typeof computerDesk>;
