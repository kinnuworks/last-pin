// Secondary checks (evidence/EVAL_PLAN.md, "Changes after the first run", 07 Dec 09:10 IST).
// A simulation of the game's shipped engine: an estimate, not player behaviour.
//   (1) solo on lock 1: one player alone, always picking a code that fits every clue so far.
//   (2) locks opened per day by sub size, with two crowds as bounds.
//
//   node --experimental-strip-types evidence/sim_crowd.ts   (writes evidence/results/*.csv)
import { mkdirSync, writeFileSync } from 'node:fs';
import {
  type Code,
  DAILY_GUESSES,
  allCodes,
  feedback,
  isOpen,
  matches,
  randomCode,
  seededRandom,
  specAt,
} from '../src/shared/engine.ts';

mkdirSync('evidence/results', { recursive: true });

// (1) Solo on lock 1.
{
  const rnd = seededRandom(20261210);
  const spec = specAt(0);
  const rows = ['trial,guesses'];
  for (let t = 0; t < 2000; t++) {
    const secret = randomCode(spec, rnd);
    let pool = allCodes(spec);
    let n = 0;
    for (;;) {
      const g = pool[Math.floor(rnd() * pool.length)]!;
      n++;
      const fb = feedback(secret, g);
      if (isOpen(fb, spec)) break;
      pool = pool.filter((c) => matches(c, { guess: g, fb }));
    }
    rows.push(`${t},${n}`);
  }
  writeFileSync('evidence/results/solo_lock1.csv', rows.join('\n') + '\n');
}

// (2) Locks opened per day by sub size.
const allCache = new Map<string, Code[]>();
const codesOf = (i: number) => {
  const spec = specAt(i);
  const k = `${spec.pins}x${spec.symbols}`;
  if (!allCache.has(k)) allCache.set(k, allCodes(spec));
  return allCache.get(k)!;
};

function playDay(players: number, perPlayer: number, halfRandom: boolean, rnd: () => number) {
  let lock = 0;
  let secret = randomCode(specAt(0), rnd);
  let pool = codesOf(0);
  for (let p = 0; p < players; p++) {
    const readsWall = !halfRandom || p % 2 === 0;
    for (let k = 0; k < Math.min(perPlayer, DAILY_GUESSES); k++) {
      const spec = specAt(lock);
      const g = readsWall ? pool[Math.floor(rnd() * pool.length)]! : randomCode(spec, rnd);
      const fb = feedback(secret, g);
      if (isOpen(fb, spec)) {
        lock++;
        secret = randomCode(specAt(lock), rnd);
        pool = codesOf(lock);
        break; // the lock they were on opened: this player is done for now
      }
      pool = pool.filter((c) => matches(c, { guess: g, fb }));
    }
  }
  return lock;
}

const rows = ['players,guesses_each,crowd,day,locks_opened'];
const rnd = seededRandom(20261211);
for (const players of [1, 5, 20, 100])
  for (const g of [2, 5])
    for (const crowd of ['all_read_wall', 'half_random'] as const)
      for (let d = 0; d < 200; d++)
        rows.push(`${players},${g},${crowd},${d},${playDay(players, g, crowd === 'half_random', rnd)}`);
writeFileSync('evidence/results/crowd.csv', rows.join('\n') + '\n');
console.log('wrote evidence/results/solo_lock1.csv and evidence/results/crowd.csv');
