#!/bin/sh
# seed.iso: the disk from which the VM is set up at its first start. Made on a Mac and committed,
# so that the PC needs no tool for it. Run it after a change in guest/.
set -e
cd "$(dirname "$0")"
D=$(mktemp -d); trap 'rm -rf "$D"' EXIT
cp guest/guest.py guest/hdtrial.service guest/meta-data guest/user-data "$D"/
rm -f seed.iso
hdiutil makehybrid -quiet -iso -joliet -default-volume-name cidata -o seed.iso "$D"
