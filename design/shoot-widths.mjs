// Card and game at phone widths (375 and 320), every state. Needs the design dev server (5179) and harness (5188).
import { createRequire } from 'node:module';
const require = createRequire(process.cwd() + '/package.json');
const { chromium } = require('@playwright/test');
const B = 'http://127.0.0.1:5179', H = 'http://127.0.0.1:5188';
const out = process.env.OUT || 'design/shots/widths';
const states = (process.env.STATES || 'fresh mid nearly opened out allopen deep yesterday error').split(' ');
const widths = (process.env.WIDTHS || '375 320').split(' ').map(Number);
const fs = await import('node:fs'); fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
for (const w of widths) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 320 }, deviceScaleFactor: 2 });
  await ctx.addInitScript(() => { if (!location.search.includes('howto')) localStorage.setItem('lastpin:howto-seen', '1'); });
  const page = await ctx.newPage();
  for (const st of states) {
    await fetch(`${H}/harness/reset?state=${st}`);
    const q = st === 'yesterday' ? 'view=yesterday' : st === 'error' ? 'state=error' : '';
    await page.setViewportSize({ width: w, height: 320 });
    await page.goto(`${B}/splash.html?${q}`); await page.waitForTimeout(700);
    await page.screenshot({ path: `${out}/card-${st}-${w}.png` });
    await page.setViewportSize({ width: w, height: w === 320 ? 640 : 760 });
    await page.goto(`${B}/game.html?${q}`); await page.waitForTimeout(900);
    await page.screenshot({ path: `${out}/game-${st}-${w}.png` });
    const sw = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (sw > 0) console.log(`OVERFLOW x ${st} ${w}: ${sw}`);
  }
  await ctx.close();
}
await browser.close();
console.log('done');
