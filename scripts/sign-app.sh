#!/bin/sh
# Signs a built HangarDive.app. Runs nothing from the app or from npm, so that it can work beside the key for releases.
# Usage: scripts/sign-app.sh FOLDER/HangarDive.app      SIGN: see make-app.sh
set -e
APP=$(cd "$1" && pwd); cd "$(dirname "$0")/.."
C="$APP/Contents"; A="$C/Resources/app"; T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
ID=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$C/Info.plist")
sign() { codesign -f -s "${SIGN:--}" ${SIGN:+--options runtime --timestamp} "$@" 2>/dev/null || { echo "signing failed: $*" >&2; exit 1; }; }
sign -i "$ID.vm" --entitlements scripts/vm.entitlements "$A/bin/hangardive-vm"; sign -i "$ID.presence" "$A/bin/HangarDive"; sign -i "$ID.read" "$A/bin/hangardive-read"; sign -i "$ID.remote" "$A/bin/hangardive-remote"; sign -i "$ID.rdp" "$A/bin/hangardive-rdp"; sign -i "$ID.panel" "$A/bin/hangardive-panel.node"; sign -i "$ID.voice" --entitlements scripts/voice.entitlements "$A/bin/hangardive-voice"; sign -i "$ID.parakeet" "$A/bin/hangardive-parakeet"
# Every part by itself, from the inside out. codesign --deep leaves out libraries inside frameworks, and other Macs then refuse to load them.
find "$C"/Frameworks/*.framework -type f \( -name '*.dylib' -o -perm +111 \) > "$T/parts"; [ -s "$T/parts" ]
while read -r f; do kind=$(file -b -E "$f"); case $kind in Mach-O*) sign "$f" ;; esac; done < "$T/parts"
for f in "$C"/Frameworks/*.framework; do sign "$f"; done
for f in "$C"/Frameworks/*.app; do sign --entitlements scripts/app.entitlements "$f"; done
sign --entitlements scripts/main.entitlements "$APP"
codesign --verify --deep --strict "$APP"
