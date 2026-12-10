import type { Page, Route } from '@playwright/test';

/**
 * A stand-in for a team owner's session and the team API (D-190), for the
 * specs that run against Vite alone: the accessibility audit and the review
 * pictures. The real API is tested against `wrangler dev`
 * (tests/accounts/orders.spec.ts). Every address is an example.test one.
 */

const DAY = 86_400_000;

function json(route: Route, status: number, body: unknown): Promise<void> {
  return route.fulfill({ status, contentType: 'application/json', headers: { 'Cache-Control': 'no-store' }, body: JSON.stringify(body) });
}

export async function fakeTeamOwner(page: Page): Promise<void> {
  const now = Date.now();
  const team = {
    ownerId: 'owner', ownerEmail: 'owner@example.test', ownerName: 'Grace Example', active: true, seats: 5, endsAt: now + 30 * DAY,
    members: [
      { userId: 'm1', email: 'ada@example.test', name: 'Ada Example', joinedAt: now - 3 * DAY },
      { userId: 'm2', email: 'alan@example.test', name: '', joinedAt: now - DAY },
    ],
    invites: [{ id: 'i1', email: 'colleague@example.test', createdAt: now - 3_600_000, expiresAt: now + 7 * DAY - 3_600_000 }],
    used: 4,
  };
  await page.route('**/api/auth/get-session', (route) => json(route, 200, {
    session: { id: 's1', createdAt: new Date(now).toISOString(), expiresAt: new Date(now + 30 * DAY).toISOString(), signInMethod: 'email-code' },
    user: { id: 'owner', email: team.ownerEmail, name: team.ownerName, plan: 'team', planEndsAt: new Date(team.endsAt).toISOString(), planSeats: 5, role: 'user' },
  }));
  await page.route('**/api/team', (route) => json(route, 200, { team, membership: null }));
}
