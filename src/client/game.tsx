// The expanded view: the shared wall, the codes-left meter, your guess.
import './index.css';

import { StrictMode, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { GuessResponse, LockView, VaultView } from '../shared/api';
import {
  type Code as CodeT,
  type Feedback,
  matches,
  shareGrid,
} from '../shared/engine';
import { inHarness, mayPostAsUser, openLink, toast } from './bridge';
import { Code, Pegs, Pin, feedbackWords } from './ui/pins';
import { setPinTheme, symbolName } from './ui/pins';
import { prettyDay, untilTomorrow, useVault } from './useVault';

const params = new URLSearchParams(location.search);
const yesterdayMode = params.get('view') === 'yesterday';

type Banner = { tone: 'good' | 'open' | 'warn'; text: string } | null;

function useCountTo(target: number) {
  const [shown, setShown] = useState(target);
  const from = useRef(target);
  useEffect(() => {
    const start = from.current;
    if (start === target) return;
    const t0 = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / 900);
      const eased = 1 - (1 - k) ** 3;
      setShown(Math.round(start + (target - start) * eased));
      if (k < 1) raf = requestAnimationFrame(step);
      else from.current = target;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target]);
  return shown;
}

function Meter({ lock }: { lock: LockView }) {
  const shown = useCountTo(lock.codesLeft);
  const pct =
    lock.codesLeft <= 1
      ? 0
      : (Math.log2(lock.codesLeft) / Math.log2(lock.size)) * 100;
  return (
    <section className="flex flex-col gap-1" aria-live="polite">
      <div className="flex items-end gap-3">
        <p
          className="text-5xl font-extrabold tabular-nums leading-none"
          data-testid="counter"
        >
          {lock.status === 'open' ? 0 : shown}
        </p>
        <p className="text-sm leading-tight pb-1">
          {lock.status === 'open'
            ? 'codes left: this lock is open'
            : lock.codesLeft === 1
              ? 'code left. Whoever enters it sets the last pin and opens the lock.'
              : 'codes still possible'}
          <br />
          <span className="opacity-70">
            of {lock.size.toLocaleString('en-US')} ({lock.spec.pins} pins,{' '}
            {lock.spec.symbols} symbols), after {lock.wallCount}{' '}
            {lock.wallCount === 1 ? 'guess' : 'guesses'}
          </span>
        </p>
      </div>
      <div className="h-2 rounded-full bg-stone-200 dark:bg-stone-700 overflow-hidden">
        <div
          className="h-full bg-amber-500 transition-[width] duration-700"
          style={{ width: `${lock.status === 'open' ? 0 : Math.max(2, pct)}%` }}
        />
      </div>
    </section>
  );
}

function Wall({ lock, me }: { lock: LockView; me: string | null }) {
  const end = useRef<HTMLLIElement>(null);
  useEffect(() => {
    // Block body: newer browsers return a Promise from scrollIntoView, which React would take as a cleanup.
    void end.current?.scrollIntoView({ block: 'nearest' });
  }, [lock.wallCount]);
  return (
    <ol
      className="flex flex-col gap-1 overflow-y-auto min-h-0 flex-1 pr-1"
      data-testid="wall"
    >
      <li
        className="text-xs opacity-70 flex items-center gap-3"
        data-testid="key"
      >
        <span className="inline-flex items-center gap-1">
          <span className="inline-block w-[10px] h-[10px] rounded-full bg-current" />{' '}
          right symbol, right place
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="inline-block w-[10px] h-[10px] rounded-full border-2 border-current" />{' '}
          right symbol, wrong place
        </span>
        <span className="ml-auto">codes left</span>
      </li>
      {lock.wallCount > lock.wall.length && (
        <li className="text-xs opacity-60">
          {lock.wallCount - lock.wall.length} earlier guesses
        </li>
      )}
      {lock.wall.length === 0 && (
        <li className="text-sm opacity-70">
          {lock.status === 'sealed'
            ? `Sealed until lock ${lock.index} opens.`
            : 'No guesses yet. The first guess always cuts the most.'}
        </li>
      )}
      {lock.wall.map((e, i) => {
        const before =
          i > 0
            ? lock.wall[i - 1]!.left
            : lock.wallCount === lock.wall.length
              ? lock.size
              : null;
        return (
          <li
            key={i}
            className={
              'flex items-center gap-2 text-sm rounded px-1 ' +
              (e.user === me ? 'bg-amber-100 dark:bg-amber-900/40' : '')
            }
          >
            <Code code={e.guess} size={18} />
            <Pegs fb={e.fb} pins={lock.spec.pins} />
            <span className="truncate flex-1">
              {e.user === me ? 'you' : e.user}
            </span>
            <span
              className="tabular-nums text-xs opacity-70"
              title="codes still possible after this guess"
            >
              {before !== null ? `${before}→` : '→'}
              {e.left}
            </span>
          </li>
        );
      })}
      <li ref={end} />
    </ol>
  );
}

