import { CONSENT_VERSION, checkOrderInput, normaliseReference } from '../../src/orders/order';
import { recordAudit } from '../audit';
import type { Auth } from '../auth';
import type { AppConfig } from '../config';
import type { EmailSender } from '../email/send';
import type { D1Database } from '../env';
import { loadCatalogue, type Email } from '../plans';
import { API_LIMITS, takeApiAllowance, type ApiLimit } from '../rateLimit';
import { verifyTurnstile } from '../turnstile';
import { getOwnOrder, ownOrders, type OrderRecord } from './db';
import { adminNewOrderEmail, orderPlacedEmail, teamInviteEmail, teamRemovedEmail } from './emails';
import { instructionsFor, type PaymentInstructions } from './payment';
import { placeOrder, quoteForOrder } from './service';
import {
  ACCEPT_REFUSALS, INVITE_REFUSALS, acceptInvite, createInvite, membershipOf, previewInvite, removeMember, revokeInvite, teamOf,
} from './team';

/**
 * The buyer's side of orders, and team seats (D-190):
 *
 *   POST /api/orders                        place an order (signed in, Turnstile, limited)
 *   GET  /api/orders                        the signed-in account's orders
 *   GET  /api/orders/:reference             one of them, with how to pay
 *   GET  /api/orders/quote/:id              a saved custom quote's price, for its order link
 *   GET  /api/team                          the team this account owns, or the one it is in
 *   POST /api/team/invites                  invite someone by email (owner)
 *   POST /api/team/invites/:id/revoke       withdraw an invitation (owner)
 *   POST /api/team/members/:id/remove       take someone off the team (owner)
 *   GET  /api/team/invite?token=…           what an invitation link is for
 *   POST /api/team/accept                   take up an invitation
 *
 * Every change must come from the site itself as JSON, like the admin's.
 * Prices are always the server's: the browser's figure is only compared.
 */

export type OrdersDeps = {
  readonly db: D1Database;
  readonly auth: Auth;
  readonly config: AppConfig;
  readonly now: number;
  readonly fetch: typeof fetch;
  readonly ip: string | null;
  readonly sender: EmailSender;
  readonly waitUntil: (promise: Promise<unknown>) => void;
  readonly log: (line: string) => void;
};

function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra } });
}

const refuse = (status: number, code: string, message: string, extra: Record<string, unknown> = {}): Response => json({ code, message, ...extra }, status);

/** What the buyer is shown of their order: never who in the team handled it. */
export function publicOrder(order: OrderRecord): Record<string, unknown> {
  return {
    reference: order.reference,
    status: order.status,
    createdAt: order.createdAt,
    plan: order.plan,
    seats: order.seats,
    custom: order.quoteId !== null,
    billing: order.billing,
    extraStorageBlocks: order.extraStorageBlocks,
    storageGb: order.storageGb,
    usdCents: order.usdCents,
    currency: order.currency,
    currencyAmount: order.currencyAmount,
    buyerName: order.buyerName,
    buyerEmail: order.buyerEmail,
    paidAt: order.paidAt,
    periodEndsAt: order.periodEndsAt,
    refundUsdCents: order.refundUsdCents,
  };
}

export type PublicPayment =
  | { readonly ready: true; readonly currency: string; readonly lines: readonly { readonly label: string; readonly value: string }[] }
  | { readonly ready: false; readonly currency: string; readonly message: string };

function publicPayment(pay: PaymentInstructions): PublicPayment {
  if (!pay.ready) return pay;
  const d = pay.details;
  const lines = [
    { label: 'Bank', value: d.bankName },
    { label: 'Account name', value: d.accountName },
    ...(d.accountNumber === undefined ? [] : [{ label: 'Account number', value: d.accountNumber }]),
    ...(d.iban === undefined ? [] : [{ label: 'IBAN', value: d.iban }]),
    ...(d.sortCode === undefined ? [] : [{ label: 'Sort code', value: d.sortCode }]),
    ...(d.swift === undefined ? [] : [{ label: 'SWIFT', value: d.swift }]),
  ];
  return { ready: true, currency: pay.currency, lines };
}

