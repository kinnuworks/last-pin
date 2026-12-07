// The few Reddit-only calls the client makes, with local stand-ins so the same
// build runs in the harness (npm run harness) for tests and screenshots.
import {
  canRunAsUser,
  connectRealtime,
  navigateTo,
  requestExpandedMode,
  showToast,
} from '@devvit/web/client';
import type { MouseEvent } from 'react';
import { channelFor, type WallMessage } from '../shared/api';

export const inHarness = !(globalThis as { devvit?: unknown }).devvit;

export function expand(e: MouseEvent, entry: 'game') {
  if (inHarness) {
    location.assign(`/${entry}.html${location.search}`);
    return;
  }
  requestExpandedMode(e.nativeEvent, entry);
}

// Opens a Reddit link (a comment); the harness just opens it in a new tab.
export function openLink(url: string) {
  if (inHarness) {
    window.open(url, '_blank');
    return;
  }
  navigateTo(url);
}

export async function mayPostAsUser(e: MouseEvent): Promise<boolean> {
  if (inHarness) return true;
  return canRunAsUser(e.nativeEvent);
}

export function toast(text: string) {
  if (inHarness) {
    console.log(`toast: ${text}`);
    return;
  }
  showToast(text);
}

export function subscribe(
  day: string,
  onMessage: (m: WallMessage) => void
): () => void {
  const channel = channelFor(day);
  if (inHarness) {
    const es = new EventSource(`/harness/events/${channel}`);
    es.onmessage = (ev) => onMessage(JSON.parse(ev.data) as WallMessage);
    return () => es.close();
  }
  const conn = connectRealtime<WallMessage>({ channel, onMessage });
  return () => void conn.disconnect();
}

// Debug states for the harness and the design pass: ?state=loading|error.
export const forcedState = new URLSearchParams(location.search).get('state');
