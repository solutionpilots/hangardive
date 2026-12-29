#!/bin/sh
# Builds the VM tool and signs it for this Mac.
set -e
cd "$(dirname "$0")/.."
swift build -c release
codesign -f -s - --entitlements scripts/vm.entitlements .build/release/hangardive-vm
