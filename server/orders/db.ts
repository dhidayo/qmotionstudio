import { makeReference, parseStatus, type OrderStatus } from '../../src/orders/order';
import type { Billing } from '../../src/plans/catalogue';
import { likePattern } from '../audit';
import type { D1Database } from '../env';

/**
 * Orders in D1 (D-190): the table `plan_order` (server/migrations/0400_orders.sql).
 * Nothing here checks who is asking; the buyer's routes and the admin's do.
 *
 * Every change of status is one conditional UPDATE ("… where status in
 * (…)"), so two admins pressing at once, or the daily job and an admin,
 * cannot both move the same order.
 */

export type OrderRecord = {
  readonly id: string;
  readonly reference: string;
  readonly userId: string;
  readonly status: OrderStatus;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly plan: 'pro' | 'team';
  readonly seats: number | null;
  readonly billing: Billing;
  readonly extraStorageBlocks: number;
  readonly storageGb: number;
  readonly quoteId: string | null;
  readonly usdCents: number;
  readonly currency: string;
  readonly currencyAmount: number;
  readonly rate: number;
  readonly rateFetchedAt: number;
  readonly buyerName: string;
  readonly buyerEmail: string;
  readonly organisation: string | null;
  readonly country: string;
  readonly note: string | null;
  readonly consentVersion: string;
  readonly consentTermsAt: number;
  readonly consentStartNowAt: number;
  readonly consentNews: boolean;
  readonly consentNewsAt: number | null;
  readonly reminderSentAt: number | null;
  readonly expiredAt: number | null;
  readonly paidAt: number | null;
  readonly paymentReference: string | null;
  readonly markedPaidAt: number | null;
  readonly markedPaidBy: string | null;
  readonly periodStartsAt: number | null;
  readonly periodEndsAt: number | null;
  readonly renewal7SentAt: number | null;
  readonly renewal1SentAt: number | null;
  readonly cancelledAt: number | null;
  readonly cancelledBy: string | null;
  readonly cancelReason: string | null;
  readonly refundedAt: number | null;
  readonly refundedBy: string | null;
  readonly refundUsdCents: number | null;
  readonly refundReason: string | null;
  readonly lapseSettledAt: number | null;
  readonly lapseReadOnlyUntil: number | null;
  readonly lapseWarned7At: number | null;
  readonly lapseWarned1At: number | null;
  readonly lapseClosedAt: number | null;
  readonly lapseOutcome: string | null;
};

/** What a new order is made of: everything but the id, the reference and the later facts. */
export type NewOrder = Pick<OrderRecord,
  'userId' | 'plan' | 'seats' | 'billing' | 'extraStorageBlocks' | 'storageGb' | 'quoteId' | 'usdCents' | 'currency'
  | 'currencyAmount' | 'rate' | 'rateFetchedAt' | 'buyerName' | 'buyerEmail' | 'organisation' | 'country' | 'note'
  | 'consentVersion' | 'consentNews'>;

const camel = (key: string): string => key.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());

export function toOrder(row: Record<string, unknown>): OrderRecord {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) out[camel(key)] = value;
  // The SQL names "renewal_7_sent_at" and the like camel-case to "renewal7SentAt".
  out['status'] = parseStatus(row['status']) ?? 'cancelled';
  out['consentNews'] = row['consent_news'] === 1;
  out['plan'] = row['plan'] === 'team' ? 'team' : 'pro';
  out['billing'] = row['billing'] === 'yearly' ? 'yearly' : 'monthly';
  return out as OrderRecord;
}

function randomBytes(n: number): Uint8Array {
  const bytes = new Uint8Array(n);
  crypto.getRandomValues(bytes);
  return bytes;
}

/**
 * Saves a new order as "awaiting payment" with a fresh reference. The
 * reference is unique in the table; on the rare clash a new one is drawn.
 */
