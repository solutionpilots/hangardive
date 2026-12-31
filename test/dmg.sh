#!/bin/sh
# Packs a stand-in for the app with scripts/dmg.sh: once as it is, and once with the fault that stopped two releases, a volume that is gone while its disk is still there.
# Usage: test/dmg.sh      Needs 2 GB of free space and no key.
set -e; cd "$(dirname "$0")/.."
D=$(mktemp -d); trap 'rm -rf "$D"' EXIT
# The window's picture is on a volume of a fixed least size, so the stand-in is about as big as the app.
mkdir -p "$D/HangarDive.app/Contents" "$D/bin"; head -c 300000000 /dev/urandom > "$D/HangarDive.app/Contents/data"; ln -s data "$D/HangarDive.app/Contents/link"
cat > "$D/bin/hdiutil" <<'H'
#!/bin/sh
# The first detach takes only the volume away and says that it is busy.
if [ "$1" = attach ]; then was=; for x; do [ "$was" != -mountpoint ] || echo "$x" > "$FAULT.at"; was=$x; done; fi
if [ "$1" = detach ] && [ ! -e "$FAULT" ]; then /usr/sbin/diskutil unmount "$(cat "$FAULT.at")" >/dev/null && : > "$FAULT"; exit 16; fi
exec /usr/bin/hdiutil "$@"
H
chmod +x "$D/bin/hdiutil"
pack() { FAULT="$D/$1.fault" PATH="$2$PATH" scripts/dmg.sh "$D/HangarDive.app" "$D/$1.dmg" > "$D/$1.log" 2>&1 && [ -s "$D/$1.dmg" ] || { cat "$D/$1.log" >&2; echo "not ok: $1" >&2; exit 1; }; echo "ok: $1"; }
none_left() { /usr/bin/hdiutil info > "$D/disks" && ! grep -qF "$D/" "$D/disks" && [ "$(grep -c "^image-path .*/new.dmg$" "$D/disks")" = "$before" ]; }; before=$(/usr/bin/hdiutil info | grep -c "^image-path .*/new.dmg$" || true)
pack usual ""
pack fault "$D/bin:"; [ -e "$D/fault.fault" ] || { echo "not ok: the fault never happened" >&2; exit 1; }
none_left || { echo "not ok: a disk stayed behind" >&2; exit 1; }
