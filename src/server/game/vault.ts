// The daily vault: one shared chain of locks per day, stored in Redis.
// Works against any RedisLike: the Devvit client on Reddit, MemoryRedis locally.
import {
  CHAIN,
  specAt,
  allowanceFor,
  type Clue,
  type Code,
  type Feedback,
  type LockSpec,
  allCodes,
  feedback,
  infoBits,
  isOpen,
  isValidCode,
  lockSize,
  matches,
} from '../../shared/engine.ts';
import type {
  CrewMember,
  GuessResponse,
  LockView,
  VaultView,
  WallEntry,
} from '../../shared/api.ts';
import type { RedisLike } from '../store/types.ts';

export const WALL_LIMIT = 40;
export const CREW_LIMIT = 10;
const DAY_MS = 86_400_000;
export const KEEP_SECONDS = 60 * 86_400;
const MAX_ATTEMPTS = 60;

type StoredLock = {
  spec: LockSpec;
  code: Code;
  opener?: string;
  openedAt?: number;
};
export type StoredVault = {
  day: string;
  createdAt: number;
  cur: number;
  locks: StoredLock[];
  walls: WallEntry[][];
};

export const keys = (day: string) => ({
  vault: `v:${day}`,
  used: `v:${day}:used`,
  req: `v:${day}:req`,
});

// Vault days run on UTC midnight.
export function dayOf(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}
export function dayEnd(day: string): number {
  return Date.parse(`${day}T00:00:00Z`) + DAY_MS;
}
export function previousDay(day: string): string {
  return dayOf(Date.parse(`${day}T00:00:00Z`) - DAY_MS);
}

export function secureRandom(): number {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0]! / 4294967296;
}

export function newVault(
  day: string,
  now: number,
  rnd: () => number = secureRandom
): StoredVault {
  return {
    day,
    createdAt: now,
    cur: 0,
    locks: CHAIN.map((spec) => ({
      spec: { ...spec },
      code: Array.from({ length: spec.pins }, () =>
        Math.floor(rnd() * spec.symbols)
      ),
    })),
    walls: CHAIN.map(() => []),
  };
}

// Creates the day's vault once, however many requests race to do it.
export async function ensureVault(
  redis: RedisLike,
  day: string,
  now: number,
  rnd?: () => number
): Promise<StoredVault> {
  const k = keys(day);
  const made = await redis.set(k.vault, JSON.stringify(newVault(day, now, rnd)), {
    nx: true,
  });
  if (made) await redis.expire(k.vault, KEEP_SECONDS);
  const raw = await redis.get(k.vault);
  if (!raw) throw new Error(`vault ${day} missing right after creation`);
  return JSON.parse(raw) as StoredVault;
}

export async function loadVault(
  redis: RedisLike,
  day: string
): Promise<StoredVault | undefined> {
  const raw = await redis.get(keys(day).vault);
  return raw ? (JSON.parse(raw) as StoredVault) : undefined;
}

// Codes still possible on a lock, following its wall guess by guess.
// Cached per process: the pool only ever shrinks as the wall grows.
const pools = new Map<string, { n: number; sig: string; pool: Code[] }>();
const sigOf = (wall: readonly WallEntry[], n: number) =>
  n ? JSON.stringify(wall[n - 1]) : '';
export function poolAfter(
  id: string,
  spec: LockSpec,
  wall: readonly WallEntry[]
): Code[] {
  let hit = pools.get(id);
  if (!hit || hit.n > wall.length || hit.sig !== sigOf(wall, hit.n))
    hit = { n: 0, sig: '', pool: allCodes(spec) };
  let pool = hit.pool;
  for (let i = hit.n; i < wall.length; i++) {
    const clue: Clue = { guess: wall[i]!.guess, fb: wall[i]!.fb };
    pool = pool.filter((c) => matches(c, clue));
  }
  pools.set(id, { n: wall.length, sig: sigOf(wall, wall.length), pool });
  if (pools.size > 64) pools.delete(pools.keys().next().value!);
  return pool;
}

