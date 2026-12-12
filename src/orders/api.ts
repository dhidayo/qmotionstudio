import type { Billing } from '../plans/catalogue';
import type { Plan } from '../entitlements/plan';
import type { OrderField, OrderStatus } from './order';
import type { MemberRole, TeamRole } from './teamRoles';

/**
 * The page's side of orders and teams (D-190): the calls to `/api/orders`
 * and `/api/team` (server/orders/routes.ts), with plain-English answers.
 * Every change is sent as JSON from this site, which the server checks.
 */

export type PublicOrder = {
  readonly reference: string;
  readonly status: OrderStatus;
  readonly createdAt: number;
  readonly plan: 'pro' | 'team';
  readonly seats: number | null;
  readonly custom: boolean;
  readonly billing: Billing;
  readonly extraStorageBlocks: number;
  readonly storageGb: number;
  readonly usdCents: number;
  readonly currency: string;
  readonly currencyAmount: number;
  readonly buyerName: string;
  readonly buyerEmail: string;
  readonly paidAt: number | null;
  readonly periodEndsAt: number | null;
  readonly refundUsdCents: number | null;
};

export type PublicPayment =
  | { readonly ready: true; readonly currency: string; readonly lines: readonly { readonly label: string; readonly value: string }[] }
  | { readonly ready: false; readonly currency: string; readonly message: string };

export type QuoteSummary = {
  readonly id: string;
  readonly people: number;
  readonly billing: Billing;
  readonly storageGb: number;
  readonly usdCents: number;
  readonly orderableUntil: number;
};

export type TeamMember = {
  readonly userId: string;
  readonly email: string;
  readonly name: string;
  readonly joinedAt: number;
  readonly role: MemberRole;
  /** Kept on the team by the company domain lock (D-201). */
  readonly locked: boolean;
  /** Their picture's address (D-204); absent or null for the default avatar. */
  readonly image?: string | null;
};
export type TeamInvite = { readonly id: string; readonly email: string; readonly createdAt: number; readonly expiresAt: number; readonly role: MemberRole };
export type TeamDomainState = {
  readonly domain: string;
  readonly verifiedAt: number | null;
  readonly lockMembers: boolean;
  readonly createdAt: number;
  readonly checkedAt: number | null;
};
export type Team = {
  readonly ownerId: string;
  readonly ownerEmail: string;
  readonly ownerName: string;
  /** The owner's picture's address (D-204); absent or null for the default avatar. */
  readonly ownerImage?: string | null;
  readonly active: boolean;
  readonly seats: number;
  /** The renewal date: the owner's to see; null for an admin (D-201). */
  readonly endsAt: number | null;
  readonly members: readonly TeamMember[];
  readonly invites: readonly TeamInvite[];
  readonly used: number;
  readonly domain: TeamDomainState | null;
};
/** Who the signed-in account is on a team (server/orders/team.ts `TeamContext`). */
export type TeamContext = { readonly ownerId: string; readonly role: TeamRole; readonly active: boolean; readonly endsAt: number | null };
export type ReturnPlan = { readonly plan: Plan; readonly seats: number | null; readonly endsAt: number | null };
export type Membership = {
  readonly ownerId: string;
  readonly ownerEmail: string;
  readonly ownerName: string;
  readonly joinedAt: number;
  readonly role: MemberRole;
  readonly active: boolean;
  readonly endsAt: number | null;
  /** The company domain keeping this member on the team, or null when they may leave. */
  readonly lockedBy: string | null;
  readonly returnsTo: ReturnPlan;
};
export type DomainSetup = {
  readonly ownDomain: string | null;
  readonly publicProvider: boolean;
  readonly record: { readonly name: string; readonly value: string } | null;
};
/** What `/api/team` answers, and every team change after it (D-201). */
export type TeamAnswer = {
  readonly context: TeamContext | null;
  readonly team: Team | null;
  readonly membership: Membership | null;
  readonly domainSetup: DomainSetup | null;
  /** Everyone on the team and their role (D-205), for every member's People; absent from older answers. */
  readonly people?: readonly RosterPerson[] | null;
};
/** One of the team's people (server/cloud/team.ts `teamRoster`). */
export type RosterPerson = {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly image?: string | null;
  readonly role: TeamRole;
};
export type InvitePreview =
  | { readonly state: 'open'; readonly ownerName: string; readonly ownerEmail: string; readonly email: string; readonly expiresAt: number; readonly role: MemberRole }
  | { readonly state: 'expired' | 'used' | 'unknown' };

