import { beforeAll, describe, expect, it, vi } from 'vitest';
import { DAY_MS } from '../src/plans/trial';
import { ATTACHMENTS_API } from '../src/messages/attachmentRules';
import { AUTH_BASE_PATH } from './auth';
import { handleApi } from './app';
import { sweepAttachments } from './attachments';
import type { Env } from './env';
import { applyMigrations, memoryD1 } from './test/d1';
import { memoryR2, type MemoryR2 } from './test/r2';
import { TEST_TOKEN } from './turnstile';

/*
 * Files on team messages (D-234), through the Worker's own `handleApi` on an
 * in-memory D1 and R2: only someone on a team sends one; the type comes from
 * the file's bytes; only the conversation's people read it, served as itself
 * with headers that stop it running as a page; someone else's upload cannot
 * be attached or read; deleting the message takes its files, and the daily
 * job removes them. Every address is an example.test one.
 */

const ORIGIN = 'http://localhost:8787';
const MESSAGES = '/api/team/messages';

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

type Init = { method?: string; cookie?: string; json?: unknown; bytes?: Uint8Array<ArrayBuffer>; origin?: string | null; type?: string };

async function call(env: Env, path: string, init: Init = {}): Promise<Response> {
  const headers: Record<string, string> = { 'x-dev-client-ip': '203.0.113.78' };
  if (init.origin !== null) headers['Origin'] = init.origin ?? ORIGIN;
  if (init.cookie !== undefined) headers['Cookie'] = init.cookie;
  const body = init.json !== undefined ? JSON.stringify(init.json) : init.bytes;
  if (body !== undefined) headers['Content-Type'] = init.type ?? 'application/json';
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
  return (response.headers.getSetCookie().find((line) => line.startsWith('qms.session_token=')) ?? '').split(';')[0] ?? '';
}

const idOf = (env: TestEnv, email: string): string => (env.DB.sqlite.prepare('SELECT id FROM "user" WHERE email = ?').get(email) as { id: string }).id;

async function teamOwner(env: TestEnv, email: string): Promise<string> {
  const cookie = await signIn(env, email);
  env.DB.sqlite.prepare('UPDATE "user" SET plan = ?, planSeats = ?, planEndsAt = ? WHERE email = ?')
    .run('team', 10, new Date(Date.now() + 30 * DAY_MS).toISOString(), email);
  return cookie;
}

async function join(env: TestEnv, by: string, email: string): Promise<string> {
  const sent = await call(env, '/api/team/invites', { cookie: by, json: { email, role: 'editor' } });
  expect(sent.status, await sent.clone().text()).toBe(201);
  const { results } = await env.DB.prepare('SELECT text FROM dev_mailbox WHERE recipient = ? ORDER BY at').bind(email).all<{ text: string }>();
  const token = /invite=([A-Za-z0-9_-]+)/.exec(results.pop()?.text ?? '')?.[1] ?? '';
  const cookie = await signIn(env, email);
  const accepted = await call(env, '/api/team/accept', { cookie, json: { token } });
  expect(accepted.status, await accepted.clone().text()).toBe(200);
  return cookie;
}

const E = {
  owner: 'owner@files.example.test', ada: 'ada@files.example.test', alan: 'alan@files.example.test',
  stranger: 'stranger@elsewhere.example.test', other: 'owner@other.example.test',
};

/** A team of three, someone on no team, and the owner of another team. */
async function team(): Promise<{ env: TestEnv; owner: string; ada: string; alan: string; stranger: string; other: string }> {
  const env = devEnv();
  const owner = await teamOwner(env, E.owner);
  const ada = await join(env, owner, E.ada);
  const alan = await join(env, owner, E.alan);
  const stranger = await signIn(env, E.stranger);
  const other = await teamOwner(env, E.other);
  return { env, owner, ada, alan, stranger, other };
}

/** A real PNG's first bytes, and enough after them to be a file. */
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 1, 2, 3, 4]);
const TEXT = new TextEncoder().encode('<script>alert(1)</script> not a picture');

async function upload(env: TestEnv, cookie: string, bytes: Uint8Array<ArrayBuffer>, name = 'menu photo.png', init: Partial<Init> = {}): Promise<Response> {
  return call(env, `${ATTACHMENTS_API}?name=${encodeURIComponent(name)}`, { cookie, bytes, type: 'image/png', ...init });
}

async function uploaded(env: TestEnv, cookie: string): Promise<string> {
  const response = await upload(env, cookie, PNG);
  expect(response.status, await response.clone().text()).toBe(201);
  return (await response.json() as { attachment: { id: string } }).attachment.id;
}

async function teamChat(env: TestEnv, cookie: string): Promise<string> {
  const listed = await (await call(env, `${MESSAGES}/conversations`, { cookie })).json() as { conversations: { id: string; kind: string }[] };
  return listed.conversations.find((c) => c.kind === 'team')?.id ?? '';
}

describe('sending a file up (D-234)', () => {
  it('is for people on a team, from our own pages, and only for pictures, clips and sound', async () => {
    const { env, ada, stranger } = await team();
    expect((await upload(env, stranger, PNG)).status).toBe(403);
    expect((await upload(env, ada, PNG, 'x.png', { origin: null })).status).toBe(403);
    expect((await upload(env, ada, PNG, 'x.png', { origin: 'https://evil.example.test' })).status).toBe(403);
    // Called a PNG, but its bytes say otherwise.
    expect((await upload(env, ada, TEXT)).status).toBe(415);
    const response = await upload(env, ada, PNG, '../../secret/menu<photo>.png', { type: 'text/html' });
    expect(response.status).toBe(201);
    const { attachment } = await response.json() as { attachment: { name: string; type: string; bytes: number } };
    // The type is what the bytes say, and the name loses its folders and its awkward characters.
    expect(attachment).toMatchObject({ name: 'menuphoto.png', type: 'image/png', bytes: PNG.byteLength });
  });

  it('counts towards the team’s storage', async () => {
    const { env, ada } = await team();
    await uploaded(env, ada);
    const used = await (await call(env, '/api/cloud/storage', { cookie: ada })).json() as { usedBytes: number };
    expect(used.usedBytes).toBeGreaterThanOrEqual(PNG.byteLength);
  });
});

