#!/bin/sh
# Installs Rolla's Whisper speech model into a folder: downloads it from the address in
# whisper-model.conf (next to this script), checks its size and SHA-256, and only then moves it
# into place, so the app never sees a half-written or wrong file. A model that is already there
# and correct is kept. Run as root by the macOS .pkg (rolla-postinstall) and the Linux .deb (postinst);
# the Windows installer does the same in whisper-model.nsh.
#
#   install-whisper-model.sh <folder>
#
# Exits non-zero on failure, with the reason as the last line on stderr. Keep this file ASCII: without
# a UTF-8 locale, macOS's /bin/sh reads the bytes of a character such as an ellipsis after $name as
# part of the variable's name.
set -u

here=$(cd "$(dirname "$0")" && pwd)
. "$here/whisper-model.conf"

if [ $# -ne 1 ] || [ -z "$1" ]; then echo "Usage: $0 <folder>" >&2; exit 2; fi
folder=$1
model="$folder/$WHISPER_MODEL_FILE"
temporary="$model.download"
megabytes=$((WHISPER_MODEL_BYTES / 1048576))

fail() { rm -f "$temporary"; echo "Rolla: $*" >&2; exit 1; }
size_of() { wc -c < "$1" | tr -d ' '; }
sha256_of() {
  if command -v sha256sum > /dev/null 2>&1; then sha256sum "$1" | cut -d ' ' -f 1
  else shasum -a 256 "$1" | cut -d ' ' -f 1
  fi
}

if [ -f "$model" ] && [ "$(size_of "$model")" = "$WHISPER_MODEL_BYTES" ] && [ "$(sha256_of "$model")" = "$WHISPER_MODEL_SHA256" ]; then
  echo "Rolla's speech model is already installed in $folder."
  exit 0
fi

mkdir -p "$folder" || fail "Could not create $folder for the speech model."
rm -f "$temporary"
echo "Downloading Rolla's speech model ($megabytes MB) from ${WHISPER_MODEL_URL}..."
if command -v curl > /dev/null 2>&1; then
  curl --fail --location --silent --show-error --retry 3 --connect-timeout 30 --output "$temporary" "$WHISPER_MODEL_URL" ||
    fail "Could not download the speech model ($megabytes MB) from $WHISPER_MODEL_URL. Check the internet connection and install Rolla again."
elif command -v wget > /dev/null 2>&1; then
  wget --quiet --tries=3 --timeout=30 --output-document="$temporary" "$WHISPER_MODEL_URL" ||
    fail "Could not download the speech model ($megabytes MB) from $WHISPER_MODEL_URL. Check the internet connection and install Rolla again."
else
  fail "Installing Rolla's speech model needs curl or wget. Install one of them, then install Rolla again."
fi

received=$(size_of "$temporary")
[ "$received" = "$WHISPER_MODEL_BYTES" ] ||
  fail "The speech model download stopped at $received of $WHISPER_MODEL_BYTES bytes. Install Rolla again to retry."
actual=$(sha256_of "$temporary")
[ "$actual" = "$WHISPER_MODEL_SHA256" ] ||
  fail "The downloaded speech model did not match its checksum (expected $WHISPER_MODEL_SHA256, got $actual), so it was deleted. Install Rolla again to retry."

chmod 644 "$temporary" && mv -f "$temporary" "$model" || fail "Could not move the speech model into $folder."
echo "Installed Rolla's speech model in $folder."
