import { readFileSync } from 'node:fs';
import type { Page, Route } from '@playwright/test';
import type { Overview, SavedQuote, UserRow } from '../../server/adminData';
import type { AuditRecord } from '../../server/audit';
import type { OrderRecord } from '../../server/orders/db';
import type { Membership, Team } from '../../server/orders/team';
import type { TrialListing } from '../../server/plans';
import { DEFAULT_CATALOGUE, OVERRIDE_KEYS } from '../../src/plans/catalogue';
import { RATES_ATTRIBUTION } from '../../src/plans/currency';
import { DEFAULT_CALCULATOR_RATES, customQuote } from '../../src/plans/customQuote';

/**
 * A stand-in for the admin API (D-189), for the specs that run against Vite
 * alone: the accessibility audit and the review pictures. A signed-in admin,
 * a few accounts, trials, prices and a log, all invented for the test and
 * all with example.test addresses. The real API is tested against
 * `wrangler dev` (tests/accounts/admin.spec.ts).
 */

export const FAKE_ADMIN_EMAIL = 'admin@example.test';
const DAY = 86_400_000;

function json(route: Route, status: number, body: unknown): Promise<void> {
  return route.fulfill({ status, contentType: 'application/json', headers: { 'Cache-Control': 'no-store' }, body: JSON.stringify(body) });
}

function user(n: number, now: number, over: Partial<UserRow> = {}): UserRow {
  return {
    id: `u${String(n)}`,
    email: `person${String(n)}@example.test`,
    name: '',
    plan: 'free',
    storedPlan: 'free',
    planEndsAt: null,
    planSeats: null,
    trial: 'none',
    trialEndsAt: null,
    createdAt: now - n * 2 * DAY,
    lastSignInAt: now - n * 3_600_000,
    banned: false,
    banReason: null,
    role: 'user',
    ...over,
  };
}

function rates(): unknown {
  const raw = JSON.parse(readFileSync('tests/fixtures/open-er-api-usd.json', 'utf8')) as { rates: Record<string, number>; time_last_update_unix: number };
  return { base: 'USD', rates: raw.rates, fetchedAt: Date.now() - 3_600_000, updatedAt: raw.time_last_update_unix * 1000 };
}

export type FakeAdminOptions = {
  readonly admin?: boolean;
  /** How the session was signed in (D-189): anything but a passkey keeps the console shut. */
  readonly method?: 'passkey' | 'email-code' | 'recovery';
  readonly passkeys?: number;
  readonly recoveryCodesLeft?: number;
};

/** Ten made-up codes in the real shape, for the codes-shown-once view. */
export const FAKE_RECOVERY_CODES = [
  'K7QM-2XPA-9RTD', 'B4WN-8HCE-3LFV', 'T9GX-5MZQ-7KPA', 'R2DJ-6YVB-4NWH', 'P8LC-3TQE-9XGM',
  'H5ZA-7RKW-2DUP', 'M3VF-9NJB-6CTL', 'W6QE-4GHX-8ZRA', 'E7UK-2PMD-5YBV', 'C9TN-6WLF-3QJS',
];

