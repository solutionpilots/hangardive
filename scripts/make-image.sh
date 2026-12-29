#!/bin/sh
# Creates base.raw once, in .work or in $HD_WORK: Debian 13 plus Chromium. Only this step uses a network card.
set -e
cd "$(dirname "$0")/.."
B=${HD_BIN:-.build/release}; W=${HD_WORK:-.work}
FILES="guest/user-data guest/report.py guest/executor.py guest/net.py guest/fixture.html guest/start.html"
N=debian-13-generic-arm64; U=https://cloud.debian.org/images/cloud/trixie/latest
mkdir -p "$W/dl"
[ -f "$W/dl/$N.tar.xz" ] || { curl -fsSL -o "$W/dl/part" $U/$N.tar.xz; mv "$W/dl/part" "$W/dl/$N.tar.xz"; }
curl -fsSL $U/SHA512SUMS | grep " $N.tar.xz\$" > "$W/dl/sum"
(cd "$W/dl" && shasum -a 512 -c sum)
tar -xJf "$W/dl/$N.tar.xz" -C "$W/dl"
mv -f "$W/dl/disk.raw" "$W/new.raw"
truncate -s 8G "$W/new.raw"
rm -f "$W/new.raw.efi" "$W/seed.iso"
mkdir -p "$W/seed" && cp $FILES "$W/seed"/
(cd "$W/seed" && cat user-data report.py executor.py net.py fixture.html start.html) | shasum -a 256 | cut -c1-64 > "$W/new.version"
echo "instance-id: hangardive-$(date +%s)" > "$W/seed/meta-data"
hdiutil makehybrid -quiet -iso -joliet -default-volume-name cidata -o "$W/seed.iso" "$W/seed"
"$B/hangardive-vm" --provision --work "$W" --disk "$W/new.raw" --seed "$W/seed.iso" --seconds 900
grep -q HANGARDIVE-PROVISIONED-OK "$W/console.log"
rm -f "$W/version"; mv -f "$W/new.raw" "$W/base.raw"; mv -f "$W/new.raw.efi" "$W/base.raw.efi"
# Tells the app which guest files are inside. Another version means: build again.
mv -f "$W/new.version" "$W/version"
[ -z "$HD_WORK" ] || rm -rf "$W/dl" "$W/seed" "$W/seed.iso"
echo "image ready"
