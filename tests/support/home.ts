import { expect, type Page, type Route } from '@playwright/test';
import { SIGNED_IN } from './storage';

/**
 * Home's stand-ins (D-216, D-229): designs written straight into this
 * browser's IndexedDB as the studio saves them, and the API answered here.
 * Shared by the Home and the app shell specs. Every address is an
 * example.test one.
 */

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

export function json(route: Route, body: unknown, status = 200): Promise<void> {
  return route.fulfill({ status, contentType: 'application/json', headers: { 'Cache-Control': 'no-store' }, body: JSON.stringify(body) });
}

export type Seed = { readonly id: string; readonly name: string; readonly mode: 'showcase' | 'motionAd'; readonly aspect: string; readonly ago: number };

/** Writes designs (and, for some, cloud sync marks) into IndexedDB the way the studio does, then reloads. */
export async function seedDesigns(page: Page, designs: readonly Seed[], marks: Readonly<Record<string, number>> = {}, account = 'u1'): Promise<void> {
  await page.goto('/home');
  await page.evaluate(async ({ designs, marks, account }) => {
    const now = Date.now();
    const put = (db: string, store: string, entries: readonly (readonly [string, unknown])[]): Promise<void> => new Promise((resolve, reject) => {
      const request = indexedDB.open(db);
      request.onupgradeneeded = () => { request.result.createObjectStore(store); };
      request.onerror = () => { reject(request.error ?? new Error('open')); };
      request.onsuccess = () => {
        const tx = request.result.transaction(store, 'readwrite');
        for (const [key, value] of entries) tx.objectStore(store).put(value, key);
        tx.oncomplete = () => { request.result.close(); resolve(); };
        tx.onerror = () => { reject(tx.error ?? new Error('write')); };
      };
    });
    await put('motion-studio-projects', 'projects', designs.map((d) => [d.id, {
      schemaVersion: 1,
      savedAt: now - d.ago,
      project: { id: d.id, name: d.name, mode: d.mode, aspect: d.aspect, scenes: [{ inputs: { photos: [], logo: { mediaId: null }, look: {} } }], overlays: [], audio: [], brand: { logo: null }, createdAt: now - d.ago - 86_400_000, updatedAt: now - d.ago },
    }] as const));
    await put('motion-studio-cloud', 'cloud', Object.entries(marks).map(([id, at]) => [`s:${account}:${id}`, { version: 1, at: now - at }] as const));
  }, { designs, marks, account });
  await page.reload();
}

export const DESIGNS: readonly Seed[] = [
  { id: 'prj_spring', name: 'Spring sale', mode: 'showcase', aspect: '1:1', ago: 2 * HOUR },
  { id: 'prj_menu', name: 'Café menu board', mode: 'motionAd', aspect: '16:9', ago: 5 * HOUR },
  { id: 'prj_story', name: 'Weekend story', mode: 'showcase', aspect: '9:16', ago: DAY + HOUR },
  { id: 'prj_launch', name: 'Launch teaser', mode: 'motionAd', aspect: '9:16', ago: 4 * DAY },
  { id: 'prj_cover', name: 'Podcast cover', mode: 'showcase', aspect: '4:5', ago: 9 * DAY },
];

export async function signedIn(page: Page, plan: 'free' | 'team', id = 'u1'): Promise<void> {
  await page.addInitScript((mark) => { localStorage.setItem(mark.name, mark.value); }, SIGNED_IN);
  await page.route('**/api/auth/get-session', (route) => json(route, {
    session: { id: 's1', expiresAt: new Date(Date.now() + 30 * DAY).toISOString() },
    user: { id, email: 'grace@acme.example.test', name: 'Grace Example', plan, planEndsAt: plan === 'team' ? new Date(Date.now() + 30 * DAY).toISOString() : null, planSeats: plan === 'team' ? 6 : null, role: 'user', image: null },
  }));
  await page.route('**/api/cloud/usage', (route) => json(route, { usedBytes: 312_000_000, limitBytes: plan === 'team' ? 50_000_000_000 : 1_000_000_000, canUpload: true, canRead: true, versionsKept: 10 }));
}

