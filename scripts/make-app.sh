#!/bin/sh
# Builds HangarDive.app with everything in it: code, guest files, the two macOS programs. The VM image is made on the first start.
# Usage: scripts/make-app.sh [FOLDER]      default: /Applications
# FEED: the address where the app looks for new versions. Without it the app does not update itself. See make-release.sh.
# SIGN: a signing identity for other Macs, such as "Developer ID Application: …". Without it the app is signed for this Mac only.
# TEST_BUILD=1: for test/packed.mjs, test/update.mjs and make-pictures.mjs, which drive the app through --inspect. It gets another bundle ID, so that it is never taken for HangarDive or an update of it.
set -e
cd "$(dirname "$0")/.."
APP="${1:-/Applications}/HangarDive.app"; T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
V=$(/usr/bin/plutil -extract version raw -o - package.json); OWN=com.solutionpilots.hangardive; ID=${BUNDLE_ID:-$OWN${TEST_BUILD:+.test}}
[ -z "$TEST_BUILD" ] || [ "$ID" != $OWN ] || { echo "a test build needs another BUNDLE_ID" >&2; exit 1; }
scripts/build.sh >/dev/null
scripts/build-parakeet.sh >/dev/null
# npm install does not bring Electron itself, it comes with its first use.
[ -d node_modules/electron/dist/Electron.app ] || node node_modules/electron/install.js
cp -Rc node_modules/electron/dist/Electron.app "$T/HangarDive.app"; C="$T/HangarDive.app/Contents"; A="$C/Resources/app"
[ -n "$TEST_BUILD" ] || node scripts/fuses.ts "$T/HangarDive.app"
mkdir "$T/i.iconset"
for n in 16 32 128 256 512; do
  sips -z $n $n assets/icon.png --out "$T/i.iconset/icon_${n}x${n}.png" >/dev/null
  sips -z $((n*2)) $((n*2)) assets/icon.png --out "$T/i.iconset/icon_${n}x${n}@2x.png" >/dev/null
done
rm "$C/Resources/electron.icns" "$C/Resources/default_app.asar"; iconutil -c icns "$T/i.iconset" -o "$C/Resources/HangarDive.icns"
mv "$C/MacOS/Electron" "$C/MacOS/HangarDive"
set_() { /usr/libexec/PlistBuddy -c "Set :$1 $2" "$C/Info.plist"; }
set_ CFBundleExecutable HangarDive; set_ CFBundleName HangarDive; set_ CFBundleDisplayName HangarDive; set_ CFBundleIconFile HangarDive.icns; set_ CFBundleIdentifier $ID
set_ CFBundleShortVersionString "$V"; set_ CFBundleVersion "$V"; set_ LSMinimumSystemVersion 15.0
# The app itself never uses these. The pages run in the VM.
for k in NSCameraUsageDescription NSBluetoothAlwaysUsageDescription NSBluetoothPeripheralUsageDescription NSAudioCaptureUsageDescription; do /usr/libexec/PlistBuddy -c "Delete :$k" "$C/Info.plist" 2>/dev/null || true; done
# Voice input: the small program hangardive-voice records, and macOS asks in the name of the app. The pages of the app itself are refused, see core/voice.ts.
set_ NSMicrophoneUsageDescription "HangarDive listens only while you speak a job or an instruction into the text field."
# macOS asks the person once before the app may reach their internal network, and shows this sentence.
/usr/libexec/PlistBuddy -c "Add :NSLocalNetworkUsageDescription string Machines and the browser reach your internal network only if you chose that for them in the settings. A connected computer is reached at the address you entered." "$C/Info.plist"
# The same two in German, from the catalogue. macOS takes them on a Mac set to German.
mkdir -p "$C/Resources/de.lproj"
node -e 'import("./src/text/infoplist.ts").then((m) => process.stdout.write(m.infoPlist()))' > "$C/Resources/de.lproj/InfoPlist.strings"
# An old version with a known fault, signed as it is, must not be passed off as an update.
/usr/libexec/PlistBuddy -c "Add :ElectronSquirrelPreventDowngrades bool true" "$C/Info.plist"
mkdir -p "$A/bin" "$A/scripts"
[ -z "$FEED" ] || printf '%s\n' "$FEED" > "$A/update-feed"
# What tells the app to keep the debugging switches, see src/app/packaged.ts.
[ -z "$TEST_BUILD" ] || : > "$A/test-build"
cp -R src guest assets package.json package-lock.json "$A/"; cp scripts/make-image.sh scripts/provision.sh scripts/swap-image.sh scripts/run-vm.sh scripts/hangardive-mcp "$A/scripts/"
[ ! -f scripts/make-desktop.sh ] || cp scripts/make-desktop.sh "$A/scripts/"
for b in hangardive-vm hangardive-read hangardive-remote hangardive-voice hangardive-parakeet hangardive-panel.node HangarDive; do cp ".build/release/$b" "$A/bin/"; done
# Debug symbols name the folder it was built in.
strip -S "$A"/bin/hangardive-vm "$A"/bin/hangardive-read "$A"/bin/hangardive-remote "$A"/bin/hangardive-voice "$A"/bin/hangardive-parakeet "$A"/bin/hangardive-panel.node "$A"/bin/HangarDive
# A program that the code starts but the package lacks would show only in the middle of a job.
for b in $(grep -rhoE 'bin, "[A-Za-z.-]+"' src | cut -d'"' -f2 | sort -u); do [ -x "$A/bin/$b" ] || { echo "missing in the package: $b" >&2; exit 1; }; done
find "$A" -name __pycache__ -prune -exec rm -rf {} +
(cd "$A" && npm ci --omit=dev --ignore-scripts --prefer-offline --no-audit --no-fund >/dev/null)
cp node_modules/electron/dist/LICENSE "$C/Resources/LICENSE.electron.txt"; cp node_modules/electron/dist/LICENSES.chromium.html THIRD-PARTY.md "$C/Resources/"
# What is built into hangardive-parakeet.
mkdir "$C/Resources/FluidAudio"; cp -R .build/fluidaudio/FluidAudio/LICENSE .build/fluidaudio/FluidAudio/ThirdPartyLicenses "$C/Resources/FluidAudio/"
cp LICENSE "$C/Resources/LICENSE.txt"; cp NOTICE "$C/Resources/NOTICE.txt"
scripts/sign-app.sh "$T/HangarDive.app"
# Only a HangarDive is replaced, and the old one goes to the Trash.
if [ -e "$APP" ]; then [ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$APP/Contents/Info.plist")" = $ID ] || { echo "$APP is something else" >&2; exit 1; }; mv "$APP" "$HOME/.Trash/HangarDive $(date +%Y-%m-%d\ %H.%M.%S).app"; fi
mkdir -p "$(dirname "$APP")"; mv "$T/HangarDive.app" "$APP"; echo "$APP"
