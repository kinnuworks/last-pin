import { useCallback, useEffect, useRef, useState } from 'react';
import type { GuessResponse, StateResponse, VaultView } from '../shared/api';
import type { Code } from '../shared/engine';
import { forcedState, subscribe } from './bridge';

type Load =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; view: VaultView };

const newReqId = () =>
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export function useVault(path: '/api/state' | '/api/yesterday' = '/api/state') {
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const busy = useRef(false);

  const refresh = useCallback(async () => {
    if (forcedState === 'loading') return;
    if (forcedState === 'error') {
      setLoad({
        kind: 'error',
        message:
          'The vault did not answer. Pull to refresh or try again in a moment.',
      });
      return;
    }
    try {
      const res = await fetch(path);
      const body = (await res.json()) as StateResponse;
      if (body.status === 'ok') setLoad({ kind: 'ready', view: body.view });
      else setLoad({ kind: 'error', message: body.reason });
    } catch {
      setLoad({
        kind: 'error',
        message: 'The vault did not answer. Try again in a moment.',
      });
    }
  }, [path]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load once on mount; state is set when the response arrives
    void refresh();
  }, [refresh]);

  const day = load.kind === 'ready' ? load.view.day : null;
  const final = load.kind === 'ready' ? load.view.final : true;
  useEffect(() => {
    if (!day || final || path !== '/api/state') return;
    // Someone else's guess landed: fetch the new wall (skipped while our own guess is in flight).
    return subscribe(day, () => {
      if (!busy.current) void refresh();
    });
  }, [day, final, path, refresh]);

  const guess = useCallback(
    async (lock: number, code: Code): Promise<GuessResponse> => {
      if (load.kind !== 'ready')
        return { status: 'invalid', reason: 'still loading' };
      busy.current = true;
      try {
        const res = await fetch('/api/guess', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            day: load.view.day,
            lock,
            guess: code,
            reqId: newReqId(),
          }),
        });
        const body = (await res.json()) as GuessResponse;
        // The guess answer carries the vault but not the post's extras (sub, yesterday, today's post): keep ours.
        if ('view' in body)
          setLoad({
            kind: 'ready',
            view: { ...postExtras(load.view), ...body.view },
          });
        return body;
      } catch {
        return {
          status: 'invalid',
          reason: 'The guess did not reach the vault. Try again.',
        };
      } finally {
        busy.current = false;
      }
    },
    [load]
  );

  return { load, refresh, guess };
}

// The fields only the state route fills in, carried over when a guess answer replaces the view.
function postExtras(v: VaultView): Partial<VaultView> {
  const out: Partial<VaultView> = {};
  if (v.sub !== undefined) out.sub = v.sub;
  if (v.hasYesterday !== undefined) out.hasYesterday = v.hasYesterday;
  if (v.todayPost !== undefined) out.todayPost = v.todayPost;
  if (v.yesterday !== undefined) out.yesterday = v.yesterday;
  return out;
}

export function untilTomorrow(endsAt: number, now = Date.now()): string {
  const ms = Math.max(0, endsAt - now);
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  return h ? `${h}h ${m}m` : `${m}m`;
}

export function prettyDay(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}
