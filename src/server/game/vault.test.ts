import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryRedis } from '../store/memory.ts';
import {
  CHAIN,
  deeperSpec,
  DAILY_GUESSES,
  OPEN_BONUS,
  type Code,
  allCodes,
  feedback,
  lockSize,
  remaining,
  seededRandom,
} from '../../shared/engine.ts';
import {
  buildView,
  crewOf,
  dayEnd,
  dayOf,
  ensureVault,
  keys,
  loadVault,
  readView,
  submitGuess,
} from './vault.ts';
import { recordPlay } from './streak.ts';

const NOW = Date.parse('2026-12-07T10:00:00Z');
const DAY = dayOf(NOW);
let n = 0;
const rid = () => `req-${++n}-${Math.random().toString(36).slice(2, 8)}`;

async function fresh(seed = 7) {
  const redis = new MemoryRedis();
  const v = await ensureVault(redis, DAY, NOW, seededRandom(seed));
  return { redis, v };
}

test('vault is created once even when many requests race', async () => {
  const redis = new MemoryRedis();
  const made = await Promise.all(
    Array.from({ length: 20 }, (_, i) =>
      ensureVault(redis, DAY, NOW, seededRandom(i))
    )
  );
  const codes = new Set(
    made.map((v) => JSON.stringify(v.locks.map((l) => l.code)))
  );
  assert.equal(codes.size, 1);
  assert.equal(made[0]!.locks.length, CHAIN.length);
});

test('no unopened code ever leaves the server', async () => {
  const { redis, v } = await fresh();
  const r = await submitGuess(redis, {
    day: DAY,
    user: 'a',
    lock: 0,
    guess: [0, 0, 0],
    reqId: rid(),
    now: NOW,
  });
  assert.equal(r.status, 'accepted');
  const text = JSON.stringify(r);
  for (let i = 0; i < v.locks.length; i++) {
    const lockView = (r as { view: { locks: { code?: Code }[] } }).view.locks[
      i
    ]!;
    if (lockView.code) assert.ok(i === 0 && (r as { opened: boolean }).opened);
  }
  assert.ok(!/"code"/.test(text) || (r as { opened: boolean }).opened);
  const view = await readView(redis, DAY, 'b', NOW);
  assert.ok(
    view!.locks.every((l) => l.code === undefined || l.status === 'open')
  );
});

test('feedback, codes left and the wall match the engine', async () => {
  const { redis, v } = await fresh(3);
  const spec = CHAIN[0]!;
  const guesses: Code[] = [
    [0, 1, 2],
    [1, 1, 3],
    [2, 0, 1],
  ];
  const clues = [];
  for (const g of guesses) {
    const r = await submitGuess(redis, {
      day: DAY,
      user: 'p' + clues.length,
      lock: 0,
      guess: g,
      reqId: rid(),
      now: NOW,
    });
    if (r.status !== 'accepted') break;
    const fb = feedback(v.locks[0]!.code, g);
    assert.deepEqual(r.fb, fb);
    clues.push({ guess: g, fb });
    assert.equal(r.left, remaining(spec, clues).length);
    if (r.opened) break;
  }
  const view = await readView(redis, DAY, null, NOW);
  assert.equal(view!.locks[0]!.wallCount, clues.length);
});

test('opening the lock: exactly one opener under 40 concurrent players, next lock goes live', async () => {
  const { redis, v } = await fresh(11);
  const secret = v.locks[0]!.code;
  const players = Array.from({ length: 40 }, (_, i) => `u${i}`);
  const results = await Promise.all(
    players.map((u) =>
      submitGuess(redis, {
        day: DAY,
        user: u,
        lock: 0,
        guess: secret,
        reqId: rid(),
        now: NOW,
      })
    )
  );
  const opened = results.filter((r) => r.status === 'accepted' && r.opened);
  const stale = results.filter((r) => r.status === 'stale');
  assert.equal(opened.length, 1);
  assert.equal(stale.length, 39);
  const after = await loadVault(redis, DAY);
  assert.equal(after!.cur, 1);
  assert.equal(after!.walls[0]!.length, 1);
  assert.equal(redis.conflicts > 0, true);
});

test('a double tap with the same request id counts once', async () => {
  const { redis } = await fresh();
  const id = rid();
  const [a, b] = await Promise.all([
    submitGuess(redis, {
      day: DAY,
      user: 'a',
      lock: 0,
      guess: [1, 2, 3],
      reqId: id,
      now: NOW,
    }),
    submitGuess(redis, {
      day: DAY,
      user: 'a',
      lock: 0,
      guess: [1, 2, 3],
      reqId: id,
      now: NOW,
    }),
  ]);
  // One lands; the other is the same answer marked as a replay (so the route skips side effects).
  assert.equal(a.status, 'accepted');
  assert.equal(b.status, 'accepted');
  assert.equal([a, b].filter((r) => 'replayed' in r && r.replayed).length, 1);
  assert.deepEqual('fb' in a && a.fb, 'fb' in b && b.fb);
  const used = await redis.hGetAll(keys(DAY).used);
  assert.equal(used.a, '1');
});

