#!/bin/sh
# Measures one pair of local models with the fixed jobs, on a Mac with nothing else running:
#   test/jobs/local.sh ACTS CHECKS [RUNS [HOURS]]      for example: test/jobs/local.sh qwen3.8:latest d3.1-nano:latest 3
# It may run with nobody there, so what it cannot see stops it, also a command that gives no answer. It starts only with 70 % of the memory free and no model
# loaded, holds the lock of the app tests and stops below 25 % free, at 4 GB more swap or after HOURS, 8 if not given. See docs/development/testing.md.
usage() { echo "usage: test/jobs/local.sh ACTS CHECKS [RUNS [HOURS]]" >&2; exit 2; }
[ $# -ge 2 ] || usage
cd "$(dirname "$0")/../.." || exit 1
acts=$1 checks=$2 runs=${3:-3} lock=${HD_LOCK:-/tmp/hd-uitest.lock} dir=${HD_OUT:-.work} every=${HD_EVERY:-4} grace=${HD_GRACE:-20} seconds=${HD_LIMIT:-5}
export OLLAMA_HOST=127.0.0.1:11434      # the ollama command and the jobs speak to the same Ollama
url=http://$OLLAMA_HOST/v1
number() { case $1 in ''|*[!0-9]*) return 1 ;; esac; }
hours=${4:-8}; number "$hours" || usage
# No command of the guard waits for long: after $seconds it is ended, with all it started. KILL, as ollama ignores an alarm.
limit() { perl -e '$t = shift; $p = fork; if (!$p) { setpgrp; exec @ARGV; exit 127 } $SIG{ALRM} = sub { kill "-KILL", $p; waitpid $p, 0; exit 124 }; alarm $t; waitpid $p, 0; exit($? ? 1 : 0)' "$seconds" "$@"; }
free() { limit memory_pressure | sed -n 's/.*free percentage: *\([0-9]*\)%.*/\1/p'; }
swap() { limit sysctl -n vm.swapusage | sed -n 's/.*used = \([0-9]*\)[.0-9]*M.*/\1/p'; }
loaded() { list=$(limit ollama ps) || return 1; echo "$list" | sed 1d; }      # a line for each loaded model
image=${HD_DESKTOP:-.work/desktop.raw} bin=${HD_BIN:-.build/release}
for f in "$image" "$image.efi" "$bin/hangardive-vm" "$bin/hangardive-read"; do
  [ -f "$f" ] || { echo "$f is not there, so the desktop jobs would be left out: run scripts/build.sh and scripts/make-desktop.sh first." >&2; exit 1; }
done
[ -n "$CHROMIUM" ] || CHROMIUM=$(ls -d "$HOME"/Library/Caches/ms-playwright/chromium-*/*/*.app/Contents/MacOS/* | tail -1)
export CHROMIUM
mkdir "$lock" 2>/dev/null || { echo "Something else holds $lock." >&2; exit 1; }
job= out= least=100
gone() { ! kill -0 -"$job" 2>/dev/null; }
wait_gone() { n=0; while ! gone && [ $n -lt $((grace * 5)) ]; do sleep 0.2; n=$((n + 1)); done; gone; }
# First all processes of the run end, then the models are unloaded, and only then others may have the Mac.
end() {
  trap '' INT TERM HUP
  if [ -n "$job" ]; then
    kill -TERM -"$job" 2>/dev/null
    wait_gone || { kill -KILL -"$job" 2>/dev/null; wait_gone; }
  fi
  # Only what this run surely loaded: bench.ts writes a model down before its first call, if it was not loaded then.
  if [ -n "$out" ] && [ -s "$out.called" ]; then
    if now=$(loaded); then
      for m in "$acts" "$checks"; do
        grep -qxF -- "$m" "$out.called" && echo "$now" | awk -v m="$m" '$1 == m || $1 == m ":latest" { found = 1 } END { exit !found }' || continue
        limit ollama stop "$m" >/dev/null 2>&1 || echo "Could not unload $m, it may still be loaded." >&2
      done
    else
      echo "ollama ps does not answer, so nothing is unloaded. These may still be loaded: $(tr '\n' ' ' < "$out.called")" >&2
    fi
  fi
  [ -z "$out" ] || rm -f "$out.called"
  if [ -n "$out" ] && [ -f "$out" ]; then
    node -e 'const fs = require("fs"), [f, n] = process.argv.slice(1); fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, "utf8")), leastFree: Number(n) }, null, 1))' "$out" "$least"
    printf 'Least memory free: %s %%. Results: %s\nLoaded now:\n%s\n' "$least" "$out" "$(limit ollama ps || echo 'ollama ps does not answer')"
  fi
  if [ -z "$job" ] || gone; then rmdir "$lock"; else echo "Processes of this run still live (group $job), so $lock stays." >&2; fi
}
trap end EXIT; trap 'exit 130' INT TERM HUP
at=$(free) before=$(swap)
number "$at" && number "$before" || { echo "Cannot read how much memory is free or swapped, so nothing starts." >&2; exit 1; }
[ "$at" -ge 70 ] || { echo "Only $at % of the memory is free, it takes 70 % to start." >&2; exit 1; }
now=$(loaded) || { echo "ollama ps does not answer, so nothing starts." >&2; exit 1; }
[ -z "$now" ] || { echo "A model is loaded already, see: ollama ps" >&2; exit 1; }
mkdir -p "$dir"
out=$dir/jobs-$(echo "$acts+$checks" | tr ':/' '--')-$(date +%Y%m%d-%H%M%S).json
echo "The run stops after $hours hours, if it has not ended by then."
started=$(date +%s)
set -m      # the jobs get a process group of their own, so that all of it can be stopped
HD_CALLED="$out.called" scripts/test.sh "node test/jobs/bench.ts --pay --times $runs --save '$out' --acts 'ollama $url $acts' --checks 'ollama $url $checks decides'" &
job=$!
while kill -0 "$job" 2>/dev/null; do
  sleep "$every"
  [ $(($(date +%s) - started)) -lt $((hours * 3600)) ] || { echo "Stopped: the run took longer than $hours hours." >&2; exit 3; }
  now=$(free) used=$(swap)
  number "$now" && number "$used" || { echo "Stopped: cannot read the memory any more." >&2; exit 3; }
  [ "$now" -ge "$least" ] || least=$now
  [ "$now" -ge 25 ] && [ $((used - before)) -lt 4096 ] || { echo "Stopped: $now % of the memory free, swap $((used - before)) MB more than at the start." >&2; exit 3; }
  loaded >/dev/null || { echo "Stopped: cannot ask Ollama any more." >&2; exit 3; }      # after the memory: an Ollama that is slow to answer holds up nothing
done
wait "$job"
