/**
 * Cloud storage, as the plans' daily job sees it (D-189).
 *
 * Cloud storage does not exist yet: phase 2 keeps people's files in
 * Cloudflare R2. Until then nothing is stored online, so this interface has
 * one implementation, `NO_CLOUD_STORAGE`, which reports nothing stored and
 * deletes nothing. The daily job already calls it on the owner's schedule for
 * lapsed trials (src/plans/trial.ts `lapsedSchedule`), so phase 2 fills in
 * these two methods and nothing else changes.
 *
 * Projects kept on a device (IndexedDB, D-187) are never reached from here:
 * this is only about the online copies.
 */
export interface CloudStorage {
  /** Bytes the account has stored online. */
  usedBytes(userId: string): Promise<number>;
  /**
   * Deletes the account's online copies until at most `keepBytes` remain,
   * and says how much went. Phase 2 (R2): keep the most recently opened
   * projects that fit in `keepBytes`, delete the rest, oldest first.
   */
  deleteAbove(userId: string, keepBytes: number): Promise<{ readonly deletedBytes: number }>;
}

/** Today: nothing is stored online, so there is nothing to count or delete. A documented no-op. */
export const NO_CLOUD_STORAGE: CloudStorage = {
  usedBytes: () => Promise.resolve(0),
  deleteAbove: () => Promise.resolve({ deletedBytes: 0 }),
};