test('the daily allowance holds, even when spent in parallel', async () => {
  const { redis, v } = await fresh(5);
  // A guess that can never open lock 1 (wrong length is invalid, so pick a code != secret).
  const wrong = allCodes(CHAIN[0]!).find(
    (c) => c.join() !== v.locks[0]!.code.join()
  )!;
  const rs = await Promise.all(
    Array.from({ length: DAILY_GUESSES + 6 }, () =>
      submitGuess(redis, {
        day: DAY,
        user: 'solo',
        lock: 0,
        guess: wrong,
        reqId: rid(),
        now: NOW,
      })
    )
  );
  assert.equal(rs.filter((r) => r.status === 'accepted').length, DAILY_GUESSES);
  assert.equal(rs.filter((r) => r.status === 'out').length, 6);
});

test('bad input is refused without spending a guess', async () => {
  const { redis } = await fresh();
  for (const g of [[0, 0], [0, 0, 9], 'abc', null, [0.5, 0, 0], [0, 0, 0, 0]]) {
    const r = await submitGuess(redis, {
      day: DAY,
      user: 'a',
      lock: 0,
      guess: g,
      reqId: rid(),
      now: NOW,
    });
    assert.equal(r.status, 'invalid');
  }
  assert.equal(
    (
      await submitGuess(redis, {
        day: DAY,
        user: null,
        lock: 0,
        guess: [0, 0, 0],
        reqId: rid(),
        now: NOW,
      })
    ).status,
    'signin'
  );
  assert.equal(
    (
      await submitGuess(redis, {
        day: DAY,
        user: 'a',
        lock: 0,
        guess: [0, 0, 0],
        reqId: 'x',
        now: NOW,
      })
    ).status,
    'invalid'
  );
  const used = await redis.hGetAll(keys(DAY).used);
  assert.equal(used.a, undefined);
});

test('after midnight the vault is closed and every code is shown', async () => {
  const { redis } = await fresh();
  const later = dayEnd(DAY) + 1000;
  const r = await submitGuess(redis, {
    day: DAY,
    user: 'a',
    lock: 0,
    guess: [0, 0, 0],
    reqId: rid(),
    now: later,
  });
  assert.equal(r.status, 'closed');
  const view = await readView(redis, DAY, 'a', later);
  assert.ok(view!.final);
  assert.ok(view!.locks.every((l) => Array.isArray(l.code)));
  assert.ok(
    view!.locks.every((l) => l.status === 'unopened' || l.status === 'open')
  );
});

test('a lone player can play the whole day: solver opens lock 1 and moves on', async () => {
  const { redis } = await fresh(21);
  let lock = 0;
  let opened = 0;
  for (let i = 0; i < DAILY_GUESSES; i++) {
    const view = (await readView(redis, DAY, 'solo', NOW))!;
    lock = view.current;
    const L = view.locks[lock]!;
    const clues = L.wall.map((e) => ({ guess: e.guess, fb: e.fb }));
    const pick = remaining(L.spec, clues)[0]!;
    const r = await submitGuess(redis, {
      day: DAY,
      user: 'solo',
      lock,
      guess: pick,
      reqId: rid(),
      now: NOW,
    });
    assert.equal(r.status, 'accepted');
    if (r.status === 'accepted' && r.opened) opened++;
  }
  assert.ok(
    opened >= 1,
    'a lone player opens at least the first lock with 10 guesses'
  );
  const view = (await readView(redis, DAY, 'solo', NOW))!;
  assert.equal(view.you.used, DAILY_GUESSES);
  assert.deepEqual(view.you.opened.length, opened);
  assert.equal(view.you.feedback.length, DAILY_GUESSES);
});

test('crew credit sums to the information the whole wall removed', async () => {
  const { redis } = await fresh(9);
  const view0 = (await readView(redis, DAY, null, NOW))!;
  const spec = view0.locks[2]!.spec;
  // Work on lock 3's spec directly through crewOf with a synthetic wall.
  const secret: Code = [1, 2, 3, 4];
  const guesses: Code[] = [
    [0, 0, 1, 1],
    [2, 2, 3, 3],
    [1, 2, 4, 3],
    [5, 2, 3, 4],
  ];
  const wall = [];
  const clues = [];
  for (const [i, g] of guesses.entries()) {
    const fb = feedback(secret, g);
    clues.push({ guess: g, fb });
    wall.push({
      user: i % 2 ? 'b' : 'a',
      guess: g,
      fb,
      left: remaining(spec, clues).length,
      at: NOW,
    });
  }
  const crew = crewOf(spec, wall);
  const total = crew.reduce((s, m) => s + m.bits, 0);
  const expected = Math.log2(lockSize(spec) / wall[wall.length - 1]!.left);
  assert.ok(Math.abs(total - expected) < 0.02, `${total} vs ${expected}`);
  assert.equal(
    crew.reduce((s, m) => s + m.guesses, 0),
    guesses.length
  );
});

