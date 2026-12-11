/**
 * §12. Free/Pro gating, read from the signed-in account's plan (D-187).
 *
 * Both a plain function and a hook are exported: the renderer needs the limits
 * too (§6.4 draws the free-tier watermark) and it cannot call a React hook
 * without breaking D-001.
 */
import { useSyncExternalStore } from 'react';
import { accountPlan, subscribeAccount } from '@/account/account';
import { limitsFor, tierOfPlan } from '@/plans/limits';
import { subscribeTrialStatus } from '@/plans/trialNotice';
import type { Plan, Tier } from './plan';

export type { Tier } from './plan';

export type Limits = {
  readonly maxDurationMs: number;
  readonly proTemplates: boolean;
  readonly customMedia: boolean;
  /**
   * The largest short edge an exported image may have (D-155): 1080 free —
   * full HD, an Instagram post, a YouTube thumbnail — and 2160 on Pro, for 4K
   * and print. Videos stay at 720 or 1080 for everyone.
   */
  readonly maxImageShortEdge: number;
  readonly watermark: boolean;
  /**
   * How many brand kits can be kept (D-196): one on Free — the saved brand
   * D-134 gave everyone — and several on Pro, for agencies and people with
   * more than one business. Applying and editing a kit are never gated.
   */
  readonly maxBrandKits: number;
};

export type Mode = 'showcase' | 'motionAd';

/**
 * §12's watermark rule, on its own because the renderer needs it.
 *
 * It does not depend on the mode — only the tier — so exposing it separately
 * saves every caller inventing a mode to ask about, and keeps the rule in this
 * file where §12 requires it to be.
 */
export function watermarked(): boolean {
  return getTier() === 'free';
}

/** Brand kits on Pro (D-196), from the plans' table. */
export { PRO_BRAND_KITS } from '@/plans/limits';

/**
 * The limits a tier gives (§12). Read from the plans' one table since the
 * plans and the accounts were joined (D-188, D-189): `limitsFor` in
 * src/plans/limits.ts, which the server reads too. Team is Pro's.
 */
export function getLimits(tier: Tier, mode: Mode): Limits {
  return limitsFor(tier, mode);
}

// ── The tier: the signed-in plan, and a developer's switch ──────────────────

/**
 * Whether the tier can be switched from inside the app (D-093, D-187).
 *
 * The tier is the signed-in account's plan (D-187, `src/account/account.ts`):
 * Pro and Team give Pro's limits, signed out is Free. The switch is a
 * developer's tool to see either set of limits without changing a plan, so it
 * exists only in development, or in a build made with `VITE_TIER_TOGGLE=1` for
 * a private test copy. The owner: "keep any developer tier switch available
 * only in development builds". The open test release's public switch (D-122)
 * ended with real accounts.
 */
export const TIER_SWITCHABLE: boolean = import.meta.env.DEV || import.meta.env.VITE_TIER_TOGGLE === '1';

const TIER_KEY = 'ms.tier';
/** The switch's choice, over the plan; null when nobody has pressed it. */
let override: Tier | null = readOverride();
const listeners = new Set<() => void>();

function readOverride(): Tier | null {
  // A tier left in storage by a development session, or typed in by hand,
  // must not survive into a build where nobody can choose it.
  if (!TIER_SWITCHABLE) return null;
  try {
    const stored = localStorage.getItem(TIER_KEY);
    return stored === 'pro' || stored === 'free' ? stored : null;
  } catch {
    return null;
  }
}

/**
 * The plan in force (D-189): the account's plan with its 7-day trial
 * (`planWithTrial`), or in development the switch's choice over it.
 */
export function getPlan(): Plan {
  return override ?? accountPlan();
}

export function getTier(): Tier {
  return tierOfPlan(getPlan());
}

export function setTier(tier: Tier): void {
  if (!TIER_SWITCHABLE) return;
  override = tier;
  try {
    localStorage.setItem(TIER_KEY, tier);
  } catch {
    // Non-fatal: the toggle still works for this session.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // Signing in or out changes the plan, and with it the tier; so does a trial starting or ending (D-189).
  const stopAccount = subscribeAccount(listener);
  const stopTrial = subscribeTrialStatus(listener);
  return () => { listeners.delete(listener); stopAccount(); stopTrial(); };
}

export function useEntitlements(mode: Mode = 'showcase'): { tier: Tier; limits: Limits } {
  const plan = useSyncExternalStore(subscribe, getPlan, getPlan);
  return { tier: tierOfPlan(plan), limits: limitsFor(plan, mode) };
}
