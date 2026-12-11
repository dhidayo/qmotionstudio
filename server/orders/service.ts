import { effectivePlan, parsePlan } from '../../src/entitlements/plan';
import {
  CONSENT_VERSION, QUOTE_ORDER_DAYS, cleanText, nextStatus, paidPeriod, startOfDayUtc, type OrderField, type OrderInput,
} from '../../src/orders/order';
import { priceOf, type Billing } from '../../src/plans/catalogue';
import { snapshotQuote, type Quote } from '../../src/plans/currency';
import type { CustomQuote } from '../../src/plans/customQuote';
import { DAY_MS } from '../../src/plans/trial';
import { setPlan, toMs } from '../adminData';
import type { D1Database } from '../env';
import { getRates, loadCatalogue } from '../plans';
import { getOrder, insertOrder, moveOrder, recordMarketingConsent, type OrderRecord } from './db';
import { leaveTeam, membershipOf, syncTeam } from './team';

/**
 * What orders do (D-190): the price worked out again on the server, a new
 * order saved, and the admin's three changes (paid, cancelled, refunded),
 * each of which sets the plan with D-189's `setPlan` and puts the team's
 * members right with `syncTeam`. The routes around these check who asks.
 */

export type PricedOrder = {
  readonly plan: 'pro' | 'team';
  readonly seats: number | null;
  readonly billing: Billing;
  readonly extraStorageBlocks: number;
  readonly storageGb: number;
  readonly quoteId: string | null;
  readonly usdCents: number;
  readonly quote: Quote;
};

export type QuoteSummary = {
  readonly id: string;
  readonly people: number;
  readonly billing: Billing;
  readonly storageGb: number;
  readonly usdCents: number;
  readonly orderableUntil: number;
};

/** A saved custom quote (D-189) as the order form may show it: never its label or margins. */
export async function quoteForOrder(db: D1Database, id: string, now: number): Promise<QuoteSummary | null> {
  const row = await db.prepare('SELECT id, created_at, result FROM custom_quote WHERE id = ?').bind(id).first<{ id: string; created_at: number; result: string }>();
  if (row === null) return null;
  const orderableUntil = row.created_at + QUOTE_ORDER_DAYS * DAY_MS;
  if (now >= orderableUntil) return null;
  let result: CustomQuote;
  try {
    result = JSON.parse(row.result) as CustomQuote;
  } catch {
    return null;
  }
  return {
    id: row.id,
    people: result.input.people,
    billing: result.input.billing,
    storageGb: result.input.storageGb,
    usdCents: result.payment.totalCents,
    orderableUntil,
  };
}

/**
 * The order's price from the stored catalogue, or the saved quote, and
 * today's rate: whatever the browser sent as a price plays no part.
 */
export async function priceOrder(db: D1Database, input: OrderInput, fetcher: typeof fetch, now: number):
  Promise<{ readonly ok: true; readonly priced: PricedOrder } | { readonly ok: false; readonly problems: Partial<Record<OrderField, string>> }> {
  let base: Omit<PricedOrder, 'quote'>;
  if (input.plan.kind === 'quote') {
    const quote = await quoteForOrder(db, input.plan.quoteId, now);
    if (quote === null) return { ok: false, problems: { plan: 'This quote has expired or does not exist. Ask us for a new one.' } };
    if (input.extraStorageBlocks !== 0) return { ok: false, problems: { extraStorageBlocks: 'Storage is part of your quote. Ask us to change it.' } };
    base = { plan: 'team', seats: quote.people, billing: quote.billing, extraStorageBlocks: 0, storageGb: quote.storageGb, quoteId: quote.id, usdCents: quote.usdCents };
  } else {
    const catalogue = await loadCatalogue(db);
    const choice = input.plan.kind === 'pro'
      ? { plan: 'pro' as const, billing: input.billing, extraStorageBlocks: input.extraStorageBlocks }
      : { plan: 'team' as const, seats: input.plan.seats, billing: input.billing, extraStorageBlocks: input.extraStorageBlocks };
    const priced = priceOf(choice, catalogue);
    if (priced === null) return { ok: false, problems: { plan: 'That team size is priced for you. Ask us for a quote.' } };
    base = {
      plan: choice.plan,
      seats: choice.plan === 'team' ? choice.seats : null,
      billing: input.billing,
      extraStorageBlocks: input.extraStorageBlocks,
      storageGb: priced.storageGb,
      quoteId: null,
      usdCents: priced.totalCents,
    };
  }
  const rates = await getRates(db, fetcher, now);
  const quote = snapshotQuote(base.usdCents, input.currency, rates.rates, now);
  if (quote === null) return { ok: false, problems: { currency: 'There is no rate for that currency today. Choose US dollars.' } };
  return { ok: true, priced: { ...base, quote } };
}

export type PlaceRefusal = { readonly status: number; readonly code: string; readonly message: string; readonly extra?: Record<string, unknown> };

