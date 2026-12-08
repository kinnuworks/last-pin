// The expanded view: the shared wall, the codes-left meter, your guess.
import './index.css';
import './design/runtime';
import { Avatar, HowTo } from './design/ui';
import {
  dialTurn,
  feedbackTicks,
  isMuted,
  lockOpens,
  nope,
  onMuted,
  pinClick,
  setMuted,
  slotTick,
} from './design/sound';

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
    <section
      className="lp-meter flex flex-col gap-2"
      aria-live="polite"
      data-hot={lock.status !== 'open' && lock.codesLeft <= 3}
    >
      <div className="flex items-end gap-3">
        <p
          className="lp-count"
          data-ghost={'8'.repeat(String(lock.status === 'open' ? 0 : shown).length)}
          data-testid="counter"
        >
          {lock.status === 'open' ? 0 : shown}
        </p>
        <p className="lp-count-label text-[15px] leading-tight pb-0.5">
          {lock.status === 'open'
            ? 'codes left: this lock is open'
            : lock.codesLeft === 1
              ? 'code left. Whoever enters it sets the last pin and opens the lock.'
              : 'codes still possible'}
          <br />
          <span className="lp-muted">
            of {lock.size.toLocaleString('en-US')} ({lock.spec.pins} pins,{' '}
            {lock.spec.symbols} symbols), after {lock.wallCount}{' '}
            {lock.wallCount === 1 ? 'guess' : 'guesses'}
          </span>
        </p>
      </div>
      <div className="lp-bar">
        <i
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
      className="lp-window flex flex-col gap-1 overflow-y-auto min-h-0 flex-1 pb-1"
      data-testid="wall"
    >
      <li
        className="lp-key-legend flex items-center gap-3 px-1 pt-1"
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
        <li className="lp-muted lp-small px-1">
          {lock.wallCount - lock.wall.length} earlier guesses
        </li>
      )}
      {lock.wall.length === 0 && (
        <li className="lp-muted px-1">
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
            className="lp-row flex items-center gap-2"
            data-me={e.user === me}
          >
            <Code code={e.guess} size={20} />
            <Pegs fb={e.fb} pins={lock.spec.pins} />
            <span className="flex-1 min-w-0 flex">
              <span
                className="lp-name truncate"
              >
                {e.user === me ? 'you' : e.user}
              </span>
            </span>
            <span
              className="lp-left"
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
    pinClick();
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
      className="lp-composer flex flex-col gap-2 pt-2"
      data-testid="composer"
    >
      <div className="flex items-center gap-2">
        {slots.map((s, i) => (
          <button
            key={i}
            onClick={() => {
              slotTick();
              setCursor(i);
            }}
            className="lp-slot"
            data-active={i === cursor}
            aria-label={`pin ${i + 1}${s !== null ? `: ${symbolName(s)}` : ', empty'}`}
            data-testid={`slot-${i}`}
          >
            <Pin s={s} size={28} />
          </button>
        ))}
        <span
          className="lp-muted lp-small ml-auto text-right"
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
            className="lp-sym"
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
            dialTurn();
            await onSubmit(slots as number[]);
            setSending(false);
          }}
          className="lp-btn"
          data-testid="submit"
        >
          {sending ? 'Trying…' : 'Try this code'}
        </button>
        <span className="lp-muted text-[15px]" data-testid="left">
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
      className="lp-end flex flex-col gap-2 pt-2"
      data-testid="endcard"
    >
      <p className="lp-title text-[20px]">{why}</p>
      <ul className="text-[15px] flex flex-col gap-0.5">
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
        <pre className="lp-grid" data-testid="grid">
          {grid}
        </pre>
      )}
      <div className="flex gap-2 flex-wrap">
        {v.you.used > 0 && !v.final && (
          <button
            disabled={posting || shared !== null}
            className="lp-btn"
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
            className="lp-ghost"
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
            className="lp-ghost"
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
        className="text-[15px] underline self-start"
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
        className="lp-input flex-1 min-w-0"
        maxLength={140}
        placeholder="Leave a note on the lock you opened"
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-label="your note on this lock"
      />
      <button
        type="button"
        disabled={sending || !text.trim()}
        className="lp-btn"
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
          className="text-[15px] flex items-center gap-2 flex-wrap"
          data-testid="opened"
        >
          {lock.status === 'open' ? (
            <>
              Opened by <Avatar url={lock.openerAvatar} />
              <b>{lock.opener}</b> with
            </>
          ) : (
            <>Never opened. The code was</>
          )}
          <Code code={lock.code ?? []} size={20} />
          {lock.crew && lock.crew.length > 1 && (
            <span className="lp-muted">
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
          className="lp-ghost self-start"
          onClick={playing ? stop : start}
          data-testid="replay"
        >
          {playing ? 'Stop' : 'Play the wall back'}
        </button>
      )}
    </>
  );
}

// ?record=1 slows the opening down for screen recordings.
const slow = params.get('record') === '1' ? 1.5 : 1;

