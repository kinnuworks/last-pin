// Local harness: the real game routes on an in-memory Redis, serving the built
// client from dist/client. Used by the Playwright checks and for screenshots.
// Every player name here starts with test_ : harness data is never real use.
//
//   npm run build && npm run harness        (http://localhost:5178/game.html?state=mid)
import { AsyncLocalStorage } from 'node:async_hooks';
import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { streamSSE } from 'hono/streaming';
import { MemoryRedis } from '../server/store/memory.ts';
import {
  dayPostKey,
  gameRoutes,
  notesFor,
  postKey,
  type Platform,
} from '../server/routes/game.ts';
import {
  dayOf,
  ensureVault,
  loadVault,
  previousDay,
  readView,
  submitGuess,
} from '../server/game/vault.ts';
import { pinnedText } from '../server/game/pinned.ts';
import { recordPlay } from '../server/game/streak.ts';
import { THEMES, type Theme, channelFor } from '../shared/api.ts';
import {
  CHAIN,
  DAILY_GUESSES,
  type Code,
  allCodes,
  matches,
  seededRandom,
} from '../shared/engine.ts';

const PORT = Number(process.env.PORT ?? 5178);
const ME = 'test_you';
const BOTS = [
  'test_amy',
  'test_raj',
  'test_kim',
  'test_leo',
  'test_ola',
  'test_sam',
];

type Req = {
  user: string | null;
  postId: string | undefined;
  theme?: string | undefined;
};
const als = new AsyncLocalStorage<Req>();
let redis = new MemoryRedis();
const pinned = new Map<string, string>();
const replies: { day: string; user: string | null; text: string }[] = [];
const flairs = new Map<string, string | null>();
// Flair a moderator gave someone before Last Pin existed (tests that we never replace it).
const presetFlair = new Map<string, string>([
  ['test_flaired', 'Trusted helper'],
]);
const listeners = new Map<string, Set<(data: string) => void>>();
let seq = 0;

const platform: Platform = {
  get redis() {
    return redis;
  },
  now: () => Date.now(),
  user: async () => als.getStore()?.user ?? null,
  postId: () => als.getStore()?.postId,
  postVault: async (day) => {
    const existing = await redis.get(dayPostKey(day));
    if (existing) return existing;
    const id = `t3_local${++seq}`;
    await redis.set(postKey(id), day);
    await redis.set(dayPostKey(day), id);
    await platform.refreshPinned(day);
    return id;
  },
  refreshPinned: async (day) => {
    const view = await readView(redis, day, null, Date.now());
    if (!view) return;
    const notes = await notesFor(redis, day);
    for (const l of view.locks) if (notes[l.index]) l.note = notes[l.index];
    pinned.set(day, pinnedText(view));
  },
  replyAsUser: async (day, text) => {
    replies.push({ day, user: als.getStore()?.user ?? null, text });
    return `http://localhost:${PORT}/harness/replies#${replies.length}`;
  },
  // test_newbie stands for an account made today; every other test player is old.
  accountCreated: async () =>
    als.getStore()?.user === 'test_newbie'
      ? Date.now() - 3_600_000
      : Date.parse('2020-01-01'),
  theme: async () => {
    const t = als.getStore()?.theme;
    return (THEMES as readonly string[]).includes(t ?? '')
      ? (t as Theme)
      : 'shapes';
  },
  currentFlair: async (user) => flairs.get(user) ?? presetFlair.get(user) ?? '',
  isModerator: async () => true,
  // Test players have no snoovatars; the harness never stands in an image for one.
  avatar: async () => undefined,
  // The harness stands in for our own test sub.
  subreddit: () => 'lastpin_dev',
  setFlair: async (user, text) => {
    flairs.set(user, text);
  },
  broadcast: async (day, msg) => {
    for (const fn of listeners.get(channelFor(day)) ?? [])
      fn(JSON.stringify(msg));
  },
};

const rid = () => `seed-${++seq}-${Math.random().toString(36).slice(2, 8)}`;

// A fair bot: guesses a code that still fits every clue on the wall.
async function botGuess(
  day: string,
  user: string,
  rnd: () => number,
  now: number,
  avoidOpen = false
) {
  const v = (await loadVault(redis, day))!;
  if (v.cur >= v.locks.length) return null;
  const L = v.locks[v.cur]!;
  let pool = allCodes(L.spec).filter((c) =>
    v.walls[v.cur]!.every((e) => matches(c, { guess: e.guess, fb: e.fb }))
  );
  if (avoidOpen) {
    const notIt = pool.filter((c) => c.join() !== L.code.join());
    pool = notIt.length
      ? notIt
      : allCodes(L.spec).filter((c) => c.join() !== L.code.join());
  }
  const pick: Code = pool[Math.floor(rnd() * pool.length)]!;
  return submitGuess(redis, {
    day,
    user,
    lock: v.cur,
    guess: pick,
    reqId: rid(),
    now,
  });
}

// Bots guess until the current lock has `target` codes left or fewer, never opening it.
async function narrowTo(
  day: string,
  target: number,
  rnd: () => number,
  now: number
) {
  for (let i = 0; i < 60; i++) {
    const v = (await loadVault(redis, day))!;
    const w = v.walls[v.cur]!;
    const left = w.length ? w[w.length - 1]!.left : Infinity;
    if (left <= target) return;
    await botGuess(day, BOTS[i % BOTS.length]!, rnd, now, true);
  }
}

