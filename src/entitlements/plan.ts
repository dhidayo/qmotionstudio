/**
 * A person's plan, and the tier of limits it gives (D-187).
 *
 * The plan is stored on the account (`user.plan`, `user.planEndsAt`, in D1)
 * and read from the signed-in session; signed out is Free. Pricing and orders
 * come later (D-188 onwards): this file only says what a stored plan means.
 *
 * Pure and free of `import.meta.env`, so the server (server/) and the app
 * read one rule and can never disagree.
 */

export const PLANS = ['free', 'pro', 'team'] as const;
export type Plan = (typeof PLANS)[number];

/** The two sets of limits §12 defines. Team has Pro's limits; bundles come later. */
export type Tier = 'free' | 'pro';

/** Anything stored that is not a known plan is Free: a typo never grants more. */
export function parsePlan(value: unknown): Plan {
  return typeof value === 'string' && (PLANS as readonly string[]).includes(value) ? (value as Plan) : 'free';
}

/**
 * The plan in force now. A paid plan with an end date that has passed is
 * Free; no end date means it runs until changed.
 */
export function effectivePlan(plan: unknown, planEndsAt: Date | string | number | null | undefined, now: number): Plan {
  const parsed = parsePlan(plan);
  if (parsed === 'free' || planEndsAt === null || planEndsAt === undefined) return parsed;
  const ends = planEndsAt instanceof Date ? planEndsAt.getTime() : new Date(planEndsAt).getTime();
  // An end date nobody can read is treated as passed: the safe answer.
  if (!Number.isFinite(ends) || ends <= now) return 'free';
  return parsed;
}

export function tierForPlan(plan: Plan): Tier {
  return plan === 'free' ? 'free' : 'pro';
}
