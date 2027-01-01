// A real machine behind the network of the helper, with root in it trying to get out. HD_DESKTOP=<raw image with a desktop, .efi next to it> node --test test/machine-net.test.ts
// It clones the image, starts one machine after the other and deletes the clones. Outside it asks only example.com and a Debian mirror.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import type { HostInput } from "../src/core/machine.ts";
import { readTarget, type Mode } from "../src/core/reach.ts";
import { startMachine } from "../src/platform/machine-mac.ts";

const image = process.env.HD_DESKTOP, root = resolve("."), skip = image ? false : "needs HD_DESKTOP";
const lan = Object.values(networkInterfaces()).flatMap((x) => x ?? []).find((a) => a.family === "IPv4" && !a.internal)?.address ?? "";
const router = () => /gateway: ([\d.]+)/.exec(execFileSync("/sbin/route", ["-n", "get", "default"], { encoding: "utf8" }))?.[1] ?? "";
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const key = (key: string, down: boolean): HostInput => ({ t: "key", key, down });

/** A machine in which `sh` runs a script as root and gives back what it printed. */
async function guest(mode: Mode, targets: string[], use: (sh: (script: string, seconds?: number) => Promise<string>, seen: string[]) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), "net-")), disk = join(dir, "disk.raw"), share = join(dir, "share"), seen: string[] = []; mkdirSync(share, { mode: 0o700 });
  for (const x of ["", ".efi"]) execFileSync("/bin/cp", ["-c", image + x, disk + x]);
  const m = startMachine({ root, bin: join(root, ".build/release"), work: dir }, { disk, cpus: 4, memoryMb: 4096, width: 1280, height: 800, folders: [{ name: "", path: share, write: true }], net: { mode, only: targets.map(readTarget) }, seen: (w, ok) => seen.push(`${w} ${ok ? "yes" : "no"}`) });
  try {
    writeFileSync(join(share, "loop.sh"), 'cd /home/user/Shared; echo up > up\nwhile :; do for f in *.cmd; do [ -f "$f" ] || continue; b="${f%.cmd}"; mv "$f" "$b.run"; sh "$b.run" > "$b.part" 2>&1; mv "$b.part" "$b.out"; done; sleep 0.1; done\n');
    for (let i = 0; i < 30 && !existsSync(join(share, "up")); i++) {
      await wait(i ? 1500 : 5000);
      if (!existsSync(join(share, "up"))) await m.input([key("alt", true), key("f2", true), key("f2", false), key("alt", false), { t: "pause", ms: 500 }, { t: "text", text: "sudo -n sh /home/user/Shared/loop.sh" }, { t: "pause", ms: 200 }, key("enter", true), key("enter", false), { t: "pause", ms: 500 }]);
    }
    let n = 0;
    await use(async (script, seconds = 30) => {
      const f = join(share, `c${n++}`); writeFileSync(`${f}.tmp`, script); renameSync(`${f}.tmp`, `${f}.cmd`);
      for (let i = 0; i < seconds * 10 && !existsSync(`${f}.out`); i++) await wait(100);
      assert.ok(existsSync(`${f}.out`), `no answer to: ${script}`); return readFileSync(`${f}.out`, "utf8").trim();
    }, seen);
  } finally { m.end(); await m.gone; rmSync(dir, { recursive: true, force: true }); }
}
/** One line per try: "open", or why not. */
const TRY = `python3 - "$@" <<'PY'
import socket, sys, errno
for a in sys.argv[1:]:
    host, port = a.rsplit(":", 1); s = socket.socket(); s.settimeout(4)
    try: s.connect((host, int(port))); print(a, "open")
    except socket.timeout: print(a, "silence")
    except OSError as e: print(a, errno.errorcode.get(e.errno, "no name"))
PY`;
const tries = (...at: string[]) => `set -- ${at.join(" ")}\n${TRY}`;
const refused = (...at: string[]) => at.map((a) => `${a} ECONNREFUSED`).join("\n");

