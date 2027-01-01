#!/bin/bash
# Install the daily map job as a LaunchAgent (every 3 h; the script itself does one good run a day).
#   find/launchd/install.sh             install or update, and start it
#   find/launchd/install.sh uninstall   stop it and take the agent away (the clone stays)
set -euo pipefail
LABEL=app.dawnstudio.dawnfind-map
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"; LOG="$HOME/Library/Logs/dawnfind-map.log"
DIR="${DAWNFIND_RUNNER_DIR:-$HOME/.local/share/dawnfind-runner}"
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
if [ "${1:-}" = uninstall ]; then rm -f "$PLIST"; echo "removed $LABEL"; exit 0; fi
[ -d "$DIR/.git" ] || git clone -q "${DAWNFIND_REMOTE:-git@github-hectorchanht:hectorchanht/opengoogle.git}" "$DIR"
cat > "$PLIST" <<P
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>$LABEL</string>
<key>ProgramArguments</key><array><string>/bin/bash</string><string>$DIR/find/run-local.sh</string></array>
<key>StartInterval</key><integer>10800</integer>
<key>RunAtLoad</key><true/>
<key>StandardOutPath</key><string>$LOG</string>
<key>StandardErrorPath</key><string>$LOG</string>
</dict></plist>
P
plutil -lint -s "$PLIST"
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "installed $LABEL; log $LOG"
