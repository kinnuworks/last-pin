// The inline feed card: tap-only, readable at 320 px tall. Shows the live lock
// without opening the post: codes left, the newest guesses, who opened what.
import './index.css';
import './design/runtime';
import { Avatar } from './design/ui';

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
      <main className="lp-page h-full flex flex-col items-center justify-center gap-3 p-4">
        <h1 className="lp-title">Last Pin</h1>
        <p
          className="lp-status-screen"
          data-kind={load.kind}
          data-testid="card-status"
        >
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
      className="lp-page lp-card h-full flex flex-col gap-2 p-3 overflow-hidden"
      data-testid="card"
    >
      <div className="flex flex-col gap-2">
      <header className="flex items-baseline justify-between gap-2">
        <h1 className="lp-title">Last Pin</h1>
        <span className="lp-muted lp-small truncate">
          {prettyDay(v.day)} ·{' '}
          {v.final ? 'closed' : `new vault in ${untilTomorrow(v.endsAt)}`}
        </span>
      </header>

      <div
        className="flex items-center gap-1.5"
        aria-label="today's locks"
      >
        <span className="lp-muted lp-small">Today's vault:</span>
        {chips(v.locks).map((l) => (
          <span
            key={l.index}
            className="lp-chip"
            data-status={l.status}
          >
            {l.status === 'open' ? '✓ ' : ''}
            {l.label}
          </span>
        ))}
      </div>

      </div>
      <section
        className="lp-meter flex items-end gap-3"
        data-hot={!allOpen && lock.codesLeft <= 3}
      >
        {allOpen ? (
          <p
            className="lp-count lp-count-words"
            data-testid="card-counter"
          >
            Every lock opened
          </p>
        ) : (
          <>
            <p
              className="lp-count"
              data-ghost={'8'.repeat(String(lock.codesLeft).length)}
              data-testid="card-counter"
            >
              {lock.codesLeft}
            </p>
            <p className="lp-count-label text-[15px] leading-tight pb-0.5">
              {lock.codesLeft === 1
                ? 'code left on'
                : 'codes still possible on'}{' '}
              lock {lock.index + 1}
              <br />
              <span className="lp-muted">
                of {lock.size.toLocaleString('en-US')}, after {lock.wallCount}{' '}
                {lock.wallCount === 1 ? 'guess' : 'guesses'} by {v.players}{' '}
                {v.players === 1 ? 'player' : 'players'}
              </span>
            </p>
          </>
        )}
      </section>

      <ol
        className="lp-window flex flex-col gap-1 min-h-0"
        data-testid="card-wall"
      >
        {recent.length === 0 && !allOpen && (
          <li className="lp-muted px-1">
            No guesses yet. The first one cuts the most.
          </li>
        )}
        {recent.map((e, i) => (
          <li key={i} className="lp-row flex items-center gap-2">
            <Code code={e.guess} size={18} />
            <Pegs fb={e.fb} pins={lock.spec.pins} />
            <span className="flex-1 min-w-0 flex">
              <span
                className="lp-name truncate"
              >
                {e.user}
              </span>
            </span>
            <span className="lp-left">→ {e.left}</span>
          </li>
        ))}
      </ol>

      <footer className="mt-auto flex items-center justify-between gap-2">
        <span className="lp-muted lp-small truncate">
          {lastOpened ? (
            <>
              Lock {lastOpened.index + 1} opened by{' '}
              <Avatar url={lastOpened.openerAvatar} size={18} />
              {lastOpened.opener}
            </>
          ) : (
            'Nobody has opened a lock yet'
          )}
        </span>
        <button
          className="lp-btn"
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