async function openCurrent(day: string, rnd: () => number, now: number) {
  for (let i = 0; i < 60; i++) {
    const v = (await loadVault(redis, day))!;
    const start = v.cur;
    const r = await botGuess(day, BOTS[(i + 2) % BOTS.length]!, rnd, now);
    if (!r) return;
    if ((await loadVault(redis, day))!.cur > start) return;
  }
}

export const SCENARIOS = [
  'fresh',
  'mid',
  'nearly',
  'opened',
  'out',
  'allopen',
  'deep',
  'yesterday',
] as const;

async function seed(state: string) {
  redis = new MemoryRedis();
  pinned.clear();
  flairs.clear();
  replies.length = 0;
  const now = Date.now();
  const day = dayOf(now);
  const rnd = seededRandom(42);
  await ensureVault(redis, day, now, seededRandom(7));
  await platform.postVault(day);
  if (state === 'mid') {
    await narrowTo(day, 3, rnd, now);
    await openCurrent(day, rnd, now);
    await narrowTo(day, 15, rnd, now);
  }
  if (state === 'nearly') await narrowTo(day, 1, rnd, now);
  if (state === 'opened') {
    await narrowTo(day, 3, rnd, now);
    await openCurrent(day, rnd, now);
    await narrowTo(day, 120, rnd, now);
  }
  if (state === 'out') {
    await narrowTo(day, 40, rnd, now);
    const v = (await loadVault(redis, day))!;
    const wrong = allCodes(CHAIN[v.cur]!).filter(
      (c) => c.join() !== v.locks[v.cur]!.code.join()
    );
    for (let i = 0; i < DAILY_GUESSES; i++)
      await submitGuess(redis, {
        day,
        user: ME,
        lock: v.cur,
        guess: wrong[i * 3]!,
        reqId: rid(),
        now,
      });
    await recordPlay(redis, ME, day);
  }
  if (state === 'allopen')
    for (let k = 0; k < CHAIN.length; k++) await openCurrent(day, rnd, now);
  if (state === 'deep') {
    // A busy sub: the chain and two deeper locks opened, the next one under way.
    for (let k = 0; k < CHAIN.length + 2; k++) await openCurrent(day, rnd, now);
    await narrowTo(day, 2000, rnd, now);
  }
  if (state === 'yesterday') {
    const y = previousDay(day);
    const then = now - 86_400_000;
    await ensureVault(redis, y, then, seededRandom(9));
    await platform.postVault(y);
    for (let k = 0; k < 2; k++) await openCurrent(y, rnd, then);
    await narrowTo(y, 30, rnd, then);
  }
  for (const d of [day, previousDay(day)]) await platform.refreshPinned(d);
  seeded = state;
}
let seeded = '';

const app = new Hono();

app.use('*', async (c, next) => {
  const user = c.req.query('user') ?? ME;
  const postId = c.req.query('post');
  // ?theme= on the page (sent along as the Referer) picks the pin symbols, like the mod setting.
  const theme =
    c.req.query('theme') ??
    new URL(c.req.header('referer') ?? 'http://x/').searchParams.get('theme') ??
    undefined;
  await als.run({ user: user === 'anon' ? null : user, postId, theme }, next);
});

// ?state=<scenario> on a page load seeds that scenario once (repeat loads keep play going).
app.use('/:page{(game|splash)\\.html}', async (c, next) => {
  const state = c.req.query('state');
  if (
    state &&
    (SCENARIOS as readonly string[]).includes(state) &&
    state !== seeded
  )
    await seed(state);
  await next();
});

app.get('/harness/reset', async (c) => {
  await seed(c.req.query('state') ?? 'fresh');
  return c.json({ ok: true, state: seeded });
});
app.get('/harness/pinned', (c) =>
  c.text([...pinned.entries()].map(([d, t]) => `# ${d}\n${t}`).join('\n\n'))
);
app.get('/harness/replies', (c) => c.json(replies));
app.get('/harness/listeners', (c) =>
  c.json({ n: [...listeners.values()].reduce((a, set) => a + set.size, 0) })
);
app.get('/harness/flairs', (c) => c.json(Object.fromEntries(flairs)));
app.get('/harness/secret', async (c) => {
  // Test-only peek used by the demo-path check to play the last pin; never part of the game API.
  const v = await loadVault(redis, dayOf(Date.now()));
  return c.json({ code: v?.locks[v.cur]?.code ?? null, lock: v?.cur });
});
app.get('/harness/events/:channel', (c) =>
  streamSSE(c, async (stream) => {
    const ch = c.req.param('channel');
    const set = listeners.get(ch) ?? new Set();
    listeners.set(ch, set);
    const fn = (data: string) => void stream.writeSSE({ data });
    set.add(fn);
    stream.onAbort(() => set.delete(fn));
    while (!stream.aborted) await stream.sleep(15_000);
  })
);
// Lets a check act as another player from outside the browser.
app.post('/harness/guess-as/:user', async (c) => {
  const user = c.req.param('user');
  const r = await als.run({ user, postId: undefined }, async () => {
    const day = dayOf(Date.now());
    return botGuess(day, user, Math.random, Date.now(), true);
  });
  const day = dayOf(Date.now());
  if (r && r.status === 'accepted')
    await platform.broadcast(day, {
      type: 'wall',
      day,
      lock: 0,
      count: 0,
      left: r.left,
      opened: r.opened,
      by: user,
    });
  return c.json(r);
});

app.route('/api', gameRoutes(platform));
app.get('/', (c) => c.redirect('/game.html'));
app.use('/*', serveStatic({ root: './dist/client' }));

await seed('fresh');
serve({ fetch: app.fetch, port: PORT, hostname: '127.0.0.1' }, () =>
  console.log(`harness on http://localhost:${PORT}/game.html`)
);
