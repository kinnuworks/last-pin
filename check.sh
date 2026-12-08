#!/usr/bin/env bash
# The checks that prove this project works: tests, typecheck, and the end-to-end script
# that walks the demo path in a real browser against the real API, recording a screen
# video of it. Exits non-zero when anything fails.
#
# Keep it fast enough to run often (a few minutes at most), stop any server it starts
# before it exits, and never make a check pass by skipping, weakening or special-casing it.
set -euo pipefail
cd "$(dirname "$0")"

mkdir -p .kit/logs
run() { local name=$1; shift; if ! "$@" > ".kit/logs/check-$name.log" 2>&1; then echo "FAIL: $name (see .kit/logs/check-$name.log)"; tail -n 20 ".kit/logs/check-$name.log"; exit 1; fi; echo "ok: $name"; }

run unit npm run -s test:unit
run types npm run -s test:types
run lint npm run -s lint
run build ./heavy.sh npx vite build
# Demo path in a real browser on the local harness (real routes, in-memory Redis).
# Stops any harness it started; the last-pin test records the rough-cut video.
# Only the harness on this check's own port: other sessions' harnesses (design previews, bug checks) keep running.
stop_harness() { lsof -ti tcp:5178 -sTCP:LISTEN 2>/dev/null | xargs kill 2>/dev/null || true; }
stop_harness
run e2e npx playwright test
stop_harness
latest=$(ls -t .kit/shots/pw/*last-pin*/video.webm 2>/dev/null | head -n 1 || true)
if [ -n "$latest" ]; then cp "$latest" .kit/shots/rough-cut.webm; echo "ok: rough cut .kit/shots/rough-cut.webm"; fi

# Evidence labels: once evidence/EVAL_PLAN.md exists, the public text (README, submission text,
# video script) must label every evidence claim for its kind.
if [ -f evidence/EVAL_PLAN.md ] && [ -f evidence_lint.py ]; then
  python3 -I evidence_lint.py
fi

echo "check.sh: all checks passed"
