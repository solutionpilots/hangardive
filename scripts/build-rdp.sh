#!/bin/sh
# Builds hangardive-rdp, the helper for Windows computers over RDP, into .build/release, and collects the licences of what is built into it.
# Needs Rust (https://rustup.rs). rdp/rust-toolchain.toml names the version, and Cargo.lock every library with its checksum.
set -e
cd "$(dirname "$0")/.."
command -v cargo >/dev/null || { echo "Rust is missing, see https://rustup.rs" >&2; exit 1; }
HOME_="${CARGO_HOME:-$HOME/.cargo}"; mkdir -p "$HOME_"; HOME_=$(cd "$HOME_" && pwd)      # cargo makes it only with its first use
# The program names no folder of the Mac it was built on.
(cd rdp && RUSTFLAGS="--remap-path-prefix=$HOME_=cargo --remap-path-prefix=$PWD=rdp" MACOSX_DEPLOYMENT_TARGET=15.0 cargo build --release --locked --target-dir ../.build/rdp)
mkdir -p .build/release; cp .build/rdp/release/hangardive-rdp .build/release/
node scripts/rdp-licences.ts .build/rdp/licences