// Crew credit: the bits each player's guesses removed from the lock.
export function crewOf(
  spec: LockSpec,
  wall: readonly WallEntry[]
): CrewMember[] {
  const counts = [lockSize(spec), ...wall.map((e) => e.left)];
  const bits = infoBits(counts);
  const by = new Map<string, CrewMember>();
  wall.forEach((e, i) => {
    const m = by.get(e.user) ?? { user: e.user, bits: 0, guesses: 0 };
    m.bits += bits[i]!;
    m.guesses += 1;
    by.set(e.user, m);
  });
  return [...by.values()]
    .map((m) => ({ ...m, bits: Math.round(m.bits * 100) / 100 }))
    .sort((a, b) => b.bits - a.bits || a.user.localeCompare(b.user));
}

export function buildView(
  v: StoredVault,
  user: string | null,
  used: Record<string, string>,
  now: number,
  wallLimit = WALL_LIMIT
): VaultView {
  const final = now >= dayEnd(v.day);
  const locks: LockView[] = v.locks.map((l, index) => {
    const wall = v.walls[index]!;
    const size = lockSize(l.spec);
    const opened = l.opener !== undefined;
    const status: LockView['status'] = opened
      ? 'open'
      : index === v.cur
        ? final
          ? 'unopened'
          : 'current'
        : final
          ? 'unopened'
          : 'sealed';
    const view: LockView = {
      index,
      spec: l.spec,
      status,
      size,
      codesLeft: wall.length ? wall[wall.length - 1]!.left : size,
      wallCount: wall.length,
      wall: wall.slice(-wallLimit),
    };
    if (opened) {
      view.opener = l.opener!;
      view.openedAt = l.openedAt!;
    }
    // The code leaves the server only once the lock is open or the day is over.
    if (opened || final) view.code = l.code;
    if (wall.length) {
      // The top of the crew, plus the viewer's own line wherever they rank.
      const crew = crewOf(l.spec, wall);
      view.crew = crew.slice(0, CREW_LIMIT);
      const mine = user ? crew.find((m) => m.user === user) : undefined;
      if (mine && !view.crew.includes(mine)) view.crew.push(mine);
    }
    return view;
  });
  let bits = 0;
  const fbs: Feedback[] = [];
  const byLock: Feedback[][] = v.locks.map(() => []);
  const path: number[][] = v.locks.map(() => []);
  const openedBy: number[] = [];
  if (user) {
    locks.forEach((l, i) => {
      bits += l.crew?.find((m) => m.user === user)?.bits ?? 0;
      const w = v.walls[i]!;
      w.forEach((e, j) => {
        if (e.user !== user) return;
        fbs.push(e.fb);
        byLock[i]!.push(e.fb);
        if (!path[i]!.length)
          path[i]!.push(j ? w[j - 1]!.left : lockSize(l.spec));
        path[i]!.push(e.left);
      });
      if (l.opener === user) openedBy.push(i);
    });
  }
  return {
    day: v.day,
    current: v.cur,
    final,
    endsAt: dayEnd(v.day),
    locks,
    players: Object.keys(used).length,
    you: {
      name: user,
      used: user ? parseInt(used[user] ?? '0', 10) : 0,
      allowance: allowanceFor(openedBy.length),
      bits: Math.round(bits * 100) / 100,
      opened: openedBy,
      feedback: fbs,
      byLock,
      path,
    },
  };
}

export async function readView(
  redis: RedisLike,
  day: string,
  user: string | null,
  now: number,
  wallLimit = WALL_LIMIT
): Promise<VaultView | undefined> {
  const k = keys(day);
  const [v, used] = await Promise.all([
    loadVault(redis, day),
    redis.hGetAll(k.used),
  ]);
  return v ? buildView(v, user, used, now, wallLimit) : undefined;
}

// So many guesses landed at once that this one lost every retry. The route answers 'try again'.
export class GaveUp extends Error {}

export type GuessStats = { attempts: number; conflicts: number };

export type GuessHooks = {
  // Runs once, after the transaction that opened a lock commits.
  onOpened?: (v: StoredVault, index: number) => Promise<void>;
};

