import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryRedis } from '../store/memory.ts';
import { gameRoutes, type Platform } from './game.ts';
import { dayOf, loadVault } from '../game/vault.ts';
import { allCodes, CHAIN } from '../../shared/engine.ts';

function setup(
  user: string | null = 'alice',
  flair: Record<string, string> = {}
) {
  const redis = new MemoryRedis();
  const calls = { broadcast: 0, setFlair: [] as [string, string | null][] };
  const flairs = new Map(Object.entries(flair));
  let who = user;
  const p: Platform = {
    redis,
    now: () => Date.parse('2026-12-07T10:00:00Z'),
    user: async () => who,
    postId: () => undefined,
    postVault: async () => 't3_x',
    refreshPinned: async () => {},
    replyAsUser: async () => 'url',
    broadcast: async () => {
      calls.broadcast++;
    },
    setFlair: async (u, t) => {
      calls.setFlair.push([u, t]);
      if (t === null) flairs.delete(u);
      else flairs.set(u, t);
    },
    currentFlair: async (u) => flairs.get(u) ?? '',
    isModerator: async () => false,
    theme: async () => 'shapes',
  };
  const app = gameRoutes(p);
  const post = (path: string, body: unknown) =>
    app.request(path, {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json' },
    });
  return {
    redis,
    calls,
    app,
    post,
    flairs,
    as: (u: string | null) => (who = u),
  };
}

const DAY = '2026-12-07';

async function wrongGuess(redis: MemoryRedis) {
  const v = (await loadVault(redis, DAY))!;
  return allCodes(CHAIN[0]!).find((c) => c.join() !== v.locks[0]!.code.join())!;
}

test('a replayed request id returns the same answer with no broadcast or flair call', async () => {
  const { app, post, calls, redis } = setup();
  await app.request('/state');
  const g = await wrongGuess(redis);
  const body = { day: DAY, lock: 0, guess: g, reqId: 'same-request-1' };
  const a = await (await post('/guess', body)).json();
  const b = await (await post('/guess', body)).json();
  assert.equal(a.status, 'accepted');
  assert.equal(b.replayed, true);
  assert.deepEqual(b.fb, a.fb);
  assert.equal(calls.broadcast, 1);
  assert.equal((await redis.hGetAll(`v:${DAY}:used`)).alice, '1');
});

test('streak flair never replaces flair someone else set, and opting out without opting in does nothing', async () => {
  const { app, post, calls, redis, as } = setup('bob', {
    bob: 'Trusted helper',
  });
  await app.request('/state');
  await post('/guess', {
    day: DAY,
    lock: 0,
    guess: await wrongGuess(redis),
    reqId: 'bob-guess-1',
  });
  const on = await post('/flair', { on: true });
  assert.equal(on.status, 409);
  const off = await post('/flair', { on: false });
  assert.equal(off.status, 200);
  assert.deepEqual(calls.setFlair, []);
  // A player with no flair can opt in, and opting out removes only Last Pin's flair.
  as('carol');
  await post('/guess', {
    day: DAY,
    lock: 0,
    guess: await wrongGuess(redis),
    reqId: 'carol-guess-1',
  });
  assert.equal((await post('/flair', { on: true })).status, 200);
  assert.equal((await post('/flair', { on: false })).status, 200);
  assert.deepEqual(calls.setFlair, [
    ['carol', 'Last Pin streak: 1 day'],
    ['carol', null],
  ]);
});

test('?day= accepts only real past or present days', async () => {
  const { app } = setup();
  for (const bad of ['2026-12-07:used', '../x', '2099-01-01', 'today']) {
    const res = await app.request(`/state?day=${encodeURIComponent(bad)}`);
    assert.equal(res.status, 200, bad);
    assert.equal(
      (await res.json()).view.day,
      dayOf(Date.parse('2026-12-07T10:00:00Z'))
    );
  }
});
