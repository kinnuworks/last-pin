// Demo path on the local harness: the real routes and client, in-memory Redis.
import { test, expect, type Page } from '@playwright/test';

const SHOTS = '.kit/shots/states';

async function reset(page: Page, state: string) {
  await page.request.get(`/harness/reset?state=${state}`);
}

async function enter(page: Page, code: number[]) {
  for (let i = 0; i < code.length; i++) {
    await page.getByTestId(`slot-${i}`).click();
    await page.getByTestId(`sym-${code[i]}`).click();
  }
}

test('feed card: readable at 320 px tall, no scroll, live numbers, loads fast', async ({
  page,
}) => {
  await reset(page, 'mid');
  await page.setViewportSize({ width: 375, height: 320 });
  const t0 = Date.now();
  await page.goto('/splash.html');
  await expect(page.getByTestId('card-counter')).toHaveText(/^\d+$/);
  const ms = Date.now() - t0;
  expect(ms, `feed card ready in ${ms} ms`).toBeLessThan(1000);
  await expect(page.getByTestId('card-wall').locator('li')).toHaveCount(3);
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollHeight -
      document.documentElement.clientHeight
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await expect(page.getByTestId('card-cta')).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/card-mid.png` });
});

test('a guess: feedback, the counter falls, your row lands on the wall', async ({
  page,
}) => {
  await reset(page, 'mid');
  await page.goto('/game.html');
  const before = Number(await page.getByTestId('counter').innerText());
  const pins = await page.locator('[data-testid^=slot-]').count();
  await enter(page, [0, 1, 2, 3, 4].slice(0, pins));
  await page.getByTestId('submit').click();
  // A code that breaks a clue on the wall asks once more before it costs a guess.
  if (
    (await page.getByTestId('submit').textContent())?.trim() === 'Guess anyway'
  )
    await page.getByTestId('submit').click();
  await expect(page.getByTestId('banner')).toContainText(/codes? left/);
  await expect(page.getByTestId('wall')).toContainText('you');
  await expect(page.getByTestId('left')).toHaveText(
    '9 of 10 guesses left today'
  );
  await page.waitForTimeout(1000);
  const after = Number(await page.getByTestId('counter').innerText());
  expect(after).toBeLessThanOrEqual(before);
});

test.describe('recorded', () => {
  test('the last pin: your guess opens the lock, the crew is credited, lock 2 goes live', async ({
    page,
  }) => {
    await reset(page, 'nearly');
    await page.goto('/game.html');
    await expect(page.getByTestId('counter')).toHaveText('1');
    const { code } = await (await page.request.get('/harness/secret')).json();
    await enter(page, code);
    await page.getByTestId('submit').click();
    await expect(page.getByTestId('banner')).toContainText(
      'You set the last pin'
    );
    await expect(page.getByTestId('banner')).toContainText('thanks to test_');
    await expect(page.getByTestId('lock-0')).toContainText('✓');
    await page.waitForTimeout(1000);
    await expect(page.getByTestId('counter')).toHaveText('625');
    await page.screenshot({ path: `${SHOTS}/just-opened.png` });
    await expect(page.getByTestId('lock-1')).toBeVisible();
    const state = await (await page.request.get('/api/state')).json();
    expect(state.view.record.locks).toBe(1);
    const pinned = await (await page.request.get('/harness/pinned')).text();
    expect(pinned).toContain('opened by test\\_you'); // markdown-escaped, renders as test_you
  });
});

test('live wall: another player guesses and the open view updates without a reload', async ({
  page,
}) => {
  await reset(page, 'mid');
  await page.goto('/game.html');
  const rows = page.getByTestId('wall').locator('li');
  const n0 = await rows.count();
  // Wait until the page is listening before the other player guesses.
  await expect
    .poll(
      async () =>
        (await (await page.request.get('/harness/listeners')).json()).n
    )
    .toBeGreaterThan(0);
  await page.request.post('/harness/guess-as/test_zed');
  await expect(page.getByTestId('wall')).toContainText('test_zed');
  expect(await rows.count()).toBeGreaterThan(n0);
});

test('the counter lands on the exact codes left even when the browser stops animation frames', async ({
  page,
}) => {
  // Backgrounded tabs, screen capture and some in-app webviews pause requestAnimationFrame.
  await page.addInitScript(() => {
    const real = window.requestAnimationFrame.bind(window);
    (window as unknown as { __stall: boolean }).__stall = false;
    window.requestAnimationFrame = (cb) =>
      (window as unknown as { __stall: boolean }).__stall ? 0 : real(cb);
  });
  await reset(page, 'mid');
  await page.goto('/game.html');
  await expect
    .poll(
      async () =>
        (await (await page.request.get('/harness/listeners')).json()).n
    )
    .toBeGreaterThan(0);
  const guessAs = async (user: string, lock: number, guess: number[]) =>
    page.evaluate(
      async ([u, b]) =>
        (await (
          await fetch(`/api/guess?user=${u}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(b),
          })
        ).json()) as { left: number },
      [user, { day, lock, guess, reqId: `${user}-${lock}-stall` }] as const
    );
  const secret = async () =>
    (await (await page.request.get('/harness/secret')).json()) as {
      code: number[];
      lock: number;
    };
  const day = (
    (await (await page.request.get('/api/state')).json()) as {
      view: { day: string };
    }
  ).view.day;
  // Someone opens the live lock; the next one starts at its full size.
  const s1 = await secret();
  await guessAs('test_lee', s1.lock, s1.code);
  await page.waitForTimeout(1500);
  // Another player's guess starts a long count down; frames freeze partway through it.
  const s2 = await secret();
  const wrong = s2.code.map((x, i) => (i === 0 ? (x + 1) % 4 : x));
  const { left } = await guessAs('test_amy', s2.lock, wrong);
  await page.waitForTimeout(150);
  await page.evaluate(() => {
    (window as unknown as { __stall: boolean }).__stall = true;
  });
  await expect(page.getByTestId('counter')).toHaveText(String(left), {
    timeout: 3000,
  });
});

