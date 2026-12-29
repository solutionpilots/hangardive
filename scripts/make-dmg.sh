#!/bin/sh
# Builds dist/HangarDive.dmg with the app and a link to Applications, and dist/SHA256SUMS.
# SIGN: see make-app.sh. Without it other Macs ask for "Open Anyway" on the first start.
set -e
cd "$(dirname "$0")/.."
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT; mkdir -p dist; rm -f dist/HangarDive.dmg
scripts/make-app.sh "$T/HangarDive" >/dev/null; ln -s /Applications "$T/HangarDive/Applications"
hdiutil create -quiet -volname HangarDive -srcfolder "$T/HangarDive" -format ULFO dist/HangarDive.dmg
[ -z "$SIGN" ] || codesign -s "$SIGN" --timestamp dist/HangarDive.dmg
cd dist; shasum -a 256 HangarDive.dmg | tee SHA256SUMS
