import { GB } from '../../src/plans/catalogue';
import { lapsedSchedule, lapsedStep } from '../../src/plans/trial';
import { loadCatalogue } from './catalogue';
import type { PlansDb } from './db';
import { lapsedFilesEmail, trialReminderEmail, type Email } from './emails';
import { refreshRates } from './rates';
import { NO_CLOUD_STORAGE, type CloudStorage } from './storage';
import { closeGrace, dueReminders, endedUnsettled, lapsedTrials, markGraceWarned, markReminderSent, settleEndedTrial } from './trials';

/**
 * The plans' daily work (D-188, D-189), for the Worker's scheduled handler
 * (a cron trigger once a day, wrangler.jsonc):
 *
 * 1. Fetch today's exchange rates.
 * 2. Send each trial's day-5 reminder email, once.
 * 3. Record each trial that has ended, with what it had stored, so storage
 *    knows whose files are read-only for 30 days.
 * 4. Lapsed trials with more than Free's 1 GB online (the owner, D-189): an
 *    email 7 days and 1 day before the 30 days end, then the online copies
 *    above 1 GB are deleted through `CloudStorage`, which does nothing until
 *    cloud storage exists. An account that has upgraded meanwhile keeps
 *    everything. Projects on a device are never touched.
 *
 * The account is already Free when its trial ends without this running:
 * the plan is worked out from the end time (src/plans/trial.ts). A job that
 * fails part-way is safe to run again: each step skips what is done.
 */

export type JobDeps = {
  readonly fetch: typeof fetch;
  readonly now: number;
  /** The site's address, for the email's link. */
  readonly appUrl: string;
  /** Sends one email to an account, by its id; the accounts service knows the address (D-187). */
  readonly sendEmail: (userId: string, email: Email) => Promise<void>;
  /** Bytes the account has in cloud storage. Defaults to `storage.usedBytes`. */
  readonly storedBytes?: (userId: string) => Promise<number>;
  /** Cloud storage; until it exists, `NO_CLOUD_STORAGE`, which counts and deletes nothing. */
  readonly storage?: CloudStorage;
};

export type JobReport = {
  readonly ratesFetched: boolean;
  readonly remindersSent: number;
  readonly reminderFailures: number;
  readonly trialsSettled: number;
  readonly graceWarningsSent: number;
  readonly graceWarningFailures: number;
  /** Lapsed trials whose online copies above 1 GB were deleted. */
  readonly graceDeletions: number;
  /** Lapsed trials closed without deleting: upgraded, or the account was deleted. */
  readonly graceClosedWithoutDeleting: number;
};

export async function runDailyPlanJobs(db: PlansDb, deps: JobDeps): Promise<JobReport> {
  const storage = deps.storage ?? NO_CLOUD_STORAGE;
  const storedBytes = deps.storedBytes ?? ((userId: string) => storage.usedBytes(userId));
  const rates = await refreshRates(db, deps.fetch, deps.now);

  let remindersSent = 0;
  let reminderFailures = 0;
  for (const trial of await dueReminders(db, deps.now)) {
    try {
      await deps.sendEmail(trial.userId, trialReminderEmail({ endsAt: trial.endsAt, appUrl: deps.appUrl }));
      await markReminderSent(db, trial.userId, deps.now);
      remindersSent += 1;
    } catch {
      // Tried again tomorrow while the trial lasts; the studio's notice shows either way.
      reminderFailures += 1;
    }
  }

  let trialsSettled = 0;
  for (const trial of await endedUnsettled(db, deps.now)) {
    await settleEndedTrial(db, trial, await storedBytes(trial.userId), deps.now);
    trialsSettled += 1;
  }

  const lapsed = await settleLapsedTrials(db, deps, storage);
  return { ratesFetched: rates.rates !== null && !rates.stale, remindersSent, reminderFailures, trialsSettled, ...lapsed };
}

async function settleLapsedTrials(db: PlansDb, deps: JobDeps, storage: CloudStorage): Promise<Pick<JobReport,
  'graceWarningsSent' | 'graceWarningFailures' | 'graceDeletions' | 'graceClosedWithoutDeleting'>> {
  const out = { graceWarningsSent: 0, graceWarningFailures: 0, graceDeletions: 0, graceClosedWithoutDeleting: 0 };
  const catalogue = await loadCatalogue(db);
  // Free's allowance as the admin has set it (1 GB by default).
  const keepBytes = catalogue.free.storageGb * GB;
  for (const trial of await lapsedTrials(db, deps.now)) {
    // A paid plan now, or no account at all: nothing to warn about or delete here.
    if (trial.paidPlan === null || trial.paidPlan !== 'free') {
      await closeGrace(db, trial.userId, trial.paidPlan === null ? 'account-gone' : 'upgraded', deps.now);
      out.graceClosedWithoutDeleting += 1;
      continue;
    }
    const step = lapsedStep(trial, deps.now);
    if (step === 'delete') {
      await storage.deleteAbove(trial.userId, keepBytes);
      await closeGrace(db, trial.userId, 'deleted', deps.now);
      out.graceDeletions += 1;
    } else if (step === 'warn-7' || step === 'warn-1') {
      const days = step === 'warn-7' ? 7 : 1;
      try {
        await deps.sendEmail(trial.userId, lapsedFilesEmail({ deleteAt: lapsedSchedule(trial.endsAt).deleteAt, days, appUrl: deps.appUrl }));
        await markGraceWarned(db, trial.userId, days, deps.now);
        out.graceWarningsSent += 1;
      } catch {
        // Tried again tomorrow; the deletion waits for nobody, as the first email said.
        out.graceWarningFailures += 1;
      }
    }
  }
  return out;
}
