import { GB, type PlanId } from './catalogue';
import { storageGbFor } from './limits';

/**
 * The 7-day Pro trial (D-188), as rules with no storage behind them, so the
 * server (server/plans/trials.ts) and the studio decide the same way.
 *
 * - No card. It starts with one tap, once an account is signed in.
 * - One per account: keyed on the user id and on the normalised email, so a
 *   second account on the same address does not get a second trial.
 * - Pro only: there are no team trials.
 * - On day 5 a reminder (an email and a notice in the studio) says it ends in
 *   two days, with a link to order Pro.
 * - At the end the account is Free again by itself: nothing has to run for
 *   that, because the plan is worked out from the trial's end time.
 * - 5 GB of cloud storage. If it ends with more than Free's 1 GB stored, the
 *   files stay readable for 30 days, with no new uploads until an upgrade.
 */

export const DAY_MS = 24 * 60 * 60 * 1000;
export const TRIAL_DAYS = 7;
/** The reminder is due this many days after the start: two days before the end. */
export const TRIAL_REMINDER_AFTER_DAYS = 5;
/** How long files over Free's allowance stay readable after a trial ends. */
export const TRIAL_GRACE_DAYS = 30;

export type Trial = {
  readonly userId: string;
  readonly startedAt: number;
  readonly endsAt: number;
  /** When the day-5 email went, or null. */
  readonly reminderSentAt: number | null;
};

export function trialEndsAt(startedAt: number): number {
  return startedAt + TRIAL_DAYS * DAY_MS;
}

export function reminderAt(trial: Pick<Trial, 'startedAt'>): number {
  return trial.startedAt + TRIAL_REMINDER_AFTER_DAYS * DAY_MS;
}

export function trialActive(trial: Pick<Trial, 'startedAt' | 'endsAt'> | null, now: number): boolean {
  return trial !== null && now >= trial.startedAt && now < trial.endsAt;
}

/** The day-5 reminder is due from day 5 until the trial ends; the email goes once. */
export function reminderDue(trial: Trial | null, now: number): boolean {
  return trial !== null && trialActive(trial, now) && now >= reminderAt(trial);
}

export function reminderEmailDue(trial: Trial | null, now: number): boolean {
  return reminderDue(trial, now) && trial?.reminderSentAt === null;
}

/**
 * An email address as one person's: trimmed and in lower case, without a
 * "+tag", and for Gmail without the dots Gmail ignores. Used only to tell
 * whether this address has had a trial before.
 */
export function normaliseEmail(email: string): string {
  const trimmed = email.trim().toLowerCase();
  const at = trimmed.lastIndexOf('@');
  if (at <= 0) return trimmed;
  let local = trimmed.slice(0, at);
  let domain = trimmed.slice(at + 1);
  const plus = local.indexOf('+');
  if (plus > 0) local = local.slice(0, plus);
  if (domain === 'googlemail.com') domain = 'gmail.com';
  if (domain === 'gmail.com') local = local.replace(/\./g, '');
  return `${local}@${domain}`;
}

export type TrialRefusal = 'signed-out' | 'already-paid' | 'trial-used';

/**
 * Whether this account may start a trial now. Paid plans need none; an
 * account (or its address) that has had one, active or ended, gets no other.
 */
export function canStartTrial(input: {
  readonly signedIn: boolean;
  readonly paidPlan: PlanId;
  readonly hadTrialOnAccount: boolean;
  readonly hadTrialOnEmail: boolean;
}): { readonly ok: true } | { readonly ok: false; readonly reason: TrialRefusal } {
  if (!input.signedIn) return { ok: false, reason: 'signed-out' };
  if (input.paidPlan !== 'free') return { ok: false, reason: 'already-paid' };
  if (input.hadTrialOnAccount || input.hadTrialOnEmail) return { ok: false, reason: 'trial-used' };
  return { ok: true };
}

/**
 * The plan someone has now: a paid plan stands; otherwise Pro while a trial
 * runs, and Free once it has ended. `paidPlan` is the account's own plan
 * after its end date (D-187's `effectivePlan`).
 */
export function planWithTrial(paidPlan: PlanId, trial: Pick<Trial, 'startedAt' | 'endsAt'> | null, now: number): PlanId {
  if (paidPlan !== 'free') return paidPlan;
  return trialActive(trial, now) ? 'pro' : 'free';
}

/** Whole days left, counting a part day as one: "ends in 2 days". */
export function daysLeft(trial: Pick<Trial, 'endsAt'>, now: number): number {
  return Math.max(0, Math.ceil((trial.endsAt - now) / DAY_MS));
}

export type StorageAccess = {
  /** The allowance now, in bytes. */
  readonly limitBytes: number;
  readonly canRead: boolean;
  readonly canUpload: boolean;
  /** Files over the allowance after a trial are readable until then (ms), or null. */
  readonly readOnlyUntil: number | null;
};

/**
 * What someone may do with their cloud files (D-188). On a trial, 5 GB. After
 * a trial with more than Free's allowance stored, reading only, for 30 days
 * from the end; then the online copies above Free's allowance are deleted
 * (the owner, D-189: `lapsedSchedule` below), and until that has run, reading
 * stays stopped. Otherwise uploads go on while there is room.
 */
