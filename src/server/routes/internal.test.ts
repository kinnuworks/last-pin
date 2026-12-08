import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryRedis } from '../store/memory.ts';
import { internalRoutes } from './internal.ts';
import { notesKey, postKey, type Platform } from './game.ts';

test("deleting a note's comment drops its link and refreshes the pinned comment (Devvit data rules)", async () => {
  const redis = new MemoryRedis();
  const refreshed: string[] = [];
  const p = {
    redis,
    now: () => Date.parse('2026-12-07T10:00:00Z'),
    refreshPinned: async (day: string) => {
      refreshed.push(day);
    },
  } as unknown as Platform;
  await redis.set(postKey('t3_abc'), '2026-12-07');
  await redis.hSet(notesKey('2026-12-07'), {
    '0': 'https://www.reddit.com/r/x/comments/abc/_/n1te/',
    '1': 'https://www.reddit.com/r/x/comments/abc/_/keep9/',
  });
  const app = internalRoutes(p);
  const res = await app.request('/triggers/on-comment-delete', {
    method: 'POST',
    body: JSON.stringify({ commentId: 't1_n1te', postId: 't3_abc' }),
    headers: { 'content-type': 'application/json' },
  });
  assert.equal(res.status, 200);
  assert.deepEqual(await redis.hGetAll(notesKey('2026-12-07')), {
    '1': 'https://www.reddit.com/r/x/comments/abc/_/keep9/',
  });
  assert.deepEqual(refreshed, ['2026-12-07']);
  const other = await app.request('/triggers/on-comment-delete', {
    method: 'POST',
    body: JSON.stringify({ commentId: 't1_zzz', postId: 't3_unknown' }),
    headers: { 'content-type': 'application/json' },
  });
  assert.equal(other.status, 200);
  assert.deepEqual(refreshed, ['2026-12-07']);
});
