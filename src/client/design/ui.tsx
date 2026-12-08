// Small pieces shared by the feed card and the game: the opener's snoovatar
// and the first-visit how-to.
import { useState } from 'react';
import { DAILY_GUESSES, OPEN_BONUS } from '../../shared/engine';
import { forcedState } from '../bridge';

/** The opener's snoovatar, small. Missing or broken images simply don't show. */
export function Avatar({
  url,
  size = 20,
}: {
  url?: string | undefined;
  size?: number;
}) {
  const [broken, setBroken] = useState(false);
  if (!url || broken) return null;
  return (
    <img
      src={url}
      alt=""
      width={size}
      height={size}
      className="lp-avatar"
      onError={() => setBroken(true)}
    />
  );
}

const SEEN = 'lastpin:howto-seen';
function seen(): boolean {
  try {
    return localStorage.getItem(SEEN) === '1';
  } catch {
    return false; // storage blocked: show it, the button still hides it for this visit
  }
}

/** Shown once, as a compact strip under the screen (never over it). ?state=howto always shows it. */
export function HowTo() {
  const [open, setOpen] = useState(() => forcedState === 'howto' || !seen());
  if (!open) return null;
  return (
    <section className="lp-howto" data-testid="howto" aria-label="How to play">
      <div className="flex items-center justify-between gap-2">
        <h2 className="lp-howto-title">How it works</h2>
        <button
          className="lp-ghost lp-howto-ok"
          data-testid="howto-ok"
          onClick={() => {
            try {
              localStorage.setItem(SEEN, '1');
            } catch {
              // storage blocked: hidden for this visit only
            }
            setOpen(false);
          }}
        >
          Got it
        </button>
      </div>
      <ol>
        <li>The whole sub guesses one hidden code today.</li>
        <li>Every guess cuts the codes left on the screen, for everyone.</li>
        <li>
          Whoever enters the last code opens the lock. {DAILY_GUESSES} guesses a
          day, {OPEN_BONUS} more per lock you open.
        </li>
      </ol>
    </section>
  );
}