function Composer({
  lock,
  left,
  onSubmit,
}: {
  lock: LockView;
  left: number;
  onSubmit: (c: CodeT) => Promise<void>;
}) {
  const [slots, setSlots] = useState<(number | null)[]>(() =>
    Array(lock.spec.pins).fill(null)
  );
  const [cursor, setCursor] = useState(0);
  const [sending, setSending] = useState(false);

  const full = slots.every((s) => s !== null);
  // With the whole wall on screen, say whether this guess could still be the code.
  const fits = useMemo(() => {
    if (!full || lock.wall.length !== lock.wallCount) return null;
    const code = slots as number[];
    return lock.wall.every((e) => matches(code, { guess: e.guess, fb: e.fb }));
  }, [full, slots, lock.wall, lock.wallCount]);

  const place = (s: number) => {
    const next = [...slots];
    next[cursor] = s;
    setSlots(next);
    const empty = next.findIndex((x, i) => x === null && i > cursor);
    setCursor(
      empty >= 0
        ? empty
        : next.findIndex((x) => x === null) >= 0
          ? next.findIndex((x) => x === null)
          : cursor
    );
  };

  return (
    <section
      className="flex flex-col gap-2 border-t border-stone-200 dark:border-stone-700 pt-2"
      data-testid="composer"
    >
      <div className="flex items-center gap-2">
        {slots.map((s, i) => (
          <button
            key={i}
            onClick={() => setCursor(i)}
            className={
              'w-11 h-11 rounded-lg grid place-items-center border-2 ' +
              (i === cursor
                ? 'border-amber-500'
                : 'border-stone-300 dark:border-stone-600')
            }
            aria-label={`pin ${i + 1}${s !== null ? `: ${symbolName(s)}` : ', empty'}`}
            data-testid={`slot-${i}`}
          >
            <Pin s={s} size={28} />
          </button>
        ))}
        <span
          className="text-xs ml-auto text-right opacity-80"
          data-testid="fits"
        >
          {fits === null
            ? ''
            : fits
              ? 'fits every clue on the wall'
              : "can't be the code: it breaks a clue"}
        </span>
      </div>
      <div className="flex gap-2 flex-wrap">
        {Array.from({ length: lock.spec.symbols }, (_, s) => (
          <button
            key={s}
            onClick={() => place(s)}
            className="w-11 h-11 rounded-lg grid place-items-center bg-white dark:bg-stone-800 border border-stone-300 dark:border-stone-600"
            aria-label={symbolName(s)}
            data-testid={`sym-${s}`}
          >
            <Pin s={s} size={26} />
          </button>
        ))}
      </div>
      <div className="flex items-center gap-3">
        <button
          disabled={!full || sending}
          onClick={async () => {
            setSending(true);
            await onSubmit(slots as number[]);
            setSending(false);
          }}
          className="h-11 px-6 rounded-full bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-900 font-semibold disabled:opacity-40"
          data-testid="submit"
        >
          {sending ? 'Trying…' : 'Try this code'}
        </button>
        <span className="text-sm opacity-80" data-testid="left">
          {left} of 10 guesses left today
        </span>
      </div>
    </section>
  );
}

