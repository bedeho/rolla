#!/bin/bash
# Trial: what a visitor's first install looks like on a GitHub Mac.
out="$PWD/pictures"; mkdir -p "$out"; n=0
shot() { n=$((n+1)); f=$(printf '%s/%02d-%s.png' "$out" $n "$1"); screencapture -x "$f"; echo "--- picture $f"; tree; }
tree() { osascript - <<'AS' 2>&1 | head -150
set report to ""
tell application "System Events"
  repeat with p in (every process whose visible is true or name is in {"CoreServicesUIAgent", "UserNotificationCenter", "SecurityAgent"})
    try
      repeat with w in windows of p
        set report to report & "WINDOW [" & (name of w as text) & "] process=" & (name of p) & " " & (subrole of w as text) & linefeed
        if name of p is not "Safari" and name of p is not "Finder" then
          repeat with e in (entire contents of w)
            try
              set report to report & "    " & (role of e) & " [" & (name of e as text) & "] value=" & (value of e as text) & linefeed
            end try
          end repeat
        end if
        repeat with s in sheets of w
          repeat with e in (entire contents of s)
            try
              set report to report & "    SHEET " & (role of e) & " [" & (name of e as text) & "]" & linefeed
            end try
          end repeat
        end repeat
      end repeat
    end try
  end repeat
end tell
return report
AS
}
sw_vers; csrutil status; spctl --status; id -un; system_profiler SPDisplaysDataType | grep -i resolution
launchctl setenv ROLLA_CREDITS_URL off; launchctl setenv ROLLA_CRASH_REPORTS_OFF 1; launchctl setenv ROLLA_DISABLE_UPDATES 1
shot desktop
open -a Safari https://rolla.one/; sleep 15; shot website
osascript -e 'tell application "Safari" to activate' -e 'tell application "Safari" to set bounds of front window to {0, 25, 1500, 900}'; sleep 2
osascript -e 'tell application "Safari" to do JavaScript "document.querySelector(\"[data-download=primary]\").href" in front document'
osascript <<'AS'
tell application "System Events" to tell process "Safari"
  repeat with e in (entire contents of front window)
    try
      if role of e is "AXLink" and (description of e contains "Download for Mac" or name of e contains "Download for Mac") then
        set {x, y} to position of e
        set {w, h} to size of e
        log "link at " & x & "," & y & " " & w & "x" & h
        click at {x + w / 2, y + h / 2}
        exit repeat
      end if
    end try
  end repeat
end tell
AS
sleep 5; shot safari-after-click
osascript -e 'tell application "System Events" to tell process "Safari" to click (first button of (first sheet of front window) whose name is "Allow")'
for i in $(seq 60); do ls ~/Downloads/Rolla-*.dmg >/dev/null 2>&1 && break; sleep 3; done
ls -la@ ~/Downloads; shot safari-downloaded
dmg=$(ls ~/Downloads/Rolla-*.dmg 2>/dev/null | head -1)
if [ -z "$dmg" ]; then
  echo "Safari did not download it: fetching it and marking it as downloaded."
  url=$(gh release view --repo bedeho/rolla --json assets --jq '.assets[].url' | grep -- "-mac-$(uname -m | sed 's/x86_64/x64/').dmg$"); dmg=~/Downloads/$(basename "$url"); curl -fsSL -o "$dmg" "$url"
  xattr -w com.apple.quarantine "0083;$(printf %x $(date +%s));Safari;$(uuidgen)" "$dmg"
fi
xattr -l "$dmg"; open "$dmg"; sleep 20; shot dmg-window; ls /Volumes
cat > drag.js <<'JS'
ObjC.import('CoreGraphics')
function run([x1, y1, x2, y2]) {
  const post = (type, x, y) => { $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent($(), type, { x, y }, 0)); delay(0.03) }
  const [a, b, c, d] = [x1, y1, x2, y2].map(Number)
  post(5, a, b); delay(0.5); post(1, a, b); delay(0.6)
  for (let i = 1; i <= 40; i++) post(6, a + (c - a) * i / 40, b + (d - b) * i / 40)
  delay(1); post(2, c, d)
}
JS
bounds=$(osascript -e 'tell application "Finder" to get bounds of front window' | tr -d ' '); echo "bounds $bounds"
osascript -e 'tell application "Finder" to get {name, position} of every item of front window'
IFS=, read -r L T R B <<<"$bounds"
osascript -l JavaScript drag.js $((L+160)) $((T+28+212)) $((L+440)) $((T+28+212)); sleep 3; shot dragging-copy
for i in $(seq 40); do [ -d /Applications/Rolla.app ] && break; sleep 2; done; sleep 15; ls -ld /Applications/Rolla.app; xattr -l /Applications/Rolla.app | head; shot copied
[ -d /Applications/Rolla.app ] || { echo "The drag did not copy it; using Finder."; osascript -e 'tell application "Finder" to duplicate item "Rolla.app" of front window to folder "Applications" of startup disk'; }
open /Applications/Rolla.app & sleep 20; shot first-open
osascript -e 'tell application "System Events" to tell process "CoreServicesUIAgent" to click (first button of front window whose name is "Open")'
sleep 20; shot rolla-open
osascript -e 'tell application "System Events" to tell process "Rolla" to get entire contents of front window' | head -c 3000
tail -40 ~/Library/Application\ Support/Rolla/logs/main.log
exit 0