test('the view counts players and your own credit', async () => {
  const { redis } = await fresh(2);
  await submitGuess(redis, {
    day: DAY,
    user: 'a',
    lock: 0,
    guess: [0, 1, 2],
    reqId: rid(),
    now: NOW,
  });
  await submitGuess(redis, {
    day: DAY,
    user: 'b',
    lock: 0,
    guess: [3, 3, 1],
    reqId: rid(),
    now: NOW,
  });
  const v = (await loadVault(redis, DAY))!;
  const used = await redis.hGetAll(keys(DAY).used);
  const view = buildView(v, 'a', used, NOW);
  assert.equal(view.players, 2);
  assert.equal(view.you.used, 1);
  assert.ok(view.you.bits >= 0);
});

test('a busy sub never runs out: opening the last lock adds a deeper one', async () => {
  const { redis } = await fresh(5);
  for (let i = 0; i < CHAIN.length + 2; i++) {
    const v = (await loadVault(redis, DAY))!;
    assert.equal(v.cur, i);
    assert.ok(v.locks.length > i, `lock ${i + 1} exists`);
    const r = await submitGuess(redis, {
      day: DAY,
      user: `opener${i}`,
      lock: i,
      guess: v.locks[i]!.code,
      reqId: rid(),
      now: NOW,
    });
    assert.equal(r.status, 'accepted');
    assert.equal((r as { opened: boolean }).opened, true);
  }
  const v = (await loadVault(redis, DAY))!;
  assert.equal(v.locks.length, CHAIN.length + 3);
  assert.equal(v.walls.length, v.locks.length);
  for (const L of v.locks.slice(CHAIN.length)) {
    assert.deepEqual(L.spec, deeperSpec());
    assert.equal(L.code.length, L.spec.pins);
  }
  // The newest lock's code is still secret.
  const view = buildView(v, 'someone', {}, NOW);
  assert.equal(view.locks[v.cur]!.code, undefined);
  assert.equal(view.current, CHAIN.length + 2);
});

test('whoever opens a lock gets OPEN_BONUS more guesses today, and the allowance holds at the new total', async () => {
  const { redis, v } = await fresh();
  const first = await submitGuess(redis, { day: DAY, user: 'solo', lock: 0, guess: v.locks[0]!.code, reqId: rid(), now: NOW });
  assert.equal(first.status, 'accepted');
  const view = (await readView(redis, DAY, 'solo', NOW))!;
  assert.equal(view.you.allowance, DAILY_GUESSES + OPEN_BONUS);
  const wrong = (await loadVault(redis, DAY))!.locks[1]!;
  const miss = allCodes(wrong.spec).find((c) => c.join() !== wrong.code.join())!;
  const rs = await Promise.all(
    Array.from({ length: DAILY_GUESSES + OPEN_BONUS + 4 }, () =>
      submitGuess(redis, { day: DAY, user: 'solo', lock: 1, guess: miss, reqId: rid(), now: NOW })
    )
  );
  assert.equal(rs.filter((r) => r.status === 'accepted').length, DAILY_GUESSES + OPEN_BONUS - 1);
  const other = (await readView(redis, DAY, 'other', NOW))!;
  assert.equal(other.you.allowance, DAILY_GUESSES);
});

test("your counter path on each lock is in the view: the codes left just before your first guess, then after each of yours", async () => {
  const { redis, v } = await fresh();
  const L = v.locks[0]!;
  const miss = allCodes(L.spec).find((c) => c.join() !== L.code.join())!;
  const a = await submitGuess(redis, { day: DAY, user: 'p', lock: 0, guess: miss, reqId: rid(), now: NOW });
  const b = await submitGuess(redis, { day: DAY, user: 'p', lock: 0, guess: L.code, reqId: rid(), now: NOW });
  assert.equal(a.status, 'accepted');
  assert.equal(b.status, 'accepted');
  const view = (await readView(redis, DAY, 'p', NOW))!;
  assert.deepEqual(view.you.path[0], [64, a.status === 'accepted' ? a.left : -1, 1]);
  assert.deepEqual(view.you.path[1], []);
});

test("a day's vault, allowance and a player's streak expire after 60 days (Devvit data rules), refreshed by play", async () => {
  const { redis, v } = await fresh();
  const miss = allCodes(v.locks[0]!.spec).find((c) => c.join() !== v.locks[0]!.code.join())!;
  await submitGuess(redis, { day: DAY, user: 'amy', lock: 0, guess: miss, reqId: rid(), now: NOW });
  const exp = (redis as unknown as { expiries: Map<string, number> }).expiries;
  for (const k of [`v:${DAY}`, `v:${DAY}:used`]) {
    const at = exp.get(k);
    assert.ok(at !== undefined, `${k} has no expiry`);
    assert.ok(at - Date.now() > 59 * 86_400_000 && at - Date.now() <= 60 * 86_400_000 + 5000, k);
  }
  await recordPlay(redis, 'amy', DAY);
  assert.ok(exp.get('streak:amy') !== undefined, 'streak has no expiry');
});
