#!/bin/sh
# Builds dist/HangarDive.dmg for other Macs: signed with Developer ID, notarised, ticket attached. Also what the app updates itself from, HangarDive.zip and update.json, and SHA256SUMS.
# SIGN="Developer ID Application: …" signs with that certificate from the keychain, as .github/workflows/release.yml does. Without it Apple's cloud signs, and Xcode has to be signed in with an account that may use cloud-managed Developer ID certificates.
# BUILT=FOLDER/HangarDive.app, with SIGN: signs this app from make-app.sh instead of building one, so that no code from npm runs beside the key.
# Usage: TEAM=ABCDE12345 NOTARY="--keychain-profile PROFILE" scripts/make-release.sh      NOTARY: how notarytool signs in, without spaces inside a path
# FEED, DOWNLOAD: where update.json and the ZIP will be. NOTARY=none only signs and BUNDLE_ID gives another ID, to try updates out.
# TEST_BUILD=1: two builds for test/update.mjs, see make-app.sh. Only with NOTARY=none and a BUNDLE_ID of its own, and all of it goes to dist/test.
# The signed app stays in dist/release for test/packed.mjs.
set -e; [ -z "$SIGN" ] || export SIGN
: "${TEAM:?}" "${NOTARY:?}"
cd "$(dirname "$0")/.."
D=dist${TEST_BUILD:+/test}
[ -z "$TEST_BUILD" ] || [ "$NOTARY" = none ] || { echo "a test build is never notarised, use NOTARY=none" >&2; exit 1; }
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT; X="$T/HangarDive.xcarchive"; R=$D/release
# Nothing old stays behind that could be taken for the result of this run.
rm -rf "$R/HangarDive.app" $D/HangarDive.dmg $D/HangarDive.zip $D/update.json $D/SHA256SUMS
V=$(plutil -extract version raw -o - package.json); ID="${BUNDLE_ID:-com.solutionpilots.hangardive${TEST_BUILD:+.test}}"; GH=https://github.com/solutionpilots/hangardive/releases
export FEED="${FEED:-$GH/latest/download/update.json}"; DOWNLOAD="${DOWNLOAD:-$GH/download/v$V}"
echo "$V" | grep -qxE '[0-9]+\.[0-9]+\.[0-9]+' || { echo "the version has to be like 1.2.3" >&2; exit 1; }
if [ -n "$BUILT" ]; then
  : "${SIGN:?}"; mkdir "$T/out"; ditto "$BUILT" "$T/out/HangarDive.app"
  [ "$(plutil -extract CFBundleShortVersionString raw -o - "$T/out/HangarDive.app/Contents/Info.plist") $(plutil -extract CFBundleIdentifier raw -o - "$T/out/HangarDive.app/Contents/Info.plist")" = "$V $ID" ] || { echo "$BUILT is something else" >&2; exit 1; }
  scripts/sign-app.sh "$T/out/HangarDive.app"
