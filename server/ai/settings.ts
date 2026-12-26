import { AI_CREDIT_COSTS, AI_MONTHLY_CREDITS, type AiAction, type AiAllowanceOverrides } from '../../src/plans/aiAllowance';
import { PLANS, effectivePlan, type Plan } from '../../src/entitlements/plan';
import { forget, remembered } from '../memo';
import type { D1Database } from '../env';

/**
 * The admin's AI settings (D-242): which AI features are switched on, what
 * each use costs and how many credits each plan gives a month. Kept as one
 * JSON row in `admin_setting`, beside the custom plan calculator's rates, so
 * no new table is needed.
 *
 * The Worker's variables stay the master switch: a feature runs only when
 * its variable is "1" (AI_DESIGN_ENABLED for the three design features,
 * CAPTIONS_ENABLED for subtitles) AND the admin has it on here. The admin can
 * switch a feature off, never on past the variable.
 *
 * Remembered for a minute in each Worker instance, like the price list
 * (server/memo.ts), and forgotten at once when the admin changes it.
 */

export const AI_SETTINGS_KEY = 'ai.settings';
const MEMO_KEY = 'ai.settings';

/** The features an admin can switch: the three AI design features and subtitles. */
export const AI_FEATURES = ['design', 'change', 'caption', 'subtitles'] as const satisfies readonly AiAction[];
export type AiFeature = (typeof AI_FEATURES)[number];

export type AiSettings = {
  /** On unless the admin switched it off. */
  readonly features: Readonly<Record<AiFeature, boolean>>;
  /** Only the numbers the admin set; the rest keep their defaults. */
  readonly overrides: AiAllowanceOverrides;
};

export type StoredAiSettings = AiSettings & { readonly updatedAt: number | null; readonly updatedBy: string | null };

export const DEFAULT_AI_SETTINGS: AiSettings = {
  features: { design: true, change: true, caption: true, subtitles: true },
  overrides: {},
};

/**
 * The bounds an admin may set. A use costs at least one credit, so nothing is
 * free by mistake; a month's credits may be 0, to give a plan none.
 */
export const COST_BOUNDS: Readonly<Record<AiAction, { readonly min: number; readonly max: number }>> = {
  design: { min: 1, max: 100 },
  change: { min: 1, max: 100 },
  caption: { min: 1, max: 100 },
  subtitles: { min: 1, max: 100 },
};
export const MONTHLY_BOUNDS = { min: 0, max: 100_000 } as const;

const ACTIONS = Object.keys(AI_CREDIT_COSTS) as AiAction[];

export function costProblem(action: string, value: unknown): string | null {
  if (!(ACTIONS as string[]).includes(action)) return 'That is not an AI action.';
  const bounds = COST_BOUNDS[action as AiAction];
  if (typeof value !== 'number' || !Number.isInteger(value)) return 'Use a whole number of credits.';
  if (value < bounds.min || value > bounds.max) return `Use ${String(bounds.min)} to ${String(bounds.max)} credits.`;
  return null;
}

export function monthlyProblem(plan: string, value: unknown): string | null {
  if (!(PLANS as readonly string[]).includes(plan)) return 'That is not a plan.';
  if (typeof value !== 'number' || !Number.isInteger(value)) return 'Use a whole number of credits.';
  if (value < MONTHLY_BOUNDS.min || value > MONTHLY_BOUNDS.max) return `Use ${String(MONTHLY_BOUNDS.min)} to ${MONTHLY_BOUNDS.max.toLocaleString('en-GB')} credits.`;
  return null;
}

/**
 * Reads a stored value, keeping only what is valid: a row written by an older
 * version, or edited by hand, can never switch a feature on that the admin
 * did not, nor set a number outside the bounds.
 */
export function parseAiSettings(value: unknown): AiSettings {
  const v = value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  const f = v['features'] !== null && typeof v['features'] === 'object' ? (v['features'] as Record<string, unknown>) : {};
  const features = Object.fromEntries(AI_FEATURES.map((k) => [k, f[k] !== false])) as Record<AiFeature, boolean>;
  const o = v['overrides'] !== null && typeof v['overrides'] === 'object' ? (v['overrides'] as Record<string, unknown>) : {};
  const c = o['costs'] !== null && typeof o['costs'] === 'object' ? (o['costs'] as Record<string, unknown>) : {};
  const m = o['monthly'] !== null && typeof o['monthly'] === 'object' ? (o['monthly'] as Record<string, unknown>) : {};
  const costs: Partial<Record<AiAction, number>> = {};
  for (const action of ACTIONS) if (c[action] !== undefined && costProblem(action, c[action]) === null) costs[action] = c[action] as number;
  const monthly: Partial<Record<Plan, number>> = {};
  for (const plan of PLANS) if (m[plan] !== undefined && monthlyProblem(plan, m[plan]) === null) monthly[plan] = m[plan] as number;
  return {
    features,
    overrides: {
      ...(Object.keys(costs).length > 0 ? { costs } : {}),
      ...(Object.keys(monthly).length > 0 ? { monthly } : {}),
    },
  };
}

