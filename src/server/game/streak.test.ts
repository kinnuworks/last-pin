import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EMPTY, advance, current, isoWeek } from './streak.ts';

const play = (days: string[]) =>
  days.reduce((s, d) => advance(s, d), { ...EMPTY });

test('consecutive days build a streak, same day twice counts once', () => {
  const s = play(['2026-12-01', '2026-12-02', '2026-12-02', '2026-12-03']);
  assert.equal(s.count, 3);
  assert.equal(s.best, 3);
});

test('one missed day a week is forgiven, a second one in the same week is not', () => {
  // Week of Mon 30 Nov: miss Wed 2 Dec (forgiven), miss Fri 4 Dec (same week: reset).
  let s = play(['2026-11-30', '2026-12-01', '2026-12-03']);
  assert.equal(s.count, 3);
  s = advance(s, '2026-12-05');
  assert.equal(s.count, 1);
  assert.equal(s.best, 3);
});

test('the forgiveness comes back in a new week', () => {
  // Miss Wed 2 Dec (week 49, forgiven), then miss Mon 7 Dec (week 50, forgiven again).
  const s = play([
    '2026-12-01',
    '2026-12-03',
    '2026-12-04',
    '2026-12-05',
    '2026-12-06',
    '2026-12-08',
  ]);
  assert.equal(s.count, 6);
  // A second miss in week 50 ends it.
  assert.equal(advance(s, '2026-12-10').count, 1);
});

test('two missed days in a row always end it', () => {
  assert.equal(play(['2026-12-01', '2026-12-04']).count, 1);
});

test('current streak reads as 0 once it has lapsed', () => {
  const s = play(['2026-12-01', '2026-12-02']);
  assert.equal(current(s, '2026-12-03'), 2);
  assert.equal(current(s, '2026-12-04'), 2);
  assert.equal(current(s, '2026-12-05'), 0);
});

test('ISO weeks across a year end', () => {
  assert.equal(isoWeek('2026-12-07'), '2026-W50');
  assert.equal(isoWeek('2027-01-01'), '2026-W53');
  assert.equal(isoWeek('2027-01-04'), '2027-W01');
});
