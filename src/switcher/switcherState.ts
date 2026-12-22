import { useEffect, useState, useSyncExternalStore } from 'react';
import { isApplePlatform } from '@/ui/shell/platform';
import { isSwitcherChord } from './search';

/**
 * Whether the quick switcher is open (D-222), as the Inbox window's state is
 * kept (src/messages/inboxWindowState.ts). A page that can draw the switcher
 * says so by mounting a host (`useSwitcherHost`); only the first host on the
 * page answers Ctrl+K (⌘K on a Mac) and draws the window, so Home, which has
 * one of its own and one beside the account button, never shows two.
 */

/**
 * The event that opens the switcher from code that does not import it:
 * `window.dispatchEvent(new CustomEvent('stovida:open-switcher'))`.
 */
export const OPEN_SWITCHER_EVENT = 'stovida:open-switcher';

let open = false;
const hosts: symbol[] = [];
const listeners = new Set<() => void>();

function tell(): void { for (const listener of listeners) listener(); }

/** Opens the switcher; false when nothing on this page can draw it. */
export function openSwitcher(): boolean {
  if (hosts.length === 0) return false;
  if (!open) { open = true; tell(); }
  return true;
}

export function closeSwitcher(): void {
  if (!open) return;
  open = false;
  tell();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Another window is open over the page (a dialog other than the switcher): Ctrl+K leaves it be. */
function anotherWindowOpen(): boolean {
  return document.querySelector('[role="dialog"][aria-modal="true"]:not([data-switcher]), [role="alertdialog"], [data-context-menu]') !== null;
}

/**
 * Mounting this makes `openSwitcher` work on the page and listens for its
 * keys; true while this host should draw the open window.
 */
export function useSwitcherHost(): boolean {
  const [me] = useState(() => Symbol('switcher host'));
  useEffect(() => {
    hosts.push(me);
    tell();
    return () => {
      hosts.splice(hosts.indexOf(me), 1);
      if (hosts.length === 0) closeSwitcher();
      else tell();
    };
  }, [me]);
  const first = useSyncExternalStore(subscribe, () => hosts[0] === me, () => false);

  useEffect(() => {
    if (!first) return undefined;
    const apple = isApplePlatform();
    const onKey = (event: KeyboardEvent): void => {
      if (!isSwitcherChord(event, apple)) return;
      // Pressed again, the keys close it, as they opened it.
      if (open) { event.preventDefault(); closeSwitcher(); return; }
      if (anotherWindowOpen()) return;
      event.preventDefault();
      openSwitcher();
    };
    // A button anywhere on the page (the app shell's Search designs) opens it by this event, without importing it.
    const onAsk = (): void => { openSwitcher(); };
    window.addEventListener('keydown', onKey);
    window.addEventListener(OPEN_SWITCHER_EVENT, onAsk);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener(OPEN_SWITCHER_EVENT, onAsk);
    };
  }, [first]);

  return useSyncExternalStore(subscribe, () => hosts[0] === me && open, () => false);
}
