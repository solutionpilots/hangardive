#!/bin/sh
# Runs one throwaway VM from .work/base.raw, without a network card. The copy is deleted at the end, whatever happens.
# Usage: scripts/run-vm.sh SECONDS [more options for hangardive-vm]      0: no limit, it ends with its --channel
set -e
cd "$(dirname "$0")/.."
B=${HD_BIN:-.build/release}; W=${HD_WORK:-.work}
S=$1; shift
case " $* " in *" --provision"*) echo "this script never gives the VM a network card" >&2; exit 2;; esac
if [ "$S" != 0 ]; then set -- --seconds "$S" "$@"; else case " $* " in *" --channel "*) ;; *) echo "without a limit it needs --channel" >&2; exit 2;; esac; fi
J=$(mktemp -d "$W/job-XXXXXX")
trap 'rm -rf "$J"' EXIT
# One that no longer listens is ended by force, otherwise its job would never end.
# A second signal meanwhile is ignored: it would end this before the copy is deleted.
trap 'kill $P 2>/dev/null; { sleep 3; kill -9 $P 2>/dev/null; } & K=$!; trap "" INT TERM; wait $P || true; kill $K 2>/dev/null; exit 130' INT TERM
# Who uses this copy, so that the app can delete it if this is killed, see src/platform/copies.ts. The note is open before it says anything, and as long
# as this or anything it started runs, also the VM: that is what the app looks for before it deletes.
exec 9> "$J/owner"
echo "$$ $(env -u TZ LC_ALL=C /bin/ps -o lstart= -p $$)" >&9
# A newer image can take the place of this one at any moment, see swap-image.sh. "version" is missing meanwhile, and both files have to be from the same image.
at() { [ -f "$W/version" ] && stat -f %i "$W/base.raw" "$W/base.raw.efi"; }
N=0
while :; do
  A=$(at) || A=
  if [ -n "$A" ]; then rm -f "$J"/disk.raw*; cp -c "$W/base.raw" "$J/disk.raw"; cp -c "$W/base.raw.efi" "$J/disk.raw.efi"; [ "$(at)" != "$A" ] || break; fi
  N=$((N+1)); [ $N -lt 50 ] || { echo "the VM image is not complete" >&2; exit 1; }; sleep 0.1
done
"$B/hangardive-vm" --disk "$J/disk.raw" --work "$W" "$@" & P=$!
wait $P
