#!/bin/bash
# Sets a throwaway Mac up like one at home and runs mac.swift on it.
#
#   scripts/install-walkthrough/mac.sh walkthrough
#   scripts/install-walkthrough/mac.sh walkthrough dist/Rolla-1.2.3-mac-arm64.dmg
#
# The second way tests an installer that isn't public yet: marked as downloaded, as Safari would.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); out=${1:-walkthrough}; installer=${2:-}; website=https://rolla.one/
mkdir -p "$out"; work=$(mktemp -d); trap 'rm -rf "$work"; kill %1 2>/dev/null || true' EXIT

# Copies of Rolla launched here must not reach the live server: an address nothing answers on, not
# "off", so Rolla still shows the screens that depend on having a server.
launchctl setenv ROLLA_CREDITS_URL http://127.0.0.1:9; launchctl setenv ROLLA_CRASH_REPORTS_OFF 1; launchctl setenv ROLLA_DISABLE_UPDATES 1

swiftc -O -o "$work/walkthrough" "$here/mac.swift"

if [ -n "$installer" ]; then
  cp "$installer" ~/Downloads/
  xattr -w com.apple.quarantine "0083;$(printf %x "$(date +%s)");Safari;" ~/Downloads/"$(basename "$installer")"
  "$work/walkthrough" "$out" installer
  exit
fi

# The website counts clicks on Download, but not from a browser that calls itself a bot. Safari's
# answer is checked here; if it will not change its name, the file is opened from GitHub instead.
defaults write com.apple.Safari CustomUserAgent -string "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15 RollaInstallTestBot" || true
node -e 'require("http").createServer((q, r) => { if (q.url === "/") console.log(q.headers["user-agent"]); r.end("<title>Ready</title>") }).listen(8123, "127.0.0.1")' > "$work/agent" &
sleep 1; open -a Safari http://127.0.0.1:8123/; for _ in $(seq 20); do [ -s "$work/agent" ] && break; sleep 1; done
instead=()
if ! grep -q RollaInstallTestBot "$work/agent"; then
  echo "Safari kept its own name ($(cat "$work/agent")): downloading from GitHub, so the click is not counted."
  instead=("$(gh release view --repo "${GITHUB_REPOSITORY:-bedeho/rolla}" --json assets --jq '.assets[].url' | grep -- '-mac-arm64\.dmg$')")
fi
"$work/walkthrough" "$out" "$website" ${instead[@]+"${instead[@]}"}
