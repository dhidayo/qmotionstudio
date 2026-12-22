import { beforeAll, describe, expect, it, vi } from 'vitest';
import { DAY_MS } from '../src/plans/trial';
import { FOLDER_NAME_MAX, PERSONAL_FOLDERS_MAX, type FoldersAnswer } from '../src/library/folderRules';
import { AUTH_BASE_PATH } from './auth';
import { handleApi } from './app';
import type { Env } from './env';
import { applyMigrations, memoryD1 } from './test/d1';
import { memoryR2, type MemoryR2 } from './test/r2';
import { TEST_TOKEN } from './turnstile';

/*
 * Folders (D-224), through the Worker's own `handleApi` on an in-memory D1:
 * My folders for anyone signed in, Team folders by role (the owner and
 * admins manage them, editors file, viewers only read), a design in one
 * folder of each kind at most, deleting a folder, unsharing, leaving and
 * deleting a design or an account, the confirmation before a design is
 * shared by being filed, and the checks on names, ids, origins and sizes.
 * Every address is an example.test one.
 */

const ORIGIN = 'http://localhost:8787';
type TestEnv = Env & { DB: ReturnType<typeof memoryD1>; MEDIA: MemoryR2 };

function devEnv(): TestEnv {
  const db = memoryD1();
  applyMigrations(db);
  return {
    APP_URL: ORIGIN,
    PASSKEY_RP_ID: 'localhost',
    EMAIL_FROM: 'Test sender <sign-in@example.test>',
    BETTER_AUTH_SECRET: 'local-development-only-secret-not-for-production',
    TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
    ADMIN_EMAILS: 'admin@example.test',
    DB: db,
    ASSETS: { fetch: () => Promise.resolve(new Response('page')) },
    MEDIA: memoryR2(),
  };
}

beforeAll(() => { vi.stubGlobal('fetch', () => Promise.reject(new TypeError('offline in tests'))); });

const pending: Promise<unknown>[] = [];
const runtime = { dev: true, waitUntil: (promise: Promise<unknown>) => { pending.push(promise); } };
let visitor = 0;

type Init = { method?: string; cookie?: string; json?: unknown; origin?: string | null; raw?: string };

async function call(env: Env, path: string, init: Init = {}): Promise<Response> {
  const headers: Record<string, string> = { 'x-dev-client-ip': '203.0.113.78' };
  if (init.origin !== null) headers['Origin'] = init.origin ?? ORIGIN;
  if (init.cookie !== undefined) headers['Cookie'] = init.cookie;
  if (init.json !== undefined || init.raw !== undefined) headers['Content-Type'] = 'application/json';
  const body = init.raw ?? (init.json !== undefined ? JSON.stringify(init.json) : undefined);
  const response = await handleApi(new Request(`${ORIGIN}${path}`, {
    method: init.method ?? (body === undefined ? 'GET' : 'POST'),
    headers,
    ...(body === undefined ? {} : { body }),
  }), env, runtime);
  await Promise.all(pending.splice(0));
  return response;
}

async function signIn(env: TestEnv, email: string): Promise<string> {
  visitor += 1;
  const headers = { 'Content-Type': 'application/json', Origin: ORIGIN, 'x-dev-client-ip': `198.51.100.${String(visitor % 250)}` };
  await handleApi(new Request(`${ORIGIN}${AUTH_BASE_PATH}/email-otp/send-verification-otp`, {
    method: 'POST', headers: { ...headers, 'x-captcha-response': TEST_TOKEN }, body: JSON.stringify({ email, type: 'sign-in' }),
  }), env, runtime);
  await Promise.all(pending.splice(0));
  const mail = await env.DB.prepare('SELECT subject FROM dev_mailbox WHERE recipient = ? ORDER BY at DESC').bind(email).first<{ subject: string }>();
  const otp = /^(\d{6}) /.exec(mail?.subject ?? '')?.[1] ?? '';
  const response = await handleApi(new Request(`${ORIGIN}${AUTH_BASE_PATH}/sign-in/email-otp`, { method: 'POST', headers, body: JSON.stringify({ email, otp }) }), env, runtime);
  expect(response.status, await response.clone().text()).toBe(200);
  env.DB.sqlite.prepare('UPDATE "user" SET name = ? WHERE email = ?').run(email.split('@')[0] ?? '', email);
  return (response.headers.getSetCookie().find((line) => line.startsWith('qms.session_token=')) ?? '').split(';')[0] ?? '';
}

