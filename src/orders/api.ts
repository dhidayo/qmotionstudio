import type { Billing } from '../plans/catalogue';
import type { OrderField, OrderStatus } from './order';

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

export type TeamMember = { readonly userId: string; readonly email: string; readonly name: string; readonly joinedAt: number };
export type TeamInvite = { readonly id: string; readonly email: string; readonly createdAt: number; readonly expiresAt: number };
export type Team = {
  readonly ownerId: string;
  readonly ownerEmail: string;
  readonly ownerName: string;
  readonly active: boolean;
  readonly seats: number;
  readonly endsAt: number | null;
  readonly members: readonly TeamMember[];
  readonly invites: readonly TeamInvite[];
  readonly used: number;
};
export type Membership = { readonly ownerId: string; readonly ownerEmail: string; readonly ownerName: string; readonly joinedAt: number };
export type InvitePreview =
  | { readonly state: 'open'; readonly ownerName: string; readonly ownerEmail: string; readonly email: string; readonly expiresAt: number }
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

export function fetchTeam(): Promise<Result<{ team: Team | null; membership: Membership | null }>> {
  return send('/api/team');
}

export function inviteToTeam(email: string): Promise<Result<{ team: Team }>> {
  return post('/api/team/invites', { email });
}

export function withdrawInvite(id: string): Promise<Result<{ team: Team }>> {
  return post(`/api/team/invites/${encodeURIComponent(id)}/revoke`, {});
}

export function removeFromTeam(userId: string): Promise<Result<{ team: Team }>> {
  return post(`/api/team/members/${encodeURIComponent(userId)}/remove`, {});
}

export function previewInvite(token: string): Promise<Result<{ invite: InvitePreview }>> {
  return send(`/api/team/invite?token=${encodeURIComponent(token)}`);
}

export function acceptInvite(token: string): Promise<Result<{ membership: Membership }>> {
  return post('/api/team/accept', { token });
}
