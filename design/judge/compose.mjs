// Renders the thumbnail and gallery from design/judge/raw/*.png through compose.html.
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const require = createRequire(process.cwd() + '/package.json');
const { chromium } = require('@playwright/test');
const page0 = pathToFileURL(resolve('design/judge/compose.html')).href;
const raw = (f) => `raw/${f}`;
const jobs = [
  ['thumbnail.png', { kind: 'thumb', img: raw('card.png'), w: 800 }],
  ['gallery-1-card.png', { n: 1, frame: 'card', img: raw('card.png'), w: 720,
    h: 'The vault sits right in the feed',
    b: 'The codes still possible, the newest guesses and who opened the last lock, all on the post itself. One tap opens the lock.' }],
  ['gallery-2-wall.png', { n: 2, img: raw('wall.png'), pw: 470, ph: 900,
    h: 'One wall for the whole sub',
    b: 'Every guess lands on the same wall with its clue: right spot, wrong spot, not in it. The counter shows how far each one cut the codes left.' }],
  ['gallery-3-opening.png', { n: 3, img: raw('opening.png'), pw: 470, ph: 900, top: 120,
    h: 'Enter the last code, open the lock',
    b: 'Whoever sets the last pin opens the lock for everyone and gets 2 more guesses. The next lock goes live at once.' }],
  ['gallery-4-end.png', { n: 4, img: raw('end.png'), pw: 470, ph: 900, top: 70,
    h: 'Your path, ready to comment',
    b: 'Out of guesses? See how far you moved the counter, then post your path under the pinned comment as yourself, or send it to a friend.' }],
  ['gallery-5-yesterday.png', { n: 5, img: raw('yesterday.png'), pw: 470, ph: 900, top: 0,
    h: "Play yesterday's wall back",
    b: 'A closed day replays guess by guess, so the sub can watch the counter fall and see the codes nobody cracked.' }],
];
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1500, height: 1000 }, deviceScaleFactor: 2 });
for (const [file, p] of jobs) {
  await page.goto(`${page0}?${new URLSearchParams(Object.entries(p).map(([k, v]) => [k, String(v)]))}`);
  await page.waitForLoadState('networkidle'); await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(200);
  await page.screenshot({ path: `design/judge/${file}` });
  console.log(file);
}
await browser.close();
