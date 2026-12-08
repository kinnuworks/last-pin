// Short sounds made in code (no audio files): a pin clicking into a slot, the
// dial turning when a guess goes in, the feedback ticks, and the lock opening.
// Nothing plays until the player's first tap, and the speaker button mutes it.

let ctx: AudioContext | null = null;
let unlocked = false;
const KEY = 'lastpin:sound';
let muted = (() => {
  try {
    return localStorage.getItem(KEY) === 'off';
  } catch {
    return false; // storage blocked: sound stays on, the button still mutes for this visit
  }
})();
const listeners = new Set<(m: boolean) => void>();

function unlock() {
  unlocked = true;
  if (!ctx) {
    const AC =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (AC) ctx = new AC();
  }
  void ctx?.resume();
}
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', unlock, { capture: true });
  window.addEventListener('keydown', unlock, { capture: true });
}

export function isMuted() {
  return muted;
}
export function setMuted(m: boolean) {
  muted = m;
  try {
    localStorage.setItem(KEY, m ? 'off' : 'on');
  } catch {
    // storage blocked: the choice lasts for this visit only
  }
  listeners.forEach((f) => f(m));
}
export function onMuted(f: (m: boolean) => void) {
  listeners.add(f);
  return () => listeners.delete(f);
}

function ready(): AudioContext | null {
  if (muted || !unlocked || !ctx) return null;
  return ctx;
}

// A burst of filtered noise: the metal-on-metal part of a click.
function noise(a: AudioContext, at: number, dur: number, freq: number, gain: number) {
  const len = Math.max(1, Math.floor(a.sampleRate * dur));
  const buf = a.createBuffer(1, len, a.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
  const src = a.createBufferSource();
  src.buffer = buf;
  const bp = a.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = freq;
  bp.Q.value = 3;
  const g = a.createGain();
  g.gain.value = gain;
  src.connect(bp).connect(g).connect(a.destination);
  src.start(at);
}

// A short pitched body under the click: the pin's weight.
function tone(
  a: AudioContext,
  at: number,
  freq: number,
  dur: number,
  gain: number,
  type: OscillatorType = 'sine',
  slideTo?: number
) {
  const o = a.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, at);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, at + dur);
  const g = a.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(gain, at + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g).connect(a.destination);
  o.start(at);
  o.stop(at + dur + 0.02);
}

/** A symbol key pressed: a pin dropping into its slot. */
export function pinClick() {
  const a = ready();
  if (!a) return;
  const t = a.currentTime;
  noise(a, t, 0.03, 3200, 0.5);
  tone(a, t, 520, 0.06, 0.12, 'triangle', 300);
}

/** Choosing a different slot: a lighter tick. */
export function slotTick() {
  const a = ready();
  if (!a) return;
  noise(a, a.currentTime, 0.018, 5200, 0.25);
}

/** A guess goes in: the dial turns, three quick detents. */
export function dialTurn() {
  const a = ready();
  if (!a) return;
  const t = a.currentTime;
  for (let i = 0; i < 3; i++) noise(a, t + i * 0.055, 0.022, 2400 + i * 300, 0.35);
}

/** Feedback arrives: one bright tick per pin in the right place, a dull one per near miss. */
export function feedbackTicks(exact: number, near: number) {
  const a = ready();
  if (!a) return;
  let t = a.currentTime + 0.05;
  for (let i = 0; i < exact; i++, t += 0.09) tone(a, t, 1320, 0.09, 0.12, 'sine');
  for (let i = 0; i < near; i++, t += 0.09) tone(a, t, 660, 0.08, 0.08, 'triangle');
  if (exact + near === 0) tone(a, t, 180, 0.14, 0.1, 'sine', 140);
}

/** The last pin: the bolt throws, then the door swings with a small chord. */
export function lockOpens() {
  const a = ready();
  if (!a) return;
  const t = a.currentTime;
  tone(a, t, 110, 0.35, 0.35, 'sine', 55); // the bolt's thud
  noise(a, t, 0.08, 900, 0.6);
  noise(a, t + 0.12, 0.05, 2600, 0.4);
  [523.25, 659.25, 783.99, 1046.5].forEach((f, i) =>
    tone(a, t + 0.2 + i * 0.07, f, 0.9, 0.09, 'triangle')
  );
}

/** Something went wrong (stale guess, out of guesses): a soft low buzz. */
export function nope() {
  const a = ready();
  if (!a) return;
  tone(a, a.currentTime, 150, 0.18, 0.1, 'square', 120);
}
