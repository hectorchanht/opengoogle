#!/bin/bash
# DawnFind's daily map job: read every public Dawn page, build map.json, test it, push it to main.
# It runs on Dawn's own machine because realufo.org, moneyrate.lol and openmusic.lol answer 403 to GitHub's
# runners (Cloudflare Bot Fight Mode), which took half the pages out of the map.
# - Its OWN clone ($DAWNFIND_RUNNER_DIR), never a developer checkout: the board's canon search runs from one.
# - Nothing is committed unless build.js and `node test.js` both pass; the last good map stays published.
# - launchd starts it every 3 h; it does one good run a day, so a failed or slept-through run is tried again.
# .github/workflows/dawnfind-map.yml goes red when the live map is more than 3 days old.
# Installed by find/launchd/install.sh. Log: ~/Library/Logs/dawnfind-map.log
set -euo pipefail
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH"
DIR="${DAWNFIND_RUNNER_DIR:-$HOME/.local/share/dawnfind-runner}"
REMOTE="${DAWNFIND_REMOTE:-git@github-hectorchanht:hectorchanht/opengoogle.git}"
DRY="${DAWNFIND_DRY_RUN:-0}"   # 1 = build and test, but do not commit or push
EVERY=$((20 * 3600))

echo "== $(date -u +%Y-%m-%dT%H:%M:%SZ) dawnfind map (dry=$DRY)"
[ -d "$DIR/.git" ] || git clone -q "$REMOTE" "$DIR"
cd "$DIR"
git config user.name "dawnfind-map"
git config user.email "${DAWNFIND_GIT_EMAIL:-f147259@gmail.com}"
git fetch -q origin main
last=$(git log -1 --author='^dawnfind-map ' --format=%ct origin/main -- map.json)
if [ "$DRY" != 1 ] && [ -n "$last" ] && [ $(($(date +%s) - last)) -lt $EVERY ]; then echo "already run today"; exit 0; fi

for attempt in 1 2 3; do
  git fetch -q origin main
  git checkout -q -f -B main origin/main
  npm ci --prefix find --silent --no-audit --no-fund
  node find/build.js
  node test.js | grep -v '^KNOWN-BUG' | tail -3
  if [ "$DRY" = 1 ]; then echo "dry run: passed, not committing"; git diff --stat; exit 0; fi
  git add map.json
  git commit -q -m "data(map): public Dawn pages read $(date -u +%F)"
  if git push -q origin HEAD:main; then echo "pushed $(git rev-parse --short HEAD)"; exit 0; fi
  echo "push refused (attempt $attempt), starting again from origin/main"; sleep 20
done
echo "gave up after 3 attempts" >&2
exit 1
