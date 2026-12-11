import { DEFAULT_CATALOGUE, GB, teamBundle, type Catalogue, type PlanId } from './catalogue';

/**
 * What each plan may do (D-188), in one place for the studio and the server.
 *
 * Free keeps exactly today's limits (src/entitlements, D-155, D-183): the
 * watermark, 30-second videos (60 for an image), pictures to 1080 pixels on
 * the short side, no Pro designs and no video clips of your own. Pro and
 * every member of a Team have Pro's. `limits.test.ts` holds these equal to
 * `getLimits()` until entitlements reads them from here (server/plans/README.md).
 */

export type LimitsTier = 'free' | 'pro';
export type LimitsMode = 'showcase' | 'motionAd';

export type PlanLimits = {
  readonly maxDurationMs: number;
  readonly proTemplates: boolean;
  readonly customMedia: boolean;
  readonly maxImageShortEdge: number;
  readonly watermark: boolean;
  /** Brand kits kept (D-196): one on Free, enough on Pro for an agency's clients. */
  readonly maxBrandKits: number;
};

/** Brand kits on Pro (D-196): enough for an agency's clients, few enough to choose between at a glance. */
export const PRO_BRAND_KITS = 10;

export const PLAN_LIMITS: Readonly<Record<LimitsTier, Readonly<Record<LimitsMode, PlanLimits>>>> = {
  free: {
    showcase: { maxDurationMs: 60_000, proTemplates: false, customMedia: false, maxImageShortEdge: 1080, watermark: true, maxBrandKits: 1 },
    motionAd: { maxDurationMs: 30_000, proTemplates: false, customMedia: false, maxImageShortEdge: 1080, watermark: true, maxBrandKits: 1 },
  },
  pro: {
    showcase: { maxDurationMs: 60_000, proTemplates: true, customMedia: true, maxImageShortEdge: 2160, watermark: false, maxBrandKits: PRO_BRAND_KITS },
    motionAd: { maxDurationMs: 120_000, proTemplates: true, customMedia: true, maxImageShortEdge: 2160, watermark: false, maxBrandKits: PRO_BRAND_KITS },
  },
};

/** Team is Pro for every member. */
export function tierOfPlan(plan: PlanId): LimitsTier {
  return plan === 'free' ? 'free' : 'pro';
}

export function limitsFor(plan: PlanId, mode: LimitsMode): PlanLimits {
  return PLAN_LIMITS[tierOfPlan(plan)][mode];
}

/** Cloud storage during the 7-day Pro trial (D-188). */
export const TRIAL_STORAGE_GB = 5;

/**
 * The cloud storage a plan gives, in gigabytes. A team's is its bundle's,
 * shared; a team of a size with no bundle is Custom, at its per-person
 * allowance. A trial gives the trial's 5 GB, not Pro's 20.
 */
export function storageGbFor(
  plan: PlanId,
  options: { readonly seats?: number; readonly onTrial?: boolean; readonly extraGb?: number } = {},
  catalogue: Catalogue = DEFAULT_CATALOGUE,
): number {
  const extra = Math.max(0, options.extraGb ?? 0);
  if (options.onTrial === true) return TRIAL_STORAGE_GB + extra;
  if (plan === 'free') return catalogue.free.storageGb + extra;
  if (plan === 'pro') return catalogue.pro.storageGb + extra;
  const seats = options.seats ?? 0;
  const bundle = teamBundle(seats, catalogue);
  return (bundle ? bundle.storageGb : seats * catalogue.custom.storageGbPerPerson) + extra;
}

export function storageBytesFor(...args: Parameters<typeof storageGbFor>): number {
  return storageGbFor(...args) * GB;
}

/**
 * Cloud save (D-195): how many versions of each project the account keeps.
 * The newest are kept and the oldest trimmed after each save; the current
 * version is never trimmed. A team is Pro for every member.
 */
export const CLOUD_VERSIONS_KEPT: Readonly<Record<LimitsTier, number>> = { free: 5, pro: 30 };

export function cloudVersionsFor(plan: PlanId): number {
  return CLOUD_VERSIONS_KEPT[tierOfPlan(plan)];
}