function EndCard({
  v,
  onYesterday,
}: {
  v: VaultView;
  onYesterday?: () => void;
}) {
  const [shared, setShared] = useState<string | null>(null);
  const [posting, setPosting] = useState(false);
  const [flair, setFlair] = useState(v.you.flair ?? false);
  const [flairBusy, setFlairBusy] = useState(false);
  const opened = v.locks.filter((l) => l.status === 'open');
  const grid = v.you.byLock
    .map((fbs: Feedback[], i) =>
      fbs.length ? `Lock ${i + 1}\n${shareGrid(fbs, v.locks[i]!.spec)}` : ''
    )
    .filter(Boolean)
    .join('\n');
  const why = v.final
    ? 'This vault is closed.'
    : "You've used today's 10 guesses.";
  return (
    <section
      className="flex flex-col gap-2 border-t border-stone-200 dark:border-stone-700 pt-2"
      data-testid="endcard"
    >
      <p className="font-semibold">{why}</p>
      <ul className="text-sm flex flex-col gap-0.5">
        <li>
          You: {v.you.used} {v.you.used === 1 ? 'guess' : 'guesses'},{' '}
          {v.you.bits.toFixed(1)} bits of crew credit
          {v.you.opened.length
            ? `, opened ${v.you.opened.map((i) => `lock ${i + 1}`).join(' and ')}`
            : ''}
          .
        </li>
        <li>
          The sub: {opened.length} {opened.length === 1 ? 'lock' : 'locks'}{' '}
          opened by {v.players} {v.players === 1 ? 'player' : 'players'}.
        </li>
        {v.you.streak && v.you.streak.count > 0 && (
          <li data-testid="streak">
            Streak: {v.you.streak.count}{' '}
            {v.you.streak.count === 1 ? 'day' : 'days'} (best{' '}
            {v.you.streak.best}). One missed day a week is forgiven.
          </li>
        )}
        {v.record && (
          <li data-testid="record">
            This sub's record: {v.record.locks}{' '}
            {v.record.locks === 1 ? 'lock' : 'locks'} opened in one day (
            {prettyDay(v.record.day)}).
          </li>
        )}
        {v.openers && v.openers.length > 0 && (
          <li data-testid="openers">
            Most locks opened here:{' '}
            {v.openers.map((o) => `${o.user} (${o.locks})`).join(', ')}.
          </li>
        )}
        {!v.final && <li>Next vault in {untilTomorrow(v.endsAt)}.</li>}
      </ul>
      {grid && (
        <pre className="text-sm leading-tight" data-testid="grid">
          {grid}
        </pre>
      )}
      <div className="flex gap-2 flex-wrap">
        {v.you.used > 0 && !v.final && (
          <button
            disabled={posting || shared !== null}
            className="h-10 px-4 rounded-full bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-900 font-semibold disabled:opacity-50"
            data-testid="share"
            onClick={async (e) => {
              if (!(await mayPostAsUser(e))) return;
              setPosting(true);
              const res = await fetch('/api/share', { method: 'POST' });
              const body = (await res.json()) as {
                status: string;
                url?: string;
                reason?: string;
              };
              setPosting(false);
              if (body.status === 'ok') {
                setShared(body.url ?? 'posted');
                toast('Your grid is in the comments');
              } else toast(body.reason ?? 'Could not post the reply');
            }}
          >
            {shared
              ? 'Posted under the pinned comment'
              : posting
                ? 'Posting…'
                : 'Post my grid as a reply'}
          </button>
        )}
        {v.you.streak && v.you.streak.count > 0 && !v.final && (
          <button
            disabled={flairBusy}
            className="h-10 px-4 rounded-full border border-current disabled:opacity-50"
            data-testid="flair"
            title={flair ? '' : 'Only if you have no flair here yet'}
            onClick={async () => {
              setFlairBusy(true);
              const res = await fetch('/api/flair', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ on: !flair }),
              });
              setFlairBusy(false);
              const body = (await res.json().catch(() => ({}))) as {
                reason?: string;
              };
              if (res.ok) {
                setFlair(!flair);
                toast(
                  flair
                    ? 'Streak flair removed'
                    : 'Your streak now shows as your flair here'
                );
              } else toast(body.reason ?? 'Could not change your flair');
            }}
          >
            {flair
              ? 'Remove my streak flair'
              : 'Show my streak as my flair here'}
          </button>
        )}
        {onYesterday && (
          <button
            className="h-10 px-4 rounded-full border border-current"
            onClick={onYesterday}
            data-testid="yesterday"
          >
            See yesterday's vault
          </button>
        )}
      </div>
    </section>
  );
}

