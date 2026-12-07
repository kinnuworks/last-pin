import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CHAIN,
  allCodes,
  feedback,
  infoBits,
  isValidCode,
  lockSize,
  randomCode,
  remaining,
  seededRandom,
  shareGrid,
  shrinkCounts,
  type Clue,
  type Code,
  type LockSpec,
} from './engine.ts';

// Reference feedback written the slow, obvious way, to check the fast one.
function slowFeedback(secret: Code, guess: Code) {
  const s = [...secret] as (number | null)[];
  const g = [...guess] as (number | null)[];
  let exact = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === g[i]) {
      exact++;
      s[i] = null;
      g[i] = null;
    }
  }
  let near = 0;
  for (let i = 0; i < g.length; i++) {
    if (g[i] === null) continue;
    const j = s.indexOf(g[i]!);
    if (j >= 0) {
      near++;
      s[j] = null;
    }
  }
  return { exact, near };
}

test('feedback matches the slow reference on every pair of a 3x4 lock', () => {
  const codes = allCodes({ pins: 3, symbols: 4 });
  for (const a of codes)
    for (const b of codes) assert.deepEqual(feedback(a, b), slowFeedback(a, b));
});

test('feedback matches the slow reference on random 5x6 pairs', () => {
  const rnd = seededRandom(7);
  const spec = { pins: 5, symbols: 6 };
  for (let i = 0; i < 5000; i++) {
    const a = randomCode(spec, rnd);
    const b = randomCode(spec, rnd);
    assert.deepEqual(feedback(a, b), slowFeedback(a, b));
  }
});

test('known feedback cases', () => {
  assert.deepEqual(feedback([0, 1, 2, 3], [0, 1, 2, 3]), { exact: 4, near: 0 });
  assert.deepEqual(feedback([0, 0, 1, 1], [1, 1, 0, 0]), { exact: 0, near: 4 });
  assert.deepEqual(feedback([0, 0, 0, 1], [0, 1, 1, 1]), { exact: 2, near: 0 });
  assert.deepEqual(feedback([2, 3, 4, 5], [0, 0, 1, 1]), { exact: 0, near: 0 });
});

test('allCodes has symbols^pins distinct codes for every lock in the chain', () => {
  for (const spec of CHAIN) {
    const codes = allCodes(spec);
    assert.equal(codes.length, lockSize(spec));
    assert.equal(new Set(codes.map((c) => c.join(','))).size, codes.length);
  }
});

test('the secret is always among the remaining codes, and only it after opening', () => {
  const rnd = seededRandom(11);
  for (const spec of CHAIN) {
    for (let trial = 0; trial < 20; trial++) {
      const secret = randomCode(spec, rnd);
      const clues: Clue[] = [];
      for (let k = 0; k < 4; k++) {
        const g = randomCode(spec, rnd);
        clues.push({ guess: g, fb: feedback(secret, g) });
      }
      const left = remaining(spec, clues).map((c) => c.join(','));
      assert.ok(left.includes(secret.join(',')));
    }
    const secret = randomCode(spec, rnd);
    const open = remaining(spec, [
      { guess: secret, fb: { exact: spec.pins, near: 0 } },
    ]);
    assert.deepEqual(open, [secret]);
  }
});

test('shrink counts never grow, and crew credit sums to the total information', () => {
  const spec: LockSpec = { pins: 4, symbols: 6 };
  const rnd = seededRandom(3);
  const secret = randomCode(spec, rnd);
  const clues: Clue[] = [];
  for (let k = 0; k < 5; k++) {
    const g = randomCode(spec, rnd);
    clues.push({ guess: g, fb: feedback(secret, g) });
  }
  const counts = shrinkCounts(spec, clues);
  assert.equal(counts[0], 1296);
  for (let i = 1; i < counts.length; i++)
    assert.ok(counts[i]! <= counts[i - 1]!);
  const bits = infoBits(counts);
  const total = bits.reduce((a, b) => a + b, 0);
  assert.ok(
    Math.abs(total - Math.log2(1296 / counts[counts.length - 1]!)) < 1e-9
  );
  assert.ok(bits.every((b) => b >= 0));
});

test('isValidCode rejects bad input', () => {
  const spec = { pins: 4, symbols: 6 };
  assert.ok(isValidCode([0, 1, 2, 5], spec));
  for (const bad of [
    [0, 1, 2],
    [0, 1, 2, 6],
    [0, 1, 2, -1],
    [0, 1, 2, 1.5],
    '0123',
    null,
    [0, 1, 2, '3'],
  ])
    assert.equal(isValidCode(bad, spec), false);
});

test('share grid shows only colours of feedback, never symbols', () => {
  const g = shareGrid(
    [
      { exact: 1, near: 2 },
      { exact: 4, near: 0 },
    ],
    { pins: 4, symbols: 6 }
  );
  assert.equal(g, '🟩🟨🟨⬛\n🟩🟩🟩🟩');
});

test('seeded generator is repeatable', () => {
  const a = seededRandom(42);
  const b = seededRandom(42);
  for (let i = 0; i < 10; i++) assert.equal(a(), b());
});
