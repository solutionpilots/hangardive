# Windows trial: notes for developers

Throwaway, no part of the app, no test of the app runs it. The questions, on Windows 11 Home with only "Virtual Machine
Platform": does a Debian VM start through the Host Compute Service without a network card; does the guest talk to the
host over Hyper-V sockets; does that work for an ordinary user through a small helper; do twenty starts, two at once
and killing the program or the helper leave nothing mixed or behind?
The guide for the person at the PC is ANLEITUNG.md (German).

**C#, built on the PC.** Windows 11 has the .NET Framework 4.8 compiler (C# 5): nothing to install, no downloaded
program to run. Keep the code to C# 5. The VM descriptions are config/*.json and are built into the program.

**One folder.** 0-einrichten.cmd makes C:\Program Files\hdtrial, which only administrators and SYSTEM can write to,
and builds there. Everything elevated runs from it, the program refuses to run from elsewhere.

**The journal.** zustand.txt in that folder gets a line before each change: the feature's state, the account, the
service, every VM id. Putting back (Setup.Undo) looks at what is there now, touches only what the journal names and
what carries the trial's mark (VM owner, account comment, service command line), and can be run again.

**What runs what.** LocalHost makes VMs (as administrator, or inside the helper service). Channels listens on the
Hyper-V sockets in the process that asked, bound to the runtime id before the start. A channel counts after the guest
has confirmed the host's answer. The helper takes five commands (Logic.ParseRequest) and no paths or configuration.

**The report.** ergebnis.txt takes fixed words, codes and numbers only. Free text goes to roh.txt, which stays.

**The disk.** The PC downloads Debian 13 amd64 (fixed version and SHA-512), adds a VHD footer, has Windows convert it
to base.vhdx and starts it once with seed.iso. Each trial VM gets a differencing VHDX. Kernel and initrd for the
start without UEFI are read out of the image (Ext4.cs), the kernel is checked against the image's package list.

**Tests without Windows.** `node --test trial-windows/test/*.test.mjs`, `python3 -I trial-windows/test/test_guest.py`,
and with a .NET SDK test/logic.sh. After a change in guest/: ./make-seed.sh on a Mac.

**On GitHub.** .github/workflows/windows-trial.yml runs ci/run.ps1 on a windows-2025 runner when this branch is
pushed: the same .cmd files, with the questions answered. A Server with administrator rights, not Windows 11 Home.
