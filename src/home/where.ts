/**
 * Where each design is saved, in the four words Home shows (D-213, D-216).
 * Pure: the page gathers the facts (this device's summary, the cloud sync
 * mark in src/cloud/meta.ts, the account's list, the team's shared list) and
 * this decides the words, so the rule is tested on its own.
 */

export type WhereSaved = 'device-only' | 'account' | 'device-newer' | 'shared';

export const WHERE_WORDS: Readonly<Record<WhereSaved, string>> = {
  'device-only': 'On this device only',
  account: 'In your account',
  'device-newer': 'Latest changes on this device only',
  shared: 'Shared with your team',
};

export type WhereFacts = {
  /** Someone is signed in (and cloud save applies to them). */
  readonly signedIn: boolean;
  /** When this device last saved it; null when it is only in the account. */
  readonly savedAt: number | null;
  /** The cloud sync mark: when this device last sent or fetched it for this account; null if never. */
  readonly syncedAt: number | null;
  /** The account's own list has it (null when the list could not be asked). */
  readonly inAccountList: boolean | null;
  /** The person shared it with their team (D-202). */
  readonly shared: boolean;
};

/**
 * - Signed out, everything on the device is "On this device only".
 * - Only in the account (not on this device): "In your account", or "Shared
 *   with your team" if it is shared.
 * - On this device, sent before, and changed here since: "Latest changes on
 *   this device only", whatever else is true, because it is the one that
 *   could be lost.
 * - Never sent from or fetched to this device, and not in the account's
 *   list: "On this device only".
 * - Otherwise "Shared with your team" when shared, else "In your account".
 */
export function whereSaved(facts: WhereFacts): WhereSaved {
  if (!facts.signedIn) return 'device-only';
  if (facts.savedAt === null) return facts.shared ? 'shared' : 'account';
  if (facts.syncedAt !== null && facts.savedAt > facts.syncedAt) return 'device-newer';
  if (facts.syncedAt === null && facts.inAccountList !== true) return 'device-only';
  return facts.shared ? 'shared' : 'account';
}

/** The designs whose latest changes are on this device alone, which Back up now sends. */
export function needsBackUp(where: WhereSaved): boolean {
  return where === 'device-only' || where === 'device-newer';
}
