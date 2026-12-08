#!/usr/bin/env bash
# Every state of the card and the game, from the design dev server (port 5179).
set -u
S=~/.claude/skills/hackathon-design/scripts/shoot.mjs
B=http://127.0.0.1:5179; H=http://127.0.0.1:5188
out=${OUT:-design/shots/after}; mkdir -p "$out"
for st in ${STATES:-fresh mid nearly opened out allopen deep yesterday loading error}; do
  curl -s "$H/harness/reset?state=$st" > /dev/null
  q="state=$st"; [ "$st" = yesterday ] && q="state=yesterday&view=yesterday"
  node $S shot "$B/splash.html?state=$st" "$out/card-$st.png" --size 412x320 --wait 1200 > /dev/null 2>&1
  node $S shot "$B/game.html?$q" "$out/game-$st.png" --size 412x860 --wait 1200 > /dev/null 2>&1
done
echo done
