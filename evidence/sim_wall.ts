// Main evaluation (evidence/EVAL_PLAN.md): own guesses an arriving player needs on a
// 4x6 lock that already shows m guesses from other players, against Koyama-Lai's 4.34
// solo optimum. Uses the game's shipped engine (src/shared/engine.ts). A simulation of
// our engine: an estimate, not player behaviour.
//
//   node --experimental-strip-types evidence/sim_wall.ts   (writes evidence/results/*.csv)
import { mkdirSync, writeFileSync } from 'node:fs';
import { type Clue, type LockSpec, feedback, randomCode, remaining, seededRandom } from '../src/shared/engine.ts';

const SPEC: LockSpec = { pins: 4, symbols: 6 };
const N = 2000;
const RUNS = [
  { name: 'm2', m: 2, seed: 20261207 },
  { name: 'm4', m: 4, seed: 20261208 },
  { name: 'solo', m: 0, seed: 20261209 },
];

function pickConsistent(clues: Clue[], rnd: () => number) {
  const pool = remaining(SPEC, clues);
  return pool[Math.floor(rnd() * pool.length)]!;
}

mkdirSync('evidence/results', { recursive: true });
for (const run of RUNS) {
  const rnd = seededRandom(run.seed);
  const rows = ['trial,own_guesses,crew_total'];
  let skipped = 0;
  for (let t = 0; t < N; t++) {
    const secret = randomCode(SPEC, rnd);
    const clues: Clue[] = [];
    let openedByWall = false;
    for (let j = 0; j < run.m; j++) {
      const g = pickConsistent(clues, rnd);
      const fb = feedback(secret, g);
      clues.push({ guess: g, fb });
      if (fb.exact === SPEC.pins) openedByWall = true;
    }
    if (openedByWall) {
      skipped++;
      continue;
    }
    let own = 0;
    for (;;) {
      own++;
      const g = pickConsistent(clues, rnd);
      const fb = feedback(secret, g);
      if (fb.exact === SPEC.pins) break;
      clues.push({ guess: g, fb });
    }
    rows.push(`${t},${own},${own + run.m}`);
  }
  writeFileSync(`evidence/results/${run.name}.csv`, rows.join('\n') + '\n');
  const own = rows.slice(1).map((r) => Number(r.split(',')[1]));
  const mean = own.reduce((a, b) => a + b, 0) / own.length;
  console.log(`${run.name}: m=${run.m} seed=${run.seed} trials=${N} skipped(opened by wall)=${skipped} scored=${own.length} mean own guesses=${mean.toFixed(3)}`);
}
