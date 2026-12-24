import { readJsonObject } from '../jsonBody';
import { CONSENT_VERSION, checkOrderInput, normaliseReference } from '../../src/orders/order';
import { teamRoster, type RosterPerson } from '../cloud/team';
import { recordAudit } from '../audit';
import type { Auth } from '../auth';
import type { AppConfig } from '../config';
import type { EmailSender } from '../email/send';
import type { D1Database } from '../env';
import { loadCatalogue, type Email } from '../plans';
import { API_LIMITS, takeApiAllowance, type ApiLimit } from '../rateLimit';
import { verifyTurnstile } from '../turnstile';
import { getOwnOrder, ownOrders, type OrderRecord } from './db';
import { emailDomain, isPublicEmailDomain } from '../../src/orders/teamDomain';
import { ROLE_LABELS, can, parseMemberRole } from '../../src/orders/teamRoles';
import { adminNewOrderEmail, orderPlacedEmail, teamInviteEmail, teamLeftEmail, teamRemovedEmail } from './emails';
import { instructionsFor, type PaymentInstructions } from './payment';
import { placeOrder, quoteForOrder } from './service';
import {
  ACCEPT_REFUSALS, INVITE_REFUSALS, acceptInvite, changeRole, createInvite, memberLeave, membershipOf, previewInvite, removeMember, revokeInvite,
  teamContextOf, teamOf, type ManageRefusal, type Membership, type Team, type TeamContext,
} from './team';
import {
  DOMAIN_REFUSALS, claimDomain, dnsOverHttps, domainRecordOf, removeDomain, setDomainLock, verifyDomain, type DomainRefusal, type TxtLookup,
} from './teamDomain';

/**
 * The buyer's side of orders, and team seats (D-190):
 *
 *   POST /api/orders                        place an order (signed in, Turnstile, limited)
 *   GET  /api/orders                        the signed-in account's orders
 *   GET  /api/orders/:reference             one of them, with how to pay
 *   GET  /api/orders/quote/:id              a saved custom quote's price, for its order link
 *   GET  /api/team                          the team this account owns, or the one it is in
 *   POST /api/team/invites                  invite someone by email, with a role (owner, admin)
 *   POST /api/team/invites/:id/revoke       withdraw an invitation (owner, admin)
 *   POST /api/team/members/:id/remove       take someone off the team (owner, admin)
 *   POST /api/team/members/:id/role         change someone's role (owner, admin)
 *   POST /api/team/leave                    leave the team (a member, unless the domain lock holds them)
 *   POST /api/team/domain/claim             claim the owner's own email domain (owner)
 *   POST /api/team/domain/verify            check its DNS TXT record (owner; limited)
 *   POST /api/team/domain/lock              keep members on the domain, or not (owner)
 *   POST /api/team/domain/remove            give the domain up (owner)
 *   GET  /api/team/invite?token=…           what an invitation link is for
 *   POST /api/team/accept                   take up an invitation
 *
 * Every team change asks the caller's role on the server, with the shared
 * `can()` (src/orders/teamRoles.ts, D-201); what the page offers is never
 * trusted.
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
  /** DNS TXT lookups for the domain check (D-201); Cloudflare's DNS over HTTPS through `fetch` unless given. */
  readonly lookupTxt?: TxtLookup;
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

