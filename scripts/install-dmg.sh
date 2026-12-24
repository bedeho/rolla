#!/bin/sh
# Installs Rolla from a .dmg the way people do: copies the app out of it into /Applications,
# replacing any copy already there. Used by .github/workflows/release.yml.
#
#   scripts/install-dmg.sh <Rolla .dmg>
set -eu
[ $# -eq 1 ] || { echo "Usage: $0 <Rolla .dmg>" >&2; exit 2; }
mount=$(mktemp -d)
hdiutil attach "$1" -nobrowse -readonly -noautoopen -mountpoint "$mount" > /dev/null
trap 'hdiutil detach "$mount" -force > /dev/null 2>&1; rmdir "$mount"' EXIT
app=$(cd "$mount" && ls -d -- *.app)
rm -rf "/Applications/$app"
ditto "$mount/$app" "/Applications/$app"
echo "Installed $(basename "$1") into /Applications."
