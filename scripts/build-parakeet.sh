#!/bin/sh
# Builds hangardive-parakeet, the speech recognition with Parakeet, into .build/release.
# It fetches the source of one FluidAudio commit, checks it, and takes the prebuilt binary out of it, which HangarDive does not need.
# FLUIDAUDIO: a folder that already holds that source, instead of fetching it.
set -e
cd "$(dirname "$0")/.."
COMMIT=7e73ea3099706a21cf06e478c4440d1e9cdd0830      # v0.18.8
# The checksum over every file of that commit. Whatever is kept here or handed in counts only if it has exactly these files.
FILES=f247dc074960ee7a62618b729b6a96ca1d9e3aab885dba84bfe4d1ce9c765189
SRC=.build/fluidaudio/source; D=.build/fluidaudio/FluidAudio
sum() { [ -d "$1" ] && [ -z "$(find "$1" -path "$1/.git" -prune -o ! -type f ! -type d -print)" ] && (cd "$1" && find . -path ./.git -prune -o -type f -print0 | LC_ALL=C sort -z | xargs -0 shasum -a 256 | shasum -a 256 | cut -d' ' -f1); }
if [ -n "$FLUIDAUDIO" ]; then rm -rf "$SRC"; mkdir -p "$SRC"; cp -Rp "$FLUIDAUDIO/." "$SRC/"
elif [ "$(sum "$SRC")" != $FILES ]; then
  rm -rf "$SRC"; mkdir -p "$SRC"
  git -C "$SRC" init -q; git -C "$SRC" fetch -q --depth 1 https://github.com/FluidInference/FluidAudio $COMMIT
  [ "$(git -C "$SRC" rev-parse FETCH_HEAD)" = $COMMIT ] || { echo "that is not the commit $COMMIT" >&2; exit 1; }
  git -C "$SRC" checkout -q FETCH_HEAD
fi
[ "$(sum "$SRC")" = $FILES ] || { echo "$SRC does not hold the source of commit $COMMIT" >&2; exit 1; }
# What is compiled is a fresh copy of the checked source, with the same times, so that nothing is built twice.
rm -rf "$D"; mkdir -p "$D"; cp -Rp "$SRC/." "$D/"; rm -rf "$D/.git"
rm -f "$D"/Package@swift-*.swift
# The target and the line that depends on it.
awk '/\.binaryTarget\(/ { skip = 1 } skip { if (/^        \),$/) skip = 0; next } /name: "NemoTextProcessing"/ { next } { print }' "$D/Package.swift" > "$D/Package.new"; mv "$D/Package.new" "$D/Package.swift"
! grep -qE 'binaryTarget\(|name: "NemoTextProcessing"|https://github' "$D/Package.swift" || { echo "the prebuilt target is still in Package.swift" >&2; exit 1; }
swift build -c release --package-path parakeet --scratch-path .build/parakeet
mkdir -p .build/release; cp .build/parakeet/release/hangardive-parakeet .build/release/