describe('a file on a message (D-234)', () => {
  it('is read by the conversation’s people only, served as itself', async () => {
    const { env, owner, ada, stranger, other } = await team();
    const chat = await teamChat(env, ada);
    const file = await uploaded(env, ada);
    // Before it is sent, only its uploader reads it.
    expect((await call(env, `${ATTACHMENTS_API}/${file}`, { cookie: owner })).status).toBe(404);
    const sent = await call(env, `${MESSAGES}/conversations/${chat}/messages`, { cookie: ada, json: { body: '', attachmentIds: [file] } });
    expect(sent.status, await sent.clone().text()).toBe(201);
    const { message } = await sent.json() as { message: { body: string; attachments: { id: string }[] } };
    expect(message.body).toBe('');
    expect(message.attachments.map((a) => a.id)).toEqual([file]);

    const read = await call(env, `${ATTACHMENTS_API}/${file}`, { cookie: owner });
    expect(read.status).toBe(200);
    expect(read.headers.get('Content-Type')).toBe('image/png');
    expect(read.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(read.headers.get('Content-Security-Policy')).toContain('sandbox');
    expect(read.headers.get('Content-Disposition')).toMatch(/^inline; filename="menu photo.png"/);
    expect(new Uint8Array(await read.arrayBuffer())).toEqual(PNG);
    const saved = await call(env, `${ATTACHMENTS_API}/${file}?download=1`, { cookie: owner });
    expect(saved.headers.get('Content-Disposition')).toMatch(/^attachment;/);
    // Nobody off the team: not someone on no team, not another team's owner, not signed out.
    expect((await call(env, `${ATTACHMENTS_API}/${file}`, { cookie: stranger })).status).toBe(404);
    expect((await call(env, `${ATTACHMENTS_API}/${file}`, { cookie: other })).status).toBe(404);
    expect((await call(env, `${ATTACHMENTS_API}/${file}`)).status).toBe(401);

    const listed = await (await call(env, `${MESSAGES}/conversations`, { cookie: owner })).json() as { conversations: { id: string; preview: string }[] };
    expect(listed.conversations.find((c) => c.id === chat)?.preview).toBe('Sent a file');
  });

  it('in a direct conversation is for its two people only', async () => {
    const { env, owner, ada, alan } = await team();
    const started = await (await call(env, `${MESSAGES}/conversations/direct`, { cookie: ada, json: { userId: idOf(env, E.alan) } })).json() as { id: string };
    const file = await uploaded(env, ada);
    const sent = await call(env, `${MESSAGES}/conversations/${started.id}/messages`, { cookie: ada, json: { body: 'For the cover', attachmentIds: [file] } });
    expect(sent.status, await sent.clone().text()).toBe(201);
    expect((await call(env, `${ATTACHMENTS_API}/${file}`, { cookie: alan })).status).toBe(200);
    // Not even the team's owner.
    expect((await call(env, `${ATTACHMENTS_API}/${file}`, { cookie: owner })).status).toBe(404);
  });

  it('cannot carry someone else’s upload, or too many files', async () => {
    const { env, ada, alan } = await team();
    const chat = await teamChat(env, ada);
    const adas = await uploaded(env, ada);
    const taken = await call(env, `${MESSAGES}/conversations/${chat}/messages`, { cookie: alan, json: { body: 'Mine now', attachmentIds: [adas] } });
    expect(taken.status).toBe(400);
    const many = await Promise.all([1, 2, 3, 4, 5].map(() => uploaded(env, alan)));
    expect((await call(env, `${MESSAGES}/conversations/${chat}/messages`, { cookie: alan, json: { body: 'Lots', attachmentIds: many } })).status).toBe(400);
    expect((await call(env, `${MESSAGES}/conversations/${chat}/messages`, { cookie: alan, json: { body: 'Odd', attachmentIds: ['../x'] } })).status).toBe(400);
  });

  it('goes with its message, and the daily job removes it', async () => {
    const { env, owner, ada } = await team();
    const chat = await teamChat(env, ada);
    const file = await uploaded(env, ada);
    const { message } = await (await call(env, `${MESSAGES}/conversations/${chat}/messages`, { cookie: ada, json: { body: 'Draft', attachmentIds: [file] } })).json() as { message: { id: string } };
    expect(env.MEDIA.objects.size).toBe(1);
    expect((await call(env, `${MESSAGES}/conversations/${chat}/messages/${message.id}`, { cookie: ada, method: 'DELETE' })).status).toBe(200);
    expect((await call(env, `${ATTACHMENTS_API}/${file}`, { cookie: owner })).status).toBe(404);
    expect((await sweepAttachments(env.DB, env.MEDIA, Date.now())).attachmentsRemoved).toBe(1);
    expect(env.MEDIA.objects.size).toBe(0);
  });

  it('is removed by the daily job when never sent within a day', async () => {
    const { env, ada } = await team();
    await uploaded(env, ada);
    expect((await sweepAttachments(env.DB, env.MEDIA, Date.now())).attachmentsRemoved).toBe(0);
    expect((await sweepAttachments(env.DB, env.MEDIA, Date.now() + DAY_MS + 60_000)).attachmentsRemoved).toBe(1);
    expect(env.MEDIA.objects.size).toBe(0);
  });
});