// Plays a closed lock's wall back one guess at a time (yesterday's vault).
function useReplay(lock: LockView) {
  const [idx, setIdx] = useState<number | null>(null);
  useEffect(() => {
    if (idx === null || idx >= lock.wall.length) return;
    const step = Math.max(
      120,
      Math.min(700, 15000 / Math.max(1, lock.wall.length))
    );
    const t = setTimeout(() => setIdx(idx + 1), step);
    return () => clearTimeout(t);
  }, [idx, lock.wall.length]);
  const shown: LockView =
    idx === null
      ? lock
      : {
          ...lock,
          status:
            idx >= lock.wall.length && lock.status === 'open'
              ? 'open'
              : 'current',
          wall: lock.wall.slice(0, idx),
          wallCount: idx,
          codesLeft: idx ? lock.wall[idx - 1]!.left : lock.size,
        };
  return {
    shown,
    playing: idx !== null && idx < lock.wall.length,
    start: () => setIdx(0),
    stop: () => setIdx(null),
  };
}

// The player who set a lock's last pin can leave one line on it, posted as
// their own reply under the pinned comment. Everyone else gets a link to it.
function NoteBox({
  day,
  lock,
  me,
  final,
}: {
  day: string;
  lock: LockView;
  me: string | null;
  final: boolean;
}) {
  const [text, setText] = useState('');
  const [url, setUrl] = useState<string | null>(lock.note ?? null);
  const [sending, setSending] = useState(false);
  const note = url ?? lock.note;
  if (note)
    return (
      <button
        className="text-sm underline self-start"
        onClick={() => openLink(note)}
        data-testid="read-note"
      >
        {lock.opener === me ? 'Your note' : `Read ${lock.opener}'s note`} on
        lock {lock.index + 1}
      </button>
    );
  if (lock.opener !== me || final) return null;
  return (
    <form
      className="flex gap-2 items-center"
      data-testid="note-form"
      onSubmit={(e) => e.preventDefault()}
    >
      <input
        className="flex-1 min-w-0 h-10 px-3 rounded-full border border-current bg-transparent text-sm"
        maxLength={140}
        placeholder="Leave a note on the lock you opened"
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-label="your note on this lock"
      />
      <button
        type="button"
        disabled={sending || !text.trim()}
        className="h-10 px-4 rounded-full bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-900 font-semibold disabled:opacity-50"
        data-testid="post-note"
        onClick={async (e) => {
          if (!(await mayPostAsUser(e))) return;
          setSending(true);
          const res = await fetch('/api/note', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ day, lock: lock.index, text }),
          });
          const body = (await res.json()) as {
            status: string;
            url?: string;
            reason?: string;
          };
          setSending(false);
          if (body.status === 'ok') {
            setUrl(body.url ?? '');
            toast('Your note is under the pinned comment');
          } else toast(body.reason ?? 'Could not post the note');
        }}
      >
        {sending ? 'Posting…' : 'Post my note'}
      </button>
    </form>
  );
}

