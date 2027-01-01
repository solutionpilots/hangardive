#!/bin/sh
# The app tests open windows and start programs by the hundreds, so they do not run by chance on a Mac somebody works at.
# Usage: scripts/test-app.sh [test files], all four without any
[ "$HANGARDIVE_TEST_WINDOWS" = 1 ] || { echo "The app tests open windows and take this Mac over for minutes, so they run on GitHub for every pull request; on a Mac nobody works at, set HANGARDIVE_TEST_WINDOWS=1." >&2; exit 1; }
cd "$(dirname "$0")/.."
# Without files: all of them, or with PART=1/2 or 2/2 one half, as GitHub splits them between two computers. A new app test goes into one of the two.
ONE="test/app.test.ts" TWO="test/machines-app.test.ts test/workspaces-app.test.ts test/computers-app.test.ts"
[ $# -gt 0 ] || case "${PART:-}" in
  "") set -- $ONE $TWO ;;
  1/2) set -- $ONE ;;
  2/2) set -- $TWO ;;
  *) echo "PART has to be 1/2 or 2/2" >&2; exit 1 ;;
esac
# One file after the other: side by side, two apps on one of GitHub's Macs did not finish.
exec scripts/test.sh "node --test --test-concurrency=1 --test-force-exit $*"
