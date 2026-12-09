import { fetchTrialStatus } from './api';
import type { TrialStatus } from './trial';

/**
 * The studio's copy of the signed-in person's trial (D-188), for the day-5
 * notice (src/ui/plans/TrialReminder.tsx).
 *
 * Nothing fetches it until the accounts service calls `refreshTrialStatus()`
 * once it knows who is signed in (server/plans/README.md): before accounts
 * exist there is no trial to ask about, and the studio makes no request.
 */

let status: TrialStatus | null = null;
const listeners = new Set<() => void>();

export function getTrialStatus(): TrialStatus | null {
  return status;
}

export function setTrialStatus(next: TrialStatus | null): void {
  status = next;
  for (const listener of listeners) listener();
}

export function subscribeTrialStatus(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Asks the server (`GET /api/plans/trial`); on sign-out, call `setTrialStatus(null)`. */
export async function refreshTrialStatus(fetcher: typeof fetch = fetch): Promise<TrialStatus | null> {
  const next = await fetchTrialStatus(fetcher);
  setTrialStatus(next);
  return next;
}

const DISMISSED_KEY = 'ms.trialNoticeDismissed';

/** "Not now" holds for this trial: the key is its end time, so a later trial would ask again. */
export function noticeDismissed(endsAt: number): boolean {
  try {
    return localStorage.getItem(DISMISSED_KEY) === String(endsAt);
  } catch {
    return false;
  }
}

export function dismissNotice(endsAt: number): void {
  try {
    localStorage.setItem(DISMISSED_KEY, String(endsAt));
  } catch {
    // Shown again on the next visit; harmless.
  }
}