test('end card: out of guesses, share grid posts as your own reply', async ({
  page,
}) => {
  await reset(page, 'out');
  await page.goto('/game.html');
  await expect(page.getByTestId('endcard')).toContainText(
    "You've used today's 10 guesses"
  );
  await expect(page.getByTestId('grid')).toContainText('Lock 1');
  await page.getByTestId('share').click();
  await expect(page.getByTestId('share')).toHaveText(
    'Posted under the pinned comment'
  );
  const replies = await (await page.request.get('/harness/replies')).json();
  expect(replies).toHaveLength(1);
  expect(replies[0].user).toBe('test_you');
  expect(replies[0].text).toMatch(/10 of 10 guesses/);
  expect(replies[0].text).toMatch(/Lock \d+: [\d,]+ → /);
  expect(replies[0].text).not.toMatch(/[●▲■◆★✚]/);
  await expect(page.getByTestId('streak')).toContainText('Streak: 1 day');
  await page.getByTestId('flair').click();
  await expect(page.getByTestId('flair')).toHaveText('Remove my streak flair');
  const flairs = await (await page.request.get('/harness/flairs')).json();
  expect(flairs.test_you).toBe('Last Pin streak: 1 day');
  await page.screenshot({ path: `${SHOTS}/out.png` });
});

test("yesterday's vault shows every code and the opener", async ({ page }) => {
  await reset(page, 'yesterday');
  await page.goto('/game.html?view=yesterday');
  await expect(page.getByRole('heading')).toContainText('(yesterday)');
  await page.getByTestId('lock-0').click();
  await expect(page.getByTestId('opened')).toContainText('Opened by test_');
  await page.getByTestId('lock-3').click();
  await expect(page.getByTestId('opened')).toContainText('Never opened');
  // Play lock 1's wall back: the counter starts full and falls guess by guess.
  await page.getByTestId('lock-0').click();
  await page.getByTestId('replay').click();
  await expect(page.getByTestId('replay')).toHaveText('Stop');
  await expect(page.getByTestId('opened')).toHaveCount(0);
  await expect(page.getByTestId('opened')).toContainText('Opened by test_', {
    timeout: 20_000,
  });
});

test('a moderator can switch the pins to another symbol set', async ({
  page,
}) => {
  await reset(page, 'mid');
  await page.goto('/game.html?theme=food');
  await expect(page.getByTestId('sym-0')).toHaveAccessibleName('apple');
  await expect(page.getByTestId('wall')).toContainText('🍋');
  await page.screenshot({ path: `${SHOTS}/game-theme-food.png` });
});

for (const state of [
  'fresh',
  'mid',
  'nearly',
  'opened',
  'out',
  'allopen',
  'deep',
  'yesterday',
  'loading',
  'error',
]) {
  test(`state ${state} renders without errors`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    if (!['loading', 'error'].includes(state)) await reset(page, state);
    const q =
      state === 'yesterday'
        ? '?view=yesterday'
        : ['loading', 'error'].includes(state)
          ? `?state=${state}`
          : '';
    await page.goto(`/game.html${q}`);
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${SHOTS}/game-${state}.png` });
    await page.setViewportSize({ width: 375, height: 320 });
    await page.goto(`/splash.html${q}`);
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${SHOTS}/card-${state}.png` });
    expect(errors).toEqual([]);
  });
}

test('a deep day: deeper locks keep coming and the feed card still fits a phone', async ({
  page,
}) => {
  await reset(page, 'deep');
  const state = await (await page.request.get('/api/state')).json();
  expect(state.view.current).toBe(6);
  expect(state.view.locks[6].spec).toEqual({ pins: 6, symbols: 6 });
  await page.setViewportSize({ width: 375, height: 320 });
  await page.goto('/splash.html');
  const chips = page.getByLabel("today's locks");
  await expect(chips).toContainText('Locks 1–6');
  await expect(chips).toContainText('Lock 7');
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await page.screenshot({ path: `${SHOTS}/card-deep-fit.png` });
});

test('the opener leaves a note: their own reply, linked from the lock and the pinned comment', async ({
  page,
}) => {
  await reset(page, 'nearly');
  await page.goto('/game.html');
  const { code } = await (await page.request.get('/harness/secret')).json();
  await enter(page, code);
  await page.getByTestId('submit').click();
  await expect(page.getByTestId('banner')).toContainText(
    'You set the last pin'
  );
  await page.getByTestId('lock-0').click();
  await page
    .getByLabel('your note on this lock')
    .fill('the orange circle was the key');
  await page.getByTestId('post-note').click();
  await expect(page.getByTestId('read-note')).toContainText('Your note');
  await page.screenshot({ path: `${SHOTS}/note-posted.png` });
  const replies = await (await page.request.get('/harness/replies')).json();
  expect(JSON.stringify(replies)).toContain('the orange circle was the key');
  const pinned = await (await page.request.get('/harness/pinned')).text();
  expect(pinned).toContain('Their note');
});