elif [ -n "$SIGN" ]; then scripts/make-app.sh "$T/out" >/dev/null; else
# An ad hoc signature with the hardened runtime: the export keeps runtime and entitlements and replaces only who signed.
SIGN=- scripts/make-app.sh "$X/Products/Applications" >/dev/null
cat > "$X/Info.plist" <<P
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>ArchiveVersion</key><integer>2</integer><key>CreationDate</key><date>$(date -u +%Y-%m-%dT%H:%M:%SZ)</date><key>Name</key><string>HangarDive</string><key>SchemeName</key><string>HangarDive</string>
<key>ApplicationProperties</key><dict><key>ApplicationPath</key><string>Applications/HangarDive.app</string><key>Architectures</key><array><string>arm64</string></array><key>CFBundleIdentifier</key><string>$ID</string><key>CFBundleShortVersionString</key><string>$V</string><key>CFBundleVersion</key><string>$V</string><key>SigningIdentity</key><string></string><key>Team</key><string>$TEAM</string></dict></dict></plist>
P
cat > "$T/options.plist" <<P
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>method</key><string>developer-id</string><key>signingStyle</key><string>automatic</string><key>teamID</key><string>$TEAM</string><key>destination</key><string>export</string></dict></plist>
P
xcodebuild -exportArchive -archivePath "$X" -exportPath "$T/out" -exportOptionsPlist "$T/options.plist" -allowProvisioningUpdates >"$T/log" 2>&1 || { cat "$T/log" >&2; exit 1; }
fi
APP="$T/out/HangarDive.app"; codesign --verify --deep --strict "$APP"
# Every program inside has to carry the team and the hardened runtime, and the VM helper its entitlement.
bad() { echo "not signed for release: $1" >&2; exit 1; }
find "$APP" -type f -exec file -h -N -F '|' {} + > "$T/files"; grep '| *Mach-O' "$T/files" | grep -v '(for architecture' | cut -d'|' -f1 > "$T/parts"
[ "$(wc -l < "$T/parts")" -ge 10 ] || bad "too few programs found"
while read -r f; do
  codesign -dvv "$f" 2> "$T/sig" || bad "$f"
  grep -qx "TeamIdentifier=$TEAM" "$T/sig" && grep -q '^Authority=Developer ID Application: ' "$T/sig" && grep -qE 'flags=0x[0-9a-f]+\(([a-z-]+,)*runtime[,)]' "$T/sig" || bad "$f"
done < "$T/parts"
codesign -d --entitlements - --xml "$APP/Contents/Resources/app/bin/hangardive-vm" > "$T/vm.plist" 2>/dev/null
[ "$(plutil -extract 'com\.apple\.security\.virtualization' raw -o - "$T/vm.plist")" = true ] || bad "hangardive-vm lacks its entitlement"
[ -n "$TEST_BUILD" ] || node scripts/fuses.ts "$APP" --check || bad "it would run code of other programs"
[ -n "$TEST_BUILD" ] || [ ! -e "$APP/Contents/Resources/app/test-build" ] || bad "it is marked as a test build"
notarise() {
  [ "$NOTARY" != none ] || return 0
  set -f; xcrun notarytool submit "$1" --wait --output-format json $NOTARY > "$T/notary" 2> "$T/notary.err" || { cat "$T/notary" "$T/notary.err" >&2; exit 1; }; set +f
  [ "$(plutil -extract status raw -o - "$T/notary")" = Accepted ] || { cat "$T/notary" >&2; exit 1; }
}
ditto -c -k --keepParent "$APP" "$T/app.zip"; notarise "$T/app.zip"; [ "$NOTARY" = none ] || xcrun stapler staple -q "$APP"
mkdir -p "$R"; scripts/dmg.sh "$APP" "$T/HangarDive.dmg"; [ -z "$SIGN" ] || codesign -s "$SIGN" --timestamp "$T/HangarDive.dmg"
notarise "$T/HangarDive.dmg"; [ "$NOTARY" = none ] || xcrun stapler staple -q "$T/HangarDive.dmg"
# The app reads update.json, see src/app/updates.ts and "JSON" in the README of Squirrel.Mac.
ditto -c -k --sequesterRsrc --keepParent "$APP" "$T/HangarDive.zip"
SUM=$(shasum -a 256 "$T/HangarDive.zip" | cut -c1-64)
MIN=$(plutil -extract LSMinimumSystemVersion raw -o - "$APP/Contents/Info.plist")
cat > "$T/update.json" <<P
{"currentRelease":"$V","releases":[{"version":"$V","updateTo":{"version":"$V","name":"HangarDive $V","notes":"","pub_date":"$(date -u +%Y-%m-%dT%H:%M:%SZ)","minimumSystemVersion":"$MIN","sha256":"$SUM","url":"$DOWNLOAD/HangarDive.zip"}}]}
P
(cd "$T" && shasum -a 256 HangarDive.dmg HangarDive.zip update.json > SHA256SUMS)
mv "$APP" "$R/"; mv "$T/HangarDive.dmg" "$T/HangarDive.zip" "$T/update.json" "$T/SHA256SUMS" $D/; cat $D/SHA256SUMS
