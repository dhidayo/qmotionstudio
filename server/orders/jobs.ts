import { effectivePlan } from '../../src/entitlements/plan';
import { orderPayableUntil, renewalStep, unpaidStep } from '../../src/orders/order';
import { GB } from '../../src/plans/catalogue';
import { DAY_MS, TRIAL_GRACE_DAYS, lapsedSchedule, lapsedStep } from '../../src/plans/trial';
import { toMs } from '../adminData';
import type { D1Database } from '../env';
import { loadCatalogue, NO_CLOUD_STORAGE, type CloudStorage, type Email } from '../plans';
import { currentPaidOrders, markOnce, moveOrder, unpaidOrders, type OrderRecord } from './db';
import { orderExpiredEmail, orderReminderEmail, paidLapseFilesEmail, planEndedEmail, renewalReminderEmail } from './emails';
import { instructionsFor, type PaymentDetails } from './payment';
import { marks, slices } from '../sqlIn';

/**
 * The orders' part of the daily job (D-190), run by the Worker's existing
 * Cron Trigger after the plans' (server/app.ts `runScheduled`):
 *
 * 1. Unpaid orders: a reminder on day 5, and "expired" on day 8.
 * 2. Paid plans: a renewal reminder 7 days and 1 day before the end.
 * 3. Paid plans that ended unpaid: the account is already Free (the plan is
 *    worked out from its end date); this sends the email and follows the
 *    trial's rules for files over Free's allowance (D-189): readable for 30
 *    days, emails 7 days and 1 day before, then the copies above it go.
 *
 * Each step happens once (a column set "where still empty"), so a run that
 * fails part-way, or runs twice, sends nothing twice.
 */

export type OrderJobDeps = {
  readonly now: number;
  readonly appUrl: string;
  readonly paymentDetails: PaymentDetails;
  /** Sends one email to an address. */
  readonly send: (to: string, email: Email) => Promise<void>;
  readonly storage?: CloudStorage;
};

export type OrderJobReport = {
  readonly orderReminders: number;
  readonly ordersExpired: number;
  readonly renewalReminders: number;
  readonly plansEnded: number;
  readonly lapseWarnings: number;
  readonly lapseDeletions: number;
  readonly failures: number;
};

type UserRow = { plan: string | null; planEndsAt: string | number | null };

export async function runDailyOrderJobs(db: D1Database, deps: OrderJobDeps): Promise<OrderJobReport> {
  const { now } = deps;
  const storage = deps.storage ?? NO_CLOUD_STORAGE;
  const report = { orderReminders: 0, ordersExpired: 0, renewalReminders: 0, plansEnded: 0, lapseWarnings: 0, lapseDeletions: 0, failures: 0 };
  const attempt = async (work: () => Promise<boolean>, count: keyof typeof report): Promise<void> => {
    try {
      if (await work()) report[count] += 1;
    } catch {
      // Tried again tomorrow: each step is marked only once it has gone.
      report.failures += 1;
    }
  };

  // 1. Unpaid orders placed at least 4 days ago.
  for (const order of await unpaidOrders(db, now - 3 * DAY_MS)) {
    const step = unpaidStep(order, now);
    if (step === 'remind') {
      await attempt(async () => {
        await deps.send(order.buyerEmail, orderReminderEmail(order, instructionsFor(order.currency, deps.paymentDetails), deps.appUrl, orderPayableUntil(order.createdAt)));
        return markOnce(db, order.id, 'reminder_sent_at', now);
      }, 'orderReminders');
    } else if (step === 'expire') {
      await attempt(async () => {
        if (!await moveOrder(db, order.id, ['awaiting-payment'], 'expired', { expired_at: now }, now)) return false;
        await deps.send(order.buyerEmail, orderExpiredEmail(order, deps.appUrl));
        return true;
      }, 'ordersExpired');
    }
  }

  // 2 and 3. Each account's current paid plan.
  const catalogue = await loadCatalogue(db);
  const keepBytes = catalogue.free.storageGb * GB;
  const paid = await currentPaidOrders(db);
  // Every buyer's account in a few queries, not one an order.
  const users = new Map<string, UserRow>();
  for (const ids of slices([...new Set(paid.map((order) => order.userId))])) {
    const { results } = await db.prepare(`SELECT id, plan, planEndsAt FROM "user" WHERE id IN (${marks(ids.length)})`).bind(...ids).all<UserRow & { id: string }>();
    for (const row of results) users.set(row.id, row);
  }
  for (const order of paid) {
    const ends = order.periodEndsAt;
    if (ends === null) continue;
    const user = users.get(order.userId) ?? null;
    if (user === null) {
      await markOnce(db, order.id, 'lapse_closed_at', now, { lapse_outcome: 'account-gone' });
      continue;
    }
    // The plan was changed since (by an admin, or a renewal): this order no longer decides it.
    const stillThisPlan = toMs(user.planEndsAt) === ends;
    if (now < ends) {
      if (!stillThisPlan) continue;
      const days = renewalStep({ endsAt: ends, sent7At: order.renewal7SentAt, sent1At: order.renewal1SentAt }, now);
      if (days !== null) {
        await attempt(async () => {
          await deps.send(order.buyerEmail, renewalReminderEmail(order, days, deps.appUrl));
          return markOnce(db, order.id, days === 7 ? 'renewal_7_sent_at' : 'renewal_1_sent_at', now);
        }, 'renewalReminders');
      }
      continue;
    }
    await settleEnded(db, order, user, { ...deps, storage, keepBytes }, attempt);
  }
  return report;
}

