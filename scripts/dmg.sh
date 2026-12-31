#!/bin/sh
# Packs an app into a DMG whose window shows where to drag it. Usage: scripts/dmg.sh APP FILE
# scripts/dmg/window.dmg is that window without the app. Finder finds the picture only on the volume it was set on, so the app is copied into it. How to change it: docs/development/releasing.md
set -e
cd "$(dirname "$0")/.."
T=$(mktemp -d); on=
# `on` is the disk behind the volume. It can still be there when macOS has taken the volume away already: then its folder is no name for it any more.
into() { on=$(hdiutil attach -nobrowse -mountpoint "$T/volume" "$@" | grep -oE '^/dev/disk[0-9]+' | head -1); [ -n "$on" ]; }
gone() { hdiutil info > "$T/disks" && ! grep -qE "^$on[[:space:]]" "$T/disks"; }
out() { hdiutil detach -quiet "$@" "$on" || gone && on=; }
# A volume that is still there is not deleted with the folder.
trap '[ -z "$on" ] || out -force || true; mount | grep -qF "$T/volume " || rm -rf "$T"' EXIT
trap 'exit 130' INT TERM HUP
hdiutil convert -quiet scripts/dmg/window.dmg -format UDRW -o "$T/new.dmg"
hdiutil resize -size "$(($(du -sm "$1" | cut -f1) * 5 / 4 + 50))m" "$T/new.dmg"
mkdir "$T/volume"; into "$T/new.dmg"
ditto "$1" "$T/volume/HangarDive.app"; rm -rf "$T/volume/.fseventsd" "$T/volume/.Trashes"
# Spotlight or a virus scanner may still be looking at it, on a busy computer for longer than a few seconds.
for i in $(seq 1 30); do out && break; sleep 2; done
# Everything is written by now, so it can be taken away from a program that does not let go. The check below would find a damaged app.
[ -z "$on" ] || { echo "the volume of the DMG is still in use, by:" >&2; lsof +f -- "$T/volume" >&2 || true; sync; out -force; }
rm -f "$2"; hdiutil convert -quiet "$T/new.dmg" -format ULFO -o "$2"
# What is in the DMG is what went in: content, rights, where links lead, and the signature if there was one.
into -readonly "$2"; IN="$T/volume/HangarDive.app"
list() { (cd "$1" && { find . -exec stat -f '%N %Sp %Y' {} +; find . -type f -exec shasum -a 256 {} +; } | sort) > "$2"; }
list "$1" "$T/before"; list "$IN" "$T/after"
{ cmp "$T/before" "$T/after" && [ -s "$T/after" ] && { ! codesign --verify --deep --strict "$1" 2>/dev/null || codesign --verify --deep --strict "$IN"; }; } >&2 || { rm -f "$2"; echo "the app in the DMG is not the one that went in" >&2; exit 1; }
for i in $(seq 1 30); do out && break; sleep 2; done; [ -z "$on" ] || out -force
