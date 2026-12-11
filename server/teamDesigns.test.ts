import { createHash } from 'node:crypto';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { DAY_MS } from '../src/plans/trial';
import { COMMENT_MAX } from '../src/cloud/teamDesigns';
import { API_LIMITS } from './rateLimit';
import { AUTH_BASE_PATH } from './auth';
import { handleApi } from './app';
import { mediaKey } from './cloud/store';
import type { Env } from './env';
import { applyMigrations, memoryD1 } from './test/d1';
import { memoryR2, type MemoryR2 } from './test/r2';
import { TEST_TOKEN } from './turnstile';

/*
 * Team designs and comments (D-202), through the Worker's own `handleApi` on
 * an in-memory D1 and R2: who may open, save, add media to and comment on a
 * design shared with a team, across the sharer, the owner, an admin, an
 * editor, a viewer, someone on no team and someone on another team; an ended
 * licence; sharing and stopping; leaving; conflicts between two editors;
 * mentions, their emails and the comment limit. Every address is an
 * example.test one.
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

type Init = { method?: string; cookie?: string; json?: unknown; bytes?: Uint8Array; type?: string; kind?: string };

async function call(env: Env, path: string, init: Init = {}): Promise<Response> {
  const headers: Record<string, string> = { 'x-dev-client-ip': '203.0.113.77', Origin: ORIGIN };
  if (init.cookie !== undefined) headers['Cookie'] = init.cookie;
  if (init.json !== undefined) headers['Content-Type'] = 'application/json';
  if (init.bytes !== undefined) headers['Content-Type'] = init.type ?? 'image/png';
  if (init.kind !== undefined) headers['X-Media-Kind'] = init.kind;
  const body = init.json !== undefined ? JSON.stringify(init.json) : init.bytes !== undefined ? new Uint8Array(init.bytes) : undefined;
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
  // A display name, as the profile would give one.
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

async function mailTo(env: TestEnv, email: string): Promise<{ subject: string; text: string; html: string }[]> {
  return (await env.DB.prepare('SELECT subject, text, html FROM dev_mailbox WHERE recipient = ? ORDER BY at').bind(email).all<{ subject: string; text: string; html: string }>()).results;
}

async function teamOwner(env: TestEnv, email: string): Promise<string> {
  const cookie = await signIn(env, email);
  setPlanOf(env, email, 'team', 10, Date.now() + 30 * DAY_MS);
  return cookie;
}

async function join(env: TestEnv, by: string, email: string, role: 'admin' | 'editor' | 'viewer'): Promise<string> {
  const sent = await call(env, '/api/team/invites', { cookie: by, json: { email, role } });
  expect(sent.status, await sent.clone().text()).toBe(201);
  const invite = (await mailTo(env, email)).filter((m) => m.subject.startsWith('You are invited')).pop();
  const token = /invite=([A-Za-z0-9_-]+)/.exec(invite?.text ?? '')?.[1] ?? '';
  const cookie = await signIn(env, email);
  const accepted = await call(env, '/api/team/accept', { cookie, json: { token } });
  expect(accepted.status, await accepted.clone().text()).toBe(200);
  return cookie;
}

const hashOf = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

function photo(seed: number): Uint8Array {
  const bytes = new Uint8Array(1024);
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = (i * 17 + seed) % 256;
  return bytes;
}

function doc(id: string, name: string, baseVersion: number | null, media: { id: string; hash: string }[] = []) {
  return {
    baseVersion, schemaVersion: 7, project: { id, name, scenes: [{ id: 's1' }] },
    media: media.map((m) => ({ ...m, kind: 'image', name: 'photo.png', type: 'image/png' })),
  };
}

const codeOf = async (response: Response): Promise<string> => (await response.clone().json() as { code: string }).code;

type Team = {
  env: TestEnv;
  owner: string; admin: string; editor: string; editor2: string; viewer: string; stranger: string; other: string;
  ownerId: string;
  /** The editor's own project, shared with the team. */
  sharer: string; sharerId: string; project: string;
};

