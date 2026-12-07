import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryRedis } from '../store/memory.ts';
import { selfTest } from './selftest.ts';

test('self-test on the in-memory store: 10 rounds, zero violations, one opening each', async () => {
  const redis = new MemoryRedis();
  const lines: string[] = [];
  const { summary, rounds } = await selfTest(redis, 10, (s) => lines.push(s));
  assert.equal(summary.violations, 0);
  assert.deepEqual(summary.openingsPerRound, Array(10).fill(1));
  assert.ok(
    rounds.every((r) => r.greedyAccepted === 10),
    'the greedy player gets exactly the allowance'
  );
  assert.ok(summary.conflictsRetried > 0, 'the rounds really raced');
  assert.equal(lines.length, 11);
  // Leaves nothing behind.
  assert.equal(await redis.get('v:2100-01-01'), undefined);
});
