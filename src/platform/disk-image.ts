// What a file the person chose is, before anything is copied. Only reads it.
import { execFile } from "node:child_process";
import { closeSync, openSync, readSync } from "node:fs";

const INTEL = "This is made for Intel processors. HangarDive can only start systems for Apple silicon (ARM64).";
const PACKED: [string, string][] = [["1f8b", "gz"], ["fd377a585a00", "xz"], ["28b52ffd", "zst"], ["504b0304", "zip"]];
/** Partition types that name a processor, from the Discoverable Partitions Specification. */
const ARM_ROOT = "b921b045-1df0-41c3-af44-4c6f280d3fae", INTEL_ROOTS = ["4f68bce3-e8cd-4db1-96e7-fbcaf984b709", "44479540-f297-41b2-9af7-d131d5f0458a"], ESP = "c12a7328-f81f-11d2-ba4b-00a0c93ec93b";

function reader(path: string) {
  const fd = openSync(path, "r");
  return { close: () => closeSync(fd), at(position: number, length: number) { const b = Buffer.alloc(length); return b.subarray(0, readSync(fd, b, 0, length, position)); } };
}
/** GUIDs are stored with their first three parts backwards. */
const guid = (b: Buffer) => [b.subarray(0, 4).reverse(), b.subarray(4, 6).reverse(), b.subarray(6, 8).reverse(), b.subarray(8, 10), b.subarray(10, 16)].map((p) => Buffer.from(p).toString("hex")).join("-");

/** A raw disk: does it start by itself on this kind of processor? Says nothing where it cannot tell. */
function checkRaw(at: (position: number, length: number) => Buffer) {
  const head = at(512, 92);
  if (head.toString("latin1", 0, 8) !== "EFI PART") { if (at(510, 2).toString("hex") === "55aa") return; throw new Error("This is not a disk image HangarDive can start. It needs a raw or qcow2 image of an ARM64 system with UEFI."); }
  const table = Number(head.readBigUInt64LE(72)) * 512, count = Math.min(128, head.readUInt32LE(80)), size = head.readUInt32LE(84);
  if (size < 128 || size > 4096) return;
  const entries = at(table, count * size); let intel = false;
  for (let i = 0; (i + 1) * size <= entries.length; i++) {
    const e = entries.subarray(i * size, (i + 1) * size), type = guid(e.subarray(0, 16));
    if (type === ARM_ROOT) return;
    if (INTEL_ROOTS.includes(type)) intel = true;
    if (type !== ESP) continue;
    // The file a computer starts when it knows nothing else, as its name stands in the file system.
    const first = Number(e.readBigUInt64LE(32)) * 512, end = Math.min(first + 512 * 2 ** 20, (Number(e.readBigUInt64LE(40)) + 1) * 512);
    for (let p = first; p < end; p += 2 ** 20) {
      const part = at(p, 2 ** 20);
      if (part.includes("BOOTAA64EFI")) return;
      if (part.includes("BOOTX64 EFI") || part.includes("BOOTIA32EFI")) intel = true;
      if (part.length < 2 ** 20) break;
    }
  }
  if (intel) throw new Error(INTEL);
}

/** "raw" or "qcow2", or a sentence about why it cannot be used. */
export function diskKind(path: string): "raw" | "qcow2" {
  const f = reader(path);
  try {
    const start = f.at(0, 104), hex = start.toString("hex");
    const packed = PACKED.find(([magic]) => hex.startsWith(magic));
    if (packed) throw new Error(`This file is compressed (.${packed[1]}). Unpack it first, then choose the disk image.`);
    if (hex.startsWith("514649fb")) {
      // A qcow2 image can name other files of this Mac as parts of itself. Converting would copy them into the machine.
      const outside = start.length >= 80 && (start.readBigUInt64BE(8) !== 0n || start.readUInt32BE(4) >= 3 && (start.readBigUInt64BE(72) & 4n) !== 0n);
      if (outside) throw new Error("This qcow2 image depends on another file. Convert it to a single raw image first, for example with qemu-img convert.");
      return "qcow2";
    }
    if (f.at(32769, 5).toString("latin1") === "CD001") throw new Error("This is an installation disk. Choose “From an installation ISO” instead.");
    if (/^(4b444d56|636f6e6563746978|7668647866696c65)/.test(hex)) throw new Error("This disk format is not supported. Convert it to raw or qcow2, for example with qemu-img convert.");
    checkRaw(f.at);
    return "raw";
  } finally { f.close(); }
}

/** An installation ISO for this kind of processor. The file system of the Mac can list what is on it. */
export async function checkIso(path: string): Promise<void> {
  const f = reader(path);
  try { if (f.at(32769, 5).toString("latin1") !== "CD001" && !f.at(32768, 2048 * 8).includes("NSR0")) throw new Error("This is not an installation ISO."); } finally { f.close(); }
  const names = await new Promise<string>((ok) => execFile("/usr/bin/tar", ["-tf", path], { maxBuffer: 64 * 2 ** 20 }, (e, out) => ok(e ? "" : out)));
  if (/(^|\/)efi\/boot\/boot(x64|ia32)\.efi$/im.test(names) && !/(^|\/)efi\/boot\/bootaa64\.efi$/im.test(names)) throw new Error(INTEL);
}
