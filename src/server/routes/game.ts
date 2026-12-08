// Game API. The same routes run on Reddit (devvit platform) and in the local
// harness (memory platform); only the Platform passed in differs.
import { Hono } from 'hono';
import { noteReply } from '../../shared/api.ts';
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
  loadVault,
  dayEnd,
  GaveUp,
  KEEP_SECONDS,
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
  // When the current user's Reddit account was created (ms), or null if Reddit doesn't say.
  accountCreated(): Promise<number | null>;
  // The subreddit's name, without "r/".
  subreddit(): string | undefined;
  // A user's snoovatar image URL, or undefined when they have none.
  avatar(user: string): Promise<string | undefined>;
};

const avatarKey = (user: string) => `avatar:${user}`;
const AVATAR_TTL_S = 86_400;

// Snoovatars for the openers. A found or missing avatar is cached for a day; a
// failed lookup is not cached and the view goes out without it.
async function withAvatars(p: Platform, view: VaultView) {
  await Promise.all(
    view.locks.map(async (l) => {
      if (!l.opener) return;
      const key = avatarKey(l.opener);
      let url = await p.redis.get(key);
      if (url === undefined || url === null) {
        try {
          url = (await p.avatar(l.opener)) ?? '';
        } catch {
          return;
        }
        await p.redis.set(key, url);
        await p.redis.expire(key, AVATAR_TTL_S);
      }
      if (url) l.openerAvatar = url;
    })
  );
}

export const MIN_ACCOUNT_AGE_MS = 2 * 86_400_000;
// The account-age check guards a busy day's race against throwaway accounts; a quiet sub lets everyone play.
export const YOUNG_GATE_PLAYERS = 25;

// Whether the current user is too new to guess on this day (only once the day is busy).
async function tooYoung(p: Platform, day: string, user: string | null) {
  if (!user) return false;
  const used = keys(day).used;
  if ((await p.redis.hLen(used)) < YOUNG_GATE_PLAYERS) return false;
  if ((await p.redis.hGet(used, user)) !== undefined) return false;
  const born = await p.accountCreated().catch(() => null);
  return born !== null && p.now() - born < MIN_ACCOUNT_AGE_MS;
}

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
  const notes = await notesFor(p.redis, view.day);
  for (const l of view.locks) if (notes[l.index]) l.note = notes[l.index];
  await withAvatars(p, view);
  view.openers = Object.entries(await p.redis.hGetAll(OPENERS_KEY))
    .map(([user, n]) => ({ user, locks: parseInt(n, 10) }))
    .sort((x, y) => y.locks - x.locks || x.user.localeCompare(y.user))
    .slice(0, 3);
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

export const OPENERS_KEY = 'openers';
export const notesKey = (day: string) => `v:${day}:notes`;
export const NOTE_MAX = 140;

// Notes by lock index for a day (links to the openers' own replies).
export async function notesFor(
  redis: RedisLike,
  day: string
): Promise<Record<string, string>> {
  return redis.hGetAll(notesKey(day));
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
    await withStreak(p, view);
    view.sub = p.subreddit();
    const prev = await loadVault(p.redis, previousDay(day));
    view.hasYesterday = !!prev;
    if (prev)
      view.yesterday = {
        opened: prev.locks.filter((l) => l.opener !== undefined).length,
        locks: prev.locks.length,
      };
    if (day !== today) {
      const todayPost = await p.redis.get(dayPostKey(today));
      if (todayPost && todayPost !== p.postId()) view.todayPost = todayPost;
    }
    if (day === today && (await tooYoung(p, day, view.you.name)))
      view.you.young = true;
    return c.json<StateResponse>({ status: 'ok', view });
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
    // Throwaway accounts would mean extra guesses in a busy race: there a new account watches.
    if (await tooYoung(p, day, user))
      return c.json<GuessResponse>(
        { status: 'young', days: MIN_ACCOUNT_AGE_MS / 86_400_000 },
        403
      );
    let res: GuessResponse;
    try {
      res = await submitGuess(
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
            // The sub's top openers, all time.
            await p.redis.hIncrBy(OPENERS_KEY, user!, 1);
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
    } catch (e) {
      if (!(e instanceof GaveUp)) throw e;
      console.error('LASTPIN busy:', e.message);
      return c.json<GuessResponse>(
        {
          status: 'invalid',
          reason:
            'So many guesses landed at once that yours did not. Try again.',
        },
        503
      );
    }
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
      await p.redis.expire(sk, KEEP_SECONDS);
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
  // The player who set a lock's last pin can leave one note on it: their own
  // reply under the pinned comment, so the sub's moderation applies to it.
  api.post('/note', async (c) => {
    const day = await dayForPost(p);
    const user = await p.user();
    if (!user) return c.json({ status: 'signin' }, 401);
    let body: { day?: string; lock?: number; text?: string };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ status: 'invalid', reason: 'bad body' }, 400);
    }
    if (body.day !== day)
      return c.json(
        { status: 'invalid', reason: 'this post is for another day' },
        400
      );
    if (p.now() >= dayEnd(day))
      return c.json(
        { status: 'invalid', reason: 'this vault has closed' },
        400
      );
    const lock = Number(body.lock);
    const v = await loadVault(p.redis, day);
    const L = v && Number.isInteger(lock) ? v.locks[lock] : undefined;
    if (!L || L.opener !== user)
      return c.json(
        {
          status: 'invalid',
          reason: 'only the player who opened this lock can leave its note',
        },
        403
      );
    const text = String(body.text ?? '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!text || text.length > NOTE_MAX)
      return c.json(
        { status: 'invalid', reason: `a note is 1 to ${NOTE_MAX} characters` },
        400
      );
    const nk = `note:${day}:${lock}`;
    if (!(await p.redis.set(nk, 'pending', { nx: true }))) {
      const url = await p.redis.hGet(notesKey(day), String(lock));
      return c.json({ status: 'ok', url, again: true });
    }
    try {
      const url = await p.replyAsUser(day, noteReply(lock, text));
      await p.redis.hSet(notesKey(day), { [String(lock)]: url ?? '' });
      await p.redis.set(nk, 'posted');
      await p.redis.expire(nk, KEEP_SECONDS);
      await p.redis.expire(notesKey(day), KEEP_SECONDS);
      await p
        .refreshPinned(day)
        .catch((e) => console.error('refreshPinned failed', e));
      return c.json({ status: 'ok', url });
    } catch (e) {
      await p.redis.del(nk);
      console.error('note reply failed', e);
      return c.json(
        {
          status: 'invalid',
          reason: 'Reddit did not take the reply; try again',
        },
        502
      );
    }
  });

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
