// Last Pin game rules. Pure functions, shared by the server and the tests.
// The client only ever sees guesses and their feedback, never a code.

export type Code = number[];
export type Feedback = { exact: number; near: number };

export type LockSpec = { pins: number; symbols: number };

// The day's chain: lock 1 is small enough for one player to open alone.
export const CHAIN: readonly LockSpec[] = [
  { pins: 3, symbols: 4 },
  { pins: 4, symbols: 5 },
  { pins: 4, symbols: 6 },
  { pins: 5, symbols: 6 },
];

// After the chain, a busy sub keeps going: every further lock is 6 pins of 6
// symbols (every pin theme has six pictures, and six pins still fit a phone).
export function deeperSpec(): LockSpec {
  return { pins: 6, symbols: 6 };
}

export function specAt(index: number): LockSpec {
  return CHAIN[index] ?? deeperSpec();
}

export const DAILY_GUESSES = 10;
// Setting a lock's last pin earns this many more guesses for the day, so a player alone can reach a deeper lock.
export const OPEN_BONUS = 2;
export const allowanceFor = (locksOpened: number) =>
  DAILY_GUESSES + OPEN_BONUS * locksOpened;
export const MAX_SYMBOLS = 8;

export function lockSize(spec: LockSpec): number {
  return spec.symbols ** spec.pins;
}

export function isValidCode(code: unknown, spec: LockSpec): code is Code {
  return (
    Array.isArray(code) &&
    code.length === spec.pins &&
    code.every((s) => Number.isInteger(s) && s >= 0 && s < spec.symbols)
  );
}

export function feedback(secret: Code, guess: Code): Feedback {
  let exact = 0;
  const leftS = new Array<number>(MAX_SYMBOLS).fill(0);
  const leftG = new Array<number>(MAX_SYMBOLS).fill(0);
  for (let i = 0; i < secret.length; i++) {
    const s = secret[i]!;
    const g = guess[i]!;
    if (s === g) exact++;
    else {
      leftS[s]!++;
      leftG[g]!++;
    }
  }
  let near = 0;
  for (let k = 0; k < MAX_SYMBOLS; k++) near += Math.min(leftS[k]!, leftG[k]!);
  return { exact, near };
}

export function isOpen(fb: Feedback, spec: LockSpec): boolean {
  return fb.exact === spec.pins;
}

const codeCache = new Map<string, Code[]>();

export function allCodes(spec: LockSpec): Code[] {
  const key = `${spec.pins}x${spec.symbols}`;
  const hit = codeCache.get(key);
  if (hit) return hit;
  const out: Code[] = [];
  const total = lockSize(spec);
  for (let k = 0; k < total; k++) {
    const c: number[] = [];
    let x = k;
    for (let i = 0; i < spec.pins; i++) {
      c.push(x % spec.symbols);
      x = Math.floor(x / spec.symbols);
    }
    out.push(c);
  }
  codeCache.set(key, out);
  return out;
}

export type Clue = { guess: Code; fb: Feedback };

export function matches(candidate: Code, clue: Clue): boolean {
  const f = feedback(candidate, clue.guess);
  return f.exact === clue.fb.exact && f.near === clue.fb.near;
}

export function remaining(spec: LockSpec, clues: readonly Clue[]): Code[] {
  return allCodes(spec).filter((c) => clues.every((cl) => matches(c, cl)));
}

// How many codes are still possible after each clue, starting from the full lock.
// counts[0] is the lock size; counts[i] is after the first i clues.
export function shrinkCounts(spec: LockSpec, clues: readonly Clue[]): number[] {
  let pool = allCodes(spec);
  const counts = [pool.length];
  for (const cl of clues) {
    pool = pool.filter((c) => matches(c, cl));
    counts.push(pool.length);
  }
  return counts;
}

// Crew credit: the bits of information each clue removed. The credits sum to
// log2(lock size / codes left), so the whole crew shares the work it did.
export function infoBits(counts: readonly number[]): number[] {
  const bits: number[] = [];
  for (let i = 1; i < counts.length; i++) {
    const before = counts[i - 1]!;
    const after = Math.max(counts[i]!, 1);
    bits.push(Math.log2(before / after));
  }
  return bits;
}

// Small seeded generator (mulberry32), used only on the server and in tests.
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randomCode(spec: LockSpec, rnd: () => number): Code {
  return Array.from({ length: spec.pins }, () =>
    Math.floor(rnd() * spec.symbols)
  );
}

// Spoiler-free result grid for sharing: one row per guess, exact then near, no symbols.
export function shareGrid(fbs: readonly Feedback[], spec: LockSpec): string {
  return fbs
    .map((f) => {
      const miss = spec.pins - f.exact - f.near;
      return '🟩'.repeat(f.exact) + '🟨'.repeat(f.near) + '⬛'.repeat(miss);
    })
    .join('\n');
}
