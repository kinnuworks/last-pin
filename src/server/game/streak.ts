// Forgiving streaks: play on consecutive vault days; one missed day per ISO week is forgiven.
import type { RedisLike } from '../store/types.ts';
import { previousDay } from './vault.ts';

export type Streak = {
  count: number;
  best: number;
  last: string | null;
  forgivenWeek: string | null;
};

export const EMPTY: Streak = {
  count: 0,
  best: 0,
  last: null,
  forgivenWeek: null,
};

// ISO week id like 2026-W50, from a YYYY-MM-DD day.
export function isoWeek(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - dow + 3);
  const firstThu = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  const week =
    1 +
    Math.round(
      ((d.getTime() - firstThu.getTime()) / 86_400_000 -
        3 +
        ((firstThu.getUTCDay() + 6) % 7)) /
        7
    );
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

export function advance(s: Streak, day: string): Streak {
  if (s.last === day) return s;
  const y = previousDay(day);
  let next: Streak;
  if (s.last === y) next = { ...s, count: s.count + 1, last: day };
  // The one missed day is yesterday: it counts against yesterday's week.
  else if (s.last === previousDay(y) && s.forgivenWeek !== isoWeek(y))
    next = { ...s, count: s.count + 1, last: day, forgivenWeek: isoWeek(y) };
  else next = { ...s, count: 1, last: day };
  next.best = Math.max(next.best, next.count);
  return next;
}

// What the player sees today: a streak whose last day is too far back has already ended.
export function current(s: Streak, today: string): number {
  if (!s.last) return 0;
  const y = previousDay(today);
  if (s.last === today || s.last === y) return s.count;
  if (s.last === previousDay(y) && s.forgivenWeek !== isoWeek(y))
    return s.count;
  return 0;
}

const key = (user: string) => `streak:${user}`;

export async function loadStreak(
  redis: RedisLike,
  user: string
): Promise<Streak> {
  const raw = await redis.get(key(user));
  return raw ? (JSON.parse(raw) as Streak) : { ...EMPTY };
}

// Called after each accepted guess; only the first of the day changes anything.
export async function recordPlay(
  redis: RedisLike,
  user: string,
  day: string
): Promise<Streak> {
  const s = await loadStreak(redis, user);
  if (s.last === day) return s;
  const next = advance(s, day);
  await redis.set(key(user), JSON.stringify(next));
  // A streak nobody plays for 60 days is gone anyway; the key goes with it.
  await redis.expire(key(user), 60 * 86_400);
  return next;
}
