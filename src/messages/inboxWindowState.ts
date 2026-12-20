import { useEffect, useState, useSyncExternalStore } from 'react';
import type { Place } from './Inbox';

/**
 * Whether the Inbox window is open (D-218), and where it starts. The owner:
 * "when I clicked on Messages icon, it took me straight to another page; can
 * that be opened inside a layover window that opens up and can be closed once
 * done?" A page that can draw the window says so by mounting its host
 * (`useInboxWindowHost`); `openInbox` then opens it and says it did, so a
 * Messages link without a host still goes to `/inbox`.
 */

let start: Place | null = null;
/** The pages' hosts, oldest first: only the first draws the window, so a page with two never shows two. */
const hosts: symbol[] = [];
const listeners = new Set<() => void>();

function tell(): void { for (const listener of listeners) listener(); }

/** Opens the window at `place`; false when nothing on this page can draw it. */
export function openInbox(place: Place = { kind: 'list' }): boolean {
  if (hosts.length === 0) return false;
  start = place;
  tell();
  return true;
}

export function closeInbox(): void {
  if (start === null) return;
  start = null;
  tell();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Where the open window starts, or null while it is closed; mounting this makes `openInbox` work on the page. */
export function useInboxWindowHost(): Place | null {
  const [me] = useState(() => Symbol('inbox host'));
  useEffect(() => {
    hosts.push(me);
    tell();
    return () => {
      hosts.splice(hosts.indexOf(me), 1);
      if (hosts.length === 0) closeInbox();
      else tell();
    };
  }, [me]);
  return useSyncExternalStore(subscribe, () => (hosts[0] === me ? start : null), () => null);
}
