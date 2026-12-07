// Text for the app's pinned comment under each vault post, and the share reply.
// Names are written without the u/ prefix so the app never pings anyone.
import type { VaultView } from '../../shared/api.ts';
import { shareGrid } from '../../shared/engine.ts';

const prettyDay = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });

// Reddit markdown: usernames like __init__ would turn bold; escape the markup characters.
export const md = (name: string | undefined) =>
  (name ?? '').replace(/[_*~^`\\[\]>#|]/g, (ch) => `\\${ch}`);

const guesses = (n: number) => `${n} ${n === 1 ? 'guess' : 'guesses'}`;

export function vaultTitle(day: string): string {
  return `Last Pin, ${prettyDay(day)}: crack today's lock together`;
}

export function pinnedText(view: VaultView): string {
  const lines = [
    `**Last Pin, ${prettyDay(view.day)}.** One vault, the whole sub guessing on the same wall, and each lock that opens makes way for a harder one.`,
    '',
  ];
  for (const l of view.locks) {
    const label = `Lock ${l.index + 1} (${l.spec.pins} pins, ${l.spec.symbols} symbols)`;
    if (l.status === 'open') {
      const crew = (l.crew ?? [])
        .filter((m) => m.user !== l.opener && m.bits > 0)
        .slice(0, 5)
        .map((m) => `${md(m.user)} ${m.bits.toFixed(1)}`)
        .join(', ');
      lines.push(
        `- ${label}: **opened by ${md(l.opener)}** after ${guesses(l.wallCount)}.${crew ? ` Crew who narrowed it (bits): ${crew}.` : ' Opened solo.'}${l.note ? ` [Their note](${l.note}).` : ''}`
      );
    } else if (l.status === 'current') {
      lines.push(
        `- ${label}: ${l.codesLeft} of ${l.size} codes still possible after ${guesses(l.wallCount)}.`
      );
    } else if (l.status === 'unopened') {
      lines.push(
        `- ${label}: never opened. ${l.codesLeft} codes were still possible.`
      );
    } else {
      lines.push(`- ${label}: sealed until lock ${l.index} opens.`);
    }
  }
  lines.push(
    '',
    view.final
      ? "This vault is closed. Today's is in a new post."
      : 'Post your own grid as a reply here from the end card.'
  );
  return lines.join('\n');
}

export function shareText(view: VaultView): string {
  const opened = view.you.opened.map((i) => `lock ${i + 1}`).join(' and ');
  const rows: string[] = [];
  view.you.byLock.forEach((fbs, i) => {
    if (!fbs.length) return;
    rows.push(
      `Lock ${i + 1}`,
      ...shareGrid(fbs, view.locks[i]!.spec).split('\n')
    );
  });
  const head = `Last Pin ${prettyDay(view.day)}: ${view.you.used}/${view.you.allowance} guesses, ${view.you.bits.toFixed(1)} bits of crew credit${opened ? `, opened ${opened}` : ''}.`;
  // Two trailing spaces keep each grid row on its own line in Reddit markdown.
  return [head, '', ...rows.map((r) => r + '  ')].join('\n');
}
