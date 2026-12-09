import type { PlansDb } from './db';
import { trialReminderEmail, type Email } from './emails';
import { refreshRates } from './rates';
import { dueReminders, endedUnsettled, markReminderSent, settleEndedTrial } from './trials';

/**
 * The plans' daily work (D-188), for the Worker's scheduled handler (a cron
 * trigger once a day; server/plans/README.md):
 *
 * 1. Fetch today's exchange rates.
 * 2. Send each trial's day-5 reminder email, once.
 * 3. Record each trial that has ended, with what it had stored, so storage
 *    knows whose files are read-only for 30 days.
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
  /** Bytes the account has in cloud storage. Until cloud storage exists (it is coming), 0. */
  readonly storedBytes?: (userId: string) => Promise<number>;
};

export type JobReport = {
  readonly ratesFetched: boolean;
  readonly remindersSent: number;
  readonly reminderFailures: number;
  readonly trialsSettled: number;
};

export async function runDailyPlanJobs(db: PlansDb, deps: JobDeps): Promise<JobReport> {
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
    const stored = deps.storedBytes ? await deps.storedBytes(trial.userId) : 0;
    await settleEndedTrial(db, trial, stored, deps.now);
    trialsSettled += 1;
  }

  return { ratesFetched: rates.rates !== null && !rates.stale, remindersSent, reminderFailures, trialsSettled };
}
