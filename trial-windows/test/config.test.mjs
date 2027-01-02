// The two VM descriptions, filled the way the program fills them, against the parts of the HCS schema they use.
// Field names and types: https://learn.microsoft.com/en-us/virtualization/api/hcs/schemareference
// (the same names as in microsoft/hcsshim, internal/hcs/schema2). A field that is not listed here is a mistake.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const S = "string", N = "number", B = "boolean";
const map = (of) => ({ "*": of });
const SCHEMA = {
  Owner: S, SchemaVersion: { Major: N, Minor: N }, ShouldTerminateOnLastHandleClosed: B,
  VirtualMachine: {
    StopOnReset: B,
    Chipset: {
      Uefi: { ApplySecureBootTemplate: S, Console: S, StopOnBootFailure: B, BootThis: { DeviceType: S, DevicePath: S, DiskNumber: N } },
      LinuxKernelDirect: { KernelFilePath: S, InitRdPath: S, KernelCmdLine: S },
    },
    ComputeTopology: { Memory: { SizeInMB: N, AllowOvercommit: B }, Processor: { Count: N } },
    Devices: {
      ComPorts: map({ NamedPipe: S }),
      Scsi: map({ Attachments: map({ Type: S, Path: S, ReadOnly: B }) }),
      HvSocket: { HvSocketConfig: { DefaultBindSecurityDescriptor: S, DefaultConnectSecurityDescriptor: S } },
    },
  },
};

function check(value, schema, at) {
  if (typeof schema === "string") return assert.equal(typeof value, schema, at);
  assert.ok(value && typeof value === "object" && !Array.isArray(value), `${at} is not an object`);
  for (const [k, v] of Object.entries(value)) {
    assert.ok(Object.hasOwn(schema, k) || schema["*"], `${at}.${k} is not in the schema`);
    check(v, schema[k] ?? schema["*"], `${at}.${k}`);
  }
}

// "NewInVersion" in the schema reference, for the fields that came after 2.1.
const SINCE = { LinuxKernelDirect: 2, KernelFilePath: 2, InitRdPath: 2, KernelCmdLine: 2, StopOnBootFailure: 2, ApplySecureBootTemplate: 3 };
const newest = (value) => Object.entries(value && typeof value === "object" ? value : {})
  .reduce((most, [k, v]) => Math.max(most, SINCE[k] ?? 1, newest(v)), 1);

const VALUES = {
  owner: "hdtrial-0123456789abcdef0123456789abcdef",
  console: "\\\\.\\pipe\\hdtrial-console-0", disk: "C:\\ProgramData\\hdtrial\\copies\\a.vhdx", nonce: "C:\\a\\a.vhd",
  seed: "C:\\a\\seed.iso", sd: "D:P(A;;FA;;;SY)", kernel: "C:\\a\\vmlinuz", initrd: "C:\\a\\initrd.img",
  cmdline: 'root=PARTUUID=0 ro "x"',
};
const fill = (name) => {
  const text = readFileSync(new URL(`../config/${name}`, import.meta.url), "utf8");
  return JSON.parse(text.replace(/\{\{(\w+)\}\}/g, (_, k) => {
    assert.ok(Object.hasOwn(VALUES, k), `unknown placeholder ${k}`);
    return JSON.stringify(VALUES[k]).slice(1, -1);
  }));
};

for (const name of ["vm-uefi.json", "vm-kernel.json"]) {
  test(`${name} fits the schema`, () => check(fill(name), SCHEMA, name));

  test(`${name}: 2 processors, 3072 MB, no network card, ends with the last handle`, () => {
    const d = fill(name), vm = d.VirtualMachine;
    assert.equal(d.ShouldTerminateOnLastHandleClosed, true);
    assert.equal(vm.ComputeTopology.Processor.Count, 2);
    assert.equal(vm.ComputeTopology.Memory.SizeInMB, 3072);
    assert.ok(!JSON.stringify(d).includes("Network"));
  });

  test(`${name}: the copy first, then the number disk and the seed, both read-only`, () => {
    const a = fill(name).VirtualMachine.Devices.Scsi.primary.Attachments;
    assert.deepEqual(a["0"], { Type: "VirtualDisk", Path: VALUES.disk });
    assert.deepEqual(a["1"], { Type: "VirtualDisk", Path: VALUES.nonce, ReadOnly: true });
    assert.deepEqual(a["2"], { Type: "Iso", Path: VALUES.seed });
  });
}

test("UEFI starts from the copy on SCSI", () => {
  const vm = fill("vm-uefi.json").VirtualMachine;
  assert.deepEqual(Object.keys(vm.Chipset), ["Uefi"]);
  assert.deepEqual(vm.Chipset.Uefi.BootThis, { DeviceType: "ScsiDrive", DevicePath: "primary", DiskNumber: 0 });
  assert.ok(vm.Devices.Scsi[vm.Chipset.Uefi.BootThis.DevicePath].Attachments["0"]);
});

test("the direct start takes kernel, initrd and command line, and no firmware", () => {
  assert.deepEqual(fill("vm-kernel.json").VirtualMachine.Chipset,
    { LinuxKernelDirect: { KernelFilePath: VALUES.kernel, InitRdPath: VALUES.initrd, KernelCmdLine: VALUES.cmdline } });
});

for (const name of ["vm-uefi.json", "vm-kernel.json"]) {
  test(`${name} asks for a schema version that has all its fields`, () => {
    const vm = fill(name);
    assert.equal(vm.SchemaVersion.Major, 2);
    assert.ok(vm.SchemaVersion.Minor >= newest(vm), `${vm.SchemaVersion.Minor} < ${newest(vm)}`);
    assert.equal(vm.Owner, VALUES.owner, "the VM carries the trial's own owner");
  });
}

test("the UEFI start says what it does about Secure Boot and shows the firmware on the serial port", () => {
  const uefi = fill("vm-uefi.json").VirtualMachine.Chipset.Uefi;
  assert.equal(uefi.ApplySecureBootTemplate, "Skip");
  assert.equal(uefi.Console, "ComPort1");
  assert.equal(uefi.StopOnBootFailure, true);
});