export async function fakeAdmin(page: Page, options: FakeAdminOptions = {}): Promise<void> {
  const now = Date.now();
  const admin = options.admin !== false;
  const method = options.method ?? 'passkey';
  const passkeyCount = options.passkeys ?? 2;
  const codesLeft = options.recoveryCodesLeft ?? 8;
  const users: UserRow[] = [
    user(1, now, { email: FAKE_ADMIN_EMAIL, id: 'admin', role: 'admin', name: 'The admin' }),
    user(2, now, { name: 'Ada Example', trial: 'active', trialEndsAt: now + 3 * DAY }),
    user(3, now, { plan: 'pro', storedPlan: 'pro', planEndsAt: now + 200 * DAY }),
    user(4, now, { plan: 'team', storedPlan: 'team', planSeats: 10, planEndsAt: null }),
    user(5, now, { banned: true, banReason: 'Spam reported by three people' }),
    user(6, now, { trial: 'ended', trialEndsAt: now - 12 * DAY }),
  ];
  const trials: TrialListing[] = [
    {
      userId: 'u2', email: 'person2@example.test', name: 'Ada Example', state: 'active', startedAt: now - 4 * DAY, endsAt: now + 3 * DAY,
      reminderSentAt: null, readOnlyUntil: null, settledAt: null, storedBytesAtEnd: null, graceWarned7At: null, graceWarned1At: null, graceClosedAt: null, graceOutcome: null,
    },
    {
      userId: 'u6', email: 'person6@example.test', name: null, state: 'ended', startedAt: now - 19 * DAY, endsAt: now - 12 * DAY,
      reminderSentAt: now - 14 * DAY, readOnlyUntil: now + 18 * DAY, settledAt: now - 12 * DAY, storedBytesAtEnd: 3_200_000_000,
      graceWarned7At: null, graceWarned1At: null, graceClosedAt: null, graceOutcome: null,
    },
  ];
  const audit: AuditRecord[] = [
    {
      id: 'a1', at: now - 3_600_000, action: 'admin.user.plan-changed', actorId: 'admin', actorEmail: FAKE_ADMIN_EMAIL, targetType: 'user', targetId: 'u3',
      targetEmail: 'person3@example.test', detail: null, before: { plan: 'free', planEndsAt: null, planSeats: null }, after: { plan: 'pro', planEndsAt: '2027-06-30T23:59:59.000Z', planSeats: null },
    },
    {
      id: 'a2', at: now - 7_200_000, action: 'admin.user.suspended', actorId: 'admin', actorEmail: FAKE_ADMIN_EMAIL, targetType: 'user', targetId: 'u5',
      targetEmail: 'person5@example.test', detail: null, before: { banned: false }, after: { banned: true, reason: 'Spam reported by three people' },
    },
    {
      id: 'a3', at: now - DAY, action: 'pricing.changed', actorId: 'admin', actorEmail: FAKE_ADMIN_EMAIL, targetType: 'catalogue', targetId: null,
      targetEmail: null, detail: null, before: { 'pro.monthlyCents': null }, after: { 'pro.monthlyCents': 350 },
    },
    {
      id: 'a4', at: now - 2 * DAY, action: 'role.granted', actorId: null, actorEmail: null, targetType: 'user', targetId: 'admin',
      targetEmail: FAKE_ADMIN_EMAIL, detail: null, before: { role: 'user' }, after: { role: 'admin' },
    },
  ];
  const quoteInput = { people: 80, storageGb: 3000, xPosts: 150, xLinkPosts: 50, support: 'standard' as const, billing: 'yearly' as const, discountPercent: 10, currency: 'GBP' };
  const quote = customQuote(quoteInput, DEFAULT_CATALOGUE, DEFAULT_CALCULATOR_RATES, rates() as never);
  const quotes: SavedQuote[] = [{
    id: 'q1', createdAt: now - DAY, createdBy: 'admin', createdByEmail: FAKE_ADMIN_EMAIL, label: 'Example agency, 80 people',
    input: quoteInput, result: quote, currency: 'GBP', totalUsdCents: quote.totalPerYearCents,
  }];
  // Orders (D-190): one waiting for a transfer, one paid for a team, one closed unpaid.
  const order = (n: number, over: Partial<OrderRecord & { accountEmail: string }>): OrderRecord & { accountEmail: string } => ({
    id: `o${String(n)}`, reference: `QMS-${['7K4P2', 'M3Q9T', 'X2B8R'][n - 1] ?? 'A2B3C'}`, userId: `u${String(n + 1)}`, status: 'awaiting-payment',
    createdAt: now - n * DAY, updatedAt: now - n * DAY, plan: 'pro', seats: null, billing: 'monthly', extraStorageBlocks: 0, storageGb: 100,
    quoteId: null, usdCents: 400, currency: 'GBP', currencyAmount: 3.16, rate: 0.79, rateFetchedAt: now - n * DAY,
    buyerName: `Person ${String(n + 1)}`, buyerEmail: `person${String(n + 1)}@example.test`, organisation: null, country: 'GB', note: null,
    consentVersion: '2026-12-09', consentTermsAt: now - n * DAY, consentStartNowAt: now - n * DAY, consentNews: false, consentNewsAt: null,
    reminderSentAt: null, expiredAt: null, paidAt: null, paymentReference: null, markedPaidAt: null, markedPaidBy: null,
    periodStartsAt: null, periodEndsAt: null, renewal7SentAt: null, renewal1SentAt: null, cancelledAt: null, cancelledBy: null, cancelReason: null,
    refundedAt: null, refundedBy: null, refundUsdCents: null, refundReason: null, lapseSettledAt: null, lapseReadOnlyUntil: null,
    lapseWarned7At: null, lapseWarned1At: null, lapseClosedAt: null, lapseOutcome: null,
    accountEmail: `person${String(n + 1)}@example.test`,
    ...over,
  });
  const orders = [
    order(1, { buyerName: 'Ada Example', organisation: 'Example Studio Ltd', extraStorageBlocks: 2, storageGb: 300, usdCents: 1000, currencyAmount: 7.9, note: 'Please invoice to our office address.' }),
    order(2, {
      status: 'paid', plan: 'team', seats: 3, billing: 'yearly', usdCents: 25_000, currency: 'USD', currencyAmount: 250, rate: 1, storageGb: 1000, userId: 'u4',
      buyerEmail: 'person4@example.test', accountEmail: 'person4@example.test', buyerName: 'Grace Example', organisation: 'Example Agency',
      paidAt: now - DAY, paymentReference: 'TRF 88231', markedPaidAt: now - DAY, markedPaidBy: 'admin', periodStartsAt: now - DAY, periodEndsAt: now + 364 * DAY,
    }),
    order(3, { status: 'expired', expiredAt: now - 2 * DAY, createdAt: now - 10 * DAY, reminderSentAt: now - 5 * DAY }),
  ];
  const team: Team = {
    ownerId: 'u4', ownerEmail: 'person4@example.test', ownerName: 'Grace Example', ownerImage: null, active: true, seats: 3, endsAt: now + 364 * DAY,
    members: [{ userId: 'u3', email: 'person3@example.test', name: '', joinedAt: now - 3_600_000, role: 'editor', locked: true, image: null }],
    invites: [{ id: 'i1', email: 'colleague@example.test', createdAt: now - 1_800_000, expiresAt: now + 7 * DAY, role: 'viewer' }],
    used: 3,
    domain: { domain: 'example.test', verifiedAt: now - DAY, lockMembers: true, createdAt: now - 2 * DAY, checkedAt: now - DAY },
  };
  const overview: Overview = { users: users.length, byPlan: { free: 4, pro: 1, team: 1 }, onTrial: 1, newLast7Days: 3, newLast30Days: 6, trialsEndingThisWeek: 1, suspended: 1 };

  await page.route('**/api/auth/**', async (route) => {
    const path = new URL(route.request().url()).pathname.replace('/api/auth', '');
    if (path === '/get-session') {
      return json(route, 200, {
        session: { id: 's1', createdAt: new Date(now).toISOString(), expiresAt: new Date(now + 30 * DAY).toISOString(), signInMethod: method },
        user: { id: 'admin', email: FAKE_ADMIN_EMAIL, name: 'The admin', plan: 'free', planEndsAt: null, planSeats: null, role: admin ? 'admin' : 'user' },
      });
    }
    // The account menu's passkeys (D-192), in Better Auth's shape.
    if (path === '/passkey/list-user-passkeys') {
      const names = ['MacBook Pro', 'iPhone'];
      return json(route, 200, Array.from({ length: passkeyCount }, (_, i) => ({
        id: `pk${String(i)}`, name: names[i] ?? `Passkey ${String(i + 1)}`, userId: 'admin', publicKey: 'x', credentialID: `c${String(i)}`,
        counter: 0, deviceType: i === 1 ? 'multiDevice' : 'singleDevice', backedUp: i === 1,
        createdAt: new Date(now - (40 - i * 10) * DAY).toISOString(), updatedAt: new Date(now).toISOString(),
      })));
    }
    return json(route, 404, { code: 'NOT_FOUND' });
  });
  await page.route('**/api/plans/**', (route) => json(route, 200, { status: null }));
  await page.route('**/api/admin/**', async (route) => {
    if (!admin) return json(route, 403, { code: 'FORBIDDEN', message: 'Not allowed.' });
    const url = new URL(route.request().url());
    const path = url.pathname.replace('/api/admin', '');
    if (path === '/whoami') {
      if (method === 'email-code') return json(route, 403, { code: 'PASSKEY_REQUIRED', message: 'The admin console needs a passkey. Sign in with your passkey.' });
      return json(route, 200, {
        id: 'admin', email: FAKE_ADMIN_EMAIL, role: 'admin', fresh: method === 'passkey', signInMethod: method,
        passkeys: passkeyCount, passkeysWanted: 2, recoveryCodesLeft: codesLeft,
      });
    }
    if (method !== 'passkey') return json(route, 403, { code: method === 'recovery' ? 'NEW_PASSKEY_REQUIRED' : 'PASSKEY_REQUIRED', message: 'Not with this sign-in.' });
    if (path === '/recovery-codes') return json(route, 201, { codes: FAKE_RECOVERY_CODES, createdAt: now });
    if (route.request().method() === 'POST') return json(route, 200, { ok: true });
    if (path === '/security') {
      const names = ['MacBook, Touch ID', 'Phone', 'Security key'];
      return json(route, 200, {
        passkeys: Array.from({ length: passkeyCount }, (_, i) => ({ id: `pk${String(i)}`, name: names[i] ?? `Passkey ${String(i + 1)}`, createdAt: now - (40 - i * 10) * DAY })),
        passkeysWanted: 2,
        recoveryCodesLeft: codesLeft,
        recoveryCodesCreatedAt: now - 30 * DAY,
      });
    }
    if (path === '/overview') return json(route, 200, { overview, at: now });
    if (path === '/users') return json(route, 200, { users, total: users.length, page: 1, pageSize: 25 });
    const one = /^\/users\/([^/]+)$/.exec(path);
    if (one) {
      const found = users.find((u) => u.id === one[1]);
      if (!found) return json(route, 404, { code: 'NOT_FOUND', message: 'There is no such account.' });
      return json(route, 200, {
        user: found, sessions: 2, passkeys: 1, trial: trials.find((t) => t.userId === found.id) ?? null, storageUsedBytes: null,
        history: audit.filter((a) => a.targetId === found.id),
        team: found.id === 'u4' ? team : null,
        membership: found.id === 'u3' ? {
          ownerId: 'u4', ownerEmail: 'person4@example.test', ownerName: 'Grace Example', joinedAt: now - 3_600_000, role: 'editor',
          active: true, endsAt: now + 364 * DAY, lockedBy: 'example.test', returnsTo: { plan: 'free', seats: null, endsAt: null },
        } satisfies Membership : null,
      });
    }
    if (path === '/trials') {
      const state = url.searchParams.get('state') ?? 'active';
      return json(route, 200, { trials: trials.filter((t) => state === 'all' || t.state === state), more: false, page: 1, state });
    }
    if (path === '/pricing') {
      return json(route, 200, {
        defaults: DEFAULT_CATALOGUE,
        catalogue: { ...DEFAULT_CATALOGUE, pro: { ...DEFAULT_CATALOGUE.pro, monthlyCents: 350 } },
        overrides: [{ key: 'pro.monthlyCents', value: 350, updatedAt: now - DAY, updatedBy: 'admin' }],
        keys: OVERRIDE_KEYS,
        rates: rates(),
        ratesStale: false,
        attribution: RATES_ATTRIBUTION,
        calculatorRates: DEFAULT_CALCULATOR_RATES,
        calculatorRatesUpdatedAt: null,
      });
    }
    if (path === '/quotes') return json(route, 200, { quotes });
    if (path === '/orders') {
      const status = url.searchParams.get('status');
      const shown = orders.filter((o) => status === null || o.status === status);
      const counts = { 'awaiting-payment': 1, paid: 1, expired: 1, cancelled: 0, refunded: 0 };
      return json(route, 200, { orders: shown, total: shown.length, page: 1, pageSize: 25, counts, status });
    }
    const anOrder = /^\/orders\/([^/]+)$/.exec(path);
    if (anOrder) {
      const found = orders.find((o) => o.id === anOrder[1]);
      if (!found) return json(route, 404, { code: 'NOT_FOUND', message: 'There is no such order.' });
      const { accountEmail, ...record } = found;
      return json(route, 200, {
        order: record,
        account: users.find((u) => u.id === found.userId) ?? null,
        team: found.plan === 'team' ? team : null,
        membership: null,
        history: [{
          id: `h${found.id}`, at: found.createdAt, action: 'order.placed', actorId: found.userId, actorEmail: accountEmail, targetType: 'order', targetId: found.id,
          targetEmail: accountEmail, detail: null, before: null, after: { reference: found.reference, usdCents: found.usdCents },
        }],
        paymentDetailsReady: false,
        paymentCurrency: found.currency,
      });
    }
    if (path === '/audit') {
      const action = url.searchParams.get('action') ?? '';
      return json(route, 200, { entries: audit.filter((a) => a.action.startsWith(action)), more: false, page: 1 });
    }
    return json(route, 404, { code: 'NOT_FOUND' });
  });
}
