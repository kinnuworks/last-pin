// Records the core loop on the design server for the README GIF: one guess cuts the codes left,
// then the last code opens the lock. Run design/judge/scene.sh first (lock 3, a low counter).
import { createRequire } from 'node:module';
import { allCodes, matches, type Code } from '../../src/shared/engine.ts';
const require = createRequire(process.cwd() + '/package.json');
const { chromium } = require('@playwright/test');
const B = 'http://127.0.0.1:5179', H = 'http://127.0.0.1:5188';
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 375, height: 700 }, deviceScaleFactor: 2 });
const dir = process.env.FRAMES ?? 'design/judge/frames';
(await import('node:fs')).mkdirSync(dir, { recursive: true });
await ctx.addInitScript(() => localStorage.setItem('lastpin:howto-seen', '1'));
const page = await ctx.newPage();
const tid = (t: string) => page.getByTestId(t);
const enter = async (code: Code) => {
  for (let i = 0; i < code.length; i++) {
    await tid(`slot-${i}`).click(); await page.waitForTimeout(120);
    await tid(`sym-${code[i]}`).click(); await page.waitForTimeout(260);
  }
};
await page.goto(`${B}/game.html`);
await page.waitForTimeout(1500);
const v = (await (await fetch(`${H}/api/state`)).json()).view;
const lock = v.locks[v.current];
const { code: secret } = await (await fetch(`${H}/harness/secret`)).json();
const pool = allCodes(lock.spec).filter((c: Code) => lock.wall.every((e: { guess: Code; fb: { exact: number; near: number } }) => matches(c, e)));
// The fitting guess that leaves 2 to 4 codes, but isn't the answer.
const fb = (c: Code, g: Code) => { const ex = c.filter((x, i) => x === g[i]).length; let common = 0; for (let s = 0; s < lock.spec.symbols; s++) common += Math.min(c.filter((x) => x === s).length, g.filter((x) => x === s).length); return { exact: ex, near: common - ex }; };
const after = (g: Code) => pool.filter((c) => { const f = fb(secret, g), h = fb(c, g); return f.exact === h.exact && f.near === h.near; }).length;
const guesses = pool.filter((c: Code) => c.join() !== secret.join());
guesses.sort((a: Code, b: Code) => after(a) - after(b));
const first = guesses.find((g: Code) => after(g) >= 2 && after(g) <= 4) ?? guesses[0]!;
// Sharp frames: screenshots in a loop while the taps run, each with its time.
let rec = true;
const times: number[] = [];
const t0 = Date.now();
const loop = (async () => {
  while (rec) {
    await page.screenshot({ path: `${dir}/f${String(times.length).padStart(4, '0')}.png` });
    times.push(Date.now() - t0);
  }
})();
await page.waitForTimeout(1200);
await enter(first);
await page.waitForTimeout(500);
await tid('submit').click();
await page.waitForTimeout(2600);
await enter(secret);
await page.waitForTimeout(400);
await tid('submit').click();
await page.waitForTimeout(3000);
rec = false;
await loop;
// ffmpeg concat list: each frame shown until the next one was taken.
const lines = times.map((t, i) => `file 'f${String(i).padStart(4, '0')}.png'\nduration ${(((times[i + 1] ?? t + 1500) - t) / 1000).toFixed(3)}`);
(await import('node:fs')).writeFileSync(`${dir}/list.txt`, lines.join('\n') + `\nfile 'f${String(times.length - 1).padStart(4, '0')}.png'\n`);
console.log(times.length, 'frames over', times[times.length - 1], 'ms');
await browser.close();