async function settleEnded(
  db: D1Database,
  order: OrderRecord,
  user: UserRow,
  deps: OrderJobDeps & { readonly storage: CloudStorage; readonly keepBytes: number },
  attempt: (work: () => Promise<boolean>, count: 'plansEnded' | 'lapseWarnings' | 'lapseDeletions') => Promise<void>,
): Promise<void> {
  const { now } = deps;
  const ends = order.periodEndsAt ?? now;
  // On a paid plan again (renewed or changed by an admin): nothing to warn about or delete.
  if (effectivePlan(user.plan, user.planEndsAt, now) !== 'free') {
    await markOnce(db, order.id, 'lapse_closed_at', now, { lapse_outcome: 'renewed' });
    return;
  }
  if (order.lapseSettledAt === null) {
    await attempt(async () => {
      const stored = await deps.storage.usedBytes(order.userId);
      const readOnlyUntil = stored > deps.keepBytes ? ends + TRIAL_GRACE_DAYS * DAY_MS : null;
      await deps.send(order.buyerEmail, planEndedEmail(order, readOnlyUntil, deps.appUrl));
      const settled = await markOnce(db, order.id, 'lapse_settled_at', now, { lapse_read_only_until: readOnlyUntil });
      // Nothing over Free's allowance: nothing more to do for this order.
      if (settled && readOnlyUntil === null) await markOnce(db, order.id, 'lapse_closed_at', now, { lapse_outcome: 'nothing-over' });
      return settled;
    }, 'plansEnded');
    return;
  }
  const state = {
    endsAt: ends,
    readOnlyUntil: order.lapseReadOnlyUntil,
    warned7At: order.lapseWarned7At,
    warned1At: order.lapseWarned1At,
    closedAt: order.lapseClosedAt,
  };
  const step = lapsedStep(state, now);
  if (step === 'delete') {
    await attempt(async () => {
      await deps.storage.deleteAbove(order.userId, deps.keepBytes);
      return markOnce(db, order.id, 'lapse_closed_at', now, { lapse_outcome: 'deleted' });
    }, 'lapseDeletions');
  } else if (step === 'warn-7' || step === 'warn-1') {
    const days = step === 'warn-7' ? 7 : 1;
    await attempt(async () => {
      await deps.send(order.buyerEmail, paidLapseFilesEmail({ deleteAt: lapsedSchedule(ends).deleteAt, days, appUrl: deps.appUrl }));
      return markOnce(db, order.id, days === 7 ? 'lapse_warned_7_at' : 'lapse_warned_1_at', now);
    }, 'lapseWarnings');
  }
}
