// Raw product screenshots for the judge images, from the design dev server (5179) and harness (5188).
// ONLY=scene after design/judge/scene.sh (the lock-3 scene); ONLY=end after endscene.mts; then ONLY='opening yesterday'.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(process.cwd() + '/package.json');
const { chromium } = require('@playwright/test');
const B = 'http://127.0.0.1:5179', H = 'http://127.0.0.1:5188';
const out = 'design/judge/raw';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 375, height: 320 }, deviceScaleFactor: 3 });
await ctx.addInitScript(() => localStorage.setItem('lastpin:howto-seen', '1'));
const page = await ctx.newPage();
const tid = (t) => page.getByTestId(t);
const only = (process.env.ONLY || 'scene opening end yesterday').split(' ');

if (only.includes('scene')) {
  await page.goto(`${B}/splash.html`); await page.waitForTimeout(1200);
  await page.screenshot({ path: `${out}/card.png` });
  await page.setViewportSize({ width: 375, height: 760 });
  await page.goto(`${B}/game.html`); await page.waitForTimeout(1500);
  await page.screenshot({ path: `${out}/wall.png` });
}
if (only.includes('opening')) {
  await fetch(`${H}/harness/reset?state=nearly`);
  await page.setViewportSize({ width: 375, height: 760 });
  await page.goto(`${B}/game.html`); await page.waitForTimeout(1000);
  const { code } = await (await fetch(`${H}/harness/secret`)).json();
  for (let i = 0; i < code.length; i++) { await tid(`slot-${i}`).click(); await tid(`sym-${code[i]}`).click(); }
  await tid('submit').click();
  await page.waitForTimeout(Number(process.env.OPEN_MS || 1300));
  await page.screenshot({ path: `${out}/opening.png` });
}
// 'end' uses the day endscene.mts staged (EVERY=2 SEED=23); run it just before.
if (only.includes('end')) {
  await page.setViewportSize({ width: 375, height: 760 });
  await page.goto(`${B}/game.html`); await page.waitForTimeout(1000);
  await page.locator('main').evaluate((m) => m.scrollTo(0, 9999)); await page.waitForTimeout(300);
  await page.screenshot({ path: `${out}/end.png` });
}
if (only.includes('yesterday')) {
  await fetch(`${H}/harness/reset?state=yesterday`);
  await page.setViewportSize({ width: 375, height: 760 });
  await page.goto(`${B}/game.html?view=yesterday`); await page.waitForTimeout(1000);
  await tid('lock-1').click(); await page.waitForTimeout(300);
  await tid('replay').click();
  await page.waitForTimeout(Number(process.env.REPLAY_MS || 1800));
  await page.screenshot({ path: `${out}/yesterday.png` });
}
await browser.close();
console.log('done');