/** Saves the order as awaiting payment, and the product news choice. */
export async function placeOrder(db: D1Database, account: { readonly id: string }, input: OrderInput, fetcher: typeof fetch, now: number):
  Promise<{ readonly ok: true; readonly order: OrderRecord } | { readonly ok: false; readonly refusal: PlaceRefusal }> {
  const membership = await membershipOf(db, account.id);
  if (membership !== null) {
    return { ok: false, refusal: { status: 409, code: 'IN_A_TEAM', message: `You are on ${membership.ownerName || membership.ownerEmail}'s team, which pays for your plan. Leave the team first, from your team page, then order a plan of your own.` } };
  }
  const priced = await priceOrder(db, input, fetcher, now);
  if (!priced.ok) return { ok: false, refusal: { status: 400, code: 'INVALID', message: 'Some answers need another look.', extra: { problems: priced.problems } } };
  const p = priced.priced;
  // The price the form showed must be the price: a change meanwhile is shown, never charged unseen.
  if (input.shownUsdCents !== p.usdCents) {
    return { ok: false, refusal: { status: 409, code: 'PRICE_CHANGED', message: 'The price has changed since the page loaded. Check the new total, then send the order again.', extra: { usdCents: p.usdCents } } };
  }
  const order = await insertOrder(db, {
    userId: account.id,
    plan: p.plan,
    seats: p.seats,
    billing: p.billing,
    extraStorageBlocks: p.extraStorageBlocks,
    storageGb: p.storageGb,
    quoteId: p.quoteId,
    usdCents: p.usdCents,
    currency: p.quote.currency,
    currencyAmount: p.quote.amount,
    rate: p.quote.rate,
    rateFetchedAt: p.quote.fetchedAt,
    buyerName: input.name,
    buyerEmail: input.email,
    organisation: input.organisation === '' ? null : input.organisation,
    country: input.country,
    note: input.note === '' ? null : input.note,
    consentVersion: CONSENT_VERSION,
    consentNews: input.consentNews,
  }, now);
  await recordMarketingConsent(db, account.id, input.consentNews, CONSENT_VERSION, now);
  return { ok: true, order };
}

/* ── The admin's changes ────────────────────────────────────────────────── */

export type ChangeRefusal = { readonly status: number; readonly code: string; readonly message: string };

const WRONG_STATE: ChangeRefusal = { status: 409, code: 'WRONG_STATUS', message: 'The order is not in a state that allows this. Reload it to see where it stands.' };

type UserPlanRow = { plan: string | null; planEndsAt: string | number | null; planSeats: number | null };

async function userPlan(db: D1Database, userId: string): Promise<UserPlanRow | null> {
  return db.prepare('SELECT plan, planEndsAt, planSeats FROM "user" WHERE id = ?').bind(userId).first<UserPlanRow>();
}