const P = 'design-1';

/** A team of five, and a stranger on no team, and the owner of another team; the editor shares one design. */
async function team(): Promise<Team> {
  const env = devEnv();
  const owner = await teamOwner(env, 'owner@studio.example.test');
  const admin = await join(env, owner, 'admin@studio.example.test', 'admin');
  const editor = await join(env, owner, 'editor@studio.example.test', 'editor');
  const editor2 = await join(env, owner, 'editor2@studio.example.test', 'editor');
  const viewer = await join(env, owner, 'viewer@studio.example.test', 'viewer');
  const stranger = await signIn(env, 'stranger@elsewhere.example.test');
  const other = await teamOwner(env, 'owner@other.example.test');
  const saved = await call(env, `/api/cloud/projects/${P}`, { method: 'PUT', cookie: editor, json: doc(P, 'Spring launch', null) });
  expect(saved.status, await saved.clone().text()).toBe(200);
  const shared = await call(env, `/api/cloud/projects/${P}/share`, { method: 'POST', cookie: editor, json: {} });
  expect(shared.status, await shared.clone().text()).toBe(200);
  return {
    env, owner, admin, editor, editor2, viewer, stranger, other,
    ownerId: idOf(env, 'owner@studio.example.test'),
    sharer: editor, sharerId: idOf(env, 'editor@studio.example.test'), project: P,
  };
}

const base = (t: Team): string => `/api/cloud/team/${t.sharerId}/${t.project}`;

describe('team designs: sharing (D-202)', () => {
  it('lists a shared design for everyone on the team, and for nobody else', async () => {
    const t = await team();
    for (const who of [t.owner, t.admin, t.editor, t.editor2, t.viewer]) {
      const listed = await (await call(t.env, '/api/cloud/team', { cookie: who })).json() as { designs: { name: string; ownerId: string }[]; team: { role: string } };
      expect(listed.designs.map((d) => d.name)).toEqual(['Spring launch']);
      expect(listed.designs[0]?.ownerId).toBe(t.sharerId);
    }
    expect(((await (await call(t.env, '/api/cloud/team', { cookie: t.stranger })).json()) as { team: unknown; designs: unknown[] })).toEqual({ team: null, designs: [] });
    expect(((await (await call(t.env, '/api/cloud/team', { cookie: t.other })).json()) as { designs: unknown[] }).designs).toEqual([]);
  });

  it('lets only the project’s owner share it, and never a viewer', async () => {
    const t = await team();
    // The viewer's own project.
    await call(t.env, '/api/cloud/projects/mine', { method: 'PUT', cookie: t.viewer, json: doc('mine', 'Viewer’s own', null) });
    const refused = await call(t.env, '/api/cloud/projects/mine/share', { method: 'POST', cookie: t.viewer, json: {} });
    expect(refused.status).toBe(403);
    expect(await codeOf(refused)).toBe('VIEW_ONLY');
    // Someone else's project id names nothing in the caller's own space.
    expect((await call(t.env, `/api/cloud/projects/${P}/share`, { method: 'POST', cookie: t.admin, json: {} })).status).toBe(404);
    // Someone on no team cannot share at all.
    await call(t.env, '/api/cloud/projects/solo', { method: 'PUT', cookie: t.stranger, json: doc('solo', 'Solo', null) });
    expect(await codeOf(await call(t.env, '/api/cloud/projects/solo/share', { method: 'POST', cookie: t.stranger, json: {} }))).toBe('NO_TEAM');
  });

  it('stops sharing for the sharer, the owner and admins, never an editor or viewer who did not share it', async () => {
    const t = await team();
    for (const who of [t.editor2, t.viewer]) {
      const refused = await call(t.env, `${base(t)}/share`, { method: 'DELETE', cookie: who });
      expect(refused.status).toBe(403);
    }
    expect((await call(t.env, `${base(t)}/share`, { method: 'DELETE', cookie: t.stranger })).status).toBe(404);
    expect((await call(t.env, `${base(t)}/share`, { method: 'DELETE', cookie: t.admin })).status).toBe(200);
    expect((await call(t.env, base(t), { cookie: t.viewer })).status).toBe(404);
    // Shared again, and stopped by the sharer from their own space.
    expect((await call(t.env, `/api/cloud/projects/${P}/share`, { method: 'POST', cookie: t.editor, json: {} })).status).toBe(200);
    expect((await call(t.env, `/api/cloud/projects/${P}/share`, { method: 'DELETE', cookie: t.editor })).status).toBe(200);
    expect((await call(t.env, base(t), { cookie: t.owner })).status).toBe(404);
    // The sharer keeps their design.
    expect((await call(t.env, `/api/cloud/projects/${P}`, { cookie: t.editor })).status).toBe(200);
  });
});

