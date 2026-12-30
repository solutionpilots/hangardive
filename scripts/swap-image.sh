#!/bin/sh
# Puts a whole new image, the folder "next", in the place of the one in use. make-image.sh ends with this.
# If it is cut short at any step, what is not moved yet is still in "next": run again, it does the rest. The app does so by itself.
set -e
trap '' INT TERM HUP
cd "$(dirname "$0")/.."
W=${HD_WORK:-.work}
# "version" goes first and comes last: run-vm.sh relies on it. It stays in "next" until all is done, and is read before the old one goes:
# after a crash of the app two of these may run at once, and whichever ends last leaves a whole image.
if [ -f "$W/next/version" ]; then
  v=$(cat "$W/next/version"); [ -n "$v" ]
  rm -f "$W/version"
  for f in base.raw base.raw.efi built; do [ ! -f "$W/next/$f" ] || mv -f "$W/next/$f" "$W/$f"; done
  echo "$v" > "$W/version.$$"; mv -f "$W/version.$$" "$W/version"
fi
rm -rf "$W/next"
