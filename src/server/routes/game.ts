// Game API. The same routes run on Reddit (devvit platform) and in the local
// harness (memory platform); only the Platform passed in differs.
import { Hono } from 'hono';
import type {
  GuessRequest,
  Theme,
  GuessResponse,
  StateResponse,
  VaultView,
  WallMessage,
} from '../../shared/api.ts';
import type { RedisLike } from '../store/types.ts';
import {
  keys,
  dayOf,
  ensureVault,
  previousDay,
  readView,
  submitGuess,
  type StoredVault,
} from '../game/vault.ts';
import { shareText } from '../game/pinned.ts';
import { current, loadStreak, recordPlay } from '../game/streak.ts';

export type Platform = {
  redis: RedisLike;
  now(): number;
  user(): Promise<string | null>;
  postId(): string | undefined;
  // Creates the post for a day (scheduler, mod menu, or lazily by the first visitor of the day).
  postVault(day: string): Promise<string | undefined>;
  // Refreshes the pinned comment under a day's post.
  refreshPinned(day: string): Promise<void>;
  // Posts the player's grid as their own reply under the pinned comment.
  replyAsUser(day: string, text: string): Promise<string | undefined>;
  // Tells every open view of a day that the wall changed.
  broadcast(day: string, msg: unknown): Promise<void>;
  // Sets the player's flair in this sub (only ever after they opt in).
  setFlair(user: string, text: string | null): Promise<void>;
  // The player's current flair text in this sub ('' when none).
  currentFlair(user: string): Promise<string>;
  // Whether the current user moderates this sub (checked again on every mod action).
  isModerator(): Promise<boolean>;
  // The subreddit's pin symbols (a moderator setting).
  theme(): Promise<Theme>;
};

export const RECORD_KEY = 'record:depth';
const flairKey = (user: string) => `flair:optin:${user}`;
export const FLAIR_PREFIX = 'Last Pin streak:';
export const flairText = (count: number) =>
  `Last Pin streak: ${count} ${count === 1 ? 'day' : 'days'}`;

// Streak flair updates only touch flair that Last Pin itself set.
async function updateOwnFlair(p: Platform, user: string, text: string) {
  const now = await p.currentFlair(user);
  if (now && !now.startsWith(FLAIR_PREFIX)) {
    await p.redis.del(flairKey(user));
    return;
  }
  await p.setFlair(user, text);
}

async function withStreak(p: Platform, view: VaultView): Promise<VaultView> {
  view.theme = await p.theme().catch(() => 'shapes' as const);
  const rec = await p.redis.get(RECORD_KEY);
  view.record = rec
    ? (JSON.parse(rec) as { locks: number; day: string })
    : null;
  const user = view.you.name;
  if (!user) return view;
  const [s, opt] = await Promise.all([
    loadStreak(p.redis, user),
    p.redis.get(flairKey(user)),
  ]);
  view.you.streak = { count: current(s, dayOf(p.now())), best: s.best };
  view.you.flair = opt === '1';
  return view;
}

export const postKey = (postId: string) => `post:${postId}`;
export const dayPostKey = (day: string) => `day:${day}:post`;

// Which vault a post shows: the day it was posted for. An unknown post shows today.
export async function dayForPost(p: Platform): Promise<string> {
  const today = dayOf(p.now());
  const id = p.postId();
  if (!id) return today;
  return (await p.redis.get(postKey(id))) ?? today;
}

// Lazy rollover: the first request of a new day makes sure today's vault and post exist,
// in case the midnight scheduler did not run.
export async function rollover(p: Platform): Promise<void> {
  const today = dayOf(p.now());
  if (await p.redis.get(dayPostKey(today))) return;
  await ensureVault(p.redis, today, p.now());
  await p.postVault(today).catch((e) => console.error('lazy post failed', e));
}

