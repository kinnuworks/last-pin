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
import { noteReply } from '../shared/api';
import { type Code as CodeT, matches } from '../shared/engine';
import { askLogin, mayPostAsUser, openLink, shareSheet, toast } from './bridge';
import { Code, Pegs, Pin, feedbackWords } from './ui/pins';
import { setPinTheme, symbolName } from './ui/pins';
import { prettyDay, untilTomorrow, useVault } from './useVault';

const params = new URLSearchParams(location.search);
type Mode = 'today' | 'yesterday';
const startMode: Mode =
  params.get('view') === 'yesterday' ? 'yesterday' : 'today';

const n = (x: number) => x.toLocaleString('en-US');
const plural = (k: number, one: string, many: string) =>
  `${n(k)} ${k === 1 ? one : many}`;
// A crew member's part of the narrowing, as a share of the whole lock.
const share = (bits: number, size: number) =>
  `${Math.max(1, Math.round((100 * bits) / Math.log2(size)))}%`;
const andList = (xs: string[]) =>
  xs.length < 2
    ? (xs[0] ?? '')
    : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;

type Banner = {
  tone: 'good' | 'open' | 'warn';
  text: string;
  login?: true;
} | null;

function useCountTo(target: number) {
  const [shown, setShown] = useState(target);
  // The number on screen right now, so a new target counts on from it.
  const cur = useRef(target);
  useEffect(() => {
    const start = cur.current;
    if (start === target) return;
    const show = (x: number) => {
      cur.current = x;
      setShown(x);
    };
    const t0 = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, Math.max(0, (t - t0) / 900));
      const eased = 1 - (1 - k) ** 3;
      show(Math.round(start + (target - start) * eased));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    // Background tabs, screen capture and some webviews pause animation frames:
    // the counter still lands on the exact number.
    const land = setTimeout(() => {
      cancelAnimationFrame(raf);
      show(target);
    }, 1000);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(land);
    };
  }, [target]);
  return shown;
}

