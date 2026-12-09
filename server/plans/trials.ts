import { effectivePlan } from '../../src/entitlements/plan';
import { DEFAULT_CATALOGUE, GB, type PlanId } from '../../src/plans/catalogue';
import {
  DAY_MS, GRACE_WARNING_DAYS, TRIAL_GRACE_DAYS, TRIAL_REMINDER_AFTER_DAYS, canStartTrial, normaliseEmail, trialEndsAt, trialStatus,
  type LapsedState, type Trial, type TrialRefusal, type TrialStatus,
} from '../../src/plans/trial';
import type { PlansDb } from './db';

/**
 * The 7-day Pro trial, kept in D1 (D-188). The rules are src/plans/trial.ts;
 * this is where they meet the table `plan_trial`.
 *
 * One row an account, keyed on the user id, with a unique hash of the
 * normalised email beside it: a second account on the same address finds the
 * first one's row and is refused. Rows are never deleted, so "one per
 * account" holds after the trial ends.
 */

type Row = {
  user_id: string;
  started_at: number;
  ends_at: number;
  reminder_sent_at: number | null;
};

function toTrial(row: Row): Trial {
  return { userId: row.user_id, startedAt: row.started_at, endsAt: row.ends_at, reminderSentAt: row.reminder_sent_at };
}