function idOf(env: TestEnv, email: string): string {
  return (env.DB.sqlite.prepare('SELECT id FROM "user" WHERE email = ?').get(email) as { id: string }).id;
}

function setPlanOf(env: TestEnv, email: string, plan: string, seats: number | null, endsAt: number | null): void {
  env.DB.sqlite.prepare('UPDATE "user" SET plan = ?, planSeats = ?, planEndsAt = ? WHERE email = ?')
    .run(plan, seats, endsAt === null ? null : new Date(endsAt).toISOString(), email);
}

async function teamOwner(env: TestEnv, email: string): Promise<string> {
  const cookie = await signIn(env, email);
  setPlanOf(env, email, 'team', 10, Date.now() + 30 * DAY_MS);
  return cookie;
}

async function join(env: TestEnv, by: string, email: string, role: 'admin' | 'editor' | 'viewer'): Promise<string> {
  const sent = await call(env, '/api/team/invites', { cookie: by, json: { email, role } });
  expect(sent.status, await sent.clone().text()).toBe(201);
  const invite = (await env.DB.prepare('SELECT subject, text FROM dev_mailbox WHERE recipient = ? ORDER BY at').bind(email).all<{ subject: string; text: string }>())
    .results.filter((m) => m.subject.startsWith('You are invited')).pop();
  const token = /invite=([A-Za-z0-9_-]+)/.exec(invite?.text ?? '')?.[1] ?? '';
  const cookie = await signIn(env, email);
  const accepted = await call(env, '/api/team/accept', { cookie, json: { token } });
  expect(accepted.status, await accepted.clone().text()).toBe(200);
  return cookie;
}

const doc = (id: string, name: string) => ({ baseVersion: null, schemaVersion: 7, project: { id, name, scenes: [{ id: 's1' }] }, media: [] });

async function save(env: TestEnv, cookie: string, id: string, name: string): Promise<void> {
  const saved = await call(env, `/api/cloud/projects/${id}`, { method: 'PUT', cookie, json: doc(id, name) });
  expect(saved.status, await saved.clone().text()).toBe(200);
}

const codeOf = async (response: Response): Promise<string> => (await response.clone().json() as { code: string }).code;

async function folders(env: TestEnv, cookie: string): Promise<FoldersAnswer> {
  const response = await call(env, '/api/folders', { cookie });
  expect(response.status, await response.clone().text()).toBe(200);
  return await response.json() as FoldersAnswer;
}

async function make(env: TestEnv, cookie: string, space: 'personal' | 'team', name: string): Promise<string> {
  const response = await call(env, '/api/folders', { cookie, json: { space, name } });
  expect(response.status, await response.clone().text()).toBe(201);
  return (await response.json() as { folder: { id: string } }).folder.id;
}

const file = (env: TestEnv, cookie: string, body: Record<string, unknown>): Promise<Response> =>
  call(env, '/api/folders/items', { method: 'PUT', cookie, json: body });

type Team = { env: TestEnv; owner: string; admin: string; editor: string; viewer: string; stranger: string; other: string; editorId: string };

/** A team of four, a stranger on no team and the owner of another team; the editor shares one design. */
async function team(): Promise<Team> {
  const env = devEnv();
  const owner = await teamOwner(env, 'owner@studio.example.test');
  const admin = await join(env, owner, 'admin@studio.example.test', 'admin');
  const editor = await join(env, owner, 'editor@studio.example.test', 'editor');
  const viewer = await join(env, owner, 'viewer@studio.example.test', 'viewer');
  const stranger = await signIn(env, 'stranger@elsewhere.example.test');
  const other = await teamOwner(env, 'owner@other.example.test');
  await save(env, editor, 'launch', 'Spring launch');
  expect((await call(env, '/api/cloud/projects/launch/share', { cookie: editor, json: {} })).status).toBe(200);
  return { env, owner, admin, editor, viewer, stranger, other, editorId: idOf(env, 'editor@studio.example.test') };
}