/** The body as a JSON object, read only up to a few kilobytes; null for anything else. */
async function body(request: Request): Promise<Record<string, unknown> | null> {
  const read = await readJsonObject(request);
  return read.ok ? read.value : null;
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

/** The team as a member of it may see it: billing (the renewal date) is the owner's alone. */
function teamFor(team: Team, context: TeamContext): Team {
  return can(context.role, 'see-billing') ? team : { ...team, endsAt: null };
}

export type TeamAnswer = {
  readonly context: TeamContext | null;
  /** The team, for its owner and admins; null for editors, viewers and anyone on no team. */
  readonly team: Team | null;
  /** The team this account is on as a member, or null. */
  readonly membership: Membership | null;
  /** The owner's company domain, set up (D-201): theirs alone, since it holds the record's token. */
  readonly domainSetup: { readonly ownDomain: string | null; readonly publicProvider: boolean; readonly record: { readonly name: string; readonly value: string } | null } | null;
  /**
   * Everyone on the team and their role (D-205), for the People section every
   * member has, read only: the same people, names, addresses and pictures
   * as a design's mentions. Null for anyone on no team.
   */
  readonly people: readonly RosterPerson[] | null;
};

/** What `/api/team` answers, and every team change after it. */
async function teamAnswer(deps: OrdersDeps, user: SessionUser): Promise<TeamAnswer> {
  const context = await teamContextOf(deps.db, user.id, deps.now);
  if (context === null) return { context: null, team: null, membership: null, domainSetup: null, people: null };
  const [team, membership, people] = await Promise.all([
    can(context.role, 'invite') ? teamOf(deps.db, context.ownerId, deps.now) : Promise.resolve(null),
    context.role === 'owner' ? Promise.resolve(null) : membershipOf(deps.db, user.id, deps.now),
    teamRoster(deps.db, context.ownerId),
  ]);
  let domainSetup: TeamAnswer['domainSetup'] = null;
  if (can(context.role, 'manage-domain')) {
    const own = emailDomain(user.email);
    domainSetup = { ownDomain: own, publicProvider: own !== null && isPublicEmailDomain(own), record: await domainRecordOf(deps.db, context.ownerId) };
  }
  return { context, team: team === null ? null : teamFor(team, context), membership, domainSetup, people };
}

async function getTeam(request: Request, deps: OrdersDeps): Promise<Response> {
  const user = await signedIn(deps, request);
  if (user === null) return refuse(401, 'UNAUTHORIZED', 'Sign in to see your team.');
  return json(await teamAnswer(deps, user));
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

const code = (reason: string): string => reason.toUpperCase().replace(/-/g, '_');

const MANAGE_REFUSALS: Readonly<Record<ManageRefusal, { readonly status: number; readonly message: string }>> = {
  'not-allowed': { status: 403, message: 'Your role on the team does not allow that. Only the owner can change or remove an admin.' },
  'not-found': { status: 404, message: 'That person is not on your team.' },
  'bad-role': { status: 400, message: 'Choose admin, editor or viewer.' },
};

function domainRefused(reason: DomainRefusal): Response {
  const status = reason === 'lookup-failed' ? 502 : reason === 'no-record' || reason === 'taken' || reason === 'not-verified' || reason === 'no-claim' ? 409 : 400;
  return refuse(status, code(reason), DOMAIN_REFUSALS[reason]);
}

/** The owner's own user row's name and email, for emails sent on the team's behalf. */
async function personOf(deps: OrdersDeps, id: string): Promise<{ email: string; name: string } | null> {
  return deps.db.prepare('SELECT email, name FROM "user" WHERE id = ?').bind(id).first<{ email: string; name: string }>();
}

/** The domain routes: the owner only, whatever the page shows. */
async function domainChange(request: Request, deps: OrdersDeps, action: string): Promise<Response> {
  return teamChange(request, deps, async (user, given) => {
    const context = await teamContextOf(deps.db, user.id, deps.now);
    if (context === null || !can(context.role, 'manage-domain')) return refuse(403, 'NOT_ALLOWED', 'Only the team’s owner can set up the company domain.');
    const audit = (name: string, after: Record<string, string | number | boolean | null>): Promise<void> =>
      recordAudit(deps.db, { action: name, actorId: user.id, targetType: 'team', targetId: context.ownerId, ip: deps.ip, after }, deps.now);
    if (action === 'claim') {
      const requested = typeof given['domain'] === 'string' ? given['domain'] : null;
      const result = await claimDomain(deps.db, user, requested, deps.now);
      if (!result.ok) return domainRefused(result.reason);
      if (result.changed) await audit('team.domain-claimed', { domain: result.domain.domain });
      return json(await teamAnswer(deps, user));
    }
    if (action === 'verify') {
      const busy = await limited(deps, API_LIMITS.domainVerify, user.id);
      if (busy) return busy;
      const before = (await teamAnswer(deps, user)).team?.domain ?? null;
      const result = await verifyDomain(deps.db, context.ownerId, deps.lookupTxt ?? dnsOverHttps(deps.fetch), deps.now);
      if (!result.ok) return domainRefused(result.reason);
      if (before?.verifiedAt === null) await audit('team.domain-verified', { domain: result.domain.domain });
      return json(await teamAnswer(deps, user));
    }
    if (action === 'lock') {
      if (typeof given['lock'] !== 'boolean') return refuse(400, 'BAD_REQUEST', 'Say whether to keep members on the team: true or false.');
      const result = await setDomainLock(deps.db, context.ownerId, given['lock']);
      if (!result.ok) return domainRefused(result.reason);
      if (result.changed) await audit(given['lock'] ? 'team.domain-locked' : 'team.domain-unlocked', { domain: result.domain.domain, lockMembers: given['lock'] });
      return json(await teamAnswer(deps, user));
    }
    if (action === 'remove') {
      const had = (await teamAnswer(deps, user)).team?.domain ?? null;
      if (await removeDomain(deps.db, context.ownerId)) await audit('team.domain-removed', { domain: had?.domain ?? null });
      return json(await teamAnswer(deps, user));
    }
    return refuse(404, 'NOT_FOUND', 'There is nothing here.');
  });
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
      const role = given['role'] === undefined ? null : parseMemberRole(given['role']);
      if (given['role'] !== undefined && role === null) return refuse(400, 'BAD_ROLE', 'Choose admin, editor or viewer.');
      const result = await createInvite(deps.db, user.id, typeof given['email'] === 'string' ? given['email'] : '', role, deps.now);
      if (!result.ok) {
        const status = result.reason === 'bad-email' || result.reason === 'bad-role' ? 400 : result.reason === 'not-allowed' ? 403 : 409;
        // Before D-201 only an owner could invite, and anyone else heard NOT_OWNER: kept for them.
        return refuse(status, result.reason === 'not-allowed' ? 'NOT_OWNER' : code(result.reason), INVITE_REFUSALS[result.reason]);
      }
      await recordAudit(deps.db, {
        action: 'team.invited', actorId: user.id, targetType: 'invite', targetId: result.invite.id, ip: deps.ip,
        after: { seatsUsed: result.team.used + 1, seats: result.team.seats, role: result.invite.role, team: result.team.ownerId },
      }, deps.now);
      sendLater(deps, result.invite.email, teamInviteEmail({
        ownerName: result.team.ownerName, ownerEmail: result.team.ownerEmail, inviterName: user.name, inviterEmail: user.email,
        roleLabel: ROLE_LABELS[result.invite.role], link: inviteLink(deps.config.appUrl, result.token), expiresAt: result.invite.expiresAt,
      }), 'an invitation');
      return json({ invite: result.invite, ...await teamAnswer(deps, user) }, 201);
    });
  }
  if (parts.length === 4 && parts[1] === 'invites' && parts[3] === 'revoke') {
    return teamChange(request, deps, async (user) => {
      const id = parts[2] ?? '';
      const result = await revokeInvite(deps.db, user.id, id, deps.now);
      if (!result.ok) {
        return result.reason === 'not-found'
          ? refuse(404, 'INVITE_NOT_FOUND', 'That invitation is not waiting any more.')
          : refuse(403, 'NOT_ALLOWED', 'Your role on the team does not allow withdrawing that invitation.');
      }
      await recordAudit(deps.db, { action: 'team.invite-withdrawn', actorId: user.id, targetType: 'invite', targetId: id, ip: deps.ip, after: { team: result.ownerId } }, deps.now);
      return json(await teamAnswer(deps, user));
    });
  }
  if (parts.length === 4 && parts[1] === 'members' && parts[3] === 'remove') {
    return teamChange(request, deps, async (user) => {
      const memberId = parts[2] ?? '';
      const member = await personOf(deps, memberId);
      const result = await removeMember(deps.db, user.id, memberId, deps.now);
      if (!result.ok) return refuse(MANAGE_REFUSALS[result.reason].status, result.reason === 'not-found' ? 'MEMBER_NOT_FOUND' : code(result.reason), MANAGE_REFUSALS[result.reason].message);
      await recordAudit(deps.db, {
        action: 'team.member-removed', actorId: user.id, targetType: 'user', targetId: memberId, ip: deps.ip,
        before: { team: result.ownerId, role: result.role }, after: { team: null, plan: result.returnsTo.plan },
      }, deps.now);
      const owner = await personOf(deps, result.ownerId);
      if (member !== null && owner !== null) {
        sendLater(deps, member.email, teamRemovedEmail({ ownerName: owner.name, ownerEmail: owner.email, returnsTo: result.returnsTo }), 'a team email');
      }
      return json(await teamAnswer(deps, user));
    });
  }
  if (parts.length === 4 && parts[1] === 'members' && parts[3] === 'role') {
    return teamChange(request, deps, async (user, given) => {
      const memberId = parts[2] ?? '';
      const result = await changeRole(deps.db, user.id, memberId, parseMemberRole(given['role']), deps.now);
      if (!result.ok) return refuse(MANAGE_REFUSALS[result.reason].status, result.reason === 'not-found' ? 'MEMBER_NOT_FOUND' : code(result.reason), MANAGE_REFUSALS[result.reason].message);
      if (result.from !== result.to) {
        await recordAudit(deps.db, {
          action: 'team.role-changed', actorId: user.id, targetType: 'user', targetId: memberId, ip: deps.ip,
          before: { team: result.ownerId, role: result.from }, after: { team: result.ownerId, role: result.to },
        }, deps.now);
      }
      return json(await teamAnswer(deps, user));
    });
  }
  if (parts.length === 2 && parts[1] === 'leave') {
    return teamChange(request, deps, async (user) => {
      const result = await memberLeave(deps.db, user.id, deps.now);
      if (!result.ok) return refuse(result.reason === 'not-member' ? 404 : 409, code(result.reason), result.message);
      await recordAudit(deps.db, {
        action: 'team.left', actorId: user.id, targetType: 'user', targetId: user.id, ip: deps.ip,
        before: { team: result.ownerId, role: result.role }, after: { team: null, plan: result.returnsTo.plan },
      }, deps.now);
      const owner = await personOf(deps, result.ownerId);
      if (owner !== null) sendLater(deps, owner.email, teamLeftEmail({ memberName: user.name, memberEmail: user.email, appUrl: deps.config.appUrl }), 'a team email');
      return json({ returnsTo: result.returnsTo, ...await teamAnswer(deps, user) });
    });
  }
  if (parts.length === 3 && parts[1] === 'domain' && ['claim', 'verify', 'lock', 'remove'].includes(parts[2] ?? '')) {
    return domainChange(request, deps, parts[2] ?? '');
  }
  if (parts.length === 2 && parts[1] === 'accept') {
    return teamChange(request, deps, async (user, given) => {
      const result = await acceptInvite(deps.db, typeof given['token'] === 'string' ? given['token'] : '', user, deps.now);
      if (!result.ok) return refuse(result.reason === 'unknown' ? 404 : 409, code(result.reason), ACCEPT_REFUSALS[result.reason]);
      await recordAudit(deps.db, {
        action: 'team.joined', actorId: user.id, targetType: 'user', targetId: user.id, ip: deps.ip,
        after: { team: result.ownerId, plan: 'team', role: result.role, keptPlan: result.keptPlan, endedTrial: result.endedTrial },
      }, deps.now);
      return json(await teamAnswer(deps, user));
    });
  }
  return refuse(404, 'NOT_FOUND', 'There is nothing here.');
}
