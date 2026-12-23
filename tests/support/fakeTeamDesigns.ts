import { readFileSync } from 'node:fs';
import type { Page, Route } from '@playwright/test';
import type { CommentsAnswer, DesignComment, MentionSummary, TeamDesignSummary, TeamDesignsAnswer, TeamPerson } from '../../src/cloud/teamDesigns';

/**
 * A stand-in for team designs and comments (D-202), for the specs that run
 * against Vite alone: the accessibility audit and the review pictures. Joan,
 * a viewer on Grace's team, signed in, with one design Grace shared: two
 * threads (one resolved) and a reply that mentions Joan. The real API is
 * tested against `wrangler dev` (tests/accounts/teamDesigns.spec.ts). Every
 * address is an example.test one.
 */

const DAY = 86_400_000;
export const FAKE_DESIGN_ID = 'prj_springsale';
export const FAKE_DESIGN_NAME = 'Spring sale';
export const FAKE_DESIGN_OWNER = 'owner';
/** The mention's link, which opens the design at the reply. */
export const FAKE_DESIGN_LINK = `/studio?design=${FAKE_DESIGN_OWNER}.${FAKE_DESIGN_ID}&comment=c1r`;

function json(route: Route, status: number, body: unknown): Promise<void> {
  return route.fulfill({ status, contentType: 'application/json', headers: { 'Cache-Control': 'no-store' }, body: JSON.stringify(body) });
}

const PEOPLE: TeamPerson[] = [
  { id: 'owner', name: 'Grace Example', email: 'owner@acme.example.test' },
  { id: 'm1', name: 'Ada Example', email: 'ada@acme.example.test' },
  { id: 'm2', name: '', email: 'alan@acme.example.test' },
  { id: 'm3', name: 'Joan Example', email: 'joan@freelance.example.test' },
];

export function fakeDesigns(now: number, role: 'owner' | 'viewer' = 'viewer'): TeamDesignsAnswer {
  const designs: TeamDesignSummary[] = [
    { ownerId: 'owner', ownerName: 'Grace Example', projectId: FAKE_DESIGN_ID, name: FAKE_DESIGN_NAME, updatedAt: now - 3_600_000, currentVersion: 4, sharedAt: now - 2 * DAY, openThreads: 1, unread: 0 },
    { ownerId: 'm1', ownerName: 'Ada Example', projectId: 'prj_menuboard', name: 'Café menu board', updatedAt: now - DAY, currentVersion: 2, sharedAt: now - 3 * DAY, openThreads: 0, unread: 0 },
    { ownerId: 'm2', ownerName: 'alan@acme.example.test', projectId: 'prj_launch', name: 'Launch teaser', updatedAt: now - 4 * DAY, currentVersion: 7, sharedAt: now - 5 * DAY, openThreads: 3, unread: 0 },
  ];
  return { team: { ownerId: 'owner', role, active: true, endsAt: now + 30 * DAY }, designs };
}

function comments(now: number): DesignComment[] {
  const base = { editedAt: null, deleted: false, resolvedAt: null, resolvedByName: null, unread: false };
  return [
    { ...base, id: 'c2', parentId: null, authorId: 'm2', authorName: 'alan@acme.example.test', body: 'The logo is a touch small on the first frame.', sceneIndex: 0, timeMs: 400, createdAt: now - 2 * DAY, resolvedAt: now - DAY, resolvedByName: 'Grace Example' },
    { ...base, id: 'c1', parentId: null, authorId: 'owner', authorName: 'Grace Example', body: 'Can the price land a beat later, after the photo settles?', sceneIndex: 0, timeMs: 2400, createdAt: now - 3 * 3_600_000 },
    { ...base, id: 'c1r', parentId: 'c1', authorId: 'm1', authorName: 'Ada Example', body: '<@m3> could you check this on a phone before Friday?', sceneIndex: 0, timeMs: 2400, createdAt: now - 20 * 60_000, unread: true },
  ];
}

function mentions(now: number): MentionSummary[] {
  return [
    { commentId: 'c1r', ownerId: 'owner', projectId: FAKE_DESIGN_ID, designName: FAKE_DESIGN_NAME, authorName: 'Ada Example', excerpt: '@Joan Example could you check this on a phone before Friday?', createdAt: now - 20 * 60_000, read: false },
    { commentId: 'c9', ownerId: 'm2', projectId: 'prj_launch', designName: 'Launch teaser', authorName: 'alan@acme.example.test', excerpt: 'Thanks @Joan Example, that reads much better.', createdAt: now - 2 * DAY, read: true },
  ];
}

export type FakeTeamDesigns = {
  /** The design Grace shared: a project to serve as hers (its id and name are replaced). */
  readonly serve: (project: Record<string, unknown>, schemaVersion: number) => void;
};

/** The design Grace shared, opened without a comment in view. */
export const FAKE_DESIGN_OPEN = `/studio?design=${FAKE_DESIGN_OWNER}.${FAKE_DESIGN_ID}`;

/**
 * Joan's session and the cloud API, team designs and comments included. A
 * viewer unless told otherwise: as an editor, she can change Grace's design
 * (D-203 checks that her studio is then untouched).
 */