export function gameRoutes(p: Platform) {
  const api = new Hono();

  api.get('/state', async (c) => {
    const today = dayOf(p.now());
    const asked = c.req.query('day');
    // Only real past or present days; anything else falls back to this post's day.
    const day =
      asked && /^\d{4}-\d{2}-\d{2}$/.test(asked) && asked <= today
        ? asked
        : await dayForPost(p);
    if (day === today && !(await p.redis.get(keys(day).vault)))
      await ensureVault(p.redis, day, p.now());
    rollover(p).catch((e) => console.error('rollover failed', e));
    const view = await readView(p.redis, day, await p.user(), p.now());
    if (!view)
      return c.json<StateResponse>(
        { status: 'none', reason: 'no vault for that day' },
        404
      );
    return c.json<StateResponse>({
      status: 'ok',
      view: await withStreak(p, view),
    });
  });

  api.get('/yesterday', async (c) => {
    const day = previousDay(await dayForPost(p));
    // A closed day: the whole wall goes out, so the client can play it back.
    const view = await readView(p.redis, day, await p.user(), p.now(), 5000);
    if (!view)
      return c.json<StateResponse>(
        { status: 'none', reason: 'no vault the day before' },
        404
      );
    return c.json<StateResponse>({ status: 'ok', view });
  });

  api.post('/guess', async (c) => {
    let body: Partial<GuessRequest>;
    try {
      body = await c.req.json<Partial<GuessRequest>>();
    } catch {
      return c.json<GuessResponse>(
        { status: 'invalid', reason: 'bad body' },
        400
      );
    }
    const day = await dayForPost(p);
    if (body.day !== day)
      return c.json<GuessResponse>(
        { status: 'invalid', reason: 'this post is for another day' },
        400
      );
    const user = await p.user();
    const res = await submitGuess(
      p.redis,
      {
        day,
        user,
        lock: Number(body.lock),
        guess: body.guess,
        reqId: String(body.reqId ?? ''),
        now: p.now(),
      },
      undefined,
      {
        onOpened: async (v: StoredVault) => {
          // The sub's depth record: most locks opened in one day.
          const rec = await p.redis.get(RECORD_KEY);
          const best = rec ? (JSON.parse(rec) as { locks: number }).locks : 0;
          if (v.cur > best)
            await p.redis.set(
              RECORD_KEY,
              JSON.stringify({ locks: v.cur, day })
            );
          await p.refreshPinned(day);
        },
      }
    );
    // A replayed request id gets its old answer and nothing else: no flair call, no broadcast.
    const fresh = res.status === 'accepted' && !res.replayed;
    if (fresh && user) {
      const st = await recordPlay(p.redis, user, day);
      if ((await p.redis.get(flairKey(user))) === '1' && st.last === day) {
        await updateOwnFlair(p, user, flairText(st.count)).catch((e) =>
          console.error('flair update failed', e)
        );
      }
    }
    if ('view' in res) await withStreak(p, res.view);
    if (fresh && res.status === 'accepted') {
      const l = res.view.locks[res.view.current - (res.opened ? 1 : 0)]!;
      await p
        .broadcast(day, {
          type: 'wall',
          day,
          lock: l.index,
          count: l.wallCount,
          left: res.left,
          opened: res.opened,
          by: user,
        } satisfies WallMessage)
        .catch((e) => console.error('broadcast failed', e));
    }
    return c.json<GuessResponse>(res, res.status === 'invalid' ? 400 : 200);
  });

  api.post('/share', async (c) => {
    const day = await dayForPost(p);
    const user = await p.user();
    if (!user) return c.json({ status: 'signin' }, 401);
    const view: VaultView | undefined = await readView(
      p.redis,
      day,
      user,
      p.now()
    );
    if (!view || view.you.used === 0)
      return c.json(
        { status: 'invalid', reason: 'play first, then share' },
        400
      );
    const text = shareText(view);
    // One share reply per player per day; a second tap returns the first one.
    const sk = `share:${day}:${user}`;
    if (!(await p.redis.set(sk, 'pending', { nx: true }))) {
      const prior = await p.redis.get(sk);
      return c.json({
        status: 'ok',
        url: prior === 'pending' ? undefined : prior,
        text,
        again: true,
      });
    }
    try {
      const url = await p.replyAsUser(day, text);
      await p.redis.set(sk, url ?? 'posted');
      return c.json({ status: 'ok', url, text });
    } catch (e) {
      await p.redis.del(sk);
      console.error('share reply failed', e);
      return c.json(
        { status: 'error', reason: 'Reddit did not take the reply, try again' },
        502
      );
    }
  });

  // Opt in or out of showing the streak as flair. Opting in replaces the player's flair here.
  api.post('/flair', async (c) => {
    const user = await p.user();
    if (!user) return c.json({ status: 'signin' }, 401);
    const { on } = await c.req
      .json<{ on?: boolean }>()
      .catch(() => ({ on: undefined }));
    if (typeof on !== 'boolean') return c.json({ status: 'invalid' }, 400);
    if (on) {
      const s = await loadStreak(p.redis, user);
      const n = current(s, dayOf(p.now()));
      if (n < 1)
        return c.json({ status: 'invalid', reason: 'play today first' }, 400);
      // Never replace flair someone else set (a moderator's, or the player's own).
      const now = await p.currentFlair(user);
      if (now && !now.startsWith(FLAIR_PREFIX))
        return c.json(
          {
            status: 'invalid',
            reason: 'You already have flair here, so Last Pin leaves it alone.',
          },
          409
        );
      await p.setFlair(user, flairText(n));
      await p.redis.set(flairKey(user), '1');
    } else {
      if ((await p.redis.get(flairKey(user))) !== '1')
        return c.json({ status: 'ok', on });
      await p.redis.del(flairKey(user));
      // Remove only the flair Last Pin set; if it was changed since, leave it.
      if ((await p.currentFlair(user)).startsWith(FLAIR_PREFIX))
        await p.setFlair(user, null);
    }
    return c.json({ status: 'ok', on });
  });

  return api;
}
