import type { PlanId } from './catalogue';

/**
 * AI credits (D-230): what each AI action costs and how many credits each
 * plan gives a month, in one place beside the plan limits, so the numbers
 * can be changed — and later overridden from the admin console — without
 * touching the routes. Read by the Worker, which counts, and by the studio,
 * which says what a press will use.
 *
 * Provisional numbers, to be confirmed by the owner before AI is switched on.
 */

export type AiAction = 'design' | 'caption' | 'change' | 'subtitles';

/**
 * Credits one use takes. "change" is for "Change it by asking", not built
 * yet. "subtitles" is per started minute of sound written out (D-239).
 */
export const AI_CREDIT_COSTS: Readonly<Record<AiAction, number>> = { design: 10, caption: 1, change: 3, subtitles: 1 };

/**
 * Credits a calendar month (UTC). Team's is a person's share: the team's
 * people use one pool of `team` × seats.
 */
export const AI_MONTHLY_CREDITS: Readonly<Record<PlanId, number>> = { free: 30, pro: 75, team: 75 };

/** What an admin may set instead of the defaults; anything left out keeps its default. */
export type AiAllowanceOverrides = {
  readonly costs?: Partial<Record<AiAction, number>>;
  readonly monthly?: Partial<Record<PlanId, number>>;
};

export function aiCost(action: AiAction, overrides: AiAllowanceOverrides = {}): number {
  return overrides.costs?.[action] ?? AI_CREDIT_COSTS[action];
}

/** A month's credits for an account on `plan`; for Team, the pool of its seats. */
export function aiMonthlyCredits(plan: PlanId, seats: number | null = null, overrides: AiAllowanceOverrides = {}): number {
  const each = overrides.monthly?.[plan] ?? AI_MONTHLY_CREDITS[plan];
  return plan === 'team' ? each * Math.max(1, seats ?? 1) : each;
}

/** The month credits are counted in, as "2026-12" (UTC). */
export function aiMonth(now: number): string {
  const date = new Date(now);
  return `${String(date.getUTCFullYear())}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** When the count starts again: midnight UTC on the first of next month, in ms. */
export function aiResetsAt(now: number): number {
  const date = new Date(now);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
}