function SoundToggle() {
  const [off, setOff] = useState(isMuted());
  useEffect(() => {
    const stop = onMuted(setOff);
    return () => {
      stop();
    };
  }, []);
  return (
    <button
      className="lp-sound"
      onClick={() => setMuted(!off)}
      aria-label={off ? 'Sound off' : 'Sound on'}
      aria-pressed={!off}
      data-testid="sound"
    >
      <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor" />
        {off ? (
          <path
            d="M16 9l5 6M21 9l-5 6"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
        ) : (
          <path
            d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12"
            stroke="currentColor"
            strokeWidth="2"
            fill="none"
            strokeLinecap="round"
          />
        )}
      </svg>
    </button>
  );
}

export const App = () => {
  const { load, guess } = useVault(
    yesterdayMode ? '/api/yesterday' : '/api/state'
  );
  const [picked, setPicked] = useState<number | null>(null);
  const [banner, setBanner] = useState<Banner>(null);
  const [opening, setOpening] = useState<{
    lock: number;
    code: CodeT;
    name: string | null;
    avatar?: string | undefined;
  } | null>(
    null
  );
  // After the opening, the next lock slides in.
  const [slideIn, setSlideIn] = useState(false);
  useEffect(() => {
    if (!opening) return;
    let t2: ReturnType<typeof setTimeout> | undefined;
    const t = setTimeout(() => {
      setOpening(null);
      setSlideIn(true);
      t2 = setTimeout(() => setSlideIn(false), 900);
    }, 2200 * slow);
    return () => {
      clearTimeout(t);
      if (t2) clearTimeout(t2);
    };
  }, [opening]);

  if (load.kind !== 'ready') {
    return (
      <main className="lp-page h-full grid place-items-center p-6">
        <p
          className="lp-status-screen"
          data-kind={load.kind}
          data-testid="status"
        >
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
        lockOpens();
        setOpening({
          lock: lock.index,
          code,
          name: res.view.locks[lock.index]?.opener ?? v.you.name,
          avatar: res.view.locks[lock.index]?.openerAvatar,
        });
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
        feedbackTicks(res.fb.exact, res.fb.near);
        setBanner({
          tone: 'good',
          text: `${feedbackWords(res.fb)[0]!.toUpperCase()}${feedbackWords(res.fb).slice(1)}. ${res.before} → ${res.left} codes left.`,
        });
      }
    } else if (res.status === 'stale') {
      nope();
      const prev = res.view.locks[lock.index];
      setBanner({
        tone: 'warn',
        text: `${prev?.opener ?? 'Someone'} opened lock ${lock.index + 1} just before you. Your guess wasn't counted; lock ${res.view.current + 1} is live.`,
      });
      setPicked(null);
    } else if (res.status === 'out') {
      nope();
      setBanner({ tone: 'warn', text: 'That was your last guess for today.' });
    } else if (res.status === 'closed')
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
    <main
      className="lp-page lp-game h-full flex flex-col gap-3 p-3 max-w-xl mx-auto"
      data-next={slideIn}
    >
      <div className="flex flex-col gap-2">
      <header className="flex items-baseline justify-between gap-2">
        <h1 className="lp-title">
          Last Pin{' '}
          <span className="lp-muted font-[family-name:var(--font-body)] font-normal tracking-normal text-[15px]">
            {prettyDay(v.day)}
            {yesterdayMode ? ' (yesterday)' : ''}
          </span>
        </h1>
        <span className="flex items-center gap-2">
          <span className="lp-muted lp-small text-right">
            {v.players} {v.players === 1 ? 'player' : 'players'}
            {!v.final && ` · new vault in ${untilTomorrow(v.endsAt)}`}
          </span>
          <SoundToggle />
        </span>
      </header>

      <nav
        className="flex gap-1.5 overflow-x-auto pb-1"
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
            className="lp-chip"
            data-status={l.status}
            data-picked={l.index === shownIndex}
            data-testid={`lock-${l.index}`}
          >
            {l.status === 'open' ? '✓ ' : ''}Lock {l.index + 1}
          </button>
        ))}
      </nav>
      </div>

      {opening && (
        <div
          className="lp-opening"
          data-testid="opening"
          aria-hidden="true"
          style={{ ['--slow' as string]: slow }}
        >
          <div className="lp-opening-inner">
            <span className="lp-opening-pins">
              {opening.code.map((p, i) => (
                <span key={i} style={{ ['--i' as string]: i }}>
                  <Pin s={p} size={44} />
                </span>
              ))}
            </span>
            <p className="lp-opening-zero">
              <span className="lp-count" data-ghost="8">
                0
              </span>{' '}
              codes left
            </p>
            <p className="lp-opening-big">Lock {opening.lock + 1} is open</p>
            <p className="lp-opening-small">You set the last pin.</p>
            {opening.name && (
              <p className="lp-opening-who">
                <Avatar url={opening.avatar} size={28} />
                {opening.name}
              </p>
            )}
          </div>
        </div>
      )}

      {banner && (
        <p
          className="lp-banner"
          data-tone={banner.tone}
          data-testid="banner"
        >
          {banner.text}
        </p>
      )}

      {!yesterdayMode && <HowTo />}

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
          className="lp-ghost self-start"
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
