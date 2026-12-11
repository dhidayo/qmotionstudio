/**
 * §12. Free/Pro gating is real in the UI and stubbed in the backend for v1.
 *
 * Swapping in a real API call later must touch this file and nothing else, so
 * both a plain function and a hook are exported: the renderer needs the limits
 * too (§6.4 draws the free-tier watermark) and it cannot call a React hook
 * without breaking D-001.
 */
import { useSyncExternalStore } from 'react';
import { OPEN_TEST_RELEASE } from './testRelease';

export type Tier = 'free' | 'pro';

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

/** Brand kits on Pro (D-196): enough for an agency's clients, few enough to choose between at a glance. */
export const PRO_BRAND_KITS = 10;

export function getLimits(tier: Tier, mode: Mode): Limits {
  if (tier === 'pro') {
    return {
      maxDurationMs: mode === 'motionAd' ? 120_000 : 60_000,
      proTemplates: true,
      customMedia: true,
      maxImageShortEdge: 2160,
      watermark: false,
      maxBrandKits: PRO_BRAND_KITS,
    };
  }
  return {
    maxDurationMs: mode === 'motionAd' ? 30_000 : 60_000,
    proTemplates: false,
    customMedia: false,
    maxImageShortEdge: 1080,
    watermark: true,
    maxBrandKits: 1,
  };
}

// ── v1 stub: tier lives in local state with a dev toggle ────────────────────

/**
 * Whether the tier can be switched from inside the app (D-093).
 *
 * v1 has no payments (§12), so the only road to Pro is a switch — a
 * developer's tool. Shipped, it handed Pro to anyone who clicked the badge in
 * the top bar or the "Go Pro" button, which made every Pro limit decoration.
 *
 * On in development. Off in a production build unless that build is made
 * with `VITE_TIER_TOGGLE=1`, which is for a private staging copy and for
 * `npm run e2e:prod` — and while the open test release lasts (D-122,
 * `testRelease.ts`), on the public site too. When real subscriptions arrive,
 * this and `setTier` are what they replace.
 */
export const TIER_SWITCHABLE: boolean =
  import.meta.env.DEV || import.meta.env.VITE_TIER_TOGGLE === '1' || OPEN_TEST_RELEASE;

const TIER_KEY = 'ms.tier';
let currentTier: Tier = readTier();
const listeners = new Set<() => void>();

function readTier(): Tier {
  // A tier left in storage by a development session, or typed in by hand,
  // must not survive into a build where nobody can choose it.
  if (!TIER_SWITCHABLE) return 'free';
  try {
    return localStorage.getItem(TIER_KEY) === 'pro' ? 'pro' : 'free';
  } catch {
    return 'free';
  }
}

export function getTier(): Tier {
  return currentTier;
}

export function setTier(tier: Tier): void {
  if (!TIER_SWITCHABLE) return;
  currentTier = tier;
  try {
    localStorage.setItem(TIER_KEY, tier);
  } catch {
    // Non-fatal: the toggle still works for this session.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useEntitlements(mode: Mode = 'showcase'): { tier: Tier; limits: Limits } {
  const tier = useSyncExternalStore(subscribe, getTier, getTier);
  return { tier, limits: getLimits(tier, mode) };
}