describe('team designs: the authorisation matrix (D-202)', () => {
  it('opens, saves and adds media by role, and refuses strangers and other teams', async () => {
    const t = await team();
    const bytes = photo(3);
    const hash = hashOf(bytes);
    type Row = { who: keyof Team; read: number; save: number; media: number; versions: number };
    const matrix: Row[] = [
      { who: 'owner', read: 200, save: 200, media: 201, versions: 200 },
      { who: 'admin', read: 200, save: 200, media: 200, versions: 200 },
      { who: 'editor2', read: 200, save: 200, media: 200, versions: 200 },
      { who: 'viewer', read: 200, save: 403, media: 403, versions: 200 },
      { who: 'stranger', read: 404, save: 404, media: 404, versions: 404 },
      { who: 'other', read: 404, save: 404, media: 404, versions: 404 },
    ];
    for (const row of matrix) {
      const cookie = t[row.who] as string;
      const read = await call(t.env, base(t), { cookie });
      expect(read.status, `${row.who} reads`).toBe(row.read);
      expect((await call(t.env, `${base(t)}/versions`, { cookie })).status, `${row.who} lists versions`).toBe(row.versions);
      const media = await call(t.env, `${base(t)}/media/${hash}`, { method: 'PUT', cookie, bytes, kind: 'image' });
      expect(media.status, `${row.who} adds media`).toBe(row.media);
      const current = row.read === 200 ? (await read.json() as { currentVersion: number }).currentVersion : 1;
      const saved = await call(t.env, base(t), { method: 'PUT', cookie, json: doc(P, `By ${row.who}`, current) });
      expect(saved.status, `${row.who} saves`).toBe(row.save);
    }
    // Media added by the team is in the sharer's space, counted against the sharer's allowance.
    expect(t.env.MEDIA.objects.has(mediaKey(t.sharerId, hash))).toBe(true);
    expect(t.env.MEDIA.objects.has(mediaKey(t.ownerId, hash))).toBe(false);
    // The viewer is told plainly.
    const viewerSave = await call(t.env, base(t), { method: 'PUT', cookie: t.viewer, json: doc(P, 'Nope', 1) });
    expect(await codeOf(viewerSave)).toBe('VIEW_ONLY');
    expect((await viewerSave.json() as { message: string }).message).toContain('Make a copy');
    // A viewer cannot restore either, nor start a multipart upload.
    expect((await call(t.env, `${base(t)}/versions/1/restore`, { method: 'POST', cookie: t.viewer, json: {} })).status).toBe(403);
    expect((await call(t.env, `${base(t)}/media/${hashOf(photo(9))}/uploads`, { method: 'POST', cookie: t.viewer, json: { kind: 'image', type: 'image/png', bytes: 9_000_000 } })).status).toBe(403);
    // Nobody but the sharer deletes the project; the team path has no delete.
    expect((await call(t.env, base(t), { method: 'DELETE', cookie: t.owner })).status).toBe(405);
  });

  it('records who saved each version and shows their name in the history', async () => {
    const t = await team();
    await call(t.env, base(t), { method: 'PUT', cookie: t.editor2, json: doc(P, 'Second', 1) });
    const listed = await (await call(t.env, `${base(t)}/versions`, { cookie: t.viewer })).json() as { versions: { version: number; savedByName: string | null }[] };
    expect(listed.versions.map((v) => [v.version, v.savedByName])).toEqual([[2, 'editor2'], [1, 'editor']]);
  });

  it('keeps both sides when two editors save from the same version', async () => {
    const t = await team();
    const first = await call(t.env, base(t), { method: 'PUT', cookie: t.editor2, json: doc(P, 'Editor two', 1) });
    expect(first.status).toBe(200);
    const second = await call(t.env, base(t), { method: 'PUT', cookie: t.admin, json: doc(P, 'Admin', 1) });
    expect(second.status).toBe(409);
    const body = await second.json() as { code: string; message: string; savedAs: number; currentVersion: number };
    expect(body).toMatchObject({ code: 'CONFLICT', savedAs: 3, currentVersion: 2 });
    expect(body.message).toContain('someone else on your team');
    const opened = await (await call(t.env, base(t), { cookie: t.editor })).json() as { name: string };
    expect(opened.name).toBe('Editor two');
  });

  it('keeps team designs readable once the licence ends, and refuses changes with the ended wording', async () => {
    const t = await team();
    setPlanOf(t.env, 'owner@studio.example.test', 'team', 10, Date.UTC(2026, 0, 3));
    expect((await call(t.env, base(t), { cookie: t.editor2 })).status).toBe(200);
    const refused = await call(t.env, base(t), { method: 'PUT', cookie: t.editor2, json: doc(P, 'Late', 1) });
    expect(refused.status).toBe(403);
    const body = await refused.json() as { code: string; message: string };
    expect(body.code).toBe('TEAM_ENDED');
    expect(body.message).toBe('Your team’s licence ended on 3 January 2026, so team designs are read-only. Ask your team owner to renew it.');
    const comment = await call(t.env, `${base(t)}/comments`, { cookie: t.viewer, json: { body: 'Hello', sceneIndex: 0, timeMs: 0 } });
    expect(await codeOf(comment)).toBe('TEAM_ENDED');
    // The sharer always keeps their own: saving to their own space goes on.
    expect((await call(t.env, `/api/cloud/projects/${P}`, { method: 'PUT', cookie: t.editor, json: doc(P, 'Mine still', 1) })).status).toBe(200);
  });

  it('takes away designs others shared from someone who leaves, and unshares what they shared', async () => {
    const t = await team();
    // The viewer shares nothing; editor2 shares one of their own.
    await call(t.env, '/api/cloud/projects/d2', { method: 'PUT', cookie: t.editor2, json: doc('d2', 'Editor two’s', null) });
    expect((await call(t.env, '/api/cloud/projects/d2/share', { method: 'POST', cookie: t.editor2, json: {} })).status).toBe(200);
    expect((await call(t.env, '/api/team/leave', { cookie: t.editor2, json: {} })).status).toBe(200);
    // They no longer reach the editor's design…
    expect((await call(t.env, base(t), { cookie: t.editor2 })).status).toBe(404);
    // …and theirs is no longer a team design, but still theirs.
    const listed = await (await call(t.env, '/api/cloud/team', { cookie: t.viewer })).json() as { designs: { name: string }[] };
    expect(listed.designs.map((d) => d.name)).toEqual(['Spring launch']);
    expect((await call(t.env, '/api/cloud/projects/d2', { cookie: t.editor2 })).status).toBe(200);
    // Removing someone does the same.
    const viewerId = idOf(t.env, 'viewer@studio.example.test');
    expect((await call(t.env, `/api/team/members/${viewerId}/remove`, { cookie: t.owner, json: {} })).status).toBe(200);
    expect((await call(t.env, base(t), { cookie: t.viewer })).status).toBe(404);
  });

  it('refuses ids that are not the studio’s, and requests from elsewhere', async () => {
    const t = await team();
    expect((await call(t.env, `/api/cloud/team/${t.sharerId}/bad.id`, { cookie: t.owner })).status).toBe(404);
    expect((await call(t.env, `${base(t)}/elsewhere`, { cookie: t.owner })).status).toBe(404);
    const foreign = await handleApi(new Request(`${ORIGIN}${base(t)}/comments`, {
      method: 'POST', headers: { Cookie: t.owner, Origin: 'https://evil.example.test', 'Content-Type': 'application/json' }, body: JSON.stringify({ body: 'x' }),
    }), t.env, runtime);
    expect(foreign.status).toBe(403);
  });
});