describe('My folders (D-224)', () => {
  it('lets anyone signed in make, rename and delete folders of their own, and files their designs in one at a time', async () => {
    const env = devEnv();
    const me = await signIn(env, 'solo@example.test');
    const meId = idOf(env, 'solo@example.test');
    await save(env, me, 'poster', 'Poster');
    await save(env, me, 'reel', 'Reel');
    const clients = await make(env, me, 'personal', '  Clients \n 2026 ');
    const drafts = await make(env, me, 'personal', 'Drafts');
    let answer = await folders(env, me);
    expect(answer.me).toBe(meId);
    expect(answer.team).toBeNull();
    expect(answer.personal.folders.map((f) => f.name)).toEqual(['Clients 2026', 'Drafts']);

    expect((await file(env, me, { space: 'personal', ownerId: meId, projectId: 'poster', folderId: clients })).status).toBe(200);
    // Moving it to another folder takes it out of the first: one folder of one's own at most.
    expect((await file(env, me, { space: 'personal', ownerId: meId, projectId: 'poster', folderId: drafts })).status).toBe(200);
    answer = await folders(env, me);
    expect(answer.personal.items).toEqual([{ folderId: drafts, ownerId: meId, projectId: 'poster' }]);

    const renamed = await call(env, `/api/folders/${drafts}`, { method: 'PATCH', cookie: me, json: { name: 'Ideas' } });
    expect(renamed.status).toBe(200);
    // Taken out again: No folder.
    expect((await file(env, me, { space: 'personal', ownerId: meId, projectId: 'poster', folderId: null })).status).toBe(200);
    expect((await folders(env, me)).personal.items).toEqual([]);

    // Deleting a folder returns its designs to No folder, and the designs stay.
    await file(env, me, { space: 'personal', ownerId: meId, projectId: 'reel', folderId: clients });
    expect((await call(env, `/api/folders/${clients}`, { method: 'DELETE', cookie: me })).status).toBe(200);
    answer = await folders(env, me);
    expect(answer.personal.folders.map((f) => f.name)).toEqual(['Ideas']);
    expect(answer.personal.items).toEqual([]);
    expect((await call(env, '/api/cloud/projects/reel', { cookie: me })).status).toBe(200);
  });

  it('cleans names, refuses empty, too long and repeated ones, and stops at the cap', async () => {
    const env = devEnv();
    const me = await signIn(env, 'names@example.test');
    expect(await codeOf(await call(env, '/api/folders', { cookie: me, json: { space: 'personal', name: ' \u200b ' } }))).toBe('BAD_NAME');
    expect(await codeOf(await call(env, '/api/folders', { cookie: me, json: { space: 'personal', name: 'x'.repeat(FOLDER_NAME_MAX + 1) } }))).toBe('BAD_NAME');
    expect(await codeOf(await call(env, '/api/folders', { cookie: me, json: { space: 'elsewhere', name: 'A' } }))).toBe('BAD_REQUEST');
    await make(env, me, 'personal', 'x'.repeat(FOLDER_NAME_MAX));
    const id = await make(env, me, 'personal', 'Work\u202e');
    expect((await folders(env, me)).personal.folders.find((f) => f.id === id)?.name).toBe('Work');
    const repeat = await call(env, '/api/folders', { cookie: me, json: { space: 'personal', name: 'WORK' } });
    expect(repeat.status).toBe(409);
    expect(await codeOf(repeat)).toBe('NAME_TAKEN');
    // The cap: filled directly, then one more is refused.
    const ownerId = idOf(env, 'names@example.test');
    for (let i = 2; i < PERSONAL_FOLDERS_MAX; i += 1) {
      env.DB.sqlite.prepare("INSERT INTO design_folder (id, space, owner_id, name, created_by, created_at, updated_at) VALUES (?, 'personal', ?, ?, ?, 0, 0)")
        .run(`f${String(i)}`, ownerId, `Folder ${String(i)}`, ownerId);
    }
    expect(await codeOf(await call(env, '/api/folders', { cookie: me, json: { space: 'personal', name: 'One too many' } }))).toBe('TOO_MANY');
  });

  it('never reaches someone else’s folders or designs', async () => {
    const env = devEnv();
    const me = await signIn(env, 'me@example.test');
    const them = await signIn(env, 'them@example.test');
    const themId = idOf(env, 'them@example.test');
    const meId = idOf(env, 'me@example.test');
    await save(env, them, 'theirs', 'Theirs');
    await save(env, me, 'mine', 'Mine');
    const theirFolder = await make(env, them, 'personal', 'Private');
    expect((await folders(env, me)).personal.folders).toEqual([]);
    expect((await call(env, `/api/folders/${theirFolder}`, { method: 'PATCH', cookie: me, json: { name: 'Mine now' } })).status).toBe(404);
    expect((await call(env, `/api/folders/${theirFolder}`, { method: 'DELETE', cookie: me })).status).toBe(404);
    // Their design in my folder, or mine in theirs: not found.
    const mineFolder = await make(env, me, 'personal', 'Mine');
    expect((await file(env, me, { space: 'personal', ownerId: themId, projectId: 'theirs', folderId: mineFolder })).status).toBe(404);
    expect((await file(env, me, { space: 'personal', ownerId: meId, projectId: 'mine', folderId: theirFolder })).status).toBe(404);
    // A design only on this device is not in the account yet.
    expect(await codeOf(await file(env, me, { space: 'personal', ownerId: meId, projectId: 'nowhere', folderId: mineFolder }))).toBe('NOT_SAVED');
    expect((await folders(env, them)).personal.folders.map((f) => f.name)).toEqual(['Private']);
  });

  it('forgets a design’s place when the design or the account is deleted', async () => {
    const env = devEnv();
    const me = await signIn(env, 'gone@example.test');
    const meId = idOf(env, 'gone@example.test');
    await save(env, me, 'a', 'A');
    await save(env, me, 'b', 'B');
    const folder = await make(env, me, 'personal', 'Box');
    await file(env, me, { space: 'personal', ownerId: meId, projectId: 'a', folderId: folder });
    await file(env, me, { space: 'personal', ownerId: meId, projectId: 'b', folderId: folder });
    expect((await call(env, '/api/cloud/projects/a', { method: 'DELETE', cookie: me })).status).toBe(200);
    expect((await folders(env, me)).personal.items.map((i) => i.projectId)).toEqual(['b']);
    expect((env.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM design_folder_item WHERE project_id = 'a'").get() as { n: number }).n).toBe(0);
    expect((await call(env, `${AUTH_BASE_PATH}/delete-user`, { cookie: me, json: {} })).status).toBe(200);
    for (const table of ['design_folder', 'design_folder_item']) {
      expect((env.DB.sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n, table).toBe(0);
    }
  });
});

describe('Team folders (D-224)', () => {
  it('shows the team’s folders to everyone on it, with the team’s name and how many people, and to nobody else', async () => {
    const t = await team();
    const folder = await make(t.env, t.owner, 'team', 'Campaigns');
    for (const who of [t.owner, t.admin, t.editor, t.viewer]) {
      const answer = await folders(t.env, who);
      expect(answer.team?.folders.map((f) => f.name)).toEqual(['Campaigns']);
      expect(answer.team?.name).toBe('owner’s team');
      expect(answer.team?.people).toBe(4);
    }
    expect((await folders(t.env, t.viewer)).team).toMatchObject({ role: 'viewer', canManage: false, canFile: false });
    expect((await folders(t.env, t.editor)).team).toMatchObject({ role: 'editor', canManage: false, canFile: true });
    expect((await folders(t.env, t.admin)).team).toMatchObject({ role: 'admin', canManage: true, canFile: true });
    expect((await folders(t.env, t.stranger)).team).toBeNull();
    expect((await folders(t.env, t.other)).team?.folders).toEqual([]);
    // Someone on another team cannot touch it.
    expect((await call(t.env, `/api/folders/${folder}`, { method: 'DELETE', cookie: t.other })).status).toBe(404);
    expect(await codeOf(await call(t.env, '/api/folders', { cookie: t.stranger, json: { space: 'team', name: 'Ours' } }))).toBe('NO_TEAM');
  });

  it('lets only the owner and admins make, rename and delete Team folders', async () => {
    const t = await team();
    const byAdmin = await make(t.env, t.admin, 'team', 'Clients');
    for (const who of [t.editor, t.viewer]) {
      expect((await call(t.env, '/api/folders', { cookie: who, json: { space: 'team', name: 'Mine' } })).status).toBe(403);
      expect((await call(t.env, `/api/folders/${byAdmin}`, { method: 'PATCH', cookie: who, json: { name: 'Renamed' } })).status).toBe(403);
      expect((await call(t.env, `/api/folders/${byAdmin}`, { method: 'DELETE', cookie: who })).status).toBe(403);
    }
    expect((await call(t.env, `/api/folders/${byAdmin}`, { method: 'PATCH', cookie: t.owner, json: { name: 'Client work' } })).status).toBe(200);
    expect((await folders(t.env, t.viewer)).team?.folders.map((f) => f.name)).toEqual(['Client work']);
    const audited = t.env.DB.sqlite.prepare("SELECT action FROM audit_log WHERE action LIKE 'team.folder.%' ORDER BY at").all() as { action: string }[];
    expect(audited.map((a) => a.action)).toEqual(['team.folder.created', 'team.folder.renamed']);
  });

  it('lets editors and admins file team designs, never viewers', async () => {
    const t = await team();
    const folder = await make(t.env, t.owner, 'team', 'Campaigns');
    const design = { space: 'team', ownerId: t.editorId, projectId: 'launch' };
    const viewerTry = await file(t.env, t.viewer, { ...design, folderId: folder });
    expect(viewerTry.status).toBe(403);
    expect(await codeOf(viewerTry)).toBe('VIEW_ONLY');
    expect((await file(t.env, t.admin, { ...design, folderId: folder })).status).toBe(200);
    expect((await folders(t.env, t.viewer)).team?.items).toEqual([{ folderId: folder, ownerId: t.editorId, projectId: 'launch' }]);
    // Someone on no team, or another team, does not reach the design at all.
    expect((await file(t.env, t.other, { ...design, folderId: null })).status).toBe(404);
    expect((await file(t.env, t.stranger, { ...design, folderId: null })).status).toBe(403);
    // A team folder id is not one of My folders, and the other way round.
    const mine = await make(t.env, t.editor, 'personal', 'Mine');
    expect((await file(t.env, t.editor, { ...design, folderId: mine })).status).toBe(404);
    expect((await file(t.env, t.editor, { space: 'personal', ownerId: t.editorId, projectId: 'launch', folderId: folder })).status).toBe(404);
    // A design can be in one of its owner's folders and one of the team's at once.
    expect((await file(t.env, t.editor, { space: 'personal', ownerId: t.editorId, projectId: 'launch', folderId: mine })).status).toBe(200);
    const editorView = await folders(t.env, t.editor);
    expect(editorView.personal.items).toHaveLength(1);
    expect(editorView.team?.items).toHaveLength(1);
  });

  it('shares an unshared design by filing it only once that is confirmed', async () => {
    const t = await team();
    const folder = await make(t.env, t.owner, 'team', 'Campaigns');
    await save(t.env, t.editor, 'teaser', 'Teaser');
    const design = { space: 'team', ownerId: t.editorId, projectId: 'teaser', folderId: folder };
    const asked = await file(t.env, t.editor, design);
    expect(asked.status).toBe(409);
    expect(await codeOf(asked)).toBe('NEEDS_SHARE');
    expect((await (await call(t.env, '/api/cloud/team', { cookie: t.viewer })).json() as { designs: unknown[] }).designs).toHaveLength(1);
    const done = await file(t.env, t.editor, { ...design, share: true });
    expect(done.status).toBe(200);
    expect(await done.json()).toMatchObject({ shared: true });
    expect((await (await call(t.env, '/api/cloud/team', { cookie: t.viewer })).json() as { designs: unknown[] }).designs).toHaveLength(2);
    // A viewer's own design cannot be shared this way.
    await save(t.env, t.viewer, 'own', 'Viewer’s own');
    const viewerId = (await folders(t.env, t.viewer)).me;
    expect((await file(t.env, t.viewer, { space: 'team', ownerId: viewerId, projectId: 'own', folderId: folder, share: true })).status).toBe(403);
  });

  it('takes a design out of Team folders when it stops being shared or its sharer leaves, and not out of My folders', async () => {
    const t = await team();
    const folder = await make(t.env, t.owner, 'team', 'Campaigns');
    const mine = await make(t.env, t.editor, 'personal', 'Mine');
    await file(t.env, t.editor, { space: 'team', ownerId: t.editorId, projectId: 'launch', folderId: folder });
    await file(t.env, t.editor, { space: 'personal', ownerId: t.editorId, projectId: 'launch', folderId: mine });
    expect((await call(t.env, '/api/cloud/projects/launch/share', { method: 'DELETE', cookie: t.editor })).status).toBe(200);
    expect((await folders(t.env, t.owner)).team?.items).toEqual([]);
    expect((await folders(t.env, t.editor)).personal.items).toHaveLength(1);
    // Shared again: in No folder until filed again.
    expect((await call(t.env, '/api/cloud/projects/launch/share', { cookie: t.editor, json: {} })).status).toBe(200);
    expect((await folders(t.env, t.owner)).team?.items).toEqual([]);
    await file(t.env, t.editor, { space: 'team', ownerId: t.editorId, projectId: 'launch', folderId: folder });
    expect((await call(t.env, '/api/team/leave', { cookie: t.editor, json: {} })).status).toBe(200);
    expect((await folders(t.env, t.owner)).team?.items).toEqual([]);
    expect((t.env.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM design_folder_item WHERE space = 'team'").get() as { n: number }).n).toBe(0);
  });

  it('deletes a Team folder without touching its designs, and changes nothing once the licence has ended', async () => {
    const t = await team();
    const folder = await make(t.env, t.owner, 'team', 'Campaigns');
    await file(t.env, t.editor, { space: 'team', ownerId: t.editorId, projectId: 'launch', folderId: folder });
    const keep = await make(t.env, t.owner, 'team', 'Keep');
    expect((await call(t.env, `/api/folders/${folder}`, { method: 'DELETE', cookie: t.admin })).status).toBe(200);
    expect((await folders(t.env, t.viewer)).team?.items).toEqual([]);
    expect((await (await call(t.env, '/api/cloud/team', { cookie: t.viewer })).json() as { designs: unknown[] }).designs).toHaveLength(1);
    // The licence ends: the folders stay readable, and nothing changes.
    setPlanOf(t.env, 'owner@studio.example.test', 'team', 10, Date.now() - DAY_MS);
    expect((await folders(t.env, t.editor)).team).toMatchObject({ active: false, canFile: false, canManage: false });
    expect((await folders(t.env, t.editor)).team?.folders.map((f) => f.name)).toEqual(['Keep']);
    expect(await codeOf(await file(t.env, t.editor, { space: 'team', ownerId: t.editorId, projectId: 'launch', folderId: keep }))).toBe('TEAM_ENDED');
    expect(await codeOf(await call(t.env, `/api/folders/${keep}`, { method: 'DELETE', cookie: t.owner }))).toBe('TEAM_ENDED');
  });
});

describe('folders: the checks in front (D-224)', () => {
  it('needs a session, the site’s own origin, JSON and a small body', async () => {
    const env = devEnv();
    expect((await call(env, '/api/folders')).status).toBe(401);
    const me = await signIn(env, 'checks@example.test');
    expect((await call(env, '/api/folders', { cookie: me, json: { space: 'personal', name: 'A' }, origin: 'https://elsewhere.example.test' })).status).toBe(403);
    expect((await call(env, '/api/folders', { cookie: me, json: { space: 'personal', name: 'A' }, origin: null })).status).toBe(403);
    expect((await call(env, '/api/folders', { cookie: me, raw: 'not json' })).status).toBe(400);
    expect((await call(env, '/api/folders', { cookie: me, raw: JSON.stringify({ space: 'personal', name: 'x'.repeat(5000) }) })).status).toBe(413);
    expect((await call(env, '/api/folders/nope/deeper', { cookie: me })).status).toBe(404);
    expect((await call(env, '/api/folders/items', { cookie: me })).status).toBe(405);
    expect(await codeOf(await file(env, me, { space: 'personal', ownerId: '../x', projectId: 'p', folderId: null }))).toBe('BAD_REQUEST');
  });
});
