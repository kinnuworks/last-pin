import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryRedis } from '../store/memory.ts';
import { seededRandom } from '../../shared/engine.ts';
import { dayOf, ensureVault, readView, submitGuess } from './vault.ts';
import { pinnedText } from './pinned.ts';

const NOW = Date.parse('2026-12-07T10:00:00Z');
const DAY = dayOf(NOW);

test('the pinned comment says "1 guess", not "1 guesses"', async () => {
  const redis = new MemoryRedis();
  const v = await ensureVault(redis, DAY, NOW, seededRandom(7));
  const r = await submitGuess(redis, {
    day: DAY,
    user: 'lucky',
    lock: 0,
    guess: v.locks[0]!.code,
    reqId: 'pinned-plural-first-guess',
    now: NOW,
  });
  assert.equal(r.status, 'accepted');
  const text = pinnedText((await readView(redis, DAY, null, NOW))!);
  assert.match(text, /opened by lucky\*\* after 1 guess\./);
  assert.doesNotMatch(text, /\b1 guesses\b/);
});

test('the current lock line says "1 guess" after one guess', async () => {
  const redis = new MemoryRedis();
  const v = await ensureVault(redis, DAY, NOW, seededRandom(7));
  const wrong = v.locks[0]!.code.map((s) => (s + 1) % 4);
  await submitGuess(redis, {
    day: DAY,
    user: 'a',
    lock: 0,
    guess: wrong,
    reqId: 'pinned-plural-one-wrong',
    now: NOW,
  });
  const text = pinnedText((await readView(redis, DAY, null, NOW))!);
  assert.match(text, /still possible after 1 guess\./);
});