export async function submitGuess(
  redis: RedisLike,
  args: {
    day: string;
    user: string | null;
    lock: number;
    guess: unknown;
    reqId: string;
    now: number;
  },
  stats?: GuessStats,
  hooks?: GuessHooks
): Promise<GuessResponse> {
  const { day, user, lock, guess, reqId, now } = args;
  if (!user) return { status: 'signin' };
  if (typeof reqId !== 'string' || reqId.length < 8 || reqId.length > 64)
    return { status: 'invalid', reason: 'bad request id' };
  const k = keys(day);
  const reqKey = `${user}:${reqId}`;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    if (stats) stats.attempts = attempt;
    const tx = await redis.watch(k.vault, k.used, k.req);
    const [prior, raw, used] = await Promise.all([
      redis.hGet(k.req, reqKey),
      redis.get(k.vault),
      redis.hGetAll(k.used),
    ]);
    if (!raw) {
      await tx.unwatch();
      return { status: 'invalid', reason: 'no vault for that day' };
    }
    const v = JSON.parse(raw) as StoredVault;
    const view = () => buildView(v, user, used, now);
    if (prior) {
      // A retry of a guess that already landed: same answer, today's wall, no new side effects.
      await tx.unwatch();
      const slim = JSON.parse(prior) as {
        fb: Feedback;
        opened: boolean;
        before: number;
        left: number;
      };
      return { status: 'accepted', ...slim, view: view(), replayed: true };
    }
    if (now >= dayEnd(day)) {
      await tx.unwatch();
      return { status: 'closed', view: view() };
    }
    if (lock !== v.cur || v.cur >= v.locks.length) {
      await tx.unwatch();
      return { status: 'stale', view: view() };
    }
    const usedNow = parseInt(used[user] ?? '0', 10);
    const mineOpened = v.locks.filter((x) => x.opener === user).length;
    if (usedNow >= allowanceFor(mineOpened)) {
      await tx.unwatch();
      return { status: 'out', view: view() };
    }
    const L = v.locks[v.cur]!;
    if (!isValidCode(guess, L.spec)) {
      await tx.unwatch();
      return { status: 'invalid', reason: 'that guess does not fit this lock' };
    }
    const wall = v.walls[v.cur]!;
    const before = wall.length ? wall[wall.length - 1]!.left : lockSize(L.spec);
    const fb = feedback(L.code, guess);
    const pool = poolAfter(
      `${day}:${v.cur}:${v.createdAt}:${L.code.join('')}`,
      L.spec,
      wall
    );
    const left = pool.filter((c) => matches(c, { guess, fb })).length;
    wall.push({ user, guess: [...guess], fb, left, at: now });
    const opened = isOpen(fb, L.spec);
    const openedIndex = v.cur;
    if (opened) {
      L.opener = user;
      L.openedAt = now;
      v.cur += 1;
      if (v.cur >= v.locks.length) {
        // The last lock of the day fell: a deeper one takes its place.
        const spec = specAt(v.cur);
        v.locks.push({
          spec,
          code: Array.from({ length: spec.pins }, () =>
            Math.floor(secureRandom() * spec.symbols)
          ),
        });
        v.walls.push([]);
      }
    }
    used[user] = String(usedNow + 1);
    const result: GuessResponse = {
      status: 'accepted',
      fb,
      opened,
      before,
      left,
      view: view(),
    };
    try {
      await tx.multi();
      await tx.set(k.vault, JSON.stringify(v));
      await tx.hIncrBy(k.used, user, 1);
      await tx.hSet(k.req, {
        [reqKey]: JSON.stringify({ fb, opened, before, left }),
      });
      await tx.expire(k.req, KEEP_SECONDS);
      // Devvit's data rules: player data doesn't stay forever. Each guess pushes the day's keys 60 days out.
      await tx.expire(k.vault, KEEP_SECONDS);
      await tx.expire(k.used, KEEP_SECONDS);
      const out = await tx.exec();
      if (Array.isArray(out) && out.length >= 3) {
        if (opened && hooks?.onOpened)
          await hooks
            .onOpened(v, openedIndex)
            .catch((e) => console.error('onOpened failed', e));
        return result;
      }
    } catch {
      // A watched key changed under us: someone else's guess landed first. Retry on fresh state.
    }
    if (stats) stats.conflicts++;
    await new Promise((r) =>
      setTimeout(r, 2 + Math.random() * 10 * Math.min(attempt, 6))
    );
  }
  throw new GaveUp(`guess ${reqId} gave up after ${MAX_ATTEMPTS} attempts`);
}
