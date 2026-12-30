#!/bin/sh
# Builds the VM tool and signs it for this Mac.
set -e
cd "$(dirname "$0")/.."
swift build -c release
clang -O2 -fobjc-arc -fvisibility=hidden -bundle -undefined dynamic_lookup -framework AppKit -arch arm64 -mmacosx-version-min=15.0 -o .build/release/hangardive-panel.node Sources/panel/panel.m
codesign -f -s - --entitlements scripts/vm.entitlements .build/release/hangardive-vm