type Comments = { comments: { id: string; parentId: string | null; body: string; deleted: boolean; resolvedAt: number | null; unread: boolean; sceneIndex: number | null; timeMs: number | null }[]; people: { id: string }[]; me: { canComment: boolean; canEdit: boolean } };

async function comments(t: Team, cookie: string): Promise<Comments> {
  return await (await call(t.env, `${base(t)}/comments`, { cookie })).json() as Comments;
}

async function post(t: Team, cookie: string, body: Record<string, unknown>): Promise<Response> {
  return call(t.env, `${base(t)}/comments`, { cookie, json: { sceneIndex: 1, timeMs: 4200, ...body } });
}

describe('comments on team designs (D-202)', () => {
  it('lets everyone on the team comment and reply, pinned to a scene and a moment', async () => {
    const t = await team();
    const made = await post(t, t.viewer, { body: 'The logo is too small here.' });
    expect(made.status, await made.clone().text()).toBe(201);
    const { id } = await made.json() as { id: string };
    expect((await post(t, t.editor2, { body: 'Agreed.', parentId: id })).status).toBe(201);
    // Replies are one level deep.
    const listed = await comments(t, t.owner);
    const reply = listed.comments.find((c) => c.parentId === id);
    expect((await post(t, t.owner, { body: 'Deeper', parentId: reply?.id })).status).toBe(404);
    expect(listed.comments.map((c) => [c.body, c.sceneIndex, c.timeMs])).toEqual([['The logo is too small here.', 1, 4200], ['Agreed.', 1, 4200]]);
    expect(listed.me).toEqual(expect.objectContaining({ canComment: true, canEdit: true }));
    expect((await comments(t, t.viewer)).me).toEqual(expect.objectContaining({ canComment: true, canEdit: false }));
    // Strangers and other teams see nothing.
    expect((await call(t.env, `${base(t)}/comments`, { cookie: t.stranger })).status).toBe(404);
    expect((await post(t, t.other, { body: 'Hi' })).status).toBe(404);
  });

  it('checks the words: plain text, not empty, at most 2,000 characters', async () => {
    const t = await team();
    expect(await codeOf(await post(t, t.editor, { body: '   ' }))).toBe('BAD_REQUEST');
    expect((await post(t, t.editor, { body: 'x'.repeat(COMMENT_MAX + 1) })).status).toBe(400);
    expect((await post(t, t.editor, { body: 'x'.repeat(COMMENT_MAX) })).status).toBe(201);
    expect((await post(t, t.editor, { body: 'Pinned badly', sceneIndex: -1 })).status).toBe(400);
    // HTML is kept as the text it is; the studio draws it as text.
    expect((await post(t, t.editor, { body: '<b>bold</b>' })).status).toBe(201);
    expect((await comments(t, t.owner)).comments.at(-1)?.body).toBe('<b>bold</b>');
  });

  it('resolves and reopens: the author, the owner, admins and editors; a viewer only their own', async () => {
    const t = await team();
    const { id: byEditor } = await (await post(t, t.editor, { body: 'Swap the photo' })).json() as { id: string };
    const { id: byViewer } = await (await post(t, t.viewer, { body: 'Typo in the title' })).json() as { id: string };
    expect((await call(t.env, `${base(t)}/comments/${byEditor}/resolve`, { cookie: t.viewer, json: {} })).status).toBe(403);
    expect((await call(t.env, `${base(t)}/comments/${byViewer}/resolve`, { cookie: t.viewer, json: {} })).status).toBe(200);
    for (const who of [t.editor2, t.admin, t.owner]) {
      expect((await call(t.env, `${base(t)}/comments/${byEditor}/resolve`, { cookie: who, json: {} })).status).toBe(200);
      expect((await call(t.env, `${base(t)}/comments/${byEditor}/reopen`, { cookie: who, json: {} })).status).toBe(200);
    }
    const listed = await comments(t, t.owner);
    expect(listed.comments.find((c) => c.id === byViewer)?.resolvedAt).not.toBeNull();
    expect(listed.comments.find((c) => c.id === byEditor)?.resolvedAt).toBeNull();
    const designs = await (await call(t.env, '/api/cloud/team', { cookie: t.owner })).json() as { designs: { openThreads: number }[] };
    expect(designs.designs[0]?.openThreads).toBe(1);
  });

  it('lets only the author edit, and the author, owner and admins delete', async () => {
    const t = await team();
    const { id } = await (await post(t, t.editor2, { body: 'First thought' })).json() as { id: string };
    for (const who of [t.owner, t.admin, t.editor, t.viewer]) {
      expect((await call(t.env, `${base(t)}/comments/${id}`, { method: 'PATCH', cookie: who, json: { body: 'Changed' } })).status).toBe(403);
    }
    expect((await call(t.env, `${base(t)}/comments/${id}`, { method: 'PATCH', cookie: t.editor2, json: { body: 'Second thought' } })).status).toBe(200);
    for (const who of [t.editor, t.viewer]) {
      expect((await call(t.env, `${base(t)}/comments/${id}`, { method: 'DELETE', cookie: who })).status).toBe(403);
    }
    const { id: other } = await (await post(t, t.viewer, { body: 'Mine' })).json() as { id: string };
    expect((await call(t.env, `${base(t)}/comments/${other}`, { method: 'DELETE', cookie: t.viewer })).status).toBe(200);
    expect((await post(t, t.viewer, { body: 'Reply', parentId: id })).status).toBe(201);
    expect((await call(t.env, `${base(t)}/comments/${id}`, { method: 'DELETE', cookie: t.admin })).status).toBe(200);
    const listed = await comments(t, t.owner);
    // A deleted thread with a reply keeps its place, without its words; a deleted one alone is gone.
    expect(listed.comments.map((c) => [c.deleted, c.body])).toEqual([[true, ''], [false, 'Reply']]);
  });

  it('refuses comments on a design that is not shared', async () => {
    const t = await team();
    await call(t.env, '/api/cloud/projects/private', { method: 'PUT', cookie: t.editor, json: doc('private', 'Private', null) });
    const own = await call(t.env, `/api/cloud/team/${t.sharerId}/private/comments`, { cookie: t.editor, json: { body: 'Note to self', sceneIndex: 0, timeMs: 0 } });
    expect(own.status).toBe(404);
    expect(await codeOf(own)).toBe('NOT_SHARED');
    expect((await call(t.env, `/api/cloud/projects/${P}/comments`, { cookie: t.editor })).status).toBe(404);
  });
});

