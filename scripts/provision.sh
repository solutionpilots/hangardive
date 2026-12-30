#!/bin/sh
# Runs the VM that installs a system, watches its log, and says in one sentence what went wrong.
# Usage: scripts/provision.sh FOLDER MARK LOG-OF-A-FAILURE ARGUMENTS...      FOLDER/console.log is the log, MARK is the line that says all went well.
# Ends with 75 if another try with a fresh disk can help.
D=$1; MARK=$2; KEEP=$3; shift 3; LOG=$D/console.log; vm=
# Ends the VM, by force if it does not go within five seconds. Its exit code is in $code.
end() {
  kill "$vm" 2>/dev/null
  for i in 1 2 3 4 5; do kill -0 "$vm" 2>/dev/null || break; sleep 1; done
  kill -9 "$vm" 2>/dev/null; wait "$vm" 2>/dev/null; code=$?; vm=
}
trap '[ -z "$vm" ] || end' EXIT
trap 'exit 130' INT TERM HUP
rm -f "$LOG"
"${HD_BIN:-.build/release}/hangardive-vm" --provision --work "$D" "$@" > "$D/vm.txt" 2>&1 & vm=$!
ready() { grep -aq "^$MARK" "$LOG" 2>/dev/null; }
broken() { ! ready && grep -aqE 'Input/output error|I/O error, dev vd|EXT4-fs error|Remounting filesystem read-only|Read-only file system|Kernel panic' "$LOG" 2>/dev/null; }
fail() { cp "$LOG" "$KEEP" 2>/dev/null; echo "$2" >&2; exit "$1"; }
size=; quiet=0; bad=0; why=
while kill -0 "$vm" 2>/dev/null; do
  sleep "${HD_LOOK:-2}"
  now=$(wc -c < "$LOG" 2>/dev/null)
  if [ "$now" = "$size" ]; then quiet=$((quiet + 1)); else quiet=0; size=$now; fi
  # A system whose disk fails cannot even shut down: without this the setup would stand still until the time is up.
  # One error alone proves nothing, so it gets half a minute to finish after all.
  if broken; then bad=$((bad + 1)); else bad=0; fi
  if [ "$bad" -ge 15 ]; then why=disk; break; fi
  # One large package on a slow line prints nothing for a while.
  if [ "$quiet" -ge 600 ]; then why=still; break; fi
done
if [ -n "$why" ]; then end; else wait "$vm"; code=$?; vm=; fi
[ "$code" = 0 ] && ready && exit 0
[ "$(df -Pk "$D" | awk 'END {print $4}')" -ge 1000000 ] || fail 1 "This Mac has no free space left. Make some room and try again."
if broken; then why=disk; fi
case $why in
  disk) fail 75 "The disk of the virtual machine had an error while the system was installed.";;
  still) fail 75 "The installation stood still for 20 minutes.";;
esac
[ "$code" != 2 ] || fail 1 "The installation took too long. Check the internet connection."
[ "$code" = 0 ] || fail 75 "The virtual machine ended early. $(grep -a '^error' "$D/vm.txt" | tail -1 | cut -c1-150)"
! grep -aqE 'Failed to fetch|Temporary failure resolving|Could not resolve|Could not connect' "$LOG" || fail 75 "Some packages could not be downloaded. Check the internet connection."
fail 75 "The system in the virtual machine was not installed completely."