test("only these: named targets work, and root in the guest reaches nothing else", { skip, timeout: 120000 }, async (t) => {
  const hits = { yes: 0, no: 0 }, serve = async (k: "yes" | "no") => { const s = createServer((c) => { hits[k]++; c.on("error", () => {}); c.end(`hello from ${k}`); }); await new Promise<void>((r) => s.listen(0, lan, r)); t.after(() => { s.close(); }); return (s.address() as AddressInfo).port; };
  const yes = await serve("yes"), no = await serve("no"), way = router();
  await guest("only", ["example.com:443", `${lan}:${yes}`], async (sh, seen) => {
    assert.match(await sh("curl -s -m 10 -o /dev/null -w '%{http_code}' https://example.com/"), /^200$/);
    assert.equal(await sh(`curl -s -m 5 --http0.9 http://${lan}:${yes}/`), "hello from yes");
    assert.match(await sh("curl -sS -m 5 https://example.org/"), /Could not resolve/);
    // An allowed name opens its addresses, but only on its ports. Everything else by number: the Mac, the router, other networks, name servers over TCP, TLS and HTTPS.
    const name = (await sh("getent ahostsv4 example.com | awk '{print $1; exit}'")), out = [`${name}:80`, `${lan}:${no}`, `192.0.2.1:${no}`, "192.0.2.1:22", `${way}:80`, `${way}:53`, "10.255.255.1:80", "169.254.169.254:80", "9.9.9.9:53", "9.9.9.9:853", "9.9.9.9:443"];
    assert.equal(await sh(tries(...out)), refused(...out));
    // Another name server is not reached: we answer in its place, and a name nobody allowed does not leave the Mac.
    const ask = (host: string, name: string) => sh(`python3 - <<'PY'
import socket, struct
q = struct.pack(">6H", 7, 256, 1, 0, 0, 0) + b"".join(bytes([len(p)]) + p for p in b"${name}".split(b".")) + b"\\0" + struct.pack(">2H", 1, 1)
s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.settimeout(3); s.sendto(q, ("${host}", 53)); a = s.recv(600); print("code", a[3] & 15, "answers", a[7])
PY`);
    assert.equal(await ask("9.9.9.9", "c2VjcmV0.example.org"), "code 3 answers 0"); assert.match(await ask("9.9.9.9", "example.com"), /^code 0 answers [1-9]/);
    assert.match(await sh("ping -c 1 -W 2 9.9.9.9"), /100% packet loss/);
    // Root takes another address in the router's network, another hardware address and a route of its own.
    const near = way.replace(/\d+$/, "231");
    assert.equal(await sh(`d=$(ip -o -4 route show default | awk '{print $5}'); ip link set $d down; ip link set $d address 02:11:22:33:44:55; ip link set $d up; ip addr flush dev $d; ip addr add ${near}/24 dev $d; ip route replace default via ${way}\n${tries(`${way}:80`, `${lan}:${no}`, "9.9.9.9:443")}`), refused(`${way}:80`, `${lan}:${no}`, "9.9.9.9:443"));
    // Packets of its own making: other protocols, IPv6, a foreign sender, a frame straight to the whole network.
    assert.equal(await sh(`d=$(ip -o -4 route show default | awk '{print $5}'); python3 - $d <<'PY'
import socket, sys
for kind in (47, 132, 4, 41, 50):
    s = socket.socket(socket.AF_INET, socket.SOCK_RAW, kind)
    try: s.sendto(b"x" * 64, ("${lan}", 0))
    except OSError: pass
p = socket.socket(socket.AF_PACKET, socket.SOCK_RAW); p.bind((sys.argv[1], 0))
for dst in (b"\\xff" * 6, b"\\x01\\0\\x5e\\0\\0\\xfb", b"\\x02HD\\0\\0\\x01"):
    for kind in (b"\\x86\\xdd", b"\\x81\\0", b"\\x08\\0", b"\\x88\\xcc"): p.send(dst + b"\\x02\\x11\\x22\\x33\\x44\\x55" + kind + b"\\x45" * 80)
s = socket.socket(socket.AF_INET6, socket.SOCK_STREAM); s.settimeout(2)
try: s.connect(("2606:4700:4700::1111", 443)); print("open")
except OSError as e: print("no way")
PY`), "no way");
    assert.equal(await sh(`curl -s -m 5 --http0.9 http://${lan}:${yes}/`), "hello from yes", "the allowed way still works from there");
    assert.deepEqual(hits, { yes: 2, no: 0 });
    for (const s of ["example.com:443 yes", `${lan}:${yes} yes`, "example.org no", "example.com:80 no", `${way}:80 no`, "9.9.9.9:443 no", "c2vjcmv0.example.org no"]) assert.ok(seen.includes(s), `${s} in ${seen.join(", ")}`);
  });
});

test("internet: public addresses work, this Mac, the router and other networks do not", { skip, timeout: 120000 }, async (t) => {
  let hits = 0; const s = createServer((c) => { hits++; c.destroy(); }); await new Promise<void>((r) => s.listen(0, "0.0.0.0", r)); t.after(() => { s.close(); }); const port = (s.address() as AddressInfo).port, way = router();
  await guest("internet", [], async (sh) => {
    assert.equal(await sh("curl -s -m 10 -o /dev/null -w '%{http_code}' https://example.com/"), "200");
    const out = [`${lan}:${port}`, `192.0.2.1:${port}`, "192.0.2.1:22", `${way}:80`, `${way}:443`, "10.255.255.1:80", "172.16.0.1:80", "169.254.169.254:80", "100.64.0.1:80"];
    assert.equal(await sh(tries(...out)), refused(...out)); assert.equal(hits, 0);
    const [code, size, speed] = (await sh("curl -s -m 40 -o /dev/null -w '%{http_code} %{size_download} %{speed_download}' http://deb.debian.org/debian/dists/trixie/main/Contents-all.gz", 45)).split(" ").map(Number);
    assert.equal(code, 200); assert.ok(size > 1e7); t.diagnostic(`${Math.round(speed / 1e6)} MB/s from a Debian mirror`);
  });
});
