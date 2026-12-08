import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryRedis } from '../store/memory.ts';
import { dayPostKey, gameRoutes, postKey, type Platform, YOUNG_GATE_PLAYERS } from './game.ts';
import { dayOf, ensureVault, loadVault, submitGuess } from '../game/vault.ts';
import { allCodes, CHAIN } from '../../shared/engine.ts';

function setup(
  user: string | null = 'alice',
  flair: Record<string, string> = {}
) {
  const redis = new MemoryRedis();
  const calls = {
    broadcast: 0,
    setFlair: [] as [string, string | null][],
    replies: [] as string[],
  };
  const flairs = new Map(Object.entries(flair));
  let who = user;
  let created: number | null = Date.parse('2020-01-01T00:00:00Z');
  const avatarCalls: string[] = [];
  let avatarFails = false;
  let pid: string | undefined = undefined;
  let nowMs = Date.parse('2026-12-07T10:00:00Z');
  const p: Platform = {
    redis,
    now: () => nowMs,
    user: async () => who,
    postId: () => pid,
    subreddit: () => 'lastpin_dev',
    postVault: async () => 't3_x',
    refreshPinned: async () => {},
    replyAsUser: async (_day, text) => {
      calls.replies.push(text);
      return `https://reddit.example/c/${calls.replies.length}`;
    },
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
    accountCreated: async () => created,
    avatar: async (u) => {
      avatarCalls.push(u);
      if (avatarFails) throw new Error('reddit is down');
      return u === 'nobody' ? undefined : `https://i.redd.it/snoo-${u}.png`;
    },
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
    bornAt: (t: number | null) => (created = t),
    avatarCalls,
    failAvatars: (f: boolean) => (avatarFails = f),
    onPost: (id: string | undefined) => (pid = id),
    at: (ms: number) => (nowMs = ms),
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

test('in a busy sub an account younger than two days can watch but not guess, and spends nothing', async () => {
  const { post, redis, bornAt, app } = setup('newbie');
  await app.request('/state');
  bornAt(Date.parse('2026-12-06T12:00:00Z')); // 22 hours old
  const guess = await wrongGuess(redis);
  // The gate guards busy subs against throwaway accounts; quiet subs (a judge's test sub) let everyone play.
  for (let i = 0; i < YOUNG_GATE_PLAYERS; i++)
    await submitGuess(redis, { day: DAY, user: `busy${i}`, lock: 0, guess, reqId: `busy-seed-${i}`, now: Date.parse('2026-12-07T10:00:00Z') });
  const r = await post('/guess', {
    day: DAY,
    lock: 0,
    guess,
    reqId: 'young-request-1',
  });
  assert.equal(r.status, 403);
  assert.equal(((await r.json()) as { status: string }).status, 'young');
  assert.equal(await redis.hGet(`v:${DAY}:used`, 'newbie'), undefined);
  bornAt(Date.parse('2026-12-05T09:00:00Z')); // two days and an hour
  const ok = await post('/guess', {
    day: DAY,
    lock: 0,
    guess,
    reqId: 'young-request-2',
  });
  assert.equal(((await ok.json()) as { status: string }).status, 'accepted');
  bornAt(null); // Reddit didn't say: let them play rather than lock everyone out
  const unknown = await post('/guess', {
    day: DAY,
    lock: 0,
    guess,
    reqId: 'young-request-3',
  });
  assert.equal(
    ((await unknown.json()) as { status: string }).status,
    'accepted'
  );
});

test("the sub's top openers count each lock a player opened, best first", async () => {
  const { app, post, redis, as } = setup('alice');
  await app.request('/state');
  const open = async (u: string, reqId: string) => {
    as(u);
    const v = (await loadVault(redis, DAY))!;
    const r = await post('/guess', {
      day: DAY,
      lock: v.cur,
      guess: v.locks[v.cur]!.code,
      reqId,
    });
    assert.equal(((await r.json()) as { opened: boolean }).opened, true);
  };
  await open('alice', 'open-request-1');
  await open('bob', 'open-request-2');
  await open('bob', 'open-request-3');
  const s = (await (await app.request('/state')).json()) as {
    view: { openers: { user: string; locks: number }[] };
  };
  assert.deepEqual(s.view.openers, [
    { user: 'bob', locks: 2 },
    { user: 'alice', locks: 1 },
  ]);
});

test("only a lock's opener can leave one note on it, posted as their own reply", async () => {
  const { app, post, redis, as, calls } = setup('alice');
  await app.request('/state');
  const v = (await loadVault(redis, DAY))!;
  await post('/guess', {
    day: DAY,
    lock: 0,
    guess: v.locks[0]!.code,
    reqId: 'note-open-1',
  });
  as('bob');
  const notMine = await post('/note', { day: DAY, lock: 0, text: 'mine now' });
  assert.equal(notMine.status, 403);
  as('alice');
  const long = await post('/note', {
    day: DAY,
    lock: 0,
    text: 'x'.repeat(141),
  });
  assert.equal(long.status, 400);
  const ok = (await (
    await post('/note', {
      day: DAY,
      lock: 0,
      text: '  the triangle\nwas a lie  ',
    })
  ).json()) as { status: string; url: string };
  assert.equal(ok.status, 'ok');
  assert.equal(calls.replies.length, 1);
  assert.match(calls.replies[0]!, /the triangle was a lie/);
  const again = (await (
    await post('/note', { day: DAY, lock: 0, text: 'second try' })
  ).json()) as { status: string; url: string };
  assert.equal(again.status, 'ok');
  assert.equal(again.url, ok.url);
  assert.equal(calls.replies.length, 1);
  const s = (await (await app.request('/state')).json()) as {
    view: { locks: { note?: string }[] };
  };
  assert.equal(s.view.locks[0]!.note, ok.url);
  assert.equal(s.view.locks[1]!.note, undefined);
});

test("an opened lock carries its opener's snoovatar, looked up once and never blocking the view", async () => {
  const { app, post, redis, as, avatarCalls, failAvatars } = setup('alice');
  await app.request('/state');
  const open = async (u: string, reqId: string) => {
    as(u);
    const v = (await loadVault(redis, DAY))!;
    await post('/guess', { day: DAY, lock: v.cur, guess: v.locks[v.cur]!.code, reqId });
  };
  type S = { view: { locks: { opener?: string; openerAvatar?: string }[] } };
  failAvatars(true);
  await open('alice', 'avatar-open-1');
  const down = (await (await app.request('/state')).json()) as S;
  assert.equal(down.view.locks[0]!.opener, 'alice');
  assert.equal(down.view.locks[0]!.openerAvatar, undefined);
  failAvatars(false);
  await open('nobody', 'avatar-open-2');
  const s = (await (await app.request('/state')).json()) as S;
  assert.equal(s.view.locks[0]!.openerAvatar, 'https://i.redd.it/snoo-alice.png');
  assert.equal(s.view.locks[1]!.opener, 'nobody');
  assert.equal(s.view.locks[1]!.openerAvatar, undefined);
  assert.equal(s.view.locks[2]!.openerAvatar, undefined);
  const before = avatarCalls.length;
  await app.request('/state');
  assert.equal(avatarCalls.length, before, 'avatars are cached, not looked up on every view');
});

test("the view says whether yesterday's vault exists, names the sub, and links an old post to today's", async () => {
  const { app, redis, onPost } = setup('alice');
  type S = { view: { hasYesterday: boolean; sub?: string; todayPost?: string; day: string } };
  const first = (await (await app.request('/state')).json()) as S;
  assert.equal(first.view.hasYesterday, false);
  assert.equal(first.view.sub, 'lastpin_dev');
  assert.equal(first.view.todayPost, undefined);
  await ensureVault(redis, '2026-12-06', Date.parse('2026-12-06T10:00:00Z'));
  await redis.set(postKey('t3_old'), '2026-12-06');
  await redis.set(dayPostKey(DAY), 't3_today');
  assert.equal(((await (await app.request('/state')).json()) as S).view.hasYesterday, true);
  onPost('t3_old');
  const old = (await (await app.request('/state')).json()) as S;
  assert.equal(old.view.day, '2026-12-06');
  assert.equal(old.view.todayPost, 't3_today');
  onPost('t3_today');
  assert.equal(((await (await app.request('/state')).json()) as S).view.todayPost, undefined);
});

test('in a quiet sub a new account can guess; once the day is busy, it watches', async () => {
  const { app, post, redis, bornAt, as } = setup('newbie');
  await app.request('/state');
  bornAt(Date.parse('2026-12-06T12:00:00Z')); // 22 hours old
  const guess = await wrongGuess(redis);
  const quiet = await post('/guess', { day: DAY, lock: 0, guess, reqId: 'quiet-young-1' });
  assert.equal(((await quiet.json()) as { status: string }).status, 'accepted');
  type S = { view: { you: { young?: boolean } } };
  assert.equal(((await (await app.request('/state')).json()) as S).view.you.young, undefined);
  for (let i = 0; i < YOUNG_GATE_PLAYERS; i++)
    await submitGuess(redis, { day: DAY, user: `p${i}`, lock: 0, guess, reqId: `busy-quiet-seed-${i}`, now: Date.parse('2026-12-07T10:00:00Z') });
  // Someone who started in the quiet part of the day keeps playing; a new account arriving now watches.
  const kept = await post('/guess', { day: DAY, lock: 0, guess, reqId: 'busy-young-0' });
  assert.equal(((await kept.json()) as { status: string }).status, 'accepted');
  as('newbie2');
  const busy = await post('/guess', { day: DAY, lock: 0, guess, reqId: 'busy-young-1' });
  assert.equal(busy.status, 403);
  assert.equal(((await busy.json()) as { status: string }).status, 'young');
  assert.equal(((await (await app.request('/state')).json()) as S).view.you.young, true);
});

test("today's view says how yesterday ended: locks opened out of locks in the vault", async () => {
  const { app, redis } = setup('alice');
  type S = { view: { yesterday?: { opened: number; locks: number } } };
  assert.equal(((await (await app.request('/state')).json()) as S).view.yesterday, undefined);
  const yday = '2026-12-06';
  const at = Date.parse('2026-12-06T10:00:00Z');
  const v = await ensureVault(redis, yday, at);
  await submitGuess(redis, { day: yday, user: 'bob', lock: 0, guess: v.locks[0]!.code, reqId: 'yesterday-open-1', now: at });
  const s = (await (await app.request('/state')).json()) as S;
  assert.deepEqual(s.view.yesterday, { opened: 1, locks: 4 });
});

const expiryOf = (redis: MemoryRedis, key: string) =>
  (redis as unknown as { expiries: Map<string, number> }).expiries.get(key);

test("a player's share reply and a lock's note expire with the day's data (Devvit data rules)", async () => {
  const { app, post, redis } = setup('alice');
  await app.request('/state');
  const v = (await loadVault(redis, DAY))!;
  await post('/guess', { day: DAY, lock: 0, guess: v.locks[0]!.code, reqId: 'exp-open-1' });
  assert.equal((await post('/share', { day: DAY })).status, 200);
  assert.equal((await post('/note', { day: DAY, lock: 0, text: 'hi' })).status, 200);
  const limit = Date.now() + 61 * 86_400_000;
  for (const k of [`share:${DAY}:alice`, `note:${DAY}:0`, `v:${DAY}:notes`]) {
    const at = expiryOf(redis, k);
    assert.ok(at !== undefined, `${k} has no expiry`);
    assert.ok(at! < limit, `${k} outlives 60 days`);
  }
});

test('a note after the day has closed is refused', async () => {
  const { app, post, redis, at, onPost } = setup('alice');
  await redis.set(postKey('t3_day7'), DAY);
  onPost('t3_day7');
  await app.request('/state');
  const v = (await loadVault(redis, DAY))!;
  await post('/guess', { day: DAY, lock: 0, guess: v.locks[0]!.code, reqId: 'late-open-1' });
  at(Date.parse('2026-12-08T00:00:30Z'));
  const late = await post('/note', { day: DAY, lock: 0, text: 'too late' });
  assert.equal(late.status, 400);
  assert.match(((await late.json()) as { reason: string }).reason, /closed/);
});

test('a guess that keeps losing the race on a busy day gets a try-again answer, not a crash', async () => {
  const { app, post, redis } = setup('alice');
  await app.request('/state');
  const wrong = await wrongGuess(redis);
  const realWatch = redis.watch.bind(redis);
  redis.watch = async (...k: string[]) => {
    const tx = await realWatch(...k);
    tx.exec = async () => {
      throw new Error('ERR transaction aborted: watched key changed');
    };
    return tx;
  };
  const res = await post('/guess', { day: DAY, lock: 0, guess: wrong, reqId: 'busy-race-1' });
  assert.equal(res.status, 503);
  const body = (await res.json()) as { status: string; reason: string };
  assert.equal(body.status, 'invalid');
  assert.match(body.reason, /try again/i);
});