function LockPanel({
  day,
  lock,
  final,
  me,
  replayable,
}: {
  day: string;
  lock: LockView;
  final: boolean;
  me: string | null;
  replayable: boolean;
}) {
  const { shown, playing, start, stop } = useReplay(lock);
  return (
    <>
      <Meter lock={shown} />

      {!playing && (lock.status === 'open' || (final && lock.code)) ? (
        <p
          className="text-sm flex items-center gap-2 flex-wrap"
          data-testid="opened"
        >
          {lock.status === 'open' ? (
            <>
              Opened by <b>{lock.opener}</b> with
            </>
          ) : (
            <>Never opened. The code was</>
          )}
          <Code code={lock.code ?? []} size={20} />
          {lock.crew && lock.crew.length > 1 && (
            <span className="opacity-80">
              Crew:{' '}
              {lock.crew
                .filter((m) => m.bits > 0)
                .slice(0, 5)
                .map((m) => `${m.user} ${m.bits.toFixed(1)} bits`)
                .join(', ')}
            </span>
          )}
        </p>
      ) : null}

      {!playing && lock.status === 'open' && (
        <NoteBox day={day} lock={lock} me={me} final={final} />
      )}
      <Wall lock={shown} me={me} />
      {replayable && lock.wall.length > 0 && (
        <button
          className="h-10 px-4 rounded-full border border-current self-start"
          onClick={playing ? stop : start}
          data-testid="replay"
        >
          {playing ? 'Stop' : 'Play the wall back'}
        </button>
      )}
    </>
  );
}