export function storageAccess(input: {
  readonly paidPlan: PlanId;
  readonly seats?: number;
  readonly extraGb?: number;
  readonly trial: Pick<Trial, 'startedAt' | 'endsAt'> | null;
  readonly usedBytes: number;
  readonly now: number;
}): StorageAccess {
  const { paidPlan, trial, usedBytes, now } = input;
  const onTrial = paidPlan === 'free' && trialActive(trial, now);
  const options = { onTrial, ...(input.seats !== undefined ? { seats: input.seats } : {}), ...(input.extraGb !== undefined ? { extraGb: input.extraGb } : {}) };
  const limitBytes = storageGbFor(paidPlan, options) * GB;
  const trialEnded = paidPlan === 'free' && trial !== null && now >= trial.endsAt;
  if (trialEnded && usedBytes > limitBytes) {
    const until = trial.endsAt + TRIAL_GRACE_DAYS * DAY_MS;
    return { limitBytes, canRead: now < until, canUpload: false, readOnlyUntil: until };
  }
  return { limitBytes, canRead: true, canUpload: usedBytes < limitBytes, readOnlyUntil: null };
}

/* ── A lapsed trial's files (the owner, D-189) ───────────────────────────── */

/** The emails before the 30 days end: a week before, and the day before. */
export const GRACE_WARNING_DAYS = [7, 1] as const;

export type LapsedSchedule = {
  /** Files over Free's allowance are readable until then (ms). */
  readonly readableUntil: number;
  /** The first email: 7 days before. */
  readonly firstWarningAt: number;
  /** The last email: 1 day before. */
  readonly lastWarningAt: number;
  /** When the online copies above Free's allowance are deleted: as the 30 days end. */
  readonly deleteAt: number;
};

/**
 * The owner's rule for a trial that ends with more than Free's 1 GB stored
 * online: the files stay readable for 30 days after the trial ends; emails go
 * 7 days and 1 day before those 30 days end; then the online copies above
 * 1 GB are deleted. Projects on a device are never touched.
 */
export function lapsedSchedule(endsAt: number): LapsedSchedule {
  const readableUntil = endsAt + TRIAL_GRACE_DAYS * DAY_MS;
  return {
    readableUntil,
    firstWarningAt: readableUntil - GRACE_WARNING_DAYS[0] * DAY_MS,
    lastWarningAt: readableUntil - GRACE_WARNING_DAYS[1] * DAY_MS,
    deleteAt: readableUntil,
  };
}

/** Where a lapsed trial's grace stands, as the daily job finds it. */
export type LapsedState = {
  readonly endsAt: number;
  /** Set when the trial ended with more than Free's allowance stored; null means nothing to do. */
  readonly readOnlyUntil: number | null;
  readonly warned7At: number | null;
  readonly warned1At: number | null;
  /** Set once the copies were deleted, or the grace was closed without it (an upgrade). */
  readonly closedAt: number | null;
};

export type LapsedStep = 'warn-7' | 'warn-1' | 'delete' | null;

/**
 * The one thing the daily job should do now for a lapsed trial, or null.
 * Deleting comes first once it is due; a job that missed the 7-day email and
 * runs inside the last day sends only the 1-day one, never two at once.
 */
export function lapsedStep(state: LapsedState, now: number): LapsedStep {
  if (state.readOnlyUntil === null || state.closedAt !== null) return null;
  const schedule = lapsedSchedule(state.endsAt);
  if (now >= schedule.deleteAt) return 'delete';
  if (now >= schedule.lastWarningAt) return state.warned1At === null ? 'warn-1' : null;
  if (now >= schedule.firstWarningAt) return state.warned7At === null ? 'warn-7' : null;
  return null;
}

/** What the studio is told about the signed-in person's trial (`GET /api/plans/trial`). */
export type TrialStatus =
  | { readonly state: 'none'; readonly canStart: boolean }
  | {
      readonly state: 'active' | 'ended';
      readonly canStart: false;
      readonly startedAt: number;
      readonly endsAt: number;
      readonly daysLeft: number;
      /** The day-5 notice is due in the studio. */
      readonly reminderDue: boolean;
    };

export function trialStatus(trial: Trial | null, canStart: boolean, now: number): TrialStatus {
  if (trial === null) return { state: 'none', canStart };
  const active = trialActive(trial, now);
  return {
    state: active ? 'active' : 'ended',
    canStart: false,
    startedAt: trial.startedAt,
    endsAt: trial.endsAt,
    daysLeft: active ? daysLeft(trial, now) : 0,
    reminderDue: reminderDue(trial, now),
  };
}

export function parseTrialStatus(value: unknown): TrialStatus | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  if (v['state'] === 'none') return { state: 'none', canStart: v['canStart'] === true };
  if ((v['state'] === 'active' || v['state'] === 'ended')
    && typeof v['startedAt'] === 'number' && typeof v['endsAt'] === 'number' && typeof v['daysLeft'] === 'number') {
    return {
      state: v['state'],
      canStart: false,
      startedAt: v['startedAt'],
      endsAt: v['endsAt'],
      daysLeft: v['daysLeft'],
      reminderDue: v['reminderDue'] === true,
    };
  }
  return null;
}
