import { useSyncExternalStore } from 'react';

/**
 * "I'm wearing headphones: let me hear the design" (D-244).
 *
 * Off unless the person turns it on. Through speakers, the design's sound
 * would go back into the microphone and be recorded under the voice, so a
 * take is silent by default. With headphones the sound stays in the
 * person's ears, and hearing the music helps them speak in time with it.
 *
 * A setting of this device, kept in this browser only, like Pause previews:
 * the same person may wear headphones at one computer and not at another.
 */

const KEY = 'ms.voiceHeadphones';
const listeners = new Set<() => void>();

let wearing = ((): boolean => {
  try { return typeof localStorage !== 'undefined' && localStorage.getItem(KEY) === 'on'; } catch { return false; }
})();

/** Whether the design is heard during a take. */
export function hearDesignWhileRecording(): boolean {
  return wearing;
}

export function setHearDesignWhileRecording(next: boolean): void {
  wearing = next;
  try {
    if (next) localStorage.setItem(KEY, 'on');
    else localStorage.removeItem(KEY);
  } catch {
    // For this visit only.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useHearDesignWhileRecording(): boolean {
  return useSyncExternalStore(subscribe, hearDesignWhileRecording, () => false);
}

/** The one plain line that says why the switch starts off. */
export const HEADPHONES_WHY =
  "Off unless you turn it on: through speakers, the design's sound would be recorded along with your voice.";
