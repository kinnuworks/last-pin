#!/usr/bin/env bash
# One-command rerun of the main evaluation (evidence/EVAL_PLAN.md).
set -euo pipefail
cd "$(dirname "$0")/.."
node --experimental-strip-types --no-warnings=ExperimentalWarning evidence/sim_wall.ts
for r in m2 m4 solo; do
  printf '%s own guesses, 95%% interval: ' "$r"
  python3 -I evidence/interval.py mean "evidence/results/$r.csv" own_guesses
done
printf 'm4 crew total (wall + arriving player), 95%% interval: '
python3 -I evidence/interval.py mean evidence/results/m4.csv crew_total
echo "baseline: Koyama and Lai (1993), optimal solo average on 4x6 = 5625/1296 = 4.34"
echo "commit: $(git rev-parse --short HEAD)"
