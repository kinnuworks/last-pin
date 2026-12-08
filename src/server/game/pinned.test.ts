import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryRedis } from '../store/memory.ts';
import { seededRandom } from '../../shared/engine.ts';
import { dayOf, ensureVault, readView, submitGuess } from './vault.ts';
import { pinnedText, shareText } from './pinned.ts';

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

test('the share reply shows your counter path per lock and the pinned comment credits the crew in plain terms, never in bits or a colour grid', async () => {
  const redis = new MemoryRedis();
  const v = await ensureVault(redis, DAY, NOW, seededRandom(7));
  const L = v.locks[0]!;
  const wrong = L.code.map((s) => (s + 1) % 4);
  const a = await submitGuess(redis, { day: DAY, user: 'amy', lock: 0, guess: wrong, reqId: 'share-path-1', now: NOW });
  await submitGuess(redis, { day: DAY, user: 'raj', lock: 0, guess: L.code, reqId: 'share-path-2', now: NOW });
  assert.equal(a.status, 'accepted');
  const left = a.status === 'accepted' ? a.left : -1;
  const share = shareText((await readView(redis, DAY, 'raj', NOW))!);
  assert.match(share, new RegExp(`Lock 1: ${left} → opened`));
  assert.doesNotMatch(share, /bits|🟩|🟨|⬛/);
  const amyShare = shareText((await readView(redis, DAY, 'amy', NOW))!);
  assert.match(amyShare, new RegExp(`Lock 1: 64 → ${left}\\b`));
  const pinned = pinnedText((await readView(redis, DAY, null, NOW))!);
  assert.doesNotMatch(pinned, /bits/);
  assert.match(pinned, /Crew who narrowed it: amy \d+%/);
});
