import { parseStatus } from '../src/orders/order';
import { getUser } from './adminData';
import { listAudit } from './audit';
import type { D1Database } from './env';
import type { EmailSender } from './email/send';
import type { AppConfig } from './config';
import type { Email } from './plans';
import { getOrder, listOrders, orderCounts } from './orders/db';
import { orderCancelledEmail, orderPaidEmail, orderRefundedEmail } from './orders/emails';
import { instructionsFor } from './orders/payment';
import { cancelOrder, markPaid, orderFacts, refundOrder } from './orders/service';
import { membershipOf, teamOf } from './orders/team';

/**
 * The console's Orders section (D-190), behind the admin API's guard
 * (server/adminApi.ts): `requireAdmin`, a limit, the site's own Origin, and
 * for each change a passkey sign-in from the last 10 minutes. Each change is
 * written to the audit log here and emailed to the buyer.
 */

type Fact = string | number | boolean | null;

export type OrderAdminCall = {
  readonly db: D1Database;
  readonly config: AppConfig;
  readonly now: number;
  readonly adminId: string;
  readonly id: string;
  readonly url: URL;
  readonly body: Record<string, unknown>;
  readonly sender: EmailSender;
  readonly waitUntil: (promise: Promise<unknown>) => void;
  readonly audit: (entry: { action: string; targetType?: string | null; targetId?: string | null; detail?: Record<string, Fact>; before?: Record<string, Fact> | null; after?: Record<string, Fact> | null }) => Promise<void>;
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}

const refuse = (status: number, code: string, message: string): Response => json({ code, message }, status);

function sendLater(call: OrderAdminCall, to: string, email: Email): void {
  call.waitUntil(call.sender.send({ to, ...email }).catch(() => undefined));
}

export async function listOrdersRoute(call: OrderAdminCall): Promise<Response> {
  const p = call.url.searchParams;
  const status = parseStatus(p.get('status'));
  const [result, counts] = await Promise.all([
    listOrders(call.db, { status, q: p.get('q') ?? '', page: Number(p.get('page') ?? '1') }),
    orderCounts(call.db),
  ]);
  return json({ ...result, counts, status });
}

export async function orderDetailRoute(call: OrderAdminCall): Promise<Response> {
  const order = await getOrder(call.db, call.id);
  if (order === null) return refuse(404, 'ORDER_NOT_FOUND', 'There is no order with that id.');
  const [account, team, membership, history] = await Promise.all([
    getUser(call.db, order.userId, call.now),
    teamOf(call.db, order.userId, call.now),
    membershipOf(call.db, order.userId),
    listAudit(call.db, { target: order.id, limit: 20 }),
  ]);
  await call.audit({ action: 'admin.order.viewed', targetType: 'order', targetId: order.id });
  const pay = instructionsFor(order.currency, call.config.paymentDetails);
  return json({ order, account, team, membership, history: history.entries, paymentDetailsReady: pay.ready, paymentCurrency: pay.currency });
}

export async function markPaidRoute(call: OrderAdminCall): Promise<Response> {
  const result = await markPaid(call.db, call.id, { reference: call.body['paymentReference'], paidOn: call.body['paidOn'] }, call.adminId, call.now);
  if (!result.ok) return refuse(result.refusal.status, result.refusal.code, result.refusal.message);
  const { order, before } = result;
  await call.audit({
    action: 'admin.order.paid', targetType: 'order', targetId: order.id,
    detail: { paymentReference: order.paymentReference, paidOn: new Date(order.paidAt ?? call.now).toISOString().slice(0, 10), leftTeam: result.leftTeam, membersUpdated: result.members },
    before: orderFacts(before), after: orderFacts(order),
  });
  // The plan change, on the account, as the Users section records its own.
  await call.audit({
    action: 'admin.user.plan-changed', targetType: 'user', targetId: order.userId,
    detail: { byOrder: order.reference },
    after: { plan: order.plan, planSeats: order.seats, planEndsAt: order.periodEndsAt === null ? null : new Date(order.periodEndsAt).toISOString() },
  });
  sendLater(call, order.buyerEmail, orderPaidEmail(order, call.config.appUrl));
  return json({ order });
}

export async function cancelRoute(call: OrderAdminCall): Promise<Response> {
  const result = await cancelOrder(call.db, call.id, { reason: call.body['reason'] }, call.adminId, call.now);
  if (!result.ok) return refuse(result.refusal.status, result.refusal.code, result.refusal.message);
  const { order, before } = result;
  await call.audit({ action: 'admin.order.cancelled', targetType: 'order', targetId: order.id, detail: { reason: order.cancelReason }, before: orderFacts(before), after: orderFacts(order) });
  sendLater(call, order.buyerEmail, orderCancelledEmail(order, call.config.appUrl));
  return json({ order });
}

export async function refundRoute(call: OrderAdminCall): Promise<Response> {
  const result = await refundOrder(call.db, call.id, { amountCents: call.body['amountCents'], reason: call.body['reason'] }, call.adminId, call.now);
  if (!result.ok) return refuse(result.refusal.status, result.refusal.code, result.refusal.message);
  const { order, before } = result;
  await call.audit({
    action: 'admin.order.refunded', targetType: 'order', targetId: order.id,
    detail: { refundUsdCents: order.refundUsdCents, reason: order.refundReason, membersUpdated: result.members },
    before: orderFacts(before), after: orderFacts(order),
  });
  await call.audit({ action: 'admin.user.plan-changed', targetType: 'user', targetId: order.userId, detail: { byOrder: order.reference }, after: { plan: 'free', planSeats: null, planEndsAt: null } });
  sendLater(call, order.buyerEmail, orderRefundedEmail(order));
  return json({ order });
}
