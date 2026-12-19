/**
 * "Protect your work" (D-213, D-216): which one notice Home shows, if any,
 * and remembering on this device that it was put away, for seven days.
 */

export type NoticeKind = 'sign-in' | 'back-up';

export const NOTICE_KEY = 'ms.homeNotice';
export const NOTICE_REST_MS = 7 * 24 * 60 * 60 * 1000;

export function whichNotice(facts: {
  readonly status: 'signed-out' | 'signed-in' | 'checking';
  /** Designs on this device (the person's own). */
  readonly deviceDesigns: number;
  /** Own designs whose latest changes are on this device only (signed in). */
  readonly toBackUp: number;
  /** Kinds put away less than seven days ago. */
  readonly resting: ReadonlySet<NoticeKind>;
}): NoticeKind | null {
  if (facts.status === 'signed-out' && facts.deviceDesigns > 0 && !facts.resting.has('sign-in')) return 'sign-in';
  if (facts.status === 'signed-in' && facts.toBackUp > 0 && !facts.resting.has('back-up')) return 'back-up';
  return null;
}

/** The kinds put away and still resting. Where storage cannot be read, none: the notice shows again. */
export function restingNotices(now: number): Set<NoticeKind> {
  const resting = new Set<NoticeKind>();
  try {
    const raw = localStorage.getItem(NOTICE_KEY);
    const stored: unknown = raw === null ? null : JSON.parse(raw);
    if (typeof stored !== 'object' || stored === null) return resting;
    for (const kind of ['sign-in', 'back-up'] as const) {
      const until = (stored as Record<string, unknown>)[kind];
      if (typeof until === 'number' && until > now) resting.add(kind);
    }
  } catch {
    // Unreadable or refused: shown again, which is the safe side.
  }
  return resting;
}

export function restNotice(kind: NoticeKind, now: number): void {
  try {
    const raw = localStorage.getItem(NOTICE_KEY);
    const stored: unknown = raw === null ? {} : JSON.parse(raw);
    const next = { ...(typeof stored === 'object' && stored !== null ? stored : {}), [kind]: now + NOTICE_REST_MS };
    localStorage.setItem(NOTICE_KEY, JSON.stringify(next));
  } catch {
    // Storage refused: it goes for this visit only.
  }
}

/** "By everyone" or "By me" for the shared designs, remembered on this device. */
export const SHARED_FILTER_KEY = 'ms.homeShared';
export type SharedFilter = 'everyone' | 'me';

export function readSharedFilter(): SharedFilter {
  try {
    return localStorage.getItem(SHARED_FILTER_KEY) === 'me' ? 'me' : 'everyone';
  } catch {
    return 'everyone';
  }
}

export function writeSharedFilter(filter: SharedFilter): void {
  try {
    localStorage.setItem(SHARED_FILTER_KEY, filter);
  } catch {
    // Storage refused: the choice lasts for this visit.
  }
}
