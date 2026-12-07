// Pin symbols: each has its own colour and its own shape, so no one needs to
// tell colours apart (Okabe-Ito colours).
import type { Feedback } from '../../shared/engine';

export const SYMBOLS = [
  { name: 'orange circle', color: '#E69F00' },
  { name: 'blue triangle', color: '#0072B2' },
  { name: 'green square', color: '#009E73' },
  { name: 'pink diamond', color: '#CC79A7' },
  { name: 'sky star', color: '#56B4E9' },
  { name: 'red cross', color: '#D55E00' },
] as const;

const SHAPES = [
  <circle key="0" cx="12" cy="12" r="9" />,
  <path key="1" d="M12 3 L21.5 20 H2.5 Z" />,
  <rect key="2" x="4" y="4" width="16" height="16" rx="2" />,
  <path key="3" d="M12 2 L22 12 L12 22 L2 12 Z" />,
  <path
    key="4"
    d="M12 2.5l2.8 6 6.6.7-4.9 4.4 1.4 6.5L12 16.8 6.1 20.1l1.4-6.5L2.6 9.2l6.6-.7z"
  />,
  <path key="5" d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z" />,
];

// Emoji sets a moderator can pick instead of the shapes. Each set has six distinct pictures.
const EMOJI: Record<string, { e: string; name: string }[]> = {
  food: [
    { e: '🍎', name: 'apple' },
    { e: '🍋', name: 'lemon' },
    { e: '🥑', name: 'avocado' },
    { e: '🍇', name: 'grapes' },
    { e: '🥕', name: 'carrot' },
    { e: '🍩', name: 'doughnut' },
  ],
  space: [
    { e: '🪐', name: 'planet' },
    { e: '🌙', name: 'moon' },
    { e: '⭐', name: 'star' },
    { e: '☄️', name: 'comet' },
    { e: '🌍', name: 'earth' },
    { e: '🚀', name: 'rocket' },
  ],
  sport: [
    { e: '⚽', name: 'football' },
    { e: '🏀', name: 'basketball' },
    { e: '🎾', name: 'tennis ball' },
    { e: '🏈', name: 'american football' },
    { e: '⚾', name: 'baseball' },
    { e: '🏐', name: 'volleyball' },
  ],
};

let theme = 'shapes';
export function setPinTheme(t: string | undefined) {
  theme = t && EMOJI[t] ? t : 'shapes';
}
export function symbolName(s: number): string {
  return EMOJI[theme]?.[s]?.name ?? SYMBOLS[s]!.name;
}

export function Pin({
  s,
  size = 22,
}: {
  s: number | null;
  size?: number | undefined;
}) {
  if (s === null || s === undefined) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        aria-label="empty pin"
      >
        <circle
          cx="12"
          cy="12"
          r="8"
          fill="none"
          stroke="currentColor"
          strokeOpacity="0.35"
          strokeWidth="2"
          strokeDasharray="3 3"
        />
      </svg>
    );
  }
  const emoji = EMOJI[theme]?.[s];
  if (emoji) {
    return (
      <span
        role="img"
        aria-label={emoji.name}
        className="inline-grid place-items-center leading-none"
        style={{ width: size, height: size, fontSize: size * 0.85 }}
      >
        {emoji.e}
      </span>
    );
  }
  const sym = SYMBOLS[s]!;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      role="img"
      aria-label={sym.name}
    >
      <g fill={sym.color} stroke="rgba(0,0,0,0.25)" strokeWidth="1">
        {SHAPES[s]}
      </g>
    </svg>
  );
}

export function Code({
  code,
  size,
}: {
  code: readonly (number | null)[];
  size?: number | undefined;
}) {
  return (
    <span className="inline-flex gap-1 align-middle">
      {code.map((s, i) => (
        <Pin key={i} s={s} size={size} />
      ))}
    </span>
  );
}

// Feedback pegs: filled = right symbol in the right place, ring = right symbol in the wrong place.
export function Pegs({ fb, pins }: { fb: Feedback; pins: number }) {
  const marks = [
    ...Array(fb.exact).fill('x'),
    ...Array(fb.near).fill('n'),
    ...Array(Math.max(0, pins - fb.exact - fb.near)).fill('-'),
  ];
  return (
    <span
      className="inline-flex gap-[3px] align-middle"
      aria-label={`${fb.exact} in the right place, ${fb.near} in the wrong place`}
    >
      {marks.map((m, i) => (
        <span
          key={i}
          className={
            'inline-block w-[10px] h-[10px] rounded-full ' +
            (m === 'x'
              ? 'bg-current'
              : m === 'n'
                ? 'border-2 border-current'
                : 'bg-current opacity-15')
          }
        />
      ))}
    </span>
  );
}

export function feedbackWords(fb: Feedback): string {
  if (fb.exact === 0 && fb.near === 0)
    return 'none of those symbols are in the code';
  const parts = [];
  if (fb.exact) parts.push(`${fb.exact} in the right place`);
  if (fb.near) parts.push(`${fb.near} right symbol, wrong place`);
  return parts.join(', ');
}
