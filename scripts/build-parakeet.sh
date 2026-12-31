#!/bin/sh
# Builds hangardive-parakeet, the speech recognition with Parakeet, into .build/release.
# It fetches the source of one FluidAudio commit, and takes the prebuilt binary out of it, which HangarDive does not need.
# FLUIDAUDIO: a folder that already holds that source, instead of fetching it.
set -e
cd "$(dirname "$0")/.."
COMMIT=7e73ea3099706a21cf06e478c4440d1e9cdd0830      # v0.18.8
D=.build/fluidaudio/FluidAudio
if [ "$(cat "$D/.commit" 2>/dev/null)" != $COMMIT ]; then
  rm -rf "$D"; mkdir -p "$D"
  if [ -n "$FLUIDAUDIO" ]; then cp -R "$FLUIDAUDIO/." "$D/"; else
    git -C "$D" init -q; git -C "$D" fetch -q --depth 1 https://github.com/FluidInference/FluidAudio $COMMIT; git -C "$D" checkout -q FETCH_HEAD; rm -rf "$D/.git"
  fi
  rm -f "$D"/Package@swift-*.swift
  # The target and the line that depends on it.
  awk '/\.binaryTarget\(/ { skip = 1 } skip { if (/^        \),$/) skip = 0; next } /name: "NemoTextProcessing"/ { next } { print }' "$D/Package.swift" > "$D/Package.new"; mv "$D/Package.new" "$D/Package.swift"
  ! grep -qE 'binaryTarget\(|name: "NemoTextProcessing"|https://github' "$D/Package.swift" || { echo "the prebuilt target is still in Package.swift" >&2; exit 1; }
  echo $COMMIT > "$D/.commit"
fi
swift build -c release --package-path parakeet --scratch-path .build/parakeet
mkdir -p .build/release; cp .build/parakeet/release/hangardive-parakeet .build/release/