/** A change from another site, or not as JSON, is refused. */
function sameSite(request: Request, config: AppConfig): boolean {
  const origin = request.headers.get('Origin');
  const type = request.headers.get('Content-Type') ?? '';
  return origin !== null && config.origins.includes(origin) && type.toLowerCase().startsWith('application/json');
}

async function body(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const parsed = await request.json() as unknown;
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

async function limited(deps: OrdersDeps, limit: ApiLimit, who: string): Promise<Response | null> {
  const verdict = await takeApiAllowance(deps.db, limit, who, deps.now);
  if (verdict.allowed) return null;
  return json({ code: 'TOO_MANY_REQUESTS', message: 'Too many tries. Wait a while, then try again.' }, 429, { 'Retry-After': String(verdict.retryAfterSeconds) });
}

function sendLater(deps: OrdersDeps, to: string, email: Email, what: string): void {
  deps.waitUntil(deps.sender.send({ to, ...email }).catch((error: unknown) => {
    deps.log(`Could not send ${what}: ${error instanceof Error ? error.message : 'unknown error'}`);
  }));
}

type SessionUser = { readonly id: string; readonly email: string; readonly name: string };

async function signedIn(deps: OrdersDeps, request: Request): Promise<SessionUser | null> {
  const session = await deps.auth.api.getSession({ headers: request.headers });
  return session === null ? null : { id: session.user.id, email: session.user.email, name: session.user.name };
}

/* ── Orders ─────────────────────────────────────────────────────────────── */

async function postOrder(request: Request, deps: OrdersDeps): Promise<Response> {
  const user = await signedIn(deps, request);
  if (user === null) return refuse(401, 'UNAUTHORIZED', 'Sign in to place an order.');
  if (!sameSite(request, deps.config)) return refuse(403, 'FORBIDDEN', 'Orders are placed from the order form only.');
  // Per visitor and per account, before anything costs more than a query.
  const byIp = await limited(deps, API_LIMITS.orderIp, deps.ip ?? 'unknown');
  if (byIp) return byIp;
  const byAccount = await limited(deps, API_LIMITS.orderAccount, user.id);
  if (byAccount) return byAccount;
  const verdict = await verifyTurnstile({
    secret: deps.config.turnstileSecret,
    token: request.headers.get('x-captcha-response'),
    ip: deps.ip,
    dev: deps.config.dev,
    hostnames: deps.config.origins.map((origin) => new URL(origin).hostname),
  });
  if (!verdict.ok) return refuse(403, 'CAPTCHA_FAILED', 'We could not check that a person sent this. Please try again.');
  const given = await body(request);
  if (given === null) return refuse(400, 'BAD_REQUEST', 'Send the order as JSON.');
  const checked = checkOrderInput(given, await loadCatalogue(deps.db));
  if (!checked.ok) return refuse(400, 'INVALID', 'Some answers need another look.', { problems: checked.problems });

  const placed = await placeOrder(deps.db, user, checked.input, deps.fetch, deps.now);
  if (!placed.ok) return refuse(placed.refusal.status, placed.refusal.code, placed.refusal.message, placed.refusal.extra ?? {});
  const order = placed.order;
  await recordAudit(deps.db, {
    action: 'order.placed', actorId: user.id, targetType: 'order', targetId: order.id, ip: deps.ip,
    after: { reference: order.reference, plan: order.plan, seats: order.seats, billing: order.billing, usdCents: order.usdCents, currency: order.currency },
    detail: { consentVersion: CONSENT_VERSION, productNews: order.consentNews },
  }, deps.now);
  const pay = instructionsFor(order.currency, deps.config.paymentDetails);
  sendLater(deps, order.buyerEmail, orderPlacedEmail(order, pay, deps.config.appUrl), 'an order email');
  for (const admin of deps.config.adminEmails) {
    sendLater(deps, admin, adminNewOrderEmail(order, user.email, deps.config.appUrl), 'an admin order email');
  }
  return json({ order: publicOrder(order), payment: publicPayment(pay) }, 201);
}

async function getOrders(request: Request, deps: OrdersDeps): Promise<Response> {
  const user = await signedIn(deps, request);
  if (user === null) return refuse(401, 'UNAUTHORIZED', 'Sign in to see your orders.');
  return json({ orders: (await ownOrders(deps.db, user.id)).map(publicOrder) });
}

async function getOneOrder(request: Request, deps: OrdersDeps, reference: string): Promise<Response> {
  const user = await signedIn(deps, request);
  if (user === null) return refuse(401, 'UNAUTHORIZED', 'Sign in to see your order.');
  const ref = normaliseReference(reference);
  const order = ref === null ? null : await getOwnOrder(deps.db, ref, user.id);
  if (order === null) return refuse(404, 'ORDER_NOT_FOUND', 'There is no order with that reference on this account.');
  return json({ order: publicOrder(order), payment: publicPayment(instructionsFor(order.currency, deps.config.paymentDetails)) });
}

async function getQuote(deps: OrdersDeps, id: string): Promise<Response> {
  const busy = await limited(deps, API_LIMITS.lookup, deps.ip ?? 'unknown');
  if (busy) return busy;
  const quote = /^[0-9a-f-]{36}$/.test(id) ? await quoteForOrder(deps.db, id, deps.now) : null;
  if (quote === null) return refuse(404, 'QUOTE_NOT_FOUND', 'This quote has expired or does not exist. Ask us for a new one.');
  return json({ quote });
}

/* ── Teams ──────────────────────────────────────────────────────────────── */

function inviteLink(appUrl: string, token: string): string {
  return `${appUrl.replace(/\/+$/, '')}/team?invite=${encodeURIComponent(token)}`;
}

async function getTeam(request: Request, deps: OrdersDeps): Promise<Response> {
  const user = await signedIn(deps, request);
  if (user === null) return refuse(401, 'UNAUTHORIZED', 'Sign in to see your team.');
  const [team, membership] = await Promise.all([teamOf(deps.db, user.id, deps.now), membershipOf(deps.db, user.id)]);
  return json({ team, membership });
}

async function teamChange(request: Request, deps: OrdersDeps, run: (user: SessionUser, given: Record<string, unknown>) => Promise<Response>): Promise<Response> {
  const user = await signedIn(deps, request);
  if (user === null) return refuse(401, 'UNAUTHORIZED', 'Sign in first.');
  if (!sameSite(request, deps.config)) return refuse(403, 'FORBIDDEN', 'Changes are made from the team page only.');
  const busy = await limited(deps, API_LIMITS.team, user.id);
  if (busy) return busy;
  const given = await body(request);
  if (given === null) return refuse(400, 'BAD_REQUEST', 'Send JSON.');
  return run(user, given);
}

export async function handleOrdersApi(request: Request, deps: OrdersDeps): Promise<Response | null> {
  const path = new URL(request.url).pathname.replace(/\/+$/, '');
  const method = request.method;
  const parts = path.split('/').slice(2);
  // parts: ['orders', …] or ['team', …]
  if (parts[0] === 'orders') {
    if (parts.length === 1) {
      if (method === 'POST') return postOrder(request, deps);
      if (method === 'GET') return getOrders(request, deps);
      return refuse(405, 'METHOD_NOT_ALLOWED', 'That method is not used here.');
    }
    if (parts.length === 3 && parts[1] === 'quote' && method === 'GET') return getQuote(deps, parts[2] ?? '');
    if (parts.length === 2 && method === 'GET') return getOneOrder(request, deps, decodeURIComponent(parts[1] ?? ''));
    return refuse(404, 'NOT_FOUND', 'There is nothing here.');
  }
  if (parts[0] !== 'team') return null;

  if (parts.length === 1 && method === 'GET') return getTeam(request, deps);
  if (parts.length === 2 && parts[1] === 'invite' && method === 'GET') {
    const busy = await limited(deps, API_LIMITS.lookup, deps.ip ?? 'unknown');
    if (busy) return busy;
    return json({ invite: await previewInvite(deps.db, new URL(request.url).searchParams.get('token') ?? '', deps.now) });
  }
  if (method !== 'POST') return refuse(404, 'NOT_FOUND', 'There is nothing here.');

  if (parts.length === 2 && parts[1] === 'invites') {
    return teamChange(request, deps, async (user, given) => {
      const result = await createInvite(deps.db, user.id, typeof given['email'] === 'string' ? given['email'] : '', deps.now);
      if (!result.ok) return refuse(result.reason === 'bad-email' ? 400 : 409, result.reason.toUpperCase().replace(/-/g, '_'), INVITE_REFUSALS[result.reason]);
      await recordAudit(deps.db, { action: 'team.invited', actorId: user.id, targetType: 'invite', targetId: result.invite.id, ip: deps.ip, after: { seatsUsed: result.team.used + 1, seats: result.team.seats } }, deps.now);
      sendLater(deps, result.invite.email, teamInviteEmail({ ownerName: user.name, ownerEmail: user.email, link: inviteLink(deps.config.appUrl, result.token), expiresAt: result.invite.expiresAt }), 'an invitation');
      return json({ invite: result.invite, team: await teamOf(deps.db, user.id, deps.now) }, 201);
    });
  }
  if (parts.length === 4 && parts[1] === 'invites' && parts[3] === 'revoke') {
    return teamChange(request, deps, async (user) => {
      const id = parts[2] ?? '';
      if (!await revokeInvite(deps.db, user.id, id, deps.now)) return refuse(404, 'INVITE_NOT_FOUND', 'That invitation is not waiting any more.');
      await recordAudit(deps.db, { action: 'team.invite-withdrawn', actorId: user.id, targetType: 'invite', targetId: id, ip: deps.ip }, deps.now);
      return json({ team: await teamOf(deps.db, user.id, deps.now) });
    });
  }
  if (parts.length === 4 && parts[1] === 'members' && parts[3] === 'remove') {
    return teamChange(request, deps, async (user) => {
      const memberId = parts[2] ?? '';
      const member = await deps.db.prepare('SELECT email FROM "user" WHERE id = ?').bind(memberId).first<{ email: string }>();
      if (!await removeMember(deps.db, user.id, memberId, deps.now)) return refuse(404, 'MEMBER_NOT_FOUND', 'That person is not on your team.');
      await recordAudit(deps.db, { action: 'team.member-removed', actorId: user.id, targetType: 'user', targetId: memberId, ip: deps.ip, before: { team: user.id }, after: { team: null, plan: 'free' } }, deps.now);
      if (member !== null) sendLater(deps, member.email, teamRemovedEmail({ ownerName: user.name, ownerEmail: user.email }), 'a team email');
      return json({ team: await teamOf(deps.db, user.id, deps.now) });
    });
  }
  if (parts.length === 2 && parts[1] === 'accept') {
    return teamChange(request, deps, async (user, given) => {
      const result = await acceptInvite(deps.db, typeof given['token'] === 'string' ? given['token'] : '', user, deps.now);
      if (!result.ok) return refuse(result.reason === 'unknown' ? 404 : 409, result.reason.toUpperCase().replace(/-/g, '_'), ACCEPT_REFUSALS[result.reason]);
      await recordAudit(deps.db, { action: 'team.joined', actorId: user.id, targetType: 'user', targetId: user.id, ip: deps.ip, after: { team: result.ownerId, plan: 'team' } }, deps.now);
      return json({ membership: await membershipOf(deps.db, user.id) });
    });
  }
  return refuse(404, 'NOT_FOUND', 'There is nothing here.');
}
