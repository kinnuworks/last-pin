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
echo "secondary checks (07 Dec plan change): solo on lock 1, locks opened per day by sub size (about 2 minutes)"
node --experimental-strip-types --no-warnings=ExperimentalWarning evidence/sim_crowd.ts
printf 'solo on lock 1, guesses, 95%% interval: '
python3 -I evidence/interval.py mean evidence/results/solo_lock1.csv guesses
python3 -I - <<'PY'
import csv, collections, statistics as st
r = [int(x['guesses']) for x in csv.DictReader(open('evidence/results/solo_lock1.csv'))]
print(f'solo on lock 1: worst {max(r)} guesses; opened within 10 in {sum(x <= 10 for x in r)} of {len(r)}')
c = collections.defaultdict(list)
for x in csv.DictReader(open('evidence/results/crowd.csv')):
    c[(int(x['players']), int(x['guesses_each']), x['crowd'])].append(int(x['locks_opened']))
for k in sorted(c):
    v = c[k]
    print(f'{k[0]} players x {k[1]} guesses, {k[2]}: mean {st.mean(v):.2f} locks/day (min {min(v)}, max {max(v)}); no lock opened on {sum(a == 0 for a in v)} of {len(v)} days')
PY
echo "baseline: Koyama and Lai (1993), optimal solo average on 4x6 = 5625/1296 = 4.34"
echo "commit: $(git rev-parse --short HEAD)"
