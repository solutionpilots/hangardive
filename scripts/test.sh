#!/bin/sh
# Runs a test command with a temporary folder of its own and deletes it afterwards: every browser start leaves a profile behind.
export TMPDIR="$(mktemp -d /tmp/hdt.XXXXXX)" PYTHONDONTWRITEBYTECODE=1
trap 'rm -rf "$TMPDIR" 2>/dev/null || { sleep 1; rm -rf "$TMPDIR"; }' EXIT
sh -c "$1"
