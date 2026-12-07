// Game API. The same routes run on Reddit (devvit platform) and in the local
// harness (memory platform); only the Platform passed in differs.
import { Hono } from 'hono';
import type {
  GuessRequest,
  GuessResponse,
  StateResponse,
  VaultView,
  WallMessage,
} from '../../shared/api.ts';
import type { RedisLike } from '../store/types.ts';
import {
  dayOf,
  ensureVault,
  previousDay,
  readView,
  submitGuess,
  type StoredVault,
} from '../game/vault.ts';
import { shareText } from '../game/pinned.ts';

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
};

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
  await ensureVault(p.redis, today, p.now());
  if (!(await p.redis.get(dayPostKey(today)))) {
    await p.postVault(today).catch((e) => console.error('lazy post failed', e));
  }
}

export function gameRoutes(p: Platform) {
  const api = new Hono();

  api.get('/state', async (c) => {
    const day = c.req.query('day') ?? (await dayForPost(p));
    const today = dayOf(p.now());
    if (day === today) await ensureVault(p.redis, day, p.now());
    rollover(p).catch((e) => console.error('rollover failed', e));
    const view = await readView(p.redis, day, await p.user(), p.now());
    if (!view)
      return c.json<StateResponse>(
        { status: 'none', reason: 'no vault for that day' },
        404
      );
    return c.json<StateResponse>({ status: 'ok', view });
  });

  api.get('/yesterday', async (c) => {
    const day = previousDay(await dayForPost(p));
    const view = await readView(p.redis, day, await p.user(), p.now());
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
        onOpened: async (_v: StoredVault) => {
          await p.refreshPinned(day);
        },
      }
    );
    if (res.status === 'accepted') {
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

  return api;
}
