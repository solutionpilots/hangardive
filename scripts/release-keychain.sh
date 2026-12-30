#!/bin/sh
# Puts the signing certificate into a keychain of its own, for a machine that is thrown away afterwards, such as a runner of GitHub.
# Usage: P12=BASE64 P12_PASSWORD=… scripts/release-keychain.sh FILE.keychain-db      To undo: security delete-keychain FILE.keychain-db
set -e
: "${P12:?}" "${P12_PASSWORD:?}" "${1:?}"
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT; umask 077; PW=$(openssl rand -hex 24)
printf %s "$P12" | base64 -D > "$T/certificate.p12"
security create-keychain -p "$PW" "$1"; security set-keychain-settings -lut 3600 "$1"; security unlock-keychain -p "$PW" "$1"
security import "$T/certificate.p12" -k "$1" -f pkcs12 -P "$P12_PASSWORD" -T /usr/bin/codesign >/dev/null
# Without this macOS asks in a window whether codesign may use the key.
security set-key-partition-list -S apple-tool:,apple: -s -k "$PW" "$1" >/dev/null
# In front of the others, which stay.
security list-keychains -d user | sed -E 's/^ *"(.*)"$/\1/' > "$T/list"
set -- "$1"; while IFS= read -r k; do set -- "$@" "$k"; done < "$T/list"
security list-keychains -d user -s "$@"
