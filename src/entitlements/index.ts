/**
 * §12. Free/Pro gating, read from the signed-in account's plan (D-187).
 *
 * Both a plain function and a hook are exported: the renderer needs the limits
 * too (§6.4 draws the free-tier watermark) and it cannot call a React hook
 * without breaking D-001.
 */
import { useSyncExternalStore } from 'react';
import { accountTier, subscribeAccount } from '@/account/account';
import type { Tier } from './plan';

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

export function getLimits(tier: Tier, mode: Mode): Limits {
  if (tier === 'pro') {
    return {
      maxDurationMs: mode === 'motionAd' ? 120_000 : 60_000,
      proTemplates: true,
      customMedia: true,
      maxImageShortEdge: 2160,
      watermark: false,
    };
  }
  return {
    maxDurationMs: mode === 'motionAd' ? 30_000 : 60_000,
    proTemplates: false,
    customMedia: false,
    maxImageShortEdge: 1080,
    watermark: true,
  };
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

export function getTier(): Tier {
  return override ?? accountTier();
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
  // Signing in or out changes the plan, and with it the tier.
  const stop = subscribeAccount(listener);
  return () => { listeners.delete(listener); stop(); };
}

export function useEntitlements(mode: Mode = 'showcase'): { tier: Tier; limits: Limits } {
  const tier = useSyncExternalStore(subscribe, getTier, getTier);
  return { tier, limits: getLimits(tier, mode) };
}
