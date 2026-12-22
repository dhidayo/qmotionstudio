import { effectivePlan } from '../../src/entitlements/plan';
import { GB } from '../../src/plans/catalogue';
import { DAY_MS, lapsedSchedule, reminderDue } from '../../src/plans/trial';
import { LAPSE_NOTICE_DAYS, LARGEST_LIMIT, type StorageReport, type StorageRisk, type StoredDesign } from '../../src/cloud/storage';
import type { PlanId } from '../../src/plans/catalogue';
import { toMs } from '../adminData';
import type { D1Database } from '../env';
import { latestPaidOrder } from '../orders/db';
import { loadCatalogue } from '../plans/catalogue';
import { getTrial } from '../plans/trials';
import { cloudAccess } from './access';
import { listProjects, planTrim, usedBytes } from './store';

/**
 * The storage panel (D-223), `GET /api/cloud/storage`: read-only, and only
 * ever about the signed-in account. Every query is keyed by its id first.
 *
 * - Space used against the allowance (the same figures uploads are held to,
 *   `cloudAccess`).
 * - The largest designs: each design's versions plus the media only it uses
 *   (src/cloud/storage.ts says why), largest first.
 * - When a trial or paid plan is about to end, or has ended, with more than
 *   Free's allowance stored: which designs the daily job will remove, and
 *   when. The list comes from `planTrim`, the rule `deleteAbove` itself runs,
 *   and the date from `lapsedSchedule`, the rule the job's steps follow, so
 *   the panel and the job cannot disagree.
 */

type Owner = { readonly id: string; readonly paidPlan: PlanId };

/** Each design's size: its versions, plus media no other design of the account uses. */
export async function designSizes(db: D1Database, ownerId: string): Promise<Map<string, number>> {
  const sizes = new Map<string, number>();
  const { results: versions } = await db
    .prepare('SELECT project_id, COALESCE(SUM(size), 0) AS bytes FROM cloud_version WHERE owner_id = ? GROUP BY project_id')
    .bind(ownerId).all<{ project_id: string; bytes: number }>();
  for (const row of versions) sizes.set(row.project_id, row.bytes);
  const { results: media } = await db
    .prepare(`SELECT u.project_id, COALESCE(SUM(m.bytes), 0) AS bytes
                FROM (SELECT project_id, hash FROM cloud_version_media WHERE owner_id = ?1 GROUP BY project_id, hash) u
                JOIN cloud_media m ON m.owner_id = ?1 AND m.hash = u.hash
               WHERE u.hash IN (SELECT hash FROM cloud_version_media WHERE owner_id = ?1 GROUP BY hash HAVING COUNT(DISTINCT project_id) = 1)
               GROUP BY u.project_id`)
    .bind(ownerId).all<{ project_id: string; bytes: number }>();
  for (const row of media) sizes.set(row.project_id, (sizes.get(row.project_id) ?? 0) + row.bytes);
  return sizes;
}

type LapseWindow = { readonly kind: StorageRisk['kind']; readonly plan: StorageRisk['plan']; readonly ended: boolean; readonly endsAt: number; readonly trimAt: number };

/**
 * Whether the account's own files face the lapsed-plan trim, and when. The
 * daily jobs (server/orders/jobs.ts, server/plans/jobs.ts) trim the account
 * that bought the plan or had the trial, so a team member's files never do.
 *
 * - A paid plan: from `LAPSE_NOTICE_DAYS` before its end (unless renewed or
 *   changed), until its grace is closed.
 * - A trial: from its day-5 reminder, until its grace is closed.
 */
async function lapseWindow(db: D1Database, owner: Owner, now: number): Promise<LapseWindow | null> {
  const order = await latestPaidOrder(db, owner.id);
  if (order !== null && order.periodEndsAt !== null && order.lapseClosedAt === null) {
    const ends = order.periodEndsAt;
    const trimAt = lapsedSchedule(ends).deleteAt;
    if (now < ends) {
      const user = await db.prepare('SELECT plan, planEndsAt FROM "user" WHERE id = ?').bind(owner.id)
        .first<{ plan: string | null; planEndsAt: string | number | null }>();
      // The plan was changed since (an admin, or a renewal): this order no longer decides it.
      const stillThisPlan = user !== null && toMs(user.planEndsAt) === ends && effectivePlan(user.plan, user.planEndsAt, now) !== 'free';
      if (stillThisPlan && ends - now <= LAPSE_NOTICE_DAYS * DAY_MS) return { kind: 'plan', plan: order.plan, ended: false, endsAt: ends, trimAt };
      return null;
    }
    // Ended: the job has not dealt with it yet, or its files are in their 30 days.
    if (owner.paidPlan === 'free' && (order.lapseSettledAt === null || order.lapseReadOnlyUntil !== null)) {
      return { kind: 'plan', plan: order.plan, ended: true, endsAt: ends, trimAt };
    }
  }
  if (owner.paidPlan !== 'free') return null;
  const trial = await getTrial(db, owner.id);
  if (trial === null) return null;
  const grace = await db.prepare('SELECT ended_at, read_only_until, grace_closed_at FROM plan_trial WHERE user_id = ?').bind(owner.id)
    .first<{ ended_at: number | null; read_only_until: number | null; grace_closed_at: number | null }>();
  if (grace === null || grace.grace_closed_at !== null) return null;
  const trimAt = lapsedSchedule(trial.endsAt).deleteAt;
  if (now < trial.endsAt) return reminderDue(trial, now) ? { kind: 'trial', plan: 'pro', ended: false, endsAt: trial.endsAt, trimAt } : null;
  if (grace.ended_at === null || grace.read_only_until !== null) return { kind: 'trial', plan: 'pro', ended: true, endsAt: trial.endsAt, trimAt };
  return null;
}

export async function storageReport(db: D1Database, owner: Owner, now: number): Promise<StorageReport> {
  const access = await cloudAccess(db, owner, now);
  const [projects, sizes, ownBytes] = await Promise.all([listProjects(db, owner.id), designSizes(db, owner.id), usedBytes(db, [owner.id])]);
  const stored = (p: { id: string; name: string; updatedAt: number }): StoredDesign => ({ id: p.id, name: p.name, updatedAt: p.updatedAt, bytes: sizes.get(p.id) ?? 0 });
  const largest = projects.map(stored).sort((a, b) => b.bytes - a.bytes || b.updatedAt - a.updatedAt).slice(0, LARGEST_LIMIT);

  let risk: StorageRisk | null = null;
  const window = await lapseWindow(db, owner, now);
  if (window !== null) {
    // Free's allowance as the admin has set it, as the jobs read it.
    const keepBytes = (await loadCatalogue(db)).free.storageGb * GB;
    const { removed } = await planTrim(db, owner.id, keepBytes);
    if (removed.length > 0) {
      const designs = removed.map(stored);
      risk = { ...window, keepBytes, designs, bytes: designs.reduce((sum, d) => sum + d.bytes, 0) };
    }
  }
  return {
    usedBytes: access.usedBytes,
    limitBytes: access.limitBytes,
    ownBytes,
    sharedAllowance: access.poolIds.length > 1,
    designCount: projects.length,
    largest,
    risk,
  };
}
