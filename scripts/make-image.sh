#!/bin/sh
# Creates base.raw once, in .work or in $HD_WORK: Debian 13 plus Chromium. Only this step uses a network card.
set -e
cd "$(dirname "$0")/.."
B=${HD_BIN:-.build/release}; W=${HD_WORK:-.work}
# What a failed try leaves goes, except a whole download.
trap 'rm -rf "$W/next.part" "$W/dl/part" "$W/dl/disk.raw"' EXIT
trap 'exit 130' INT TERM HUP
FILES="guest/user-data guest/report.py guest/executor.py guest/net.py guest/fixture.html guest/start.html"
# One version and its sum, so that nobody can put another image in its place on the server. What is newer comes signed from Debian's package servers, see package_upgrade in guest/user-data.
# Debian keeps old versions. For another one take name and sum from https://cloud.debian.org/images/cloud/trixie/
V=20261217-2695; SUM=4e95f6b1aef793c79ebb51151c85fe7f2c110a064fed3ebc8a717288d9a56e0a19a792a53475dc2d93ebf1d7c0ba2fc9b19095fd229a04f24babb545eabb2207
N=debian-13-generic-arm64-$V; U=https://cloud.debian.org/images/cloud/trixie/$V
scripts/swap-image.sh                                      # one that was cut short
rm -rf "$W/next.part" "$W/new.raw" "$W/new.raw.efi" "$W/new.version"      # the last three: left by an older version
mkdir -p "$W/dl" "$W/next.part"
good() { (cd "$W/dl" && echo "$SUM  $N.tar.xz" | shasum -a 512 -c -); }
# An archive from an earlier try is used again.
[ -f "$W/dl/$N.tar.xz" ] && good || { curl -fsSL -o "$W/dl/part" $U/$N.tar.xz; mv -f "$W/dl/part" "$W/dl/$N.tar.xz"; good; }
tar -xJf "$W/dl/$N.tar.xz" -C "$W/dl"
mv -f "$W/dl/disk.raw" "$W/next.part/base.raw"
truncate -s 8G "$W/next.part/base.raw"
rm -f "$W/seed.iso"
# Tell the app how old it is and which guest files are inside. Another version means: build again.
date +%s > "$W/next.part/built"
mkdir -p "$W/seed" "$W/setup" && cp $FILES "$W/seed"/
(cd "$W/seed" && cat user-data report.py executor.py net.py fixture.html start.html) | shasum -a 256 | cut -c1-64 > "$W/next.part/version"
echo "instance-id: hangardive-$(date +%s)" > "$W/seed/meta-data"
hdiutil makehybrid -quiet -iso -joliet -default-volume-name cidata -o "$W/seed.iso" "$W/seed"
# A job can run meanwhile with the image from before and writes its own log.
"$B/hangardive-vm" --provision --work "$W/setup" --disk "$W/next.part/base.raw" --seed "$W/seed.iso" --seconds 2700 || {
  # 2: the time was up. For anything else the helper has said why.
  [ $? -ne 2 ] || echo "The browser was not installed after 45 minutes. The internet connection may be too slow. Try again later." >&2
  exit 1
}
grep -q HANGARDIVE-PROVISIONED-OK "$W/setup/console.log" || { echo "The browser did not finish installing in the VM. Check the internet connection and try again." >&2; exit 1; }
[ -s "$W/next.part/base.raw.efi" ]; sync
# From here on it is whole, and nothing but a crash stops the rest.
trap '' INT TERM HUP
mv "$W/next.part" "$W/next"; scripts/swap-image.sh
[ -z "$HD_WORK" ] || rm -rf "$W/dl" "$W/seed" "$W/setup" "$W/seed.iso"
echo "image ready"