export async function fakeTeamDesigns(page: Page, { role = 'viewer' }: { role?: 'viewer' | 'editor' } = {}): Promise<FakeTeamDesigns> {
  const now = Date.now();
  let document: { schemaVersion: number; project: Record<string, unknown>; media: unknown[] } | null = null;
  /** Joan's own design, once she shares it from the top bar (D-205). */
  let ownShared: { id: string; name: string } | null = null;
  await page.route('**/api/auth/get-session', (route) => json(route, 200, {
    session: { id: 's1', createdAt: new Date(now).toISOString(), expiresAt: new Date(now + 30 * DAY).toISOString(), signInMethod: 'email-code' },
    user: { id: 'm3', email: 'joan@freelance.example.test', name: 'Joan Example', plan: 'team', planEndsAt: new Date(now + 30 * DAY).toISOString(), planSeats: 6, role: 'user' },
  }));
  await page.route('**/api/plans/**', (route) => json(route, 200, { status: null }));
  // Files on comments (D-234): any reads back as a sample picture.
  await page.route('**/api/team/attachments/**', (route) => route.fulfill({ status: 200, contentType: 'image/webp', body: readFileSync('public/thumbs/social-weekend-recap.webp') }));
  await page.route('**/api/cloud/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace('/api/cloud', '');
    const method = request.method();
    if (path === '/team') {
      const answer = fakeDesigns(now);
      const own: TeamDesignSummary[] = ownShared === null ? [] : [{ ownerId: 'm3', ownerName: 'Joan Example', projectId: ownShared.id, name: ownShared.name, updatedAt: now, currentVersion: 1, sharedAt: now, openThreads: 1, unread: 0 }];
      return json(route, 200, answer.team === null ? answer : { designs: [...own, ...answer.designs], team: { ...answer.team, role } });
    }
    // Sharing Joan's own design, and stopping (D-205).
    const sharing = /^\/projects\/([^/]+)\/share$/.exec(path);
    if (sharing !== null && method === 'POST') {
      const body = (request.postDataJSON() ?? {}) as Record<string, unknown>;
      ownShared = { id: decodeURIComponent(sharing[1] ?? ''), name: typeof body['name'] === 'string' ? body['name'] : 'Your design' };
      return json(route, 200, { ok: true });
    }
    if (ownShared !== null && path === `/team/m3/${ownShared.id}/share` && method === 'DELETE') {
      ownShared = null;
      return json(route, 200, { ok: true });
    }
    if (ownShared !== null && path === `/team/m3/${ownShared.id}/comments` && method === 'GET') {
      // One comment from Grace that mentions Joan, not read yet.
      const base = { editedAt: null, deleted: false, resolvedAt: null, resolvedByName: null };
      const answer: CommentsAnswer = {
        comments: [{
          ...base, id: 'o1', parentId: null, authorId: 'owner', authorName: 'Grace Example', body: '<@m3> love this. Can the logo be larger?', sceneIndex: 0, timeMs: 0, createdAt: now - 60_000, unread: true,
          // A picture on it (D-234).
          attachments: [{ id: 'f-logo', name: 'larger logo.webp', type: 'image/webp', bytes: 29_000 }],
        }],
        people: PEOPLE,
        me: { id: 'm3', role, canComment: true, canEdit: true },
      };
      return json(route, 200, answer);
    }
    if (path === '/mentions') return json(route, 200, { mentions: mentions(now), unread: 1 });
    if (path === '/usage') return json(route, 200, { usedBytes: 48_000_000, limitBytes: 1_000_000_000_000, canUpload: true, canRead: true, versionsKept: 50 });
    if (path === '/projects') return json(route, 200, { projects: [] });
    const design = `/team/${FAKE_DESIGN_OWNER}/${FAKE_DESIGN_ID}`;
    if (path === design && method === 'GET') {
      if (document === null) return json(route, 404, { code: 'NOT_FOUND', message: 'Not found.' });
      return json(route, 200, { id: FAKE_DESIGN_ID, name: FAKE_DESIGN_NAME, version: 4, currentVersion: 4, createdAt: now - 3_600_000, kind: 'save', document });
    }
    if (path === `${design}/comments` && method === 'GET') {
      const answer: CommentsAnswer = { comments: comments(now), people: PEOPLE, me: { id: 'm3', role, canComment: true, canEdit: role === 'editor' } };
      return json(route, 200, answer);
    }
    if (path === `${design}/versions`) return json(route, 200, { versions: [], versionsKept: 50 });
    if (path.startsWith(design)) return json(route, 200, { ok: true });
    // Joan's own saves: taken, as the account would.
    if (method === 'PUT') return json(route, 200, { version: 1 });
    if (method === 'HEAD') return route.fulfill({ status: 200 });
    return json(route, 404, { code: 'NOT_FOUND', message: 'Not found.' });
  });
  return {
    serve: (project, schemaVersion) => {
      document = { schemaVersion, project: { ...project, id: FAKE_DESIGN_ID, name: FAKE_DESIGN_NAME }, media: [] };
    },
  };
}
