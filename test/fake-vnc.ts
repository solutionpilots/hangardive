// A small VNC server for the tests: a screen of plain colours, played by this file. It notes every key and every move it gets.
import { createCipheriv, randomBytes } from "node:crypto";
import { createServer, type AddressInfo, type Socket } from "node:net";
import { constants, createDeflate } from "node:zlib";

export type Heard = { key: number; down: boolean } | { x: number; y: number; mask: number };
export type FakeOptions = { version?: string; kinds?: number[]; password?: string; width?: number; height?: number; zrle?: boolean; refuse?: string; denied?: string; greeting?: Buffer; silent?: boolean; badRectangle?: boolean; encoding?: number };
const u16 = (...n: number[]) => { const b = Buffer.alloc(n.length * 2); n.forEach((x, i) => b.writeUInt16BE(x, i * 2)); return b; }, u32 = (n: number) => { const b = Buffer.alloc(4); b.writeInt32BE(n | 0); return b; }, text = (t: string) => Buffer.concat([u32(Buffer.byteLength(t)), Buffer.from(t)]);
/** DES with the bits of each byte turned round. Node only has the triple one, which with three times the same key is the same. */
export function answer(challenge: Buffer, password: string) {
  const key = Buffer.alloc(8); Buffer.from(password).copy(key, 0, 0, 8); for (let i = 0; i < 8; i++) key[i] = parseInt(key[i].toString(2).padStart(8, "0").split("").reverse().join(""), 2);
  const c = createCipheriv("des-ede3-ecb", Buffer.concat([key, key, key]), null); c.setAutoPadding(false); return Buffer.concat([c.update(challenge), c.final()]);
}

