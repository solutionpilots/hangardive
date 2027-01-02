#!/bin/sh
# Temporary. round.sh NAME COMMAND: one round of tests, ending well whatever comes out. Says what failed, what had to be tidied and how many copies the test of the refused key started.
name=$1; out="$RUNNER_TEMP/out-$name.txt"; export HD_TRACE="$RUNNER_TEMP/trace-$name.txt"; : >"$HD_TRACE"
perl -e 'alarm shift; exec @ARGV' 600 sh -c "$2" >"$out" 2>&1; code=$?
echo "=== $name: exit $code, $(grep -E '^# (tests|pass|fail|skipped) ' "$out" | tr '\n' ' ')copies started by the refused-key test: $(awk '/^start /{n++} /^TEST ENDED/{if ($0 ~ /a model that does not answer/) print n; n=0}' "$HD_TRACE" | tr '\n' ' ')"
grep -E '^not ok|^# tidied|^tidied|did not end' "$out" | cut -c1-260
grep -E 'copies [^ ]' "$HD_TRACE" | cut -c1-200 | head -5
grep -m3 -A12 '^not ok' "$out" | grep -E '^not ok|error|!==|expected|actual|Timeout' | cut -c1-220 | head -20
