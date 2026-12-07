// Reddit-side endpoints: install trigger, midnight scheduler, mod menu.
import { Hono } from 'hono';
import type { UiResponse, TriggerResponse } from '@devvit/web/shared';
import type { Platform } from './game.ts';
import { dayPostKey } from './game.ts';
import { dayOf, ensureVault } from '../game/vault.ts';
import { selfTest } from '../game/selftest.ts';

export function internalRoutes(p: Platform) {
  const r = new Hono();

  const postToday = async () => {
    const day = dayOf(p.now());
    await ensureVault(p.redis, day, p.now());
    return (await p.postVault(day)) ?? (await p.redis.get(dayPostKey(day)));
  };

  r.post('/triggers/on-app-install', async (c) => {
    try {
      const id = await postToday();
      return c.json<TriggerResponse>({
        status: 'success',
        message: `vault post ${id}`,
      });
    } catch (e) {
      console.error('install post failed', e);
      return c.json<TriggerResponse>(
        { status: 'error', message: 'could not post the vault' },
        400
      );
    }
  });

  r.post('/scheduler/daily-vault', async (c) => {
    try {
      const id = await postToday();
      return c.json({ status: 'ok', id });
    } catch (e) {
      console.error('scheduled post failed', e);
      return c.json({ status: 'error' }, 500);
    }
  });

  r.post('/menu/post-today', async (c) => {
    if (!(await p.isModerator()))
      return c.json<UiResponse>({ showToast: 'Moderators only' }, 403);
    try {
      const id = await postToday();
      return c.json<UiResponse>(
        id
          ? {
              showToast: "Today's vault is up",
              navigateTo: `https://reddit.com/comments/${id.replace(/^t3_/, '')}`,
            }
          : { showToast: 'Posting, try again in a moment' }
      );
    } catch (e) {
      console.error('menu post failed', e);
      return c.json<UiResponse>({ showToast: 'Could not post the vault' }, 400);
    }
  });

  // Break test on Reddit's real Redis (mod menu). Logs LASTPIN SELFTEST lines (devvit logs).
  r.post('/menu/selftest', async (c) => {
    if (!(await p.isModerator()))
      return c.json<UiResponse>({ showToast: 'Moderators only' }, 403);
    try {
      const { summary } = await selfTest(p.redis, 10);
      await p.redis.set('selftest:last', JSON.stringify(summary));
      return c.json<UiResponse>({
        showToast: `Self-test: ${summary.rounds} rounds, ${summary.guesses} guesses, ${summary.violations} violations`,
      });
    } catch (e) {
      console.error('LASTPIN SELFTEST failed', e);
      return c.json<UiResponse>(
        { showToast: 'Self-test failed, see the logs' },
        400
      );
    }
  });

  return r;
}
