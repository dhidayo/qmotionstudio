import type { StorageRisk } from '@/cloud/storage';
import { NOTICE_KEY } from './notice';

/**
 * Home's notice about designs at risk after a plan lapses (D-223): shown only
 * when something is at risk, and put away for a day at a time. Kept beside
 * the "Protect your work" notice's times, under the same key, so nothing new
 * is stored: `{ "storage": <until> }`.
 */

export const STORAGE_NOTICE_REST_MS = 24 * 60 * 60 * 1000;
const FIELD = 'storage';

export function storageNoticeResting(now: number): boolean {
  try {
    const raw = localStorage.getItem(NOTICE_KEY);
    const stored: unknown = raw === null ? null : JSON.parse(raw);
    if (typeof stored !== 'object' || stored === null) return false;
    const until = (stored as Record<string, unknown>)[FIELD];
    return typeof until === 'number' && until > now;
  } catch {
    // Unreadable or refused: shown again, which is the safe side.
    return false;
  }
}

export function restStorageNotice(now: number): void {
  try {
    const raw = localStorage.getItem(NOTICE_KEY);
    const stored: unknown = raw === null ? {} : JSON.parse(raw);
    const next = { ...(typeof stored === 'object' && stored !== null ? stored : {}), [FIELD]: now + STORAGE_NOTICE_REST_MS };
    localStorage.setItem(NOTICE_KEY, JSON.stringify(next));
  } catch {
    // Storage refused: it goes for this visit only.
  }
}

/** Whether Home shows the notice: something is at risk and it is not resting. */
export function showStorageNotice(risk: StorageRisk | null, resting: boolean): boolean {
  return risk !== null && risk.designs.length > 0 && !resting;
}
