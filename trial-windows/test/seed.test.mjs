// seed.iso is committed, so that the PC needs no tool to make it. It must hold what is in guest/ now.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const at = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const FILES = ["guest.py", "hdtrial.service", "meta-data", "user-data"];
const tar = (...args) => execFileSync("tar", args);              // bsdtar, on macOS and on Windows, reads ISO 9660

test("seed.iso holds exactly the guest files", () => {
  assert.deepEqual(tar("-tf", at("seed.iso")).toString().split("\n").filter((n) => n && n !== ".").sort(), FILES);
  for (const f of FILES) assert.ok(tar("-xOf", at("seed.iso"), f).equals(readFileSync(at(`guest/${f}`))), `${f} is old: run ./make-seed.sh`);
});

test("cloud-init finds it by its name", () => {
  assert.equal(readFileSync(at("seed.iso")).subarray(0x8028, 0x8048).toString().replace(/[\0 ]+$/, "").toLowerCase(), "cidata");
});

test("seed.iso carries no name or path of this Mac", () => {
  const all = readFileSync(at("seed.iso")).toString("latin1");
  for (const word of ["/Users/", process.env.USER, "orca", "hangardive"]) assert.ok(!all.toLowerCase().includes(word.toLowerCase()), word);
});

test("the guest installs what the seed carries, starts it early and shuts down", () => {
  const u = readFileSync(at("guest/user-data"), "utf8");
  assert.ok(u.startsWith("#cloud-config\n"));
  for (const part of ["/mnt/guest.py", "/mnt/hdtrial.service", "systemctl enable hdtrial.service", "cloud-init.disabled", "hv_sock", "mode: poweroff"]) assert.ok(u.includes(part), part);
  assert.ok(!/^\s*(packages|package_update|package_upgrade):/m.test(u), "no packages: the VM has no network");
});
