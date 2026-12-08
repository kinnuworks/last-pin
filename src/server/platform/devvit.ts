// The game's Platform on Reddit: Devvit's Redis, Reddit API and realtime.
import { context, reddit, realtime, redis, settings } from '@devvit/web/server';
import type { Platform } from '../routes/game.ts';
import { dayPostKey, notesFor, postKey } from '../routes/game.ts';
import { THEMES, type Theme, channelFor } from '../../shared/api.ts';
import { previousDay, readView } from '../game/vault.ts';
import { pinnedText, vaultTitle } from '../game/pinned.ts';
import type { RedisLike } from '../store/types.ts';

const pinKey = (day: string) => `day:${day}:pin`;
const postingKey = (day: string) => `day:${day}:posting`;

async function postVault(day: string): Promise<string | undefined> {
  const existing = await redis.get(dayPostKey(day));
  if (existing) return existing;
  // Only one caller posts a day's vault, however many race here.
  if (
    !(await redis.set(postingKey(day), '1', {
      nx: true,
      expiration: new Date(Date.now() + 120_000),
    }))
  )
    return undefined;
  const post = await reddit.submitCustomPost({
    title: vaultTitle(day),
    textFallback: {
      text: "Last Pin: today's shared lock. Open the post in the Reddit app or on the web to play.",
    },
  });
  await redis.set(postKey(post.id), day);
  await redis.set(dayPostKey(day), post.id);
  const view = await readView(
    redis as unknown as RedisLike,
    day,
    null,
    Date.now()
  );
  if (view) {
    const comment = await reddit.submitComment({
      id: post.id,
      text: pinnedText(view),
      runAs: 'APP',
    });
    await comment
      .distinguish(true)
      .catch((e) => console.error('could not pin the comment', e));
    await redis.set(pinKey(day), comment.id);
  }
  // Today's vault sits at the top of the sub; yesterday's (ours only) comes down.
  await post
    .sticky(1)
    .catch((e) => console.error('LASTPIN could not sticky the vault', e));
  await post
    .setSuggestedCommentSort('NEW')
    .catch((e) => console.error('LASTPIN could not set comment sort', e));
  const before = await redis.get(dayPostKey(previousDay(day)));
  if (before)
    await reddit
      .getPostById(before as `t3_${string}`)
      .then((p) => p.unsticky())
      .catch((e) => console.error('LASTPIN could not unsticky yesterday', e));
  console.log(
    `LASTPIN posted vault ${day} as ${post.id} in r/${context.subredditName}`
  );
  return post.id;
}

async function refreshPinned(day: string): Promise<void> {
  const id = await redis.get(pinKey(day));
  const view = await readView(
    redis as unknown as RedisLike,
    day,
    null,
    Date.now()
  );
  if (!id || !view) return;
  const notes = await notesFor(redis as unknown as RedisLike, day);
  for (const l of view.locks) if (notes[l.index]) l.note = notes[l.index];
  const comment = await reddit.getCommentById(id as `t1_${string}`);
  await comment.edit({ text: pinnedText(view) });
  // The post's text version (search, AutoModerator, old clients) follows the day's story too.
  const postId = await redis.get(dayPostKey(day));
  if (postId)
    await reddit
      .getPostById(postId as `t3_${string}`)
      .then((p) => p.setTextFallback({ text: pinnedText(view) }))
      .catch((e) => console.error('LASTPIN could not update the text fallback', e));
}

async function replyAsUser(
  day: string,
  text: string
): Promise<string | undefined> {
  const id = await redis.get(pinKey(day));
  const target = (id ??
    (await redis.get(dayPostKey(day))) ??
    context.postId) as `t1_${string}` | `t3_${string}` | undefined;
  if (!target) throw new Error('no post to reply to');
  const reply = await reddit.submitComment({ id: target, text, runAs: 'USER' });
  return reply.url;
}

export const devvitPlatform: Platform = {
  redis: redis as unknown as RedisLike,
  now: () => Date.now(),
  user: async () => (await reddit.getCurrentUsername()) ?? null,
  postId: () => context.postId,
  postVault,
  refreshPinned,
  replyAsUser,
  theme: async () => {
    const v = await settings.get<string | string[]>('pinSymbols');
    const t = Array.isArray(v) ? v[0] : v;
    return (THEMES as readonly string[]).includes(t ?? '')
      ? (t as Theme)
      : 'shapes';
  },
  currentFlair: async (user) => {
    const subredditName = context.subredditName;
    if (!subredditName) return '';
    const sub = await reddit.getSubredditByName(subredditName);
    const res = await sub.getUserFlair({ usernames: [user] });
    return (
      res.users.find((u) => u.user?.toLowerCase() === user.toLowerCase())
        ?.flairText ?? ''
    );
  },
  accountCreated: async () => {
    const me = await reddit.getCurrentUser();
    return me ? me.createdAt.getTime() : null;
  },
  avatar: async (user) => reddit.getSnoovatarUrl(user),
  subreddit: () => context.subredditName,
  isModerator: async () => {
    const subredditName = context.subredditName;
    const username = await reddit.getCurrentUsername();
    if (!subredditName || !username) return false;
    const mods = await reddit.getModerators({ subredditName, username }).all();
    return mods.some(
      (m) => m.username.toLowerCase() === username.toLowerCase()
    );
  },
  setFlair: async (user, text) => {
    const subredditName = context.subredditName;
    if (!subredditName) throw new Error('no subreddit in context');
    if (text === null) await reddit.removeUserFlair(subredditName, user);
    else await reddit.setUserFlair({ subredditName, username: user, text });
  },
  broadcast: async (day, msg) => {
    await realtime.send(channelFor(day), msg as never);
  },
};
