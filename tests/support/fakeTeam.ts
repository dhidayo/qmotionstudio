import type { Page, Route } from '@playwright/test';
import { verificationRecordName, verificationRecordValue } from '../../src/orders/teamDomain';
import { fakeDesigns } from './fakeTeamDesigns';

/**
 * A stand-in for a team's sessions and the team API (D-190, D-201), for the
 * specs that run against Vite alone: the accessibility audit and the review
 * pictures. The real API is tested against `wrangler dev`
 * (tests/accounts/orders.spec.ts, tests/accounts/team.spec.ts). Every
 * address is an example.test one.
 */

const DAY = 86_400_000;

function json(route: Route, status: number, body: unknown): Promise<void> {
  return route.fulfill({ status, contentType: 'application/json', headers: { 'Cache-Control': 'no-store' }, body: JSON.stringify(body) });
}

type FakeUser = {
  id: string; email: string; name: string; plan: string; planEndsAt: number | null; planSeats: number | null;
  /** A platform admin too (D-204's menu), and the picture's address, if any. */
  role?: 'user' | 'admin'; image?: string | null;
};

async function session(page: Page, user: FakeUser): Promise<void> {
  const now = Date.now();
  await page.route('**/api/auth/get-session', (route) => json(route, 200, {
    session: { id: 's1', createdAt: new Date(now).toISOString(), expiresAt: new Date(now + 30 * DAY).toISOString(), signInMethod: 'email-code' },
    user: { ...user, planEndsAt: user.planEndsAt === null ? null : new Date(user.planEndsAt).toISOString(), role: user.role ?? 'user', image: user.image ?? null },
  }));
}

export type FakeDomain = 'none' | 'claimed' | 'verified';

export async function fakeTeamOwner(page: Page, options: { readonly domain?: FakeDomain; readonly admin?: boolean; readonly image?: string | null } = {}): Promise<void> {
  const now = Date.now();
  const domainState = options.domain ?? 'none';
  const team = {
    ownerId: 'owner', ownerEmail: 'owner@acme.example.test', ownerName: 'Grace Example', ownerImage: options.image ?? null, active: true, seats: 6, endsAt: now + 30 * DAY,
    members: [
      { userId: 'm1', email: 'ada@acme.example.test', name: 'Ada Example', joinedAt: now - 3 * DAY, role: 'admin', locked: domainState === 'verified' },
      { userId: 'm2', email: 'alan@acme.example.test', name: '', joinedAt: now - DAY, role: 'editor', locked: domainState === 'verified' },
      { userId: 'm3', email: 'joan@freelance.example.test', name: 'Joan Example', joinedAt: now - DAY, role: 'viewer', locked: false },
    ],
    invites: [{ id: 'i1', email: 'colleague@acme.example.test', createdAt: now - 3_600_000, expiresAt: now + 7 * DAY - 3_600_000, role: 'editor' }],
    used: 5,
    domain: domainState === 'none' ? null : {
      domain: 'acme.example.test', verifiedAt: domainState === 'verified' ? now - DAY : null, lockMembers: domainState === 'verified', createdAt: now - 2 * DAY, checkedAt: null,
    },
  };
  await session(page, {
    id: 'owner', email: team.ownerEmail, name: team.ownerName, plan: 'team', planEndsAt: team.endsAt, planSeats: 6,
    role: options.admin === true ? 'admin' : 'user', image: options.image ?? null,
  });
  // The team's designs (D-202), listed on the page.
  await page.route('**/api/cloud/team', (route) => json(route, 200, fakeDesigns(now, 'owner')));
  await page.route('**/api/team', (route) => json(route, 200, {
    context: { ownerId: 'owner', role: 'owner', active: true, endsAt: team.endsAt },
    team,
    membership: null,
    domainSetup: {
      ownDomain: 'acme.example.test',
      publicProvider: false,
      record: domainState === 'none' ? null : { name: verificationRecordName('acme.example.test'), value: verificationRecordValue('3f9a1c0d5e7b2a4c6e8f0a1b3c5d7e9f1a2b') },
    },
  }));
}

/** A member of Grace's team: an editor who can leave, or one the company domain keeps on. */
export async function fakeTeamMember(page: Page, options: { readonly locked?: boolean; readonly ended?: boolean } = {}): Promise<void> {
  const now = Date.now();
  const endsAt = options.ended === true ? now - 2 * DAY : now + 30 * DAY;
  const email = options.locked === true ? 'alan@acme.example.test' : 'joan@freelance.example.test';
  await session(page, { id: 'm2', email, name: '', plan: 'team', planEndsAt: endsAt, planSeats: 6 });
  await page.route('**/api/cloud/team', (route) => json(route, 200, { ...fakeDesigns(now, 'viewer'), team: { ownerId: 'owner', role: 'editor', active: options.ended !== true, endsAt } }));
  await page.route('**/api/team', (route) => json(route, 200, {
    context: { ownerId: 'owner', role: 'editor', active: options.ended !== true, endsAt },
    team: null,
    membership: {
      ownerId: 'owner', ownerEmail: 'owner@acme.example.test', ownerName: 'Grace Example', joinedAt: now - 3 * DAY, role: 'editor',
      active: options.ended !== true, endsAt, lockedBy: options.locked === true && options.ended !== true ? 'acme.example.test' : null,
      returnsTo: options.locked === true ? { plan: 'free', seats: null, endsAt: null } : { plan: 'pro', seats: null, endsAt: now + 45 * DAY },
    },
    domainSetup: null,
    // Who they work with (D-205): the team's people and roles, as the server sends to every member.
    people: [
      { id: 'owner', name: 'Grace Example', email: 'owner@acme.example.test', image: null, role: 'owner' },
      { id: 'a1', name: 'Ada Example', email: 'ada@acme.example.test', image: null, role: 'admin' },
      { id: 'm2', name: '', email, image: null, role: 'editor' },
      { id: 'v1', name: 'Mary Example', email: 'mary@acme.example.test', image: null, role: 'viewer' },
    ],
  }));
}
