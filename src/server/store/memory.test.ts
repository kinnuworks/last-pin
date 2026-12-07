import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryRedis } from './memory.ts';

test('a watched key changed by someone else aborts EXEC', async () => {
  const r = new MemoryRedis();
  await r.set('k', '1');
  const tx = await r.watch('k');
  await r.set('k', '2');
  await tx.multi();
  await tx.set('k', '3');
  await assert.rejects(() => tx.exec());
  assert.equal(await r.get('k'), '2');
  assert.equal(r.conflicts, 1);
});

test('30 concurrent read-modify-write increments with retry land exactly 30', async () => {
  const r = new MemoryRedis();
  const one = async () => {
    for (;;) {
      const tx = await r.watch('n');
      const cur = parseInt((await r.get('n')) ?? '0', 10);
      await new Promise((res) => setTimeout(res, Math.random() * 3));
      await tx.multi();
      await tx.set('n', String(cur + 1));
      try {
        await tx.exec();
        return;
      } catch {
        /* retry */
      }
    }
  };
  await Promise.all(Array.from({ length: 30 }, one));
  assert.equal(await r.get('n'), '30');
  assert.ok(r.conflicts > 0, 'the race should have produced conflicts');
});

test('hash ops and expiry', async () => {
  const r = new MemoryRedis();
  assert.equal(await r.hSet('h', { a: '1', b: '2' }), 2);
  assert.equal(await r.hIncrBy('h', 'a', 4), 5);
  assert.deepEqual(await r.hGetAll('h'), { a: '5', b: '2' });
  assert.equal(await r.hDel('h', ['b', 'zz']), 1);
  await r.set('t', 'x');
  await r.expire('t', -1);
  assert.equal(await r.get('t'), undefined);
  assert.equal(await r.set('nx', '1', { nx: true }), 'OK');
  assert.equal(await r.set('nx', '2', { nx: true }), '');
  assert.equal(await r.get('nx'), '1');
});