describe('mentions (D-202)', () => {
  it('mentions only people on the design’s team', async () => {
    const t = await team();
    const strangerId = idOf(t.env, 'stranger@elsewhere.example.test');
    const refused = await post(t, t.viewer, { body: `Hey <@${strangerId}>` });
    expect(refused.status).toBe(400);
    expect(await codeOf(refused)).toBe('NOT_ON_TEAM');
    const otherId = idOf(t.env, 'owner@other.example.test');
    expect(await codeOf(await post(t, t.viewer, { body: `<@${otherId}>` }))).toBe('NOT_ON_TEAM');
  });

  it('sends one email a person a comment, with the design, the comment and a link to it', async () => {
    const t = await team();
    const ownerEmail = 'owner@studio.example.test';
    const before = (await mailTo(t.env, ownerEmail)).length;
    const made = await post(t, t.viewer, { body: `<@${t.ownerId}> the colours <@${t.ownerId}> again, and <@${t.sharerId}>` });
    expect(made.status, await made.clone().text()).toBe(201);
    const { id } = await made.json() as { id: string };
    const mail = (await mailTo(t.env, ownerEmail)).slice(before);
    expect(mail).toHaveLength(1);
    expect(mail[0]?.subject).toBe('viewer mentioned you on “Spring launch”');
    expect(mail[0]?.text).toContain('@owner the colours @owner again, and @editor');
    expect(mail[0]?.text).toContain(`/studio?design=${t.sharerId}.${P}&comment=${id}`);
    expect(mail[0]?.html).not.toContain('<@');
    expect((await mailTo(t.env, 'editor@studio.example.test')).filter((m) => m.subject.includes('mentioned you'))).toHaveLength(1);
    // Editing the comment does not email the same people again.
    await call(t.env, `${base(t)}/comments/${id}`, { method: 'PATCH', cookie: t.viewer, json: { body: `<@${t.ownerId}> fixed wording` } });
    expect((await mailTo(t.env, ownerEmail)).slice(before)).toHaveLength(1);
    // A second mention on the same design, while the first is unread, waits in the list rather than emailing again.
    await post(t, t.admin, { body: `<@${t.ownerId}> also this` });
    expect((await mailTo(t.env, ownerEmail)).slice(before)).toHaveLength(1);
    // Nobody is emailed about their own mention.
    await post(t, t.owner, { body: `Note for <@${t.ownerId}>` });
    expect((await mailTo(t.env, ownerEmail)).slice(before)).toHaveLength(1);
  });

  it('lists the caller’s mentions with an unread count, and reading the thread marks them read', async () => {
    const t = await team();
    const { id } = await (await post(t, t.viewer, { body: `<@${t.ownerId}> please check the ending` })).json() as { id: string };
    type Mentions = { unread: number; mentions: { commentId: string; designName: string; authorName: string; excerpt: string; read: boolean }[] };
    const listed = await (await call(t.env, '/api/cloud/mentions', { cookie: t.owner })).json() as Mentions;
    expect(listed.unread).toBe(1);
    expect(listed.mentions[0]).toMatchObject({ commentId: id, designName: 'Spring launch', authorName: 'viewer', excerpt: '@owner please check the ending', read: false });
    expect((await comments(t, t.owner)).comments[0]?.unread).toBe(true);
    // Somebody else cannot mark the owner's mentions read.
    await call(t.env, `${base(t)}/comments/read`, { cookie: t.viewer, json: { ids: [id] } });
    expect(((await (await call(t.env, '/api/cloud/mentions', { cookie: t.owner })).json()) as Mentions).unread).toBe(1);
    expect((await call(t.env, `${base(t)}/comments/read`, { cookie: t.owner, json: { ids: [id] } })).status).toBe(200);
    const after = await (await call(t.env, '/api/cloud/mentions', { cookie: t.owner })).json() as Mentions;
    expect(after.unread).toBe(0);
    expect(after.mentions[0]?.read).toBe(true);
    // Once the design is no longer shared, its mentions leave the list.
    await call(t.env, `${base(t)}/share`, { method: 'DELETE', cookie: t.owner });
    expect(((await (await call(t.env, '/api/cloud/mentions', { cookie: t.owner })).json()) as Mentions).mentions).toEqual([]);
  });

  it('limits how many comments one account makes', async () => {
    const t = await team();
    for (let i = 0; i < API_LIMITS.comment.max; i += 1) {
      expect((await post(t, t.editor2, { body: `Comment ${String(i)}` })).status).toBe(201);
    }
    const limited = await post(t, t.editor2, { body: 'One too many' });
    expect(limited.status).toBe(429);
    expect(limited.headers.get('Retry-After')).not.toBeNull();
    // Others are not held back by it.
    expect((await post(t, t.viewer, { body: 'Still fine' })).status).toBe(201);
  });
});