export async function insertOrder(db: D1Database, order: NewOrder, now: number): Promise<OrderRecord> {
  const id = crypto.randomUUID();
  for (let attempt = 0; attempt < 8; attempt++) {
    const reference = makeReference(randomBytes(5));
    try {
      await db.prepare(
        'INSERT INTO plan_order (id, reference, user_id, status, created_at, updated_at, plan, seats, billing, extra_storage_blocks, storage_gb, '
        + 'quote_id, usd_cents, currency, currency_amount, rate, rate_fetched_at, buyer_name, buyer_email, organisation, country, note, '
        + 'consent_version, consent_terms_at, consent_start_now_at, consent_news, consent_news_at) '
        + 'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ).bind(
        id, reference, order.userId, 'awaiting-payment', now, now, order.plan, order.seats, order.billing, order.extraStorageBlocks,
        order.storageGb, order.quoteId, order.usdCents, order.currency, order.currencyAmount, order.rate, order.rateFetchedAt,
        order.buyerName, order.buyerEmail, order.organisation, order.country, order.note,
        order.consentVersion, now, now, order.consentNews ? 1 : 0, order.consentNews ? now : null,
      ).run();
    } catch (error) {
      if (error instanceof Error && /unique/i.test(error.message) && /reference/i.test(error.message)) continue;
      throw error;
    }
    const saved = await getOrder(db, id);
    if (saved === null) throw new Error('The order was not saved.');
    return saved;
  }
  throw new Error('Could not find a free order reference.');
}

export async function getOrder(db: D1Database, id: string): Promise<OrderRecord | null> {
  const row = await db.prepare('SELECT * FROM plan_order WHERE id = ?').bind(id).first();
  return row === null ? null : toOrder(row);
}

/** The buyer's own order, by its reference: another account's reads as none. */
export async function getOwnOrder(db: D1Database, reference: string, userId: string): Promise<OrderRecord | null> {
  const row = await db.prepare('SELECT * FROM plan_order WHERE reference = ? AND user_id = ?').bind(reference, userId).first();
  return row === null ? null : toOrder(row);
}

export async function ownOrders(db: D1Database, userId: string, limit = 20): Promise<OrderRecord[]> {
  const { results } = await db.prepare('SELECT * FROM plan_order WHERE user_id = ? ORDER BY created_at DESC LIMIT ?').bind(userId, limit).all();
  return results.map(toOrder);
}

/** Records the buyer's product news choice, with when and the wording's version. */
export async function recordMarketingConsent(db: D1Database, userId: string, optedIn: boolean, version: string, now: number): Promise<void> {
  await db.prepare('INSERT INTO marketing_consent (user_id, opted_in, at, consent_version, source) VALUES (?1, ?2, ?3, ?4, ?5) '
    + 'ON CONFLICT(user_id) DO UPDATE SET opted_in = ?2, at = ?3, consent_version = ?4, source = ?5')
    .bind(userId, optedIn ? 1 : 0, now, version, 'order').run();
}

export type OrderListRow = OrderRecord & { readonly accountEmail: string | null };

export const ORDERS_PAGE = 25;

/** The console's list: newest first, by status, and a search of reference, names and addresses. */
export async function listOrders(db: D1Database, filter: { readonly status?: OrderStatus | null; readonly q?: string; readonly page?: number }): Promise<{
  readonly orders: OrderListRow[]; readonly total: number; readonly page: number; readonly pageSize: number;
}> {
  const where: string[] = [];
  const binds: unknown[] = [];
  if (filter.status) { where.push('o.status = ?'); binds.push(filter.status); }
  const q = (filter.q ?? '').trim().toLowerCase().slice(0, 200);
  if (q !== '') {
    const fields = ['o.reference', 'o.buyer_email', 'o.buyer_name', "coalesce(o.organisation, '')", "coalesce(u.email, '')"];
    where.push(`(${fields.map((f) => `lower(${f}) LIKE ? ESCAPE '\\'`).join(' OR ')})`);
    for (let i = 0; i < fields.length; i++) binds.push(likePattern(q));
  }
  const sqlWhere = where.join(' AND ');
  const page = Math.max(1, Math.min(10_000, Math.floor(filter.page ?? 1) || 1));
  const from = 'FROM plan_order o LEFT JOIN "user" u ON u.id = o.user_id';
  const clause = sqlWhere === '' ? '' : `WHERE ${sqlWhere}`;
  const [rows, count] = await Promise.all([
    db.prepare(`SELECT o.*, u.email AS account_email ${from} ${clause} ORDER BY o.created_at DESC, o.id LIMIT ? OFFSET ?`)
      .bind(...binds, ORDERS_PAGE, (page - 1) * ORDERS_PAGE).all(),
    db.prepare(`SELECT COUNT(*) AS n ${from} ${clause}`).bind(...binds).first<{ n: number }>(),
  ]);
  return {
    orders: rows.results.map((r) => ({ ...toOrder(r), accountEmail: (r['account_email'] as string | null) ?? null })),
    total: count?.n ?? 0,
    page,
    pageSize: ORDERS_PAGE,
  };
}