export async function fakeVnc(o: FakeOptions = {}) {
  let stuck = false, finish = () => {};                     // `stuck`: only the first half of the next picture goes out, the rest once it is off again
  let empty = false, half = false, waiting = () => {};      // `empty`: a request for the whole screen gets an answer without anything in it. `half`: the upper half twice
  let width = o.width ?? 320, height = o.height ?? 200, colour = 0x336699, wake = () => {};
  const heard: Heard[] = [], sockets = new Set<Socket>(), said: string[] = []; let connections = 0, updates = 0, full = 0;
  const pixels = (w: number, h: number) => { const b = Buffer.alloc(w * h * 4); for (let i = 0; i < w * h; i++) b.writeUInt32LE(colour, i * 4); return b; };
  const server = createServer((s) => void talk(s).catch(() => s.destroy()));
  async function talk(s: Socket) {
    connections++; sockets.add(s); s.on("close", () => sockets.delete(s)); s.on("error", () => {});
    let rest: Buffer = Buffer.alloc(0), more = () => {}, over = false; s.on("data", (d: Buffer) => { rest = Buffer.concat([rest, d]); more(); }); s.on("close", () => { over = true; more(); });
    const read = async (n: number) => { while (rest.length < n) { if (over) throw new Error("gone"); await new Promise<void>((r) => (more = r)); } const b = rest.subarray(0, n); rest = rest.subarray(n); return b; };
    if (o.silent) return; if (o.greeting) { s.write(o.greeting); return; }
    s.write(o.version ?? "RFB 003.008\n"); const v = Number((await read(12)).toString().slice(8, 11)); said.push(`version ${v}`);
    const kinds = o.kinds ?? [2];
    if (o.refuse) return void s.end(Buffer.concat([v === 3 ? u32(0) : Buffer.from([0]), text(o.refuse)]));
    if (v === 3) s.write(u32(kinds[0])); else { s.write(Buffer.from([kinds.length, ...kinds])); said.push(`security ${(await read(1))[0]}`); }
    const challenge = randomBytes(16); s.write(challenge); const got = await read(16); said.push("answered");
    if (!got.equals(answer(challenge, o.password ?? "secret12"))) return void s.end(Buffer.concat([u32(1), ...(v === 8 ? [text(o.denied ?? "Authentication failure")] : [])]));
    s.write(u32(0)); await read(1); s.write(Buffer.concat([u16(width, height), Buffer.alloc(16), text("a name nobody needs")]));
    let shown = [width, height], drawn = -1, asked: { all: boolean } | null = null; const z = createDeflate({ flush: constants.Z_SYNC_FLUSH });
    const pack = (b: Buffer) => new Promise<Buffer>((ok) => { const out: Buffer[] = []; const on = (d: Buffer) => out.push(d); z.on("data", on); z.write(b); z.flush(constants.Z_SYNC_FLUSH, () => { z.off("data", on); ok(Buffer.concat(out)); }); });
    const draw = async () => {
      if (!asked || !asked.all && drawn === colour && shown[0] === width && shown[1] === height) return; const { all } = asked; asked = null; updates++;
      if (shown[0] !== width || shown[1] !== height) { shown = [width, height]; drawn = -1; return void s.write(Buffer.concat([Buffer.from([0, 0]), u16(1), u16(0, 0, width, height), u32(-223)])); }
      if (empty) { asked = { all: true }; waiting = () => { void draw(); }; if (all) s.write(Buffer.from([0, 0, 0, 0])); return; }
      if (all && half) { const one = Buffer.concat([u16(0, 0, width, height / 2), u32(0), pixels(width, height / 2)]); return void s.write(Buffer.concat([Buffer.from([0, 0]), u16(2), one, one])); }
      drawn = colour; const w = o.badRectangle ? width + 1 : width;
      if (!o.zrle) {
        const all = Buffer.concat([Buffer.from([0, 0]), u16(1), u16(0, 0, w, height), u32(o.encoding ?? 0), pixels(w, height)]), n = stuck ? all.length >> 1 : all.length;
        s.write(all.subarray(0, n)); if (stuck) finish = () => { s.write(all.subarray(n)); }; return;
      }
      const c = Buffer.from([colour & 255, colour >> 8 & 255, colour >> 16 & 255]), tiles: Buffer[] = [];
      // Each kind of tile once: one colour, plain pixels, a palette, runs, runs with a palette.
      let n = 0; for (let y = 0; y < height; y += 64) for (let x = 0; x < width; x += 64) {
        const tw = Math.min(64, width - x), th = Math.min(64, height - y), size = tw * th, run = Buffer.concat([Buffer.alloc(Math.floor((size - 1) / 255), 255), Buffer.from([(size - 1) % 255])]);
        tiles.push([Buffer.concat([Buffer.from([1]), c]), Buffer.concat([Buffer.from([0]), ...Array<Buffer>(size).fill(c)]), Buffer.concat([Buffer.from([2]), Buffer.from([1, 2, 3]), c, Buffer.alloc(Math.ceil(tw / 8) * th, 255)]), Buffer.concat([Buffer.from([128]), c, run]), Buffer.concat([Buffer.from([130]), Buffer.from([1, 2, 3]), c, Buffer.from([129]), run])][n++ % 5]);
      }
      const packed = await pack(Buffer.concat(tiles)); s.write(Buffer.concat([Buffer.from([0, 0]), u16(1), u16(0, 0, width, height), u32(16), u32(packed.length), packed]));
    };
    const old = wake; wake = () => { old(); void draw(); };
    for (;;) {
      const kind = (await read(1))[0];
      if (kind === 0) await read(19);
      else if (kind === 2) { const n = (await read(3)).readUInt16BE(1); said.push(`encodings ${Array.from({ length: n }, (_, i) => i).length}`); await read(n * 4); }
      else if (kind === 3) { asked = { all: (await read(9))[0] === 0 }; if (asked.all) full++; await draw(); }
      else if (kind === 4) { const b = await read(7); heard.push({ down: b[0] === 1, key: b.readUInt32BE(3) }); }
      else if (kind === 5) { const b = await read(5); heard.push({ mask: b[0], x: b.readUInt16BE(1), y: b.readUInt16BE(3) }); }
      else throw new Error(`unknown message ${kind}`);
    }
  }
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return {
    port: (server.address() as AddressInfo).port, heard, said, connections: () => connections, updates: () => updates, full: () => full, quiet: (c: number) => { colour = c; }, open: () => sockets.size,
    paint: (c: number) => { colour = c; wake(); }, resize: (w: number, h: number) => { width = w; height = h; wake(); },
    empty: (on: boolean) => { empty = on; if (!on) waiting(); }, half: () => { half = true; }, stuck: (on: boolean) => { stuck = on; if (!on) { finish(); finish = () => {}; } }, deaf: (on: boolean) => { for (const s of sockets) if (on) s.pause(); else s.resume(); },
    write: (b: Buffer) => { for (const s of sockets) s.write(b); }, drop: () => { for (const s of sockets) s.destroy(); },
    close: () => { for (const s of sockets) s.destroy(); server.close(); },
  };
}
