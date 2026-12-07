// The inline feed card: tap-only, readable at 320 px tall. Shows the live lock
// without opening the post: codes left, the newest guesses, who opened what.
import './index.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { expand } from './bridge';
import { Code, Pegs } from './ui/pins';
import { setPinTheme } from './ui/pins';
import { prettyDay, untilTomorrow, useVault } from './useVault';
import type { LockView } from '../shared/api';

export const Splash = () => {
  const { load } = useVault();

  if (load.kind !== 'ready') {
    return (
      <main className="h-full flex flex-col items-center justify-center gap-3 p-4 bg-stone-50 text-stone-900 dark:bg-stone-900 dark:text-stone-100">
        <h1 className="text-xl font-bold">Last Pin</h1>
        <p className="text-sm opacity-70" data-testid="card-status">
          {load.kind === 'loading' ? 'Opening the vault…' : load.message}
        </p>
      </main>
    );
  }

  const v = load.view;
  setPinTheme(v.theme);
  const allOpen = v.current >= v.locks.length;
  const lock = v.locks[Math.min(v.current, v.locks.length - 1)]!;
  const recent = lock.wall.slice(-3);
  const lastOpened = [...v.locks].reverse().find((l) => l.status === 'open');
  const cta =
    v.final || allOpen
      ? 'See how it went'
      : v.you.used >= v.you.allowance
        ? 'Watch the wall'
        : 'Try the lock';

  return (
    <main
      className="h-full flex flex-col gap-2 p-3 bg-stone-50 text-stone-900 dark:bg-stone-900 dark:text-stone-100 overflow-hidden"
      data-testid="card"
    >
      <header className="flex items-baseline justify-between">
        <h1 className="text-lg font-bold">Last Pin</h1>
        <span className="text-xs opacity-70">
          {prettyDay(v.day)} ·{' '}
          {v.final ? 'closed' : `new vault in ${untilTomorrow(v.endsAt)}`}
        </span>
      </header>

      <div
        className="flex items-center gap-2 text-xs"
        aria-label="today's locks"
      >
        <span className="opacity-70">Today's vault:</span>
        {chips(v.locks).map((l) => (
          <span
            key={l.index}
            className={
              'px-2 py-0.5 rounded-full border ' +
              (l.status === 'open'
                ? 'bg-emerald-600 border-emerald-600 text-white'
                : l.status === 'current'
                  ? 'border-current font-semibold'
                  : 'border-current opacity-40')
            }
          >
            {l.status === 'open' ? '✓ ' : ''}
            {l.label}
          </span>
        ))}
      </div>

      <section className="flex items-end gap-3">
        {allOpen ? (
          <p
            className="text-2xl font-bold leading-tight"
            data-testid="card-counter"
          >
            Every lock opened
          </p>
        ) : (
          <>
            <p
              className="text-5xl font-extrabold tabular-nums leading-none"
              data-testid="card-counter"
            >
              {lock.codesLeft}
            </p>
            <p className="text-sm leading-tight pb-1">
              {lock.codesLeft === 1
                ? 'code left on'
                : 'codes still possible on'}{' '}
              lock {lock.index + 1}
              <br />
              <span className="opacity-70">
                of {lock.size.toLocaleString('en-US')}, after {lock.wallCount}{' '}
                {lock.wallCount === 1 ? 'guess' : 'guesses'} by {v.players}{' '}
                {v.players === 1 ? 'player' : 'players'}
              </span>
            </p>
          </>
        )}
      </section>

      <ol
        className="flex flex-col gap-1 text-sm min-h-0"
        data-testid="card-wall"
      >
        {recent.length === 0 && !allOpen && (
          <li className="opacity-70">
            No guesses yet. The first one cuts the most.
          </li>
        )}
        {recent.map((e, i) => (
          <li key={i} className="flex items-center gap-2">
            <Code code={e.guess} size={16} />
            <Pegs fb={e.fb} pins={lock.spec.pins} />
            <span className="truncate opacity-70 flex-1">{e.user}</span>
            <span className="tabular-nums text-xs opacity-70">→ {e.left}</span>
          </li>
        ))}
      </ol>

      <footer className="mt-auto flex items-center justify-between gap-2">
        <span className="text-xs opacity-80 truncate">
          {lastOpened
            ? `Lock ${lastOpened.index + 1} opened by ${lastOpened.opener}`
            : 'Nobody has opened a lock yet'}
        </span>
        <button
          className="shrink-0 h-10 px-5 rounded-full bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-900 font-semibold"
          onClick={(e) => expand(e, 'game')}
          data-testid="card-cta"
        >
          {cta}
        </button>
      </footer>
    </main>
  );
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Splash />
  </StrictMode>
);

// On a deep day (more than four locks) the opened locks share one chip, so the row fits a phone.
function chips(
  locks: LockView[]
): { index: number; status: LockView['status']; label: string }[] {
  const one = (l: LockView) => ({
    index: l.index,
    status: l.status,
    label: `Lock ${l.index + 1}`,
  });
  const opened = locks.filter((l) => l.status === 'open');
  if (locks.length <= 4 || opened.length < 2) return locks.map(one);
  const last = opened[opened.length - 1]!;
  return [
    { index: last.index, status: 'open', label: `Locks 1–${last.index + 1}` },
    ...locks.filter((l) => l.status !== 'open').map(one),
  ];
}
