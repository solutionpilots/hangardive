#!/bin/sh
# Measures one pair of local models with the fixed jobs, on a Mac with nothing else running:
#   test/jobs/local.sh ACTS CHECKS [RUNS]      for example: test/jobs/local.sh qwen3.8:latest d3.1-nano:latest 3
# It starts only with 70 % of the memory free and no model loaded, holds the lock of the app tests and stops
# at less than 25 % free or 4 GB more swap. The results are saved after every job, see docs/development/testing.md.
[ $# -ge 2 ] || { echo "usage: test/jobs/local.sh ACTS CHECKS [RUNS]" >&2; exit 2; }
cd "$(dirname "$0")/../.." || exit 1
acts=$1 checks=$2 runs=${3:-3} lock=${HD_LOCK:-/tmp/hd-uitest.lock} url=http://127.0.0.1:11434/v1
free() { memory_pressure | sed -n 's/.*free percentage: *\([0-9]*\)%.*/\1/p'; }
swap() { sysctl -n vm.swapusage | sed 's/.*used = \([0-9]*\).*/\1/'; }
[ -f "${HD_DESKTOP:-.work/desktop.raw}" ] || { echo "No desktop image: run scripts/build.sh and scripts/make-desktop.sh first." >&2; exit 1; }
[ -n "$CHROMIUM" ] || CHROMIUM=$(ls -d "$HOME"/Library/Caches/ms-playwright/chromium-*/*/*.app/Contents/MacOS/* | tail -1)
export CHROMIUM
mkdir "$lock" 2>/dev/null || { echo "Something else holds $lock." >&2; exit 1; }
job= started= least=100 seen=
end() {
  [ -z "$job" ] || kill -TERM -"$job" 2>/dev/null
  [ -z "$started" ] || { ollama stop "$acts"; ollama stop "$checks"; } >/dev/null 2>&1
  rmdir "$lock"
  [ -z "$started" ] || printf 'Least memory free: %s %%. Loaded while the jobs ran:\n%s\nLoaded now:\n%s\n' "$least" "$seen" "$(ollama ps)"
}
trap end EXIT; trap 'exit 130' INT TERM HUP
[ "$(ollama ps | wc -l)" -le 1 ] || { echo "A model is loaded already, see: ollama ps" >&2; exit 1; }
at=$(free) before=$(swap)
[ "$at" -ge 70 ] || { echo "Only $at % of the memory is free, it takes 70 % to start." >&2; exit 1; }
mkdir -p .work
out=.work/jobs-$(echo "$acts+$checks" | tr ':/' '--')-$(date +%Y%m%d-%H%M).json
set -m      # the jobs get a process group of their own, so that all of it can be stopped
started=1
scripts/test.sh "node test/jobs/bench.ts --pay --times $runs --save '$out' --acts 'ollama $url $acts' --checks 'ollama $url $checks decides'" &
job=$!
while kill -0 $job 2>/dev/null; do
  sleep 4
  now=$(free) more=$(($(swap) - before)) models=$(ollama ps)
  [ "$(echo "$models" | wc -l)" -lt "$(echo "$seen" | wc -l)" ] || seen=$models
  [ "$now" -ge "$least" ] || least=$now
  [ "$now" -ge 25 ] && [ "$more" -le 4096 ] || { echo "Stopped: $now % of the memory free, swap $more MB more than at the start." >&2; exit 3; }
done
wait $job; code=$?; job=; exit $code
