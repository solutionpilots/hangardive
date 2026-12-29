// Checks mouse and key events from the window before they go to the VM.
import type { Input } from "../core/guest.ts";

const num = (v: unknown, lo: number, hi: number) => { if (typeof v !== "number" || !(v >= lo && v <= hi)) throw new Error("bad input"); return v; };
const str = (v: unknown, n: number) => { if (typeof v !== "string" || v.length > n) throw new Error("bad input"); return v; };

export function readInput(list: unknown): Input[] {
  if (!Array.isArray(list) || list.length > 500) throw new Error("bad input");
  return list.map((e): Input => {
    const mods = num(e?.mods, 0, 15);
    if (e.t === "key") return { t: "key", down: e.down === true, key: str(e.key, 32), code: str(e.code, 32), vk: num(e.vk, 0, 255), text: str(e.text, 8), repeat: e.repeat === true, mods };
    const x = num(e.x, 0, 1), y = num(e.y, 0, 1);
    if (e.t === "wheel") return { t: "wheel", x, y, dx: num(e.dx, -5000, 5000), dy: num(e.dy, -5000, 5000), mods };
    if (e.t !== "move" && e.t !== "down" && e.t !== "up") throw new Error("bad input");
    return { t: e.t, x, y, button: num(e.button, -1, 2), buttons: num(e.buttons, 0, 7), clicks: num(e.clicks, 0, 3), mods };
  });
}
