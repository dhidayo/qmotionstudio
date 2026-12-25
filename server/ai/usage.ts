import { aiMonth, aiMonthlyCredits, aiResetsAt, AI_CREDIT_COSTS, type AiAllowanceOverrides } from '../../src/plans/aiAllowance';
import type { PlanId } from '../../src/plans/catalogue';
import type { AiCredits } from '../../src/ai/api';
import type { D1Database } from '../env';
import { teamContextOf } from '../orders/team';

/**
 * AI credits counted per account per month (D-230), in D1, so every Worker
 * sees the same count. A Team's people share their owner's pool of the
 * plan's credits times its seats. Only numbers are kept: never a prompt or
 * an answer.
 *
 * Credits are taken before the model is asked, in one statement that cannot
 * pass the allowance however many requests arrive at once, and given back
 * when the model gave nothing usable.
 */

export type AiPool = { readonly pool: string; readonly allowance: number };

/** Whose credits a request uses, and how many that pool has this month. */
export async function poolOf(
  db: D1Database,
  account: { readonly id: string; readonly paidPlan: PlanId },
  now: number,
  overrides: AiAllowanceOverrides = {},
): Promise<AiPool> {
  if (account.paidPlan !== 'team') return { pool: account.id, allowance: aiMonthlyCredits(account.paidPlan, null, overrides) };
  const team = await teamContextOf(db, account.id, now);
  const owner = team?.ownerId ?? account.id;
  const row = await db.prepare('SELECT planSeats FROM "user" WHERE id = ?').bind(owner).first<{ planSeats: number | null }>();
  return { pool: owner, allowance: aiMonthlyCredits('team', row?.planSeats ?? 1, overrides) };
}

export async function creditsUsed(db: D1Database, pool: string, now: number): Promise<number> {
  const row = await db.prepare('SELECT credits FROM ai_usage WHERE pool = ? AND month = ?').bind(pool, aiMonth(now)).first<{ credits: number }>();
  return row?.credits ?? 0;
}

export function creditsReport(used: number, pool: AiPool, now: number, overrides: AiAllowanceOverrides = {}): AiCredits {
  return {
    used,
    allowance: pool.allowance,
    remaining: Math.max(0, pool.allowance - used),
    resetsAt: aiResetsAt(now),
    costs: {
      design: overrides.costs?.design ?? AI_CREDIT_COSTS.design,
      caption: overrides.costs?.caption ?? AI_CREDIT_COSTS.caption,
      change: overrides.costs?.change ?? AI_CREDIT_COSTS.change,
    },
  };
}

/** Takes `cost` credits if they fit in the allowance; the new total, or null when they do not. */
export async function takeCredits(db: D1Database, pool: AiPool, cost: number, now: number): Promise<number | null> {
  if (cost > pool.allowance) return null;
  const row = await db
    .prepare(
      `INSERT INTO ai_usage (pool, month, credits, updated_at) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT(pool, month) DO UPDATE SET credits = credits + ?3, updated_at = ?4
         WHERE ai_usage.credits + ?3 <= ?5
       RETURNING credits`,
    )
    .bind(pool.pool, aiMonth(now), cost, now, pool.allowance)
    .first<{ credits: number }>();
  return row === null ? null : row.credits;
}

/** Gives back credits taken for a request that produced nothing the person could use. */
export async function returnCredits(db: D1Database, pool: AiPool, cost: number, now: number): Promise<number> {
  const row = await db
    .prepare('UPDATE ai_usage SET credits = MAX(0, credits - ?3), updated_at = ?4 WHERE pool = ?1 AND month = ?2 RETURNING credits')
    .bind(pool.pool, aiMonth(now), cost, now)
    .first<{ credits: number }>();
  return row?.credits ?? 0;
}