function Meter({ lock }: { lock: LockView }) {
  const shown = useCountTo(lock.codesLeft);
  const closed = lock.status === 'unopened';
  const pct =
    lock.codesLeft <= 1
      ? 0
      : (Math.log2(lock.codesLeft) / Math.log2(lock.size)) * 100;
  return (
    <section
      className="lp-meter flex flex-col gap-2 shrink-0"
      aria-live="polite"
      data-hot={lock.status === 'current' && lock.codesLeft <= 3}
      data-closed={closed}
    >
      <div className="flex items-end gap-3">
        <p
          className="lp-count"
          data-ghost={'8'.repeat(
            String(lock.status === 'open' ? 0 : shown).length
          )}
          data-testid="counter"
        >
          {lock.status === 'open' ? 0 : shown}
        </p>
        <p className="lp-count-label text-[15px] leading-tight pb-0.5">
          {lock.status === 'open'
            ? 'codes left: this lock is open'
            : closed
              ? `${lock.codesLeft === 1 ? 'code' : 'codes'} left when the vault closed`
              : lock.codesLeft === 1
                ? 'code left. Whoever enters it opens the lock.'
                : 'codes still possible'}
          <br />
          <span className="lp-muted">
            <span className="whitespace-nowrap">of {n(lock.size)}</span>{' '}
            <span className="whitespace-nowrap">
              · {lock.spec.pins} pins, {lock.spec.symbols} symbols
            </span>{' '}
            <span className="whitespace-nowrap">
              ·{' '}
              {lock.wallCount === 0
                ? 'no guesses yet'
                : plural(lock.wallCount, 'guess', 'guesses')}
            </span>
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
        className="lp-key-legend flex items-center gap-x-3 gap-y-1 flex-wrap px-1 pt-1"
        data-testid="key"
      >
        <span className="inline-flex items-center gap-1">
          <i className="lp-peg" data-k="x" /> right spot
        </span>
        <span className="inline-flex items-center gap-1">
          <i className="lp-peg" data-k="n" /> wrong spot
        </span>
        <span className="inline-flex items-center gap-1">
          <i className="lp-peg" data-k="-" /> not in it
        </span>
        <span className="ml-auto">codes left</span>
      </li>
      {lock.wallCount > lock.wall.length && (
        <li className="lp-muted lp-small px-1">
          {plural(
            lock.wallCount - lock.wall.length,
            'earlier guess',
            'earlier guesses'
          )}
        </li>
      )}
      {lock.wall.length === 0 && (
        <li className="lp-muted px-1">
          {lock.status === 'unopened'
            ? 'Nobody guessed on this lock.'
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
            className="lp-row flex flex-wrap items-center gap-x-2 gap-y-0.5"
            data-me={e.user === me}
          >
            <span className="shrink-0">
              <Code code={e.guess} size={20} />
            </span>
            <Pegs fb={e.fb} pins={lock.spec.pins} />
            <span className="lp-row-name flex min-w-0">
              <span className="lp-name truncate">
                {e.user === me ? 'you' : e.user}
              </span>
            </span>
            <span
              className="lp-left shrink-0 ml-auto"
              title="codes still possible after this guess"
            >
              {before !== null ? `${n(before)}→` : '→'}
              {n(e.left)}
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
  allowance,
  onSubmit,
}: {
  lock: LockView;
  left: number;
  allowance: number;
  onSubmit: (c: CodeT) => Promise<boolean>;
}) {
  const empty = () => Array<number | null>(lock.spec.pins).fill(null);
  const [slots, setSlots] = useState<(number | null)[]>(empty);
  const [cursor, setCursor] = useState(0);
  const [sending, setSending] = useState(false);
  // A code that breaks a clue takes a second tap.
  const [confirm, setConfirm] = useState(false);

  const full = slots.every((s) => s !== null);
  const repeat =
    full && lock.wall.some((e) => e.guess.every((g, i) => g === slots[i]));
  // With the whole wall on screen, say whether this guess could still be the code.
  const fits = useMemo(() => {
    if (!full || lock.wall.length !== lock.wallCount) return null;
    const code = slots as number[];
    return lock.wall.every((e) => matches(code, { guess: e.guess, fb: e.fb }));
  }, [full, slots, lock.wall, lock.wallCount]);

  const change = (next: (number | null)[]) => {
    setSlots(next);
    setConfirm(false);
  };

  const place = (s: number) => {
    pinClick();
    const next = [...slots];
    next[cursor] = s;
    change(next);
    const after = next.findIndex((x, i) => x === null && i > cursor);
    const first = next.findIndex((x) => x === null);
    setCursor(after >= 0 ? after : first >= 0 ? first : cursor);
  };

  const hint = repeat
    ? 'Already on the wall'
    : confirm
      ? "This can't be it. Guess anyway?"
      : fits === null
        ? ''
        : fits
          ? 'fits every clue on the wall'
          : "can't be the code: it breaks a clue";

  return (
    <section
      className="lp-composer flex flex-col gap-2 pt-2 shrink-0"
      data-testid="composer"
    >
      <div className="flex items-center gap-2 flex-wrap">
        <span className="lp-slots flex items-center gap-2 min-w-0 grow">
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
        </span>
        <span
          className="lp-muted lp-small ml-auto text-right"
          data-testid="fits"
          data-warn={repeat || confirm}
        >
          {hint}
        </span>
      </div>
      <div
        className={`lp-syms flex gap-2 ${lock.spec.symbols > 6 ? 'flex-wrap' : ''}`}
      >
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
      <div className="flex items-center gap-x-3 gap-y-1 flex-wrap">
        <button
          disabled={!full || sending || repeat}
          onClick={async () => {
            if (fits === false && !confirm) {
              nope();
              setConfirm(true);
              return;
            }
            setSending(true);
            dialTurn();
            const ok = await onSubmit(slots as number[]);
            setSending(false);
            if (ok) {
              change(empty());
              setCursor(0);
            }
          }}
          className="lp-btn"
          data-testid="submit"
        >
          {sending ? 'Trying…' : confirm ? 'Guess anyway' : 'Try this code'}
        </button>
        {slots.some((x) => x !== null) && !sending && (
          <button
            className="lp-ghost"
            data-testid="clear"
            onClick={() => {
              change(empty());
              setCursor(0);
            }}
          >
            Clear
          </button>
        )}
        <span className="lp-muted text-[15px]" data-testid="left">
          {left} of {allowance} guesses left today
        </span>
      </div>
    </section>
  );
}

// Your counter path, lock by lock: the codes left before your first guess, then after each of yours.
function pathRows(v: VaultView): string[] {
  return v.you.path.flatMap((steps, i) => {
    if (!steps.length) return [];
    const mine = v.you.opened.includes(i);
    const shown = steps.map((x, j) =>
      mine && j === steps.length - 1 ? 'opened' : n(x)
    );
    return [`Lock ${i + 1}: ${shown.join(' → ')}`];
  });
}

// The first line of the share reply, for the share sheet.
function challengeLine(v: VaultView): string {
  const opened = v.you.opened.map((i) => `lock ${i + 1}`).join(' and ');
  return `Last Pin ${prettyDay(v.day)}: ${v.you.used} of ${v.you.allowance} guesses${opened ? `, I set the last pin on ${opened}` : ''}.`;
}

function EndCard({
  v,
  onYesterday,
}: {
  v: VaultView;
  onYesterday?: (() => void) | undefined;
}) {
  const [shared, setShared] = useState<string | null>(null);
  const [posting, setPosting] = useState(false);
  const [flair, setFlair] = useState(v.you.flair ?? false);
  const [flairBusy, setFlairBusy] = useState(false);
  const opened = v.locks.filter((l) => l.status === 'open');
  const allOpen = v.current >= v.locks.length;
  const rows = pathRows(v);
  const cuts = v.you.path.flatMap((steps, i) => {
    if (v.you.opened.includes(i)) return [`opened lock ${i + 1}`];
    if (steps.length < 2) return [];
    return [
      `cut lock ${i + 1} from ${n(steps[0]!)} to ${n(steps[steps.length - 1]!)}`,
    ];
  });
  const why = v.final
    ? 'This vault is closed.'
    : allOpen
      ? "Every lock in today's vault is open."
      : `You've used today's ${v.you.allowance} guesses.`;
  return (
    <section
      className="lp-end flex flex-col gap-2 pt-2 shrink-0"
      data-testid="endcard"
    >
      <p className="lp-title text-[20px]">{why}</p>
      <ul className="text-[15px] flex flex-col gap-0.5">
        <li data-testid="you-line">
          You: {plural(v.you.used, 'guess', 'guesses')}
          {cuts.length ? `. You ${andList(cuts)}` : ''}.
        </li>
        <li>
          The sub: {plural(opened.length, 'lock', 'locks')} opened by{' '}
          {plural(v.players, 'player', 'players')}.
        </li>
        {v.you.streak && v.you.streak.count > 0 && (
          <li data-testid="streak">
            Streak: {plural(v.you.streak.count, 'day', 'days')} (best{' '}
            {v.you.streak.best}). One missed day a week is forgiven.
          </li>
        )}
        {v.record && (
          <li data-testid="record">
            This sub's record: {plural(v.record.locks, 'lock', 'locks')} opened
            in one day ({prettyDay(v.record.day)}).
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
      {rows.length > 0 && (
        <div className="lp-grid" data-testid="grid" aria-label="your path">
          {rows.map((r) => (
            <div key={r}>{r}</div>
          ))}
        </div>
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
                toast('Your path is in the comments');
              } else toast(body.reason ?? 'Could not post the reply');
            }}
          >
            {shared
              ? 'Posted under the pinned comment'
              : posting
                ? 'Posting…'
                : `Comment my path${v.you.name ? ` as u/${v.you.name}` : ''}`}
          </button>
        )}
        {v.you.used > 0 && (
          <button
            className="lp-ghost"
            data-testid="challenge"
            onClick={() => void shareSheet('Last Pin', challengeLine(v))}
          >
            Challenge a friend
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
    <div className="flex flex-col gap-1">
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
          {sending ? 'Posting…' : `Comment my note${me ? ` as u/${me}` : ''}`}
        </button>
      </form>
      {text.trim() && (
        <p className="lp-muted lp-small" data-testid="note-preview">
          Your reply will read: “{noteReply(lock.index, text)}”
        </p>
      )}
    </div>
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
  if (lock.status === 'sealed')
    return (
      <section className="lp-sealed shrink-0" data-testid="sealed">
        <p className="lp-title">Sealed until Lock {lock.index} opens</p>
        <p className="lp-muted text-[15px]">
          Each lock opens only after the one before it. This one has{' '}
          {lock.spec.pins} pins and {lock.spec.symbols} symbols: {n(lock.size)}{' '}
          possible codes.
        </p>
      </section>
    );
  const crew = (lock.crew ?? []).filter((m) => m.bits > 0);
  return (
    <>
      <div
        className="lp-device flex flex-col flex-1"
        data-live={lock.status === 'current' && !playing}
      >
        <Meter lock={shown} />

        {!playing && (lock.status === 'open' || (final && lock.code)) ? (
          <div
            className="lp-opened flex flex-col gap-1 shrink-0"
            data-testid="opened"
          >
            <p className="text-[15px] flex items-center gap-x-2 gap-y-1 flex-wrap">
              {lock.status === 'open' ? (
                <>
                  Opened by <Avatar url={lock.openerAvatar} />
                  <b>{lock.opener === me ? 'you' : lock.opener}</b> with
                </>
              ) : (
                <>
                  Never opened. Closed with{' '}
                  {plural(lock.codesLeft, 'code', 'codes')} left. The code was
                </>
              )}
              <Code code={lock.code ?? []} size={20} />
            </p>
            {crew.length > 1 && (
              <p className="lp-muted lp-small" data-testid="crew">
                Share of the narrowing:{' '}
                {crew
                  .slice(0, 5)
                  .map(
                    (m) =>
                      `${m.user === me ? 'you' : m.user} ${share(m.bits, lock.size)}`
                  )
                  .join(', ')}
              </p>
            )}
          </div>
        ) : null}

        <Wall lock={shown} me={me} />
      </div>
      {!playing && lock.status === 'open' && (
        <NoteBox day={day} lock={lock} me={me} final={final} />
      )}
      {replayable && lock.wall.length > 0 && (
        <button
          className="lp-ghost self-start shrink-0"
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
  // Yesterday's vault opens inside the post; a new key gives it a fresh load.
  const [mode, setMode] = useState<Mode>(startMode);
  return <Vault key={mode} mode={mode} setMode={setMode} />;
};

function Vault({ mode, setMode }: { mode: Mode; setMode: (m: Mode) => void }) {
  const yesterdayMode = mode === 'yesterday';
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
    bonus: number;
  } | null>(null);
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

  // On a deep day the live lock sits far right: bring its tab into view.
  const nav = useRef<HTMLElement>(null);
  const live = load.kind === 'ready' ? load.view.current : -1;
  useEffect(() => {
    const chip = nav.current?.querySelector<HTMLElement>('[data-live="true"]');
    if (chip && nav.current)
      nav.current.scrollLeft =
        chip.offsetLeft - nav.current.clientWidth / 2 + chip.clientWidth / 2;
  }, [live]);

  if (load.kind !== 'ready') {
    return (
      <main className="lp-page h-full flex flex-col items-center justify-center gap-4 p-6">
        <p
          className="lp-status-screen"
          data-kind={load.kind}
          data-testid="status"
        >
          {load.kind === 'loading' ? 'Opening the vault…' : load.message}
        </p>
        {load.kind === 'error' && yesterdayMode && (
          <button
            className="lp-ghost"
            onClick={() => setMode('today')}
            data-testid="back-today"
          >
            Back to today
          </button>
        )}
      </main>
    );
  }
  const v = load.view;
  setPinTheme(v.theme);
  const allOpen = v.current >= v.locks.length;
  const liveIndex = Math.min(v.current, v.locks.length - 1);
  const shownIndex = picked ?? liveIndex;
  const lock = v.locks[shownIndex]!;
  const out = v.you.used >= v.you.allowance;
  const young = !!v.you.young && !yesterdayMode && !v.final;
  const hasLive = !yesterdayMode && !v.final && !allOpen;
  const loggedOut = hasLive && !v.you.name;
  const canPlay =
    hasLive && !out && !young && !loggedOut && lock.status === 'current';
  const todayUrl =
    v.todayPost && v.sub
      ? `https://www.reddit.com/r/${v.sub}/comments/${v.todayPost.replace(/^t3_/, '')}/`
      : null;
  const toYesterday =
    !yesterdayMode && v.hasYesterday ? () => setMode('yesterday') : undefined;

  const submit = async (code: CodeT): Promise<boolean> => {
    const res: GuessResponse = await guess(lock.index, code);
    if (res.status === 'accepted') {
      const bonus = res.view.you.allowance - v.you.allowance;
      if (res.opened) {
        lockOpens();
        setOpening({
          lock: lock.index,
          code,
          name: res.view.locks[lock.index]?.opener ?? v.you.name,
          avatar: res.view.locks[lock.index]?.openerAvatar,
          bonus,
        });
        const crew =
          res.view.locks[lock.index]!.crew?.filter(
            (m) => m.user !== v.you.name && m.bits > 0
          ).slice(0, 3) ?? [];
        setBanner({
          tone: 'open',
          text: `You set the last pin. Lock ${lock.index + 1} is open${crew.length ? `, thanks to ${andList(crew.map((m) => m.user))}` : ''}.${bonus > 0 ? ` +${bonus} guesses for setting the last pin.` : ''}${res.view.current < res.view.locks.length ? ` Lock ${res.view.current + 1} is live for everyone.` : ''} Tap Lock ${lock.index + 1} to leave a note on it.`,
        });
        setPicked(null);
      } else {
        feedbackTicks(res.fb.exact, res.fb.near);
        const words = feedbackWords(res.fb);
        setBanner({
          tone: 'good',
          text: `${words[0]!.toUpperCase()}${words.slice(1)}. ${n(res.before)} → ${plural(res.left, 'code', 'codes')} left.`,
        });
      }
      return true;
    }
    if (res.status === 'stale') {
      nope();
      const prev = res.view.locks[lock.index];
      setBanner({
        tone: 'warn',
        text: `${prev?.opener ?? 'Someone'} opened lock ${lock.index + 1} just before you. Your guess wasn't counted; lock ${res.view.current + 1} is live.`,
      });
      setPicked(null);
      return true;
    }
    if (res.status === 'out') {
      nope();
      setBanner({ tone: 'warn', text: 'That was your last guess for today.' });
    } else if (res.status === 'closed')
      setBanner({ tone: 'warn', text: 'This vault closed at midnight UTC.' });
    else if (res.status === 'signin')
      setBanner({
        tone: 'warn',
        text: 'Log in to Reddit to guess. You can still watch the wall.',
        login: true,
      });
    else if (res.status === 'young')
      setBanner({
        tone: 'warn',
        text: `Reddit accounts need to be ${res.days} days old to guess here, so nobody gets extra guesses from a new account. You can still watch the wall.`,
      });
    else setBanner({ tone: 'warn', text: res.reason });
    return false;
  };

  return (
    <main
      className="lp-page lp-game h-full flex flex-col gap-3 p-3 max-w-xl mx-auto overflow-y-auto"
      data-next={slideIn}
    >
      <div className="flex flex-col gap-2 shrink-0">
        <header className="flex items-center justify-between gap-2">
          <h1 className="lp-title">
            Last Pin
            {yesterdayMode && (
              <span className="lp-muted font-normal text-[15px]">
                {' '}
                (yesterday)
              </span>
            )}
          </h1>
          <SoundToggle />
        </header>
        <p
          className="lp-muted lp-small flex flex-wrap gap-x-3 -mt-1"
          data-testid="subline"
        >
          <span>
            {v.sub ? `r/${v.sub}'s vault · ` : ''}
            {prettyDay(v.day)}
          </span>
          <span>
            {plural(v.players, 'player', 'players')}
            {v.final
              ? ' · closed'
              : ` · new vault in ${untilTomorrow(v.endsAt)}`}
          </span>
        </p>

        <nav
          ref={nav}
          className="lp-tabs flex gap-1.5 overflow-x-auto pb-1"
          aria-label="locks"
        >
          {v.locks.map((l) => (
            <button
              key={l.index}
              onClick={() => setPicked(l.index === liveIndex ? null : l.index)}
              className="lp-chip"
              data-status={l.status}
              data-picked={l.index === shownIndex}
              data-live={hasLive && l.index === liveIndex}
              data-testid={`lock-${l.index}`}
            >
              {l.status === 'open' ? '✓ ' : ''}Lock {l.index + 1}
              {hasLive && l.index === liveIndex ? ' · live' : ''}
            </button>
          ))}
        </nav>

        {picked !== null && hasLive && picked !== liveIndex && (
          <p className="lp-viewing" data-testid="viewing">
            <span>
              Viewing lock {picked + 1}
              {lock.status === 'open' ? ' (open)' : ' (sealed)'}
            </span>
            <button
              className="lp-ghost"
              onClick={() => setPicked(null)}
              data-testid="back-live"
            >
              Back to lock {liveIndex + 1} (live)
            </button>
          </p>
        )}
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
            <p className="lp-opening-small">
              You set the last pin.
              {opening.bonus > 0 ? ` +${opening.bonus} guesses.` : ''}
            </p>
            {opening.name && (
              <p className="lp-opening-who">
                <Avatar url={opening.avatar} size={28} />
                {opening.name}
              </p>
            )}
          </div>
        </div>
      )}

      {todayUrl && (
        <div
          className="lp-banner flex items-center gap-2 flex-wrap shrink-0"
          data-tone="open"
        >
          <span>This is an older vault.</span>
          <button
            className="lp-btn"
            onClick={() => openLink(todayUrl)}
            data-testid="play-today"
          >
            Play today's vault
          </button>
        </div>
      )}

      {young && (
        <p className="lp-banner shrink-0" data-tone="warn" data-testid="young">
          New Reddit accounts watch instead of guessing on busy days, so nobody
          gets extra guesses from a fresh account. You can still follow the
          wall, and you can guess once your account is two days old.
        </p>
      )}

      {loggedOut && !banner?.login && (
        <div
          className="lp-banner flex items-center gap-2 flex-wrap shrink-0"
          data-tone="warn"
          data-testid="logged-out"
        >
          <span>You're watching. Log in to Reddit to guess.</span>
          <button className="lp-btn" onClick={askLogin} data-testid="login">
            Log in to guess
          </button>
        </div>
      )}

      {banner && (
        <div
          className="lp-banner flex items-center gap-2 flex-wrap shrink-0"
          data-tone={banner.tone}
          data-testid="banner"
        >
          <span>{banner.text}</span>
          {banner.login && (
            <button className="lp-btn" onClick={askLogin} data-testid="login">
              Log in to guess
            </button>
          )}
        </div>
      )}

      {toYesterday && canPlay && v.you.used === 0 && (
        <p className="lp-muted lp-small shrink-0" data-testid="yesterday-line">
          {v.yesterday
            ? `Yesterday the sub opened ${v.yesterday.opened} of ${v.yesterday.locks} ${v.yesterday.locks === 1 ? 'lock' : 'locks'}.`
            : "Yesterday's vault has closed."}{' '}
          <button className="underline" onClick={toYesterday}>
            See how it went
          </button>
        </p>
      )}

      <LockPanel
        key={`panel-${lock.index}`}
        day={v.day}
        lock={lock}
        final={v.final}
        me={v.you.name}
        replayable={yesterdayMode || v.final}
      />

      {!yesterdayMode && <HowTo />}

      {canPlay ? (
        <Composer
          key={`composer-${lock.index}`}
          lock={lock}
          left={v.you.allowance - v.you.used}
          allowance={v.you.allowance}
          onSubmit={submit}
        />
      ) : !yesterdayMode && (out || allOpen || v.final) ? (
        <EndCard v={v} onYesterday={toYesterday} />
      ) : yesterdayMode ? (
        <button
          className="lp-ghost self-start shrink-0"
          onClick={() => setMode('today')}
          data-testid="back-today"
        >
          Back to today
        </button>
      ) : null}
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