export type Calls = { readonly saved: string[]; readonly readOne: unknown[]; readAll: number };

export async function fakeCloud(page: Page, projects: readonly { id: string; name: string; ago: number }[]): Promise<Calls> {
  const calls: Calls = { saved: [], readOne: [], readAll: 0 };
  await page.route('**/api/cloud/projects', (route) => json(route, {
    projects: projects.map((p) => ({ id: p.id, name: p.name, updatedAt: Date.now() - p.ago, size: 1000, currentVersion: 1 })),
  }));
  await page.route('**/api/cloud/projects/*', (route) => {
    const id = new URL(route.request().url()).pathname.split('/').pop() ?? '';
    if (route.request().method() === 'PUT') calls.saved.push(id);
    return json(route, { version: 2 });
  });
  return calls;
}

export async function fakeTeam(page: Page, calls: Calls, role: 'owner' | 'viewer' = 'owner'): Promise<void> {
  const now = Date.now();
  await page.route('**/api/team', (route) => json(route, { context: { ownerId: 'u1', role, active: true, endsAt: now + 30 * DAY }, team: null, membership: null, domainSetup: null }));
  await page.route('**/api/cloud/team', (route) => json(route, {
    team: { ownerId: 'u1', role, active: true, endsAt: now + 30 * DAY },
    designs: [
      { ownerId: 'm1', ownerName: 'Ada Example', projectId: 'prj_board', name: 'Café menu board v2', updatedAt: now - 3 * HOUR, currentVersion: 4, sharedAt: now - 3 * DAY, openThreads: 2, unread: 1 },
      { ownerId: 'u1', ownerName: 'Grace Example', projectId: 'prj_spring', name: 'Spring sale', updatedAt: now - 2 * HOUR, currentVersion: 3, sharedAt: now - DAY, openThreads: 0, unread: 0 },
      { ownerId: 'm2', ownerName: 'Alan Example', projectId: 'prj_poster', name: 'Summer poster', updatedAt: now - 2 * DAY, currentVersion: 1, sharedAt: now - 2 * DAY, openThreads: 1 },
    ],
  }));
  await page.route('**/api/team/messages/unread', (route) => json(route, { total: 4, messages: 1, mentions: 3 }));
  await page.route('**/api/team/messages/inbox', (route) => json(route, {
    unread: 4,
    items: [
      { kind: 'comment-on-yours', id: 'c-y1', ownerId: 'u1', projectId: 'prj_spring', designName: 'Spring sale', authorName: 'Alan Example', excerpt: 'Can the price be bigger on the second line?', createdAt: now - 20 * 60_000, unread: true },
      { kind: 'message-mention', id: 'mm1', conversationId: 'c-team', conversationKind: 'team', conversationTitle: 'Team chat', authorName: 'Ada Example', excerpt: '@Grace Example the launch teaser is ready for a look', createdAt: now - 2 * HOUR, unread: true },
      { kind: 'comment-mention', id: 'c-m1', ownerId: 'm1', projectId: 'prj_board', designName: 'Café menu board v2', authorName: 'Ada Example', excerpt: '@Grace Example which photo for the soup?', createdAt: now - 50 * 60_000, unread: true },
      { kind: 'comment-mention', id: 'c-old', ownerId: 'm1', projectId: 'prj_board', designName: 'Café menu board v2', authorName: 'Ada Example', excerpt: 'Already read', createdAt: now - DAY, unread: false },
    ],
  }));
  await page.route('**/api/team/messages/inbox/read-one', (route) => { calls.readOne.push(route.request().postDataJSON()); return json(route, { ok: true }); });
  await page.route('**/api/team/messages/inbox/read', (route) => { calls.readAll += 1; return json(route, { ok: true }); });
}

/** One column, nothing wider than the screen (WCAG 1.4.10). */
export async function noSidewaysScroll(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
}

