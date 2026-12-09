import { effectivePlan, parsePlan, type Plan } from '../src/entitlements/plan';
import { DEFAULT_CALCULATOR_RATES, parseCalculatorRates, type CalculatorRates, type CustomQuote, type CustomQuoteInput } from '../src/plans/customQuote';
import { DAY_MS } from '../src/plans/trial';
import { likePattern } from './audit';
import type { D1Database } from './env';

/**
 * What the admin console reads and writes in D1 (D-189), beside Better
 * Auth's own calls (server/adminApi.ts). The guard is the caller's: nothing
 * here checks who is asking.
 *
 * Better Auth keeps dates as ISO 8601 text in D1 (`createdAt`, `planEndsAt`),
 * which sort and compare as text; the plans' own tables keep milliseconds.
 */

/** A Better Auth date as milliseconds, whichever way it was stored; null when unreadable. */
export function toMs(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string' && value !== '') {
    const parsed = /^\d+$/.test(value) ? Number(value) : Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

const iso = (ms: number): string => new Date(ms).toISOString();

/** The plan in force, worked out in SQL as `effectivePlan` does (src/entitlements/plan.ts). */
const PLAN_NOW = `CASE WHEN u.plan IN ('pro', 'team') AND (u.planEndsAt IS NULL OR u.planEndsAt > ?) THEN u.plan ELSE 'free' END`;

export type Overview = {
  readonly users: number;
  /** By the plan in force, a trial not counted: Free, Pro, Team. */
  readonly byPlan: Readonly<Record<Plan, number>>;
  /** Free accounts on a Pro trial now. */
  readonly onTrial: number;
  readonly newLast7Days: number;
  readonly newLast30Days: number;
  readonly trialsEndingThisWeek: number;
  readonly suspended: number;
};

export async function overview(db: D1Database, now: number): Promise<Overview> {
  const nowIso = iso(now);
  const [plans, totals, trials] = await Promise.all([
    db.prepare(`SELECT ${PLAN_NOW} AS plan, COUNT(*) AS n FROM "user" u GROUP BY 1`).bind(nowIso).all<{ plan: string; n: number }>(),
    db.prepare('SELECT COUNT(*) AS users, SUM(CASE WHEN createdAt >= ? THEN 1 ELSE 0 END) AS d7, '
      + 'SUM(CASE WHEN createdAt >= ? THEN 1 ELSE 0 END) AS d30, SUM(CASE WHEN banned = 1 THEN 1 ELSE 0 END) AS banned FROM "user"')
      .bind(iso(now - 7 * DAY_MS), iso(now - 30 * DAY_MS)).first<{ users: number; d7: number | null; d30: number | null; banned: number | null }>(),
    db.prepare(`SELECT SUM(CASE WHEN ${PLAN_NOW} = 'free' THEN 1 ELSE 0 END) AS on_trial, `
      + 'SUM(CASE WHEN t.ends_at <= ? THEN 1 ELSE 0 END) AS ending '
      + 'FROM plan_trial t JOIN "user" u ON u.id = t.user_id WHERE t.started_at <= ? AND t.ends_at > ?')
      .bind(nowIso, now + 7 * DAY_MS, now, now).first<{ on_trial: number | null; ending: number | null }>(),
  ]);
  const byPlan: Record<Plan, number> = { free: 0, pro: 0, team: 0 };
  for (const row of plans.results) byPlan[parsePlan(row.plan)] += row.n;
  return {
    users: totals?.users ?? 0,
    byPlan,
    onTrial: trials?.on_trial ?? 0,
    newLast7Days: totals?.d7 ?? 0,
    newLast30Days: totals?.d30 ?? 0,
    trialsEndingThisWeek: trials?.ending ?? 0,
    suspended: totals?.banned ?? 0,
  };
}

export type TrialState = 'none' | 'active' | 'ended';

export type UserRow = {
  readonly id: string;
  readonly email: string;
  readonly name: string;
  /** The plan in force now. */
  readonly plan: Plan;
  /** The plan as stored, which may have run out. */
  readonly storedPlan: Plan;
  readonly planEndsAt: number | null;
  readonly planSeats: number | null;
  readonly trial: TrialState;
  readonly trialEndsAt: number | null;
  readonly createdAt: number | null;
  readonly lastSignInAt: number | null;
  readonly banned: boolean;
  readonly banReason: string | null;
  readonly role: 'admin' | 'user';
};

type RawUser = {
  id: string; email: string; name: string; plan: string | null; planEndsAt: string | number | null; planSeats: number | null;
  createdAt: string | number | null; role: string | null; banned: number | null; banReason: string | null;
  last_sign_in_at: number | null; started_at: number | null; ends_at: number | null;
};

const USER_COLUMNS = 'u.id, u.email, u.name, u.plan, u.planEndsAt, u.planSeats, u.createdAt, u.role, u.banned, u.banReason, '
  + 'a.last_sign_in_at, t.started_at, t.ends_at';
const USER_FROM = 'FROM "user" u LEFT JOIN user_activity a ON a.user_id = u.id LEFT JOIN plan_trial t ON t.user_id = u.id';

function toUser(r: RawUser, now: number): UserRow {
  const trial: TrialState = r.ends_at === null ? 'none' : r.ends_at > now && (r.started_at ?? 0) <= now ? 'active' : 'ended';
  return {
    id: r.id,
    email: r.email,
    name: r.name,
    plan: effectivePlan(r.plan, r.planEndsAt, now),
    storedPlan: parsePlan(r.plan),
    planEndsAt: toMs(r.planEndsAt),
    planSeats: r.planSeats,
    trial,
    trialEndsAt: r.ends_at,
    createdAt: toMs(r.createdAt),
    lastSignInAt: r.last_sign_in_at,
    banned: r.banned === 1,
    banReason: r.banReason,
    role: r.role === 'admin' ? 'admin' : 'user',
  };
}

export const USERS_PAGE = 25;

/** Accounts whose address or name contains `query`, newest first, a page at a time. */
export async function searchUsers(db: D1Database, query: string, page: number, now: number): Promise<{ readonly users: UserRow[]; readonly total: number; readonly page: number; readonly pageSize: number }> {
  const q = query.trim().toLowerCase().slice(0, 200);
  const where = q === '' ? '' : "WHERE lower(u.email) LIKE ? ESCAPE '\\' OR lower(u.name) LIKE ? ESCAPE '\\'";
  const binds = q === '' ? [] : [likePattern(q), likePattern(q)];
  const safePage = Math.max(1, Math.min(10_000, Math.floor(page) || 1));
  const [rows, count] = await Promise.all([
    db.prepare(`SELECT ${USER_COLUMNS} ${USER_FROM} ${where} ORDER BY u.createdAt DESC, u.id LIMIT ? OFFSET ?`)
      .bind(...binds, USERS_PAGE, (safePage - 1) * USERS_PAGE).all<RawUser>(),
    db.prepare(`SELECT COUNT(*) AS n FROM "user" u ${where}`).bind(...binds).first<{ n: number }>(),
  ]);
  return { users: rows.results.map((r) => toUser(r, now)), total: count?.n ?? 0, page: safePage, pageSize: USERS_PAGE };
}

export async function getUser(db: D1Database, id: string, now: number): Promise<UserRow | null> {
  const row = await db.prepare(`SELECT ${USER_COLUMNS} ${USER_FROM} WHERE u.id = ?`).bind(id).first<RawUser>();
  return row ? toUser(row, now) : null;
}

/** Sessions still running, and passkeys, for the user's detail view. */
export async function userCounts(db: D1Database, id: string, now: number): Promise<{ readonly sessions: number; readonly passkeys: number }> {
  const [sessions, passkeys] = await Promise.all([
    db.prepare('SELECT COUNT(*) AS n FROM session WHERE userId = ? AND expiresAt > ?').bind(id, iso(now)).first<{ n: number }>(),
    db.prepare('SELECT COUNT(*) AS n FROM passkey WHERE userId = ?').bind(id).first<{ n: number }>(),
  ]);
  return { sessions: sessions?.n ?? 0, passkeys: passkeys?.n ?? 0 };
}

/** Sets the account's plan (D-189). Free clears the end date and the team size. */
export async function setPlan(
  db: D1Database,
  id: string,
  plan: { readonly plan: Plan; readonly seats: number | null; readonly endsAt: number | null },
  now: number,
): Promise<void> {
  await db.prepare('UPDATE "user" SET plan = ?, planEndsAt = ?, planSeats = ?, updatedAt = ? WHERE id = ?')
    .bind(plan.plan, plan.endsAt === null ? null : iso(plan.endsAt), plan.seats, iso(now), id)
    .run();
}

/* ── Settings and saved quotes ──────────────────────────────────────────── */

const RATES_KEY = 'calculator.rates';

export async function getCalculatorRates(db: D1Database): Promise<{ readonly rates: CalculatorRates; readonly updatedAt: number | null; readonly updatedBy: string | null }> {
  try {
    const row = await db.prepare('SELECT value, updated_at, updated_by FROM admin_setting WHERE key = ?').bind(RATES_KEY)
      .first<{ value: string; updated_at: number; updated_by: string | null }>();
    if (row === null) return { rates: DEFAULT_CALCULATOR_RATES, updatedAt: null, updatedBy: null };
    return { rates: parseCalculatorRates(JSON.parse(row.value)), updatedAt: row.updated_at, updatedBy: row.updated_by };
  } catch {
    return { rates: DEFAULT_CALCULATOR_RATES, updatedAt: null, updatedBy: null };
  }
}

export async function setCalculatorRates(db: D1Database, rates: CalculatorRates, by: string, now: number): Promise<void> {
  await db.prepare('INSERT INTO admin_setting (key, value, updated_at, updated_by) VALUES (?1, ?2, ?3, ?4) '
    + 'ON CONFLICT(key) DO UPDATE SET value = ?2, updated_at = ?3, updated_by = ?4')
    .bind(RATES_KEY, JSON.stringify(rates), now, by).run();
}

export type SavedQuote = {
  readonly id: string;
  readonly createdAt: number;
  readonly createdBy: string | null;
  readonly createdByEmail: string | null;
  readonly label: string;
  readonly input: CustomQuoteInput;
  readonly result: CustomQuote;
  readonly currency: string;
  readonly totalUsdCents: number;
};

export async function saveQuote(db: D1Database, quote: { readonly label: string; readonly result: CustomQuote }, by: string, now: number): Promise<string> {
  const id = crypto.randomUUID();
  await db.prepare('INSERT INTO custom_quote (id, created_at, created_by, label, input, result, currency, total_usd_cents) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(id, now, by, quote.label, JSON.stringify(quote.result.input), JSON.stringify(quote.result), quote.result.input.currency, quote.result.totalPerYearCents)
    .run();
  return id;
}

export async function listQuotes(db: D1Database, limit = 50): Promise<SavedQuote[]> {
  const { results } = await db.prepare(
    'SELECT q.id, q.created_at, q.created_by, u.email AS created_by_email, q.label, q.input, q.result, q.currency, q.total_usd_cents '
    + 'FROM custom_quote q LEFT JOIN "user" u ON u.id = q.created_by ORDER BY q.created_at DESC LIMIT ?',
  ).bind(Math.min(Math.max(1, limit), 200)).all<{
    id: string; created_at: number; created_by: string | null; created_by_email: string | null; label: string; input: string;
    result: string; currency: string; total_usd_cents: number;
  }>();
  return results.map((r) => ({
    id: r.id,
    createdAt: r.created_at,
    createdBy: r.created_by,
    createdByEmail: r.created_by_email,
    label: r.label,
    input: JSON.parse(r.input) as CustomQuoteInput,
    result: JSON.parse(r.result) as CustomQuote,
    currency: r.currency,
    totalUsdCents: r.total_usd_cents,
  }));
}
