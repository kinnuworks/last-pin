// What the server sends the client. Codes appear only for locks that are open
// (or once the day is over); everything else is guesses and their feedback.
import type { Code, Feedback, LockSpec } from './engine.ts';

export type WallEntry = {
  user: string;
  guess: Code;
  fb: Feedback;
  // Codes still possible after this guess, counted from every guess before it.
  left: number;
  at: number;
};

export type CrewMember = { user: string; bits: number; guesses: number };

export type LockView = {
  index: number;
  spec: LockSpec;
  status: 'open' | 'current' | 'sealed' | 'unopened';
  size: number;
  codesLeft: number;
  wallCount: number;
  // The newest guesses last; at most WALL_LIMIT of them.
  wall: WallEntry[];
  opener?: string;
  // The opener's snoovatar image, when Reddit has one for them.
  openerAvatar?: string;
  openedAt?: number;
  code?: Code;
  crew?: CrewMember[];
  // Link to the opener's note: their own reply under the pinned comment.
  note?: string;
};

export type YouView = {
  name: string | null;
  used: number;
  allowance: number;
  bits: number;
  opened: number[];
  feedback: Feedback[];
  // Your own feedback, lock by lock (for the share grid).
  byLock: Feedback[][];
  // Per lock: the codes left just before your first guess on it, then after each of yours.
  path: number[][];
  // In a busy sub, an account under two days old watches instead of guessing.
  young?: true;
  // Days in a row (one missed day a week forgiven); filled by the route for a signed-in player.
  streak?: { count: number; best: number };
  // Whether the player chose to show the streak as their flair in this sub.
  flair?: boolean;
};

// The moderator's choice of pin symbols for this subreddit.
export const THEMES = ['shapes', 'food', 'space', 'sport'] as const;
export type Theme = (typeof THEMES)[number];

export type VaultView = {
  day: string;
  // Index of the lock being worked on; equals locks.length once all are open.
  current: number;
  final: boolean;
  endsAt: number;
  locks: LockView[];
  you: YouView;
  // Players with at least one guess today.
  players: number;
  theme?: Theme;
  // The most locks this subreddit has opened in one day, and when.
  record?: { locks: number; day: string } | null;
  // The sub's top three openers, all time (most locks opened).
  openers?: { user: string; locks: number }[];
  // Whether the day before this vault has a vault to look back on.
  hasYesterday?: boolean;
  // How the day before ended: locks opened, out of the locks its vault held.
  yesterday?: { opened: number; locks: number };
  // The subreddit this vault belongs to (no "r/").
  sub?: string;
  // On an older day's post: the post id of today's vault, when it exists.
  todayPost?: string;
};

export type GuessResponse =
  | {
      status: 'accepted';
      fb: Feedback;
      opened: boolean;
      before: number;
      left: number;
      view: VaultView;
      // True when this answer was already given for the same request id (a retry).
      replayed?: true;
    }
  | { status: 'stale'; view: VaultView }
  | { status: 'out'; view: VaultView }
  | { status: 'closed'; view: VaultView }
  | { status: 'signin' }
  | { status: 'young'; days: number }
  | { status: 'invalid'; reason: string };

export type StateResponse =
  { status: 'ok'; view: VaultView } | { status: 'none'; reason: string };

export type GuessRequest = {
  day: string;
  lock: number;
  guess: Code;
  reqId: string;
};

// Realtime channel for a day's vault (letters, digits and underscores only).
export const channelFor = (day: string) => `lastpin_${day.replace(/-/g, '')}`;

export type WallMessage = {
  type: 'wall';
  day: string;
  lock: number;
  count: number;
  left: number;
  opened: boolean;
  by: string | null;
};

// The exact reply a lock's note posts under the player's own account; the form shows it before posting.
export const noteReply = (lockIndex: number, text: string) =>
  `Note on lock ${lockIndex + 1}, from the one who set its last pin: ${text.replace(/\s+/g, ' ').trim()}`;
