#!/bin/sh
# Packs an app into a DMG whose window shows where to drag it. Usage: scripts/dmg.sh APP FILE
# scripts/dmg/window.dmg is that window without the app. Finder finds the picture only on the volume it was set on, so the app is copied into it. How to change it: docs/development/releasing.md
set -e
cd "$(dirname "$0")/.."
T=$(mktemp -d); on=
# A volume that is still there is not deleted with the folder.
trap '[ -z "$on" ] || hdiutil detach -quiet -force "$T/volume" || true; mount | grep -qF "$T/volume " || rm -rf "$T"' EXIT
trap 'exit 130' INT TERM HUP
hdiutil convert -quiet scripts/dmg/window.dmg -format UDRW -o "$T/new.dmg"
hdiutil resize -size "$(($(du -sm "$1" | cut -f1) * 5 / 4 + 50))m" "$T/new.dmg"
mkdir "$T/volume"; on=1; hdiutil attach -quiet -nobrowse -mountpoint "$T/volume" "$T/new.dmg"
ditto "$1" "$T/volume/HangarDive.app"; rm -rf "$T/volume/.fseventsd" "$T/volume/.Trashes"
# Spotlight or a virus scanner may still be looking at it, on a busy computer for longer than a few seconds.
for i in $(seq 1 60); do hdiutil detach -quiet "$T/volume" && on= && break; sleep 2; done
[ -z "$on" ] || { echo "the volume of the DMG is still in use, by:" >&2; lsof +f -- "$T/volume" >&2 || true; exit 1; }
rm -f "$2"; hdiutil convert -quiet "$T/new.dmg" -format ULFO -o "$2"