async function readAiSettings(db: D1Database): Promise<StoredAiSettings> {
  try {
    const row = await db.prepare('SELECT value, updated_at, updated_by FROM admin_setting WHERE key = ?').bind(AI_SETTINGS_KEY)
      .first<{ value: string; updated_at: number; updated_by: string | null }>();
    if (row === null) return { ...DEFAULT_AI_SETTINGS, updatedAt: null, updatedBy: null };
    return { ...parseAiSettings(JSON.parse(row.value)), updatedAt: row.updated_at, updatedBy: row.updated_by };
  } catch {
    // A row nobody can read: the defaults, which the variables still guard.
    return { ...DEFAULT_AI_SETTINGS, updatedAt: null, updatedBy: null };
  }
}

/** The admin's settings, remembered for a minute (server/memo.ts). */
export function loadAiSettings(db: D1Database, now: number): Promise<StoredAiSettings> {
  return remembered(db, MEMO_KEY, now, () => readAiSettings(db));
}

export async function saveAiSettings(db: D1Database, settings: AiSettings, by: string, now: number): Promise<void> {
  await db.prepare('INSERT INTO admin_setting (key, value, updated_at, updated_by) VALUES (?1, ?2, ?3, ?4) '
    + 'ON CONFLICT(key) DO UPDATE SET value = ?2, updated_at = ?3, updated_by = ?4')
    .bind(AI_SETTINGS_KEY, JSON.stringify(settings), now, by).run();
  forget(db, MEMO_KEY);
}

export async function clearAiSettings(db: D1Database): Promise<void> {
  await db.prepare('DELETE FROM admin_setting WHERE key = ?').bind(AI_SETTINGS_KEY).run();
  forget(db, MEMO_KEY);
}

/** What the Worker's variables allow. */
export type AiServerSwitches = {
  /** AI_DESIGN_ENABLED is "1" and the key is set. */
  readonly design: boolean;
  /** CAPTIONS_ENABLED is "1" and the speech binding is there. */
  readonly subtitles: boolean;
};

/** What runs: a feature is on only when its variable allows it AND the admin has it on. */
export function effectiveFeatures(server: AiServerSwitches, settings: AiSettings): Readonly<Record<AiFeature, boolean>> {
  return {
    design: server.design && settings.features.design,
    change: server.design && settings.features.change,
    caption: server.design && settings.features.caption,
    subtitles: server.subtitles && settings.features.subtitles,
  };
}

/** The numbers in force: the admin's where set, the defaults otherwise. */
export function effectiveNumbers(overrides: AiAllowanceOverrides): { readonly costs: Record<AiAction, number>; readonly monthly: Record<Plan, number> } {
  return {
    costs: Object.fromEntries(ACTIONS.map((a) => [a, overrides.costs?.[a] ?? AI_CREDIT_COSTS[a]])) as Record<AiAction, number>,
    monthly: Object.fromEntries(PLANS.map((p) => [p, overrides.monthly?.[p] ?? AI_MONTHLY_CREDITS[p]])) as Record<Plan, number>,
  };
}

/** One plan's line in this month's use: how many pools used AI and how many credits in all. */
export type PlanUse = { readonly pools: number; readonly credits: number };

/**
 * This month's credits used, by plan: counts only, from the usage table, never
 * a prompt or a person. A pool is an account, or for a Team its owner, so the
 * plan is the pool's plan now. `gone` is pools whose account has since gone.
 */
export async function monthUseByPlan(db: D1Database, month: string, now: number): Promise<Record<Plan | 'gone', PlanUse>> {
  const rows = await db.prepare('SELECT u.plan AS plan, u.planEndsAt AS ends, u.id AS id, a.credits AS credits FROM ai_usage a LEFT JOIN "user" u ON u.id = a.pool WHERE a.month = ?')
    .bind(month).all<{ plan: string | null; ends: string | number | null; id: string | null; credits: number }>();
  const totals: Record<Plan | 'gone', { pools: number; credits: number }> = {
    free: { pools: 0, credits: 0 }, pro: { pools: 0, credits: 0 }, team: { pools: 0, credits: 0 }, gone: { pools: 0, credits: 0 },
  };
  for (const row of rows.results) {
    const bucket = row.id === null ? 'gone' : effectivePlan(row.plan, row.ends, now);
    totals[bucket].pools += 1;
    totals[bucket].credits += row.credits;
  }
  return totals;
}