export const App = () => {
  const { load, guess } = useVault(
    yesterdayMode ? '/api/yesterday' : '/api/state'
  );
  const [picked, setPicked] = useState<number | null>(null);
  const [banner, setBanner] = useState<Banner>(null);

  if (load.kind !== 'ready') {
    return (
      <main className="h-full grid place-items-center p-6 bg-stone-50 text-stone-900 dark:bg-stone-900 dark:text-stone-100">
        <p data-testid="status">
          {load.kind === 'loading' ? 'Opening the vault…' : load.message}
        </p>
      </main>
    );
  }
  const v = load.view;
  setPinTheme(v.theme);
  const allOpen = v.current >= v.locks.length;
  const shownIndex = picked ?? Math.min(v.current, v.locks.length - 1);
  const lock = v.locks[shownIndex]!;
  const out = v.you.used >= v.you.allowance;
  const canPlay =
    !yesterdayMode && !v.final && !allOpen && !out && lock.status === 'current';

  const submit = async (code: CodeT) => {
    const res: GuessResponse = await guess(lock.index, code);
    if (res.status === 'accepted') {
      if (res.opened) {
        const crew =
          res.view.locks[lock.index]!.crew?.filter(
            (m) => m.user !== v.you.name && m.bits > 0
          ).slice(0, 3) ?? [];
        setBanner({
          tone: 'open',
          text: `You set the last pin. Lock ${lock.index + 1} is open${crew.length ? `, thanks to ${crew.map((m) => m.user).join(', ')}` : ''}.${res.view.current < res.view.locks.length ? ` Lock ${res.view.current + 1} is live for everyone.` : ''} Tap Lock ${lock.index + 1} to leave a note on it.`,
        });
        setPicked(null);
      } else {
        setBanner({
          tone: 'good',
          text: `${feedbackWords(res.fb)[0]!.toUpperCase()}${feedbackWords(res.fb).slice(1)}. ${res.before} → ${res.left} codes left.`,
        });
      }
    } else if (res.status === 'stale') {
      const prev = res.view.locks[lock.index];
      setBanner({
        tone: 'warn',
        text: `${prev?.opener ?? 'Someone'} opened lock ${lock.index + 1} just before you. Your guess wasn't counted; lock ${res.view.current + 1} is live.`,
      });
      setPicked(null);
    } else if (res.status === 'out')
      setBanner({ tone: 'warn', text: 'That was your last guess for today.' });
    else if (res.status === 'closed')
      setBanner({ tone: 'warn', text: 'This vault closed at midnight UTC.' });
    else if (res.status === 'signin')
      setBanner({
        tone: 'warn',
        text: 'Log in to Reddit to guess. You can still watch the wall.',
      });
    else if (res.status === 'young')
      setBanner({
        tone: 'warn',
        text: `Reddit accounts need to be ${res.days} days old to guess here, so nobody gets extra guesses from a new account. You can still watch the wall.`,
      });
    else setBanner({ tone: 'warn', text: res.reason });
  };

  return (
    <main className="h-full flex flex-col gap-3 p-3 max-w-xl mx-auto bg-stone-50 text-stone-900 dark:bg-stone-900 dark:text-stone-100">
      <header className="flex items-baseline justify-between">
        <h1 className="text-xl font-bold">
          Last Pin{' '}
          <span className="font-normal opacity-70 text-base">
            {prettyDay(v.day)}
            {yesterdayMode ? ' (yesterday)' : ''}
          </span>
        </h1>
        <span className="text-xs opacity-70">
          {v.players} {v.players === 1 ? 'player' : 'players'}
          {!v.final && ` · new vault in ${untilTomorrow(v.endsAt)}`}
        </span>
      </header>

      <nav
        className="flex gap-2 text-sm overflow-x-auto pb-1"
        aria-label="locks"
      >
        {v.locks.map((l) => (
          <button
            key={l.index}
            onClick={() =>
              setPicked(
                l.index === Math.min(v.current, v.locks.length - 1)
                  ? null
                  : l.index
              )
            }
            className={
              'px-3 py-1 rounded-full border shrink-0 whitespace-nowrap ' +
              (l.index === shownIndex ? 'ring-2 ring-amber-500 ' : '') +
              (l.status === 'open'
                ? 'bg-emerald-600 border-emerald-600 text-white'
                : l.status === 'current'
                  ? 'border-current font-semibold'
                  : 'border-current opacity-50')
            }
            data-testid={`lock-${l.index}`}
          >
            {l.status === 'open' ? '✓ ' : ''}Lock {l.index + 1}
          </button>
        ))}
      </nav>

      {banner && (
        <p
          className={
            'text-sm rounded-lg px-3 py-2 ' +
            (banner.tone === 'open'
              ? 'bg-emerald-600 text-white font-semibold'
              : banner.tone === 'warn'
                ? 'bg-amber-100 dark:bg-amber-900/50'
                : 'bg-stone-200 dark:bg-stone-800')
          }
          data-testid="banner"
        >
          {banner.text}
        </p>
      )}

      <LockPanel
        key={`panel-${lock.index}`}
        day={v.day}
        lock={lock}
        final={v.final}
        me={v.you.name}
        replayable={yesterdayMode}
      />

      {canPlay ? (
        <Composer
          key={`composer-${lock.index}`}
          lock={lock}
          left={v.you.allowance - v.you.used}
          onSubmit={submit}
        />
      ) : !yesterdayMode && (out || allOpen || v.final) ? (
        <EndCard
          v={v}
          onYesterday={() =>
            location.assign(
              `${location.pathname}?view=yesterday${inHarness ? `&${params.toString()}` : ''}`
            )
          }
        />
      ) : yesterdayMode ? (
        <button
          className="h-10 px-4 rounded-full border border-current self-start"
          onClick={() =>
            location.assign(
              location.pathname +
                (inHarness
                  ? `?${new URLSearchParams([...params].filter(([k]) => k !== 'view'))}`
                  : '')
            )
          }
        >
          Back to today
        </button>
      ) : null}
    </main>
  );
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
