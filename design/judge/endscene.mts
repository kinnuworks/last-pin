// Stages a played-out day on the design harness (5188) for the end-card shot: test_you guesses
// codes that still fit the wall, other test accounts guess in between, and the engine scores it all.
import { allCodes, matches, type Code } from '../../src/shared/engine.ts';
const H = process.env.H ?? 'http://127.0.0.1:5188';
const others = ['test_amy', 'test_raj', 'test_lee', 'test_sam'];
let seed = Number(process.env.SEED ?? 3);
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const state = async (user = 'test_you') => (await (await fetch(`${H}/api/state?user=${user}`)).json()).view;
await fetch(`${H}/harness/reset?state=fresh`);
for (let turn = 0; turn < 60; turn++) {
  const v = await state();
  if (v.you.used >= v.you.allowance) break;
  if (turn % Number(process.env.EVERY ?? 1) === 0)
    await fetch(`${H}/harness/guess-as/${others[turn % others.length]}`, { method: 'POST' });
  const w = await state();
  const lock = w.locks[w.current];
  const pool = allCodes(lock.spec).filter((c: Code) => lock.wall.every((e: { guess: Code; fb: { exact: number; near: number } }) => matches(c, e)));
  // When one code is left, another player usually gets there first.
  if (pool.length === 1 && rnd() < Number(process.env.STEAL ?? 0.7)) {
    const who = others[(turn + 1) % others.length];
    await fetch(`${H}/api/guess?user=${who}`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ day: w.day, lock: w.current, guess: pool[0], reqId: `endscene-open-${turn}-${seed}` }),
    });
    continue;
  }
  // A casual player: about a third of the time the guess still fits every clue.
  const all = allCodes(lock.spec);
  let pick: Code = rnd() < Number(process.env.FIT ?? 0.35)
    ? pool[Math.floor(rnd() * pool.length)]!
    : all[Math.floor(rnd() * all.length)]!;
  if (pool.length > 1 && pool.some((c: Code) => c.join() === pick.join())) {
    const { code } = await (await fetch(`${H}/harness/secret`)).json();
    // leave the opening to whoever finds the last code; avoid jumping straight to it
    const notIt = pool.filter((c: Code) => c.join() !== code.join());
    pick = notIt[Math.floor(rnd() * notIt.length)]!;
  }
  await fetch(`${H}/api/guess?user=test_you`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ day: w.day, lock: w.current, guess: pick, reqId: `endscene-${turn}-${seed}` }),
  });
}
const v = await state();
console.log('used', v.you.used, 'of', v.you.allowance, 'opened', v.you.opened, 'path', JSON.stringify(v.you.path), 'current', v.current);
