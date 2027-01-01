#!/bin/sh
# The app tests open windows and start programs by the hundreds, so they do not run by chance on a Mac somebody works at.
# Usage: scripts/test-app.sh [test files], all four without any
[ "$HANGARDIVE_TEST_WINDOWS" = 1 ] || { echo "The app tests open windows and take this Mac over for minutes, so they run on GitHub for every pull request; on a Mac nobody works at, set HANGARDIVE_TEST_WINDOWS=1." >&2; exit 1; }
cd "$(dirname "$0")/.."
[ $# -gt 0 ] || set -- test/app.test.ts test/machines-app.test.ts test/workspaces-app.test.ts test/computers-app.test.ts
# Two files at a time: each has an app of its own with its own folders.
exec scripts/test.sh "node --test --test-concurrency=2 --test-force-exit $*"