export type Result<T> =
  | { readonly ok: true; readonly data: T }
  | {
      readonly ok: false;
      readonly status: number;
      readonly code: string;
      readonly message: string;
      readonly problems?: Partial<Record<OrderField, string>>;
      readonly usdCents?: number;
    };

async function send<T>(path: string, init: RequestInit = {}): Promise<Result<T>> {
  let response: Response;
  try {
    const headers = new Headers(init.headers);
    headers.set('Accept', 'application/json');
    response = await fetch(path, { credentials: 'same-origin', ...init, headers });
  } catch {
    return { ok: false, status: 0, code: 'OFFLINE', message: navigator.onLine ? 'We could not reach the server. Check your connection and try again.' : 'You are offline. Connect to the internet and try again.' };
  }
  const type = response.headers.get('Content-Type') ?? '';
  if (!type.includes('application/json')) {
    return { ok: false, status: response.status, code: 'UNAVAILABLE', message: 'Ordering is not open yet. Nothing has been ordered or charged.' };
  }
  let body: unknown;
  try { body = await response.json(); } catch { body = null; }
  if (response.ok) return { ok: true, data: body as T };
  const b = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  return {
    ok: false,
    status: response.status,
    code: typeof b['code'] === 'string' ? b['code'] : 'ERROR',
    message: typeof b['message'] === 'string' ? b['message'] : 'That did not work. Please try again.',
    ...(typeof b['problems'] === 'object' && b['problems'] !== null ? { problems: b['problems'] } : {}),
    ...(typeof b['usdCents'] === 'number' ? { usdCents: b['usdCents'] } : {}),
  };
}

function post<T>(path: string, body: unknown, headers: Record<string, string> = {}): Promise<Result<T>> {
  return send<T>(path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
}

export function placeOrder(body: Record<string, unknown>, captcha: string): Promise<Result<{ order: PublicOrder; payment: PublicPayment }>> {
  return post('/api/orders', body, { 'x-captcha-response': captcha });
}

export function fetchOrder(reference: string): Promise<Result<{ order: PublicOrder; payment: PublicPayment }>> {
  return send(`/api/orders/${encodeURIComponent(reference)}`);
}

export function fetchQuote(id: string): Promise<Result<{ quote: QuoteSummary }>> {
  return send(`/api/orders/quote/${encodeURIComponent(id)}`);
}

export function fetchTeam(): Promise<Result<TeamAnswer>> {
  return send('/api/team');
}

export function inviteToTeam(email: string, role: MemberRole): Promise<Result<TeamAnswer & { invite: TeamInvite }>> {
  return post('/api/team/invites', { email, role });
}

export function withdrawInvite(id: string): Promise<Result<TeamAnswer>> {
  return post(`/api/team/invites/${encodeURIComponent(id)}/revoke`, {});
}

export function removeFromTeam(userId: string): Promise<Result<TeamAnswer>> {
  return post(`/api/team/members/${encodeURIComponent(userId)}/remove`, {});
}

export function changeMemberRole(userId: string, role: MemberRole): Promise<Result<TeamAnswer>> {
  return post(`/api/team/members/${encodeURIComponent(userId)}/role`, { role });
}

export function leaveTeam(): Promise<Result<TeamAnswer & { returnsTo: ReturnPlan }>> {
  return post('/api/team/leave', {});
}

export function claimTeamDomain(): Promise<Result<TeamAnswer>> {
  return post('/api/team/domain/claim', {});
}

export function verifyTeamDomain(): Promise<Result<TeamAnswer>> {
  return post('/api/team/domain/verify', {});
}

export function setTeamDomainLock(lock: boolean): Promise<Result<TeamAnswer>> {
  return post('/api/team/domain/lock', { lock });
}

export function removeTeamDomain(): Promise<Result<TeamAnswer>> {
  return post('/api/team/domain/remove', {});
}

export function previewInvite(token: string): Promise<Result<{ invite: InvitePreview }>> {
  return send(`/api/team/invite?token=${encodeURIComponent(token)}`);
}

export function acceptInvite(token: string): Promise<Result<TeamAnswer>> {
  return post('/api/team/accept', { token });
}
