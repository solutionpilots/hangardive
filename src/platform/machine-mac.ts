// The desktop VM has a private, full-duplex connection on file descriptor 3.
import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Duplex } from "node:stream";
import { ANSWER, answered, type Machine, type MachineOptions, type Picture } from "../core/machine.ts";
import { answer, Gate } from "../core/reach.ts";
import { inUse } from "./owner.ts";
import type { Place } from "./place.ts";
import { tr, txShow } from "../text/index.ts";

// A helper runs from a folder of its own, so its process names that folder.
const running = new Set<string>();
/** Removes the folders that an app that was killed has left, once nothing runs from them. True: some are still there. */
export function sweepHelpers(): boolean {
  let left = false;
  for (const name of readdirSync(tmpdir())) {
    if (!/^hangardive-vm-[a-zA-Z0-9]{6}$/.test(name)) continue;
    const dir = join(tmpdir(), name);
    if (running.has(dir)) continue;
    try {
      if (Date.now() - statSync(dir).mtimeMs < 60000 || inUse(dir)) left = true;       // a young one may be just starting
      else rmSync(dir, { recursive: true, force: true });
    } catch { left ||= existsSync(dir); }
  }
  return left;
}

/** What the helper says itself, in the window where a system is set up: handed to it in the chosen language. */
export const helperTexts = () => Object.fromEntries([tr("main.quit"), tr("helper.keyboard"), tr("helper.macLayout"), tr("helper.asTheyAre"), tr("helper.shutDownAsk"), tr("helper.unsaved"), tr("helper.turnOff"), tr("helper.keepRunning")].map((s) => [s, txShow(s)]));
export function startMachine(place: Place, o: MachineOptions, limit = ANSWER): Machine {
  const args = ["--machine", "--disk", o.disk, "--cpus", String(o.cpus), "--memory-mb", String(o.memoryMb),
    "--width", String(o.width), "--height", String(o.height)];
  const net = o.net && o.net.mode !== "off" ? o.net : null, gate = net && new Gate(net, o.seen);
  if (net) args.push("--net");
  if (o.folders.length) args.push("--folders", JSON.stringify(o.folders));
  if (o.title) args.push("--title", o.title);
  if (o.show || o.interactive) args.push("--show");
  if (o.cdrom) args.push("--cdrom", o.cdrom);
  if (o.interactive) args.push("--interactive");
  if (o.keep) args.push("--keep");
  if (o.controls) args.push("--controls");
  // On macOS 27 simultaneous captures can hang if two helpers run from the
  // same path. Give each its own copy of the signed executable.
  sweepHelpers();
  const dir = mkdtempSync(join(tmpdir(), "hangardive-vm-"));
  const helper = join(dir, "hangardive-vm");
  try { copyFileSync(join(place.bin, "hangardive-vm"), helper); }
  catch (e) { rmSync(dir, { recursive: true, force: true }); throw e; }
  const started = Promise.withResolvers<void>();
  const gone = Promise.withResolvers<string>();
  const pending = new Map<number, PromiseWithResolvers<Picture | undefined>>(), said = new Map<number, (line: string) => void>();      // said: answers about the controls. They come from inside the machine, so they can never answer anything else
  let id = 0, width = o.width, height = o.height, why = "", stderr = "";
  let bytes: Buffer = Buffer.alloc(0);
  let line: Duplex | undefined, timeout: NodeJS.Timeout | undefined;

  const child = spawn(helper, args, { stdio: ["ignore", "ignore", "pipe", "pipe", net ? "pipe" : "ignore"], ...(o.interactive ? { env: { ...process.env, HD_TEXTS: JSON.stringify(helperTexts()) } } : {}) });
  running.add(dir);
  // Before anything else that can fail: whoever starts a machine holds its disk until the helper has ended, so the end must be heard.
  child.on("error", (e) => { why = e.message; });
  child.once("close", () => {
    clearTimeout(timeout); running.delete(dir);
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* the sweep tries again */ }
    why ||= stderr.trim().split("\n").at(-1) || tr("vm.stopped");
    started.resolve();
    for (const request of pending.values()) request.reject(new Error(why));
    pending.clear();
    gone.resolve(why);
  });

  function end() {
    if (!line || line.destroyed) return;
    line.destroy();
    if (o.interactive || o.keep) child.kill();        // without this it would take the lost line for a lost app and shut the guest down first
    const timer = setTimeout(() => child.kill("SIGKILL"), 3000);
    void gone.promise.then(() => clearTimeout(timer));
  }

  function receive(packet: Buffer) {
    if (packet[0] === 80) {
      const n = packet.readUInt32BE(1);
      pending.get(n)?.resolve({ seq: packet.readUInt32BE(5), jpeg: packet.subarray(9), width, height });
      pending.delete(n);
      return;
    }
    if (packet[0] === 67) { const line = packet.toString("utf8", 1), n = /^\d{1,10} /.exec(line)?.[0]; if (n) said.get(Number(n))?.(line.slice(n.length)); return; }
    if (packet[0] !== 74) throw new Error(tr("vm.unknown"));
    const msg = JSON.parse(packet.toString("utf8", 1));
    if (msg.event === "started") { clearTimeout(timeout); started.resolve(); }
    if (msg.event === "ended") why = msg.why;
    if (msg.event === "size") { width = msg.width; height = msg.height; }
    if (said.has(msg.id)) return said.get(msg.id)!("");    // nobody is there who could say it
    if (msg.id !== undefined) {
      const request = pending.get(msg.id);
      if (msg.ok) request?.resolve(undefined);
      else {
        const error = new Error(msg.why);
        request?.reject(msg.partial === true ? Object.assign(error, { partial: true }) : error);
      }
      pending.delete(msg.id);
    }
  }

  try {
    line = child.stdio[3] as Duplex;
    if (gate) answer(child.stdio[4] as Duplex, gate);       // the helper carries the frames and asks here what may leave
    line.on("data", (chunk: Buffer) => {
      try {
        bytes = bytes.length ? Buffer.concat([bytes, chunk]) : chunk;
        while (bytes.length >= 4) {
          const length = bytes.readUInt32BE(0);
          if (!length || length > 64 * 1024 * 1024) throw new Error(tr("vm.badSize"));
          if (bytes.length < 4 + length) return;
          receive(bytes.subarray(4, 4 + length));
          bytes = bytes.subarray(4 + length);
        }
      } catch (e) { why = (e as Error).message; end(); }
    });
    line.on("error", end);
    child.stderr!.on("data", (chunk: Buffer) => { stderr = (stderr + chunk).slice(-2000); });
    timeout = setTimeout(() => {
      why = tr("vm.noStart");
      end();
    }, 30000);
  } catch (e) { why = (e as Error).message; child.kill("SIGKILL"); }     // it ends, and `gone` says so

  function packed(request: object): Buffer {
    const body = Buffer.from(JSON.stringify(request));
    if (body.length + 1 > 1024 * 1024) throw new Error(tr("vm.tooLarge"));
    const packet = Buffer.allocUnsafe(body.length + 5);
    packet.writeUInt32BE(body.length + 1);
    packet[4] = 74;
    body.copy(packet, 5);
    return packet;
  }
  async function ask(command: string, data: object = {}) {
    await started.promise;
    if (why || !line || line.destroyed) throw new Error(why || tr("vm.stopped"));
    const n = ++id;
    const packet = packed({ id: n, do: command, ...data });
    const result = Promise.withResolvers<Picture | undefined>();
    pending.set(n, result);
    line!.write(packet);
    return command === "frame" ? answered(result.promise, tr("vm.noPicture"), limit + ((data as { waitMs?: number }).waitMs ?? 0)).finally(() => pending.delete(n)) : result.promise;
  }

  return {
    // ScreenCaptureKit sometimes fails to begin (-3811), and works right after.
    frame: async (o = {}) => (await ask("frame", o).catch((e) => { if (!/-3811\b/.test(e.message)) throw e; return ask("frame", o); }))!,
    input: async (events, size = { width, height }) => {
      await ask("input", { events, width: size.width, height: size.height });
    },
    release: async () => { await ask("release"); },
    show: async (on) => { await ask("show", { on }); },
    ...(o.controls ? { controls: async (what: string, ms: number) => {
      await started.promise; if (why || !line || line.destroyed) return null;
      const n = ++id, got = Promise.withResolvers<string>(), t = setTimeout(() => got.resolve(""), ms); said.set(n, got.resolve);
      try { line.write(packed({ id: n, do: "controls", ask: what })); return await got.promise || null; } finally { clearTimeout(t); said.delete(n); }
    } } : {}),
    shutdown: async () => {
      if (why === "shutdown") return;
      let timer: NodeJS.Timeout;
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(tr("vm.noShutdown"))), 60000);
      });
      try {
        await Promise.race([ask("shutdown"), deadline]);
        const reason = await Promise.race([gone.promise, deadline]);
        if (reason !== "shutdown") throw new Error(reason);
      } catch (e) { if (why !== "shutdown") throw e; }
      finally { clearTimeout(timer!); }
    },
    end, gone: gone.promise,
  };
}
