// Break test (evidence/EVAL_PLAN.md): many players guessing on one lock at the same moment.
// Runs on whatever Redis it is given: Reddit's real Redis via the mod menu, MemoryRedis in tests.
// Uses far-future vault days so it never touches a real day's vault, and deletes them after.
import { CHAIN, DAILY_GUESSES, allCodes, allowanceFor } from '../../shared/engine.ts';
import type { GuessResponse } from '../../shared/api.ts';
import type { RedisLike } from '../store/types.ts';
import {
  type GuessStats,
  ensureVault,
  keys,
  loadVault,
  submitGuess,
} from './vault.ts';

export type RoundResult = {
  round: number;
  players: number;
  accepted: number;
  greedyAccepted: number;
  openings: number;
  stale: number;
  allowanceBreaches: number;
  leaks: number;
  conflicts: number;
  ms: number;
};

// Any code of a lock that is not open, appearing in a response, is a leak.
function leaksIn(res: GuessResponse, secrets: string[]): number {
  if (!('view' in res)) return 0;
  let n = 0;
  for (const l of res.view.locks) {
    if (l.status !== 'open' && l.code) n++;
  }
  const text = JSON.stringify(res);
  for (const s of secrets) if (text.includes(`"code":${s}`)) n++;
  return n;
}

export async function selfTestRound(
  redis: RedisLike,
  round: number,
  players: number
): Promise<RoundResult> {
  const day = `${2100 + round}-01-01`;
  const now = Date.parse(`${day}T12:00:00Z`);
  const k = keys(day);
  await redis.del(k.vault, k.used, k.req);
  const v = await ensureVault(redis, day, now);
  const secret = v.locks[0]!.code;
  const sealed = v.locks.slice(1).map((l) => JSON.stringify(l.code));
  const wrong = allCodes(CHAIN[0]!).filter((c) => c.join() !== secret.join());
  const stats: GuessStats = { attempts: 0, conflicts: 0 };
  const t0 = Date.now();

  // Phase 1: one greedy player fires more than the allowance at once, all wrong codes.
  const greedy = await Promise.all(
    Array.from({ length: DAILY_GUESSES + 5 }, (_, g) =>
      submitGuess(
        redis,
        {
          day,
          user: 'selftest_greedy',
          lock: 0,
          guess: wrong[g % wrong.length]!,
          reqId: `st-${round}-greedy-${g}`,
          now,
        },
        stats
      )
    )
  );
  // Phase 2: the crowd fires at once; half of them send the right code, so many race to open it.
  const crowd = await Promise.all(
    Array.from({ length: players }, (_, p) =>
      submitGuess(
        redis,
        {
          day,
          user: `selftest_${p}`,
          lock: 0,
          guess: p % 2 === 0 ? secret : wrong[p % wrong.length]!,
          reqId: `st-${round}-${p}-x`,
          now,
        },
        stats
      )
    )
  );
  const results = [...greedy, ...crowd];
  const after = (await loadVault(redis, day))!;
  const used = await redis.hGetAll(k.used);

  const openings = after.locks.filter((l) => l.opener !== undefined).length;
  const acceptedOpen = results.filter(
    (r) => r.status === 'accepted' && r.opened
  ).length;
  // Each player's allowance: the daily guesses plus the bonus for every lock they opened.
  const breaches = Object.entries(used).filter(
    ([u, n]) =>
      Number(n) >
      allowanceFor(after.locks.filter((l) => l.opener === u).length)
  ).length;
  const leaks = results.reduce((s, r) => s + leaksIn(r, sealed), 0);
  const out: RoundResult = {
    round,
    players: players + 1,
    accepted: results.filter((r) => r.status === 'accepted').length,
    greedyAccepted: greedy.filter((r) => r.status === 'accepted').length,
    // Two openings of one lock show up either as more than one opener in the store or
    // more than one "opened" answer sent back.
    openings: Math.max(openings, acceptedOpen),
    stale: results.filter((r) => r.status === 'stale').length,
    allowanceBreaches: breaches,
    leaks,
    conflicts: stats.conflicts,
    ms: Date.now() - t0,
  };
  await redis.del(k.vault, k.used, k.req);
  return out;
}

export function violations(r: RoundResult): number {
  return (r.openings > 1 ? 1 : 0) + r.allowanceBreaches + r.leaks;
}

export async function selfTest(
  redis: RedisLike,
  rounds = 10,
  log: (s: string) => void = console.log
) {
  const all: RoundResult[] = [];
  for (let i = 0; i < rounds; i++) {
    const players = 20 + Math.round((30 * i) / Math.max(1, rounds - 1));
    const r = await selfTestRound(redis, i, players);
    all.push(r);
    log(
      `LASTPIN SELFTEST ${JSON.stringify({ ...r, violations: violations(r) })}`
    );
  }
  const total = all.reduce((s, r) => s + violations(r), 0);
  const summary = {
    rounds: all.length,
    guesses: all.reduce((s, r) => s + r.players, 0),
    violations: total,
    openingsPerRound: all.map((r) => r.openings),
    conflictsRetried: all.reduce((s, r) => s + r.conflicts, 0),
    at: new Date().toISOString(),
  };
  log(`LASTPIN SELFTEST SUMMARY ${JSON.stringify(summary)}`);
  return { rounds: all, summary };
}