/** "2026-12-09" as the start of that day in UTC, or null. */
export function parseDay(text: unknown): number | null {
  if (typeof text !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const ms = Date.parse(`${text}T00:00:00Z`);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Marks an order paid: records the payment, and starts the plan from the
 * date of payment (or from the end of the same plan still running), with
 * D-189's `setPlan`. A buyer who was on someone's team leaves it: their own
 * plan takes over. Older paid orders stop sending reminders.
 */
export async function markPaid(db: D1Database, id: string, input: { readonly reference: unknown; readonly paidOn: unknown }, adminId: string, now: number):
  Promise<{ readonly ok: true; readonly order: OrderRecord; readonly before: OrderRecord; readonly leftTeam: boolean; readonly members: number } | { readonly ok: false; readonly refusal: ChangeRefusal }> {
  const before = await getOrder(db, id);
  if (before === null) return { ok: false, refusal: { status: 404, code: 'ORDER_NOT_FOUND', message: 'There is no order with that id.' } };
  if (nextStatus(before.status, 'mark-paid') === null) return { ok: false, refusal: WRONG_STATE };
  const reference = cleanText(input.reference);
  if (reference === '' || reference.length > 120) return { ok: false, refusal: { status: 400, code: 'BAD_REFERENCE', message: 'Enter the payment reference from the bank statement, up to 120 characters.' } };
  const day = parseDay(input.paidOn);
  if (day === null) return { ok: false, refusal: { status: 400, code: 'BAD_DATE', message: 'Enter the date the payment arrived.' } };
  if (day > startOfDayUtc(now)) return { ok: false, refusal: { status: 400, code: 'BAD_DATE', message: 'The date of payment cannot be in the future.' } };
  if (day < startOfDayUtc(before.createdAt) - DAY_MS) return { ok: false, refusal: { status: 400, code: 'BAD_DATE', message: 'The date of payment is before the order was placed.' } };

  // A renewal paid before the end continues from it; anything else starts on the day of payment.
  const current = await userPlan(db, before.userId);
  if (current === null) return { ok: false, refusal: { status: 409, code: 'ACCOUNT_GONE', message: 'The account that placed this order has been deleted.' } };
  // A team member's plan is the team's, not theirs to continue.
  const member = await membershipOf(db, before.userId);
  const same = member === null && effectivePlan(current.plan, current.planEndsAt, now) === before.plan && parsePlan(current.plan) === before.plan
    && (before.plan === 'pro' || current.planSeats === before.seats);
  const period = paidPeriod({ paidAt: day, billing: before.billing, runningUntil: same ? toMs(current.planEndsAt) : null });

  const moved = await moveOrder(db, id, ['awaiting-payment', 'expired'], 'paid', {
    paid_at: day,
    payment_reference: reference,
    marked_paid_at: now,
    marked_paid_by: adminId,
    period_starts_at: period.startsAt,
    period_ends_at: period.endsAt,
  }, now);
  if (!moved) return { ok: false, refusal: WRONG_STATE };

  const leftTeam = await leaveTeam(db, before.userId, now, { keepPlan: true }) !== null;
  await setPlan(db, before.userId, { plan: before.plan, seats: before.plan === 'team' ? before.seats : null, endsAt: period.endsAt }, now);
  const members = await syncTeam(db, before.userId, now);
  await db.prepare("UPDATE plan_order SET lapse_closed_at = ?, lapse_outcome = 'renewed' WHERE user_id = ? AND status = 'paid' AND id <> ? AND lapse_closed_at IS NULL")
    .bind(now, before.userId, id).run();
  const order = await getOrder(db, id);
  if (order === null) throw new Error('The order went missing.');
  return { ok: true, order, before, leftTeam, members };
}

export async function cancelOrder(db: D1Database, id: string, input: { readonly reason: unknown }, adminId: string, now: number):
  Promise<{ readonly ok: true; readonly order: OrderRecord; readonly before: OrderRecord } | { readonly ok: false; readonly refusal: ChangeRefusal }> {
  const before = await getOrder(db, id);
  if (before === null) return { ok: false, refusal: { status: 404, code: 'ORDER_NOT_FOUND', message: 'There is no order with that id.' } };
  if (nextStatus(before.status, 'cancel') === null) {
    return { ok: false, refusal: before.status === 'paid' ? { status: 409, code: 'WRONG_STATUS', message: 'A paid order is refunded, not cancelled.' } : WRONG_STATE };
  }
  const reason = cleanText(input.reason);
  if (reason.length > 500) return { ok: false, refusal: { status: 400, code: 'BAD_REASON', message: 'Keep the reason to 500 characters.' } };
  const moved = await moveOrder(db, id, ['awaiting-payment', 'expired'], 'cancelled', { cancelled_at: now, cancelled_by: adminId, cancel_reason: reason === '' ? null : reason }, now);
  if (!moved) return { ok: false, refusal: WRONG_STATE };
  const order = await getOrder(db, id);
  if (order === null) throw new Error('The order went missing.');
  return { ok: true, order, before };
}

/**
 * Refunds a paid order: records the amount and the reason, and moves the
 * account back to Free (and its team's members with it).
 */
export async function refundOrder(db: D1Database, id: string, input: { readonly amountCents: unknown; readonly reason: unknown }, adminId: string, now: number):
  Promise<{ readonly ok: true; readonly order: OrderRecord; readonly before: OrderRecord; readonly members: number } | { readonly ok: false; readonly refusal: ChangeRefusal }> {
  const before = await getOrder(db, id);
  if (before === null) return { ok: false, refusal: { status: 404, code: 'ORDER_NOT_FOUND', message: 'There is no order with that id.' } };
  if (nextStatus(before.status, 'refund') === null) return { ok: false, refusal: { status: 409, code: 'WRONG_STATUS', message: 'Only a paid order can be refunded.' } };
  const amount = input.amountCents;
  if (typeof amount !== 'number' || !Number.isInteger(amount) || amount < 1 || amount > before.usdCents) {
    return { ok: false, refusal: { status: 400, code: 'BAD_AMOUNT', message: 'Enter an amount from $0.01 up to what was paid.' } };
  }
  const reason = cleanText(input.reason);
  if (reason === '' || reason.length > 500) return { ok: false, refusal: { status: 400, code: 'BAD_REASON', message: 'Give a reason, up to 500 characters.' } };
  const moved = await moveOrder(db, id, ['paid'], 'refunded', {
    refunded_at: now, refunded_by: adminId, refund_usd_cents: amount, refund_reason: reason, lapse_closed_at: now, lapse_outcome: 'refunded',
  }, now);
  if (!moved) return { ok: false, refusal: WRONG_STATE };
  await setPlan(db, before.userId, { plan: 'free', seats: null, endsAt: null }, now);
  const members = await syncTeam(db, before.userId, now);
  // No reminders or lapse emails from an older paid order of this account.
  await db.prepare("UPDATE plan_order SET lapse_closed_at = ?, lapse_outcome = 'refunded' WHERE user_id = ? AND status = 'paid' AND lapse_closed_at IS NULL")
    .bind(now, before.userId).run();
  const order = await getOrder(db, id);
  if (order === null) throw new Error('The order went missing.');
  return { ok: true, order, before, members };
}

/** Facts about an order for the audit log: never the buyer's details. */
export function orderFacts(order: OrderRecord): Record<string, string | number | null> {
  return {
    reference: order.reference,
    status: order.status,
    plan: order.plan,
    seats: order.seats,
    billing: order.billing,
    usdCents: order.usdCents,
    periodEndsAt: order.periodEndsAt === null ? null : new Date(order.periodEndsAt).toISOString(),
  };
}
