import { useEffect, useSyncExternalStore } from 'react';
import { UNREAD_POLL_MS, type UnreadAnswer } from './rules';

/**
 * The unread count for the menus' badges (D-206): asked lightly, about once
 * a minute while anyone is showing it, and again whenever the window gets
 * focus or the tab is shown. One asking for the whole page, however many
 * badges show it; the Inbox tells it to ask again after reading.
 */

let current: UnreadAnswer | null = null;
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | null = null;
let users = 0;
let asking = false;

function tell(): void { for (const listener of listeners) listener(); }

/** Ask now. */
export async function refreshUnread(): Promise<void> {
  if (asking) return;
  asking = true;
  try {
    const { messagesApi } = await import('./api');
    const result = await messagesApi.unread();
    if (result.ok) { current = result.data; tell(); }
  } finally {
    asking = false;
  }
}

function schedule(): void {
  if (timer !== null) clearTimeout(timer);
  timer = setTimeout(() => {
    if (document.visibilityState === 'visible') void refreshUnread();
    schedule();
  }, UNREAD_POLL_MS);
}

const onFocus = (): void => { if (document.visibilityState === 'visible') void refreshUnread(); };

function start(): () => void {
  users += 1;
  if (users === 1) {
    void refreshUnread();
    schedule();
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
  }
  return () => {
    users -= 1;
    if (users > 0) return;
    if (timer !== null) clearTimeout(timer);
    timer = null;
    window.removeEventListener('focus', onFocus);
    document.removeEventListener('visibilitychange', onFocus);
  };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** The unread total for `accountId` (null: not signed in, or a stand-in account), polled while shown. */
export function useUnread(accountId: string | null): UnreadAnswer | null {
  useEffect(() => (accountId === null ? undefined : start()), [accountId]);
  const value = useSyncExternalStore(subscribe, () => current, () => null);
  return accountId === null ? null : value;
}