/** A SHA-256 of the normalised address, in hex: enough to recognise it, without keeping it. */
export async function emailKey(email: string): Promise<string> {
  const bytes = new TextEncoder().encode(normaliseEmail(email));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const COLUMNS = '"user_id", "started_at", "ends_at", "reminder_sent_at"';

export async function getTrial(db: PlansDb, userId: string): Promise<Trial | null> {
  const row = await db.prepare(`select ${COLUMNS} from "plan_trial" where "user_id" = ?`).bind(userId).first<Row>();
  return row ? toTrial(row) : null;
}

/** The person starting a trial, as the accounts service knows them (D-187). */
export type Account = {
  readonly id: string;
  readonly email: string;
  /** Their paid plan now, after its end date: 'free' unless they have ordered one. */
  readonly paidPlan: PlanId;
};

export type StartResult =
  | { readonly ok: true; readonly trial: Trial }
  | { readonly ok: false; readonly reason: TrialRefusal };

export async function startTrial(db: PlansDb, account: Account | null, now: number): Promise<StartResult> {
  if (account === null) return { ok: false, reason: 'signed-out' };
  const key = await emailKey(account.email);
  const onAccount = await db.prepare('select 1 as "x" from "plan_trial" where "user_id" = ?').bind(account.id).first();
  const onEmail = await db.prepare('select 1 as "x" from "plan_trial" where "email_key" = ?').bind(key).first();
  const verdict = canStartTrial({ signedIn: true, paidPlan: account.paidPlan, hadTrialOnAccount: onAccount !== null, hadTrialOnEmail: onEmail !== null });
  if (!verdict.ok) return verdict;
  const trial: Trial = { userId: account.id, startedAt: now, endsAt: trialEndsAt(now), reminderSentAt: null };
  try {
    await db.prepare('insert into "plan_trial" ("user_id", "email_key", "plan", "started_at", "ends_at") values (?, ?, ?, ?, ?)')
      .bind(trial.userId, key, 'pro', trial.startedAt, trial.endsAt).run();
  } catch {
    // Two taps at once: the unique keys let only one in.
    return { ok: false, reason: 'trial-used' };
  }
  return { ok: true, trial };
}

/** What the studio is told (`GET /api/plans/trial`). */
export async function statusFor(db: PlansDb, account: Account, now: number): Promise<TrialStatus> {
  const trial = await getTrial(db, account.id);
  if (trial) return trialStatus(trial, false, now);
  const onEmail = await db.prepare('select 1 as "x" from "plan_trial" where "email_key" = ?').bind(await emailKey(account.email)).first();
  return trialStatus(null, account.paidPlan === 'free' && onEmail === null, now);
}

/** Trials whose day-5 email is due and has not gone. For the daily job. */
export async function dueReminders(db: PlansDb, now: number): Promise<Trial[]> {
  const { results } = await db.prepare(
    `select ${COLUMNS} from "plan_trial" where "reminder_sent_at" is null and "started_at" <= ? and "ends_at" > ? order by "started_at"`,
  ).bind(now - TRIAL_REMINDER_AFTER_DAYS * DAY_MS, now).all<Row>();
  return results.map(toTrial);
}

export async function markReminderSent(db: PlansDb, userId: string, now: number): Promise<void> {
  await db.prepare('update "plan_trial" set "reminder_sent_at" = ? where "user_id" = ? and "reminder_sent_at" is null').bind(now, userId).run();
}

/** Trials that have ended and not been settled. For the daily job. */
export async function endedUnsettled(db: PlansDb, now: number): Promise<Trial[]> {
  const { results } = await db.prepare(
    `select ${COLUMNS} from "plan_trial" where "ended_at" is null and "ends_at" <= ? order by "ends_at"`,
  ).bind(now).all<Row>();
  return results.map(toTrial);
}

/**
 * Records a trial's end: what was stored then, and, if that was more than
 * Free's allowance, until when it stays readable. The account is already
 * Free (the plan is worked out from `ends_at`); this is the record the
 * storage service and the admin read.
 */
export async function settleEndedTrial(db: PlansDb, trial: Trial, storedBytes: number, now: number): Promise<{ readonly readOnlyUntil: number | null }> {
  const over = storedBytes > DEFAULT_CATALOGUE.free.storageGb * GB;
  const readOnlyUntil = over ? trial.endsAt + TRIAL_GRACE_DAYS * DAY_MS : null;
  await db.prepare('update "plan_trial" set "ended_at" = ?, "stored_bytes_at_end" = ?, "read_only_until" = ? where "user_id" = ? and "ended_at" is null')
    .bind(now, storedBytes, readOnlyUntil, trial.userId).run();
  return { readOnlyUntil };
}

/* ── Lapsed trials (the owner, D-189) ────────────────────────────────────── */

export type LapsedTrial = LapsedState & {
  readonly userId: string;
  /** The account's own plan now, after its end date; null when the account has been deleted. */
  readonly paidPlan: PlanId | null;
};

type LapsedRow = {
  user_id: string;
  ends_at: number;
  read_only_until: number | null;
  grace_warned_7_at: number | null;
  grace_warned_1_at: number | null;
  grace_closed_at: number | null;
  user_exists: number | null;
  plan: string | null;
  plan_ends_at: string | number | null;
};

/**
 * Lapsed trials with files over Free's allowance whose first email is due or
 * past, and whose grace is still open. For the daily job.
 */
export async function lapsedTrials(db: PlansDb, now: number): Promise<LapsedTrial[]> {
  const { results } = await db.prepare(
    'select t."user_id", t."ends_at", t."read_only_until", t."grace_warned_7_at", t."grace_warned_1_at", t."grace_closed_at", '
    + 'u."id" is not null as "user_exists", u."plan", u."planEndsAt" as "plan_ends_at" '
    + 'from "plan_trial" t left join "user" u on u."id" = t."user_id" '
    + 'where t."read_only_until" is not null and t."grace_closed_at" is null and t."read_only_until" - ? <= ? '
    + 'order by t."read_only_until"',
  ).bind(GRACE_WARNING_DAYS[0] * DAY_MS, now).all<LapsedRow>();
  return results.map((r) => ({
    userId: r.user_id,
    endsAt: r.ends_at,
    readOnlyUntil: r.read_only_until,
    warned7At: r.grace_warned_7_at,
    warned1At: r.grace_warned_1_at,
    closedAt: r.grace_closed_at,
    paidPlan: r.user_exists === 1 ? effectivePlan(r.plan, r.plan_ends_at, now) : null,
  }));
}

export async function markGraceWarned(db: PlansDb, userId: string, days: 7 | 1, now: number): Promise<void> {
  const column = days === 7 ? 'grace_warned_7_at' : 'grace_warned_1_at';
  await db.prepare(`update "plan_trial" set "${column}" = ? where "user_id" = ? and "${column}" is null`).bind(now, userId).run();
}

export type GraceOutcome = 'deleted' | 'upgraded' | 'account-gone';

/** Ends a lapsed trial's grace: the copies over 1 GB were deleted, or there was no need. */
export async function closeGrace(db: PlansDb, userId: string, outcome: GraceOutcome, now: number): Promise<void> {
  await db.prepare('update "plan_trial" set "grace_closed_at" = ?, "grace_outcome" = ? where "user_id" = ? and "grace_closed_at" is null')
    .bind(now, outcome, userId).run();
}

export type TrialListing = {
  readonly userId: string;
  readonly email: string | null;
  readonly name: string | null;
  readonly state: 'active' | 'ended';
  readonly startedAt: number;
  readonly endsAt: number;
  readonly reminderSentAt: number | null;
  readonly readOnlyUntil: number | null;
  /** When the daily job recorded the end, and what was stored then. */
  readonly settledAt: number | null;
  readonly storedBytesAtEnd: number | null;
  /** The lapsed-files emails and the deletion (D-189). */
  readonly graceWarned7At: number | null;
  readonly graceWarned1At: number | null;
  readonly graceClosedAt: number | null;
  readonly graceOutcome: string | null;
};

/**
 * Who is on a trial, for the admin console (D-189): newest first, with each
 * account's email and name from the accounts service's `user` table (D-187).
 * The admin guard is the caller's.
 */
export async function listTrials(
  db: PlansDb,
  options: { readonly state?: 'active' | 'ended' | 'all'; readonly now: number; readonly limit?: number; readonly offset?: number },
): Promise<TrialListing[]> {
  const state = options.state ?? 'active';
  const where = state === 'active' ? 'where t."ends_at" > ?' : state === 'ended' ? 'where t."ends_at" <= ?' : 'where ? = ?';
  const binds: unknown[] = state === 'all' ? [0, 0] : [options.now];
  const limit = Math.min(Math.max(1, Math.floor(options.limit ?? 50)), 500);
  const offset = Math.max(0, Math.floor(options.offset ?? 0));
  const { results } = await db.prepare(
    'select t."user_id", u."email", u."name", t."started_at", t."ends_at", t."reminder_sent_at", t."read_only_until", '
    + 't."ended_at", t."stored_bytes_at_end", t."grace_warned_7_at", t."grace_warned_1_at", t."grace_closed_at", t."grace_outcome" '
    + `from "plan_trial" t left join "user" u on u."id" = t."user_id" ${where} order by t."started_at" desc limit ? offset ?`,
  ).bind(...binds, limit, offset).all<Row & ListingRow>();
  return results.map((r) => toListing(r, options.now));
}

type ListingRow = {
  email: string | null;
  name: string | null;
  read_only_until: number | null;
  ended_at: number | null;
  stored_bytes_at_end: number | null;
  grace_warned_7_at: number | null;
  grace_warned_1_at: number | null;
  grace_closed_at: number | null;
  grace_outcome: string | null;
};

function toListing(r: Row & ListingRow, now: number): TrialListing {
  return {
    userId: r.user_id,
    email: r.email,
    name: r.name,
    state: r.ends_at > now ? 'active' : 'ended',
    startedAt: r.started_at,
    endsAt: r.ends_at,
    reminderSentAt: r.reminder_sent_at,
    readOnlyUntil: r.read_only_until,
    settledAt: r.ended_at,
    storedBytesAtEnd: r.stored_bytes_at_end,
    graceWarned7At: r.grace_warned_7_at,
    graceWarned1At: r.grace_warned_1_at,
    graceClosedAt: r.grace_closed_at,
    graceOutcome: r.grace_outcome,
  };
}

/** One account's trial with its grace, for the admin's view of that account (D-189). */
export async function trialListingFor(db: PlansDb, userId: string, now: number): Promise<TrialListing | null> {
  const row = await db.prepare(
    'select t."user_id", u."email", u."name", t."started_at", t."ends_at", t."reminder_sent_at", t."read_only_until", '
    + 't."ended_at", t."stored_bytes_at_end", t."grace_warned_7_at", t."grace_warned_1_at", t."grace_closed_at", t."grace_outcome" '
    + 'from "plan_trial" t left join "user" u on u."id" = t."user_id" where t."user_id" = ?',
  ).bind(userId).first<Row & ListingRow>();
  return row ? toListing(row, now) : null;
}

/**
 * The admin moves a trial's end (D-189): later to extend it, or now to end it.
 * A trial given more time after it ended is open again, so its end is settled
 * afresh by the daily job and any grace it had is cleared.
 */
export async function setTrialEnd(db: PlansDb, userId: string, endsAt: number, now: number): Promise<void> {
  if (endsAt > now) {
    await db.prepare(
      'update "plan_trial" set "ends_at" = ?, "ended_at" = null, "stored_bytes_at_end" = null, "read_only_until" = null, '
      + '"grace_warned_7_at" = null, "grace_warned_1_at" = null, "grace_closed_at" = null, "grace_outcome" = null where "user_id" = ?',
    ).bind(endsAt, userId).run();
  } else {
    await db.prepare('update "plan_trial" set "ends_at" = ? where "user_id" = ?').bind(endsAt, userId).run();
  }
}
