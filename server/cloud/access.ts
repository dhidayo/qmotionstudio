import { GB, type PlanId } from '../../src/plans/catalogue';
import { cloudVersionsFor } from '../../src/plans/limits';
import { planWithTrial, storageAccess } from '../../src/plans/trial';
import type { CloudUsage } from '../../src/cloud/rules';
import type { D1Database } from '../env';
import { getTrial } from '../plans/trials';
import { usedBytes } from './store';

/**
 * What an account may store online now (D-195), from the plan rules that
 * already exist (src/plans: D-188's allowances, the trial's 5 GB and its
 * read-only month, D-189's rule for a paid plan that lapsed):
 *
 * - Free 1 GB, Pro 20 GB, a trial 5 GB, a team its bundle's, shared by the
 *   owner and every member; an order's extra storage on top (its `storage_gb`).
 * - Uploads stop at the allowance; reading goes on, except after a lapsed
 *   trial or plan's 30 days, until the daily job has trimmed it.
 * - Versions kept: Free 5, Pro and Team 30 (`CLOUD_VERSIONS_KEPT`).
 */

export type CloudAccess = CloudUsage & { readonly plan: PlanId; readonly poolIds: readonly string[] };

export async function cloudAccess(db: D1Database, account: { readonly id: string; readonly paidPlan: PlanId }, now: number): Promise<CloudAccess> {
  const user = await db.prepare('SELECT planSeats FROM "user" WHERE id = ?').bind(account.id).first<{ planSeats: number | null }>();
  // A team's allowance is shared: the owner's and every member's files count against it.
  let poolOwner = account.id;
  let poolIds: string[] = [account.id];
  if (account.paidPlan === 'team') {
    const membership = await db.prepare('SELECT owner_id FROM team_member WHERE user_id = ?').bind(account.id).first<{ owner_id: string }>();
    poolOwner = membership?.owner_id ?? account.id;
    const { results } = await db.prepare('SELECT user_id FROM team_member WHERE owner_id = ?').bind(poolOwner).all<{ user_id: string }>();
    poolIds = [...new Set([poolOwner, ...results.map((r) => r.user_id)])];
  }
  const used = await usedBytes(db, poolIds);
  const trial = await getTrial(db, account.id);
  const base = storageAccess({
    paidPlan: account.paidPlan,
    ...(user?.planSeats !== null && user?.planSeats !== undefined ? { seats: user.planSeats } : {}),
    trial,
    usedBytes: used,
    now,
  });
  let limitBytes = base.limitBytes;
  let canUpload = base.canUpload;
  let canRead = base.canRead;
  if (account.paidPlan !== 'free') {
    // An order's storage, extra blocks included, when it is more than the plan's own.
    const order = await db
      .prepare("SELECT storage_gb FROM plan_order WHERE user_id = ? AND status = 'paid' AND period_ends_at > ? ORDER BY period_ends_at DESC LIMIT 1")
      .bind(poolOwner, now).first<{ storage_gb: number }>();
    if (order !== null && order.storage_gb * GB > limitBytes) {
      limitBytes = order.storage_gb * GB;
      canUpload = used < limitBytes;
    }
  } else {
    // A paid plan that ended with more than Free's allowance stored (D-189): reading only, for 30 days.
    const lapse = await db
      .prepare('SELECT lapse_read_only_until FROM plan_order WHERE user_id = ? AND lapse_read_only_until IS NOT NULL AND lapse_closed_at IS NULL ORDER BY lapse_read_only_until DESC LIMIT 1')
      .bind(account.id).first<{ lapse_read_only_until: number }>();
    if (lapse !== null && used > limitBytes) {
      canUpload = false;
      canRead = canRead && now < lapse.lapse_read_only_until;
    }
  }
  const plan = planWithTrial(account.paidPlan, trial, now);
  return { usedBytes: used, limitBytes, canUpload, canRead, versionsKept: cloudVersionsFor(plan), plan, poolIds };
}

/** Whether `incoming` more bytes fit. */
export function fits(access: CloudAccess, incoming: number): boolean {
  return access.canUpload && access.usedBytes + incoming <= access.limitBytes;
}