/** Counts by status, for the list's filters. */
export async function orderCounts(db: D1Database): Promise<Readonly<Record<OrderStatus, number>>> {
  const { results } = await db.prepare('SELECT status, COUNT(*) AS n FROM plan_order GROUP BY status').all<{ status: string; n: number }>();
  const out: Record<OrderStatus, number> = { 'awaiting-payment': 0, paid: 0, expired: 0, cancelled: 0, refunded: 0 };
  for (const r of results) {
    const s = parseStatus(r.status);
    if (s !== null) out[s] = r.n;
  }
  return out;
}

const COLUMN = /^[a-z0-9_]+$/;

/**
 * Moves an order from one of `from` to `to`, setting `set` with it, in one
 * statement. False when the order was not in one of those statuses (someone
 * else moved it first).
 */
export async function moveOrder(
  db: D1Database,
  id: string,
  from: readonly OrderStatus[],
  to: OrderStatus,
  set: Readonly<Record<string, string | number | null>>,
  now: number,
): Promise<boolean> {
  const columns = Object.keys(set);
  for (const c of columns) if (!COLUMN.test(c)) throw new Error(`Not a column: ${c}`);
  const assignments = ['status = ?', 'updated_at = ?', ...columns.map((c) => `${c} = ?`)].join(', ');
  const result = await db.prepare(`UPDATE plan_order SET ${assignments} WHERE id = ? AND status IN (${from.map(() => '?').join(', ')})`)
    .bind(to, now, ...columns.map((c) => set[c]), id, ...from).run();
  return result.meta.changes === 1;
}

/** Sets facts on an order without moving it (a reminder sent, a lapse step), once: only where still empty. */
export async function markOnce(db: D1Database, id: string, column: string, value: number, extra: Readonly<Record<string, string | number | null>> = {}): Promise<boolean> {
  if (!COLUMN.test(column)) throw new Error(`Not a column: ${column}`);
  const others = Object.keys(extra);
  for (const c of others) if (!COLUMN.test(c)) throw new Error(`Not a column: ${c}`);
  const sets = [`${column} = ?`, ...others.map((c) => `${c} = ?`)].join(', ');
  const result = await db.prepare(`UPDATE plan_order SET ${sets} WHERE id = ? AND ${column} IS NULL`)
    .bind(value, ...others.map((c) => extra[c]), id).run();
  return result.meta.changes === 1;
}

/** Unpaid orders from at least four days ago: their reminder or expiry may be due. */
export async function unpaidOrders(db: D1Database, before: number): Promise<OrderRecord[]> {
  const { results } = await db.prepare("SELECT * FROM plan_order WHERE status = 'awaiting-payment' AND created_at < ? ORDER BY created_at").bind(before).all();
  return results.map(toOrder);
}

/**
 * Each account's latest paid order whose period has not been dealt with:
 * the one that set the plan in force, for the renewal reminders and the
 * lapse when it ends. Older paid orders have been overtaken by a renewal.
 */
export async function currentPaidOrders(db: D1Database): Promise<OrderRecord[]> {
  const { results } = await db.prepare(
    "SELECT o.* FROM plan_order o WHERE o.status = 'paid' AND o.lapse_closed_at IS NULL AND o.period_ends_at IS NOT NULL "
    + "AND NOT EXISTS (SELECT 1 FROM plan_order n WHERE n.user_id = o.user_id AND n.status = 'paid' AND n.period_ends_at > o.period_ends_at) "
    + 'ORDER BY o.period_ends_at',
  ).all();
  return results.map(toOrder);
}

/** The account's paid order with the latest end: the plan it bought that is in force, or ran last. */
export async function latestPaidOrder(db: D1Database, userId: string): Promise<OrderRecord | null> {
  const row = await db.prepare("SELECT * FROM plan_order WHERE user_id = ? AND status = 'paid' ORDER BY period_ends_at DESC LIMIT 1").bind(userId).first();
  return row === null ? null : toOrder(row);
}
