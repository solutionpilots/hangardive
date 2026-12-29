#!/bin/sh
# Runs one throwaway VM from .work/base.raw, without a network card. The copy is deleted at the end, whatever happens.
# Usage: scripts/run-vm.sh SECONDS [more options for hangardive-vm]
set -e
cd "$(dirname "$0")/.."
B=${HD_BIN:-.build/release}; W=${HD_WORK:-.work}
S=$1; shift
case " $* " in *" --provision"*) echo "this script never gives the VM a network card" >&2; exit 2;; esac
J=$(mktemp -d "$W/job-XXXXXX")
trap 'rm -rf "$J"' EXIT
trap 'kill $P 2>/dev/null; wait $P || true; exit 130' INT TERM
cp -c "$W/base.raw" "$J/disk.raw"; cp -c "$W/base.raw.efi" "$J/disk.raw.efi"
"$B/hangardive-vm" --disk "$J/disk.raw" --work "$W" --seconds "$S" "$@" & P=$!
wait $P
