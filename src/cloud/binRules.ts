/**
 * The Bin's rules (D-220), shared by the studio, the library and the Worker:
 * how long a binned design is kept, and how the time left is said.
 *
 * Imports nothing, so the server and any page can use it.
 */

/** A design in the Bin is deleted for good this many days after it was binned. */
export const BIN_KEEP_DAYS = 30;

export const DAY_MS = 24 * 60 * 60_000;

export const BIN_KEEP_MS = BIN_KEEP_DAYS * DAY_MS;

/** A design in the account's Bin, as `GET /api/cloud/bin` lists it. */
export type CloudBinnedDesign = {
  readonly id: string;
  readonly name: string;
  readonly binnedAt: number;
  /** When the daily job deletes it for good. */
  readonly purgeAt: number;
  readonly updatedAt: number;
  /** Bytes of its document's versions and of media only it uses: what deleting it frees, roughly. */
  readonly size: number;
  /** It was shared with the owner's team when it was binned; binning stopped that. */
  readonly wasShared: boolean;
};

/** When a design binned at `binnedAt` is deleted for good. */
export const purgeAt = (binnedAt: number): number => binnedAt + BIN_KEEP_MS;

/** Whole days left before a design binned at `binnedAt` is deleted, never below 0; part of a day counts as one. */
export function daysLeft(binnedAt: number, now: number): number {
  return Math.max(0, Math.ceil((purgeAt(binnedAt) - now) / DAY_MS));
}

/** "Deleted in 12 days" or "Deleted within a day", in plain words. */
export function daysLeftWords(binnedAt: number, now: number): string {
  const days = daysLeft(binnedAt, now);
  if (days <= 1) return 'Deleted within a day';
  return `Deleted in ${String(days)} days`;
}
