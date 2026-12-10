import { useSyncExternalStore } from 'react';

/**
 * Whether design previews may move by themselves (D-194, WCAG 2.2.2).
 *
 * On a touch screen a design card's loop plays while it is on screen, with no
 * hover to start it. Anything that moves by itself for more than five
 * seconds needs a way to pause it, so the library and the account menu have
 * one: Pause previews. Reduced motion pauses them too, with no button needed.
 * A viewer's setting, kept in this browser only.
 */

const KEY = 'ms.previews';
const QUERY = '(prefers-reduced-motion: reduce)';
const listeners = new Set<() => void>();

let paused = ((): boolean => {
  try { return typeof localStorage !== 'undefined' && localStorage.getItem(KEY) === 'paused'; } catch { return false; }
})();

function reduced(): boolean {
  return typeof matchMedia === 'function' && matchMedia(QUERY).matches;
}

/** True when previews should show their still picture. */
export function previewsStill(): boolean {
  return paused || reduced();
}

/** Whether the person paused them (as opposed to reduced motion doing it). */
export function previewsPaused(): boolean {
  return paused;
}

export function setPreviewsPaused(next: boolean): void {
  paused = next;
  try {
    if (next) localStorage.setItem(KEY, 'paused');
    else localStorage.removeItem(KEY);
  } catch {
    // For this visit only.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const query = typeof matchMedia === 'function' ? matchMedia(QUERY) : null;
  query?.addEventListener('change', listener);
  return () => {
    listeners.delete(listener);
    query?.removeEventListener('change', listener);
  };
}

export function usePreviewsStill(): boolean {
  return useSyncExternalStore(subscribe, previewsStill, () => false);
}

export function usePreviewsPaused(): boolean {
  return useSyncExternalStore(subscribe, previewsPaused, () => false);
}
