import { beforeAll, describe, expect, it, vi } from 'vitest';
import { DAY_MS } from '../src/plans/trial';
import { MESSAGE_MAX, MESSAGE_PAGE } from '../src/messages/rules';
import { API_LIMITS } from './rateLimit';
import { AUTH_BASE_PATH } from './auth';
import { handleApi } from './app';
import { MENTION_QUIET_MS } from './cloud/team';
import type { Env } from './env';
import { applyMigrations, memoryD1 } from './test/d1';
import { memoryR2, type MemoryR2 } from './test/r2';
import { TEST_TOKEN } from './turnstile';

/*
 * Team messages (D-206), through the Worker's own `handleApi` on an
 * in-memory D1: who may read and write the team chat and direct
 * conversations, across the owner, an admin, an editor, a viewer, someone on
 * no team and the owner of another team; removal and an ended plan closing
 * them at once; moderation and its audit; the rate limit and the body's
 * rules; the emails' quiet period and the opt-out; the Inbox; and deleting
 * an account. Every address is an example.test one.
 */

const ORIGIN = 'http://localhost:8787';
const API = '/api/team/messages';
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

type Init = { method?: string; cookie?: string; json?: unknown; raw?: string; origin?: string | null; type?: string };

async function call(env: Env, path: string, init: Init = {}): Promise<Response> {
  const headers: Record<string, string> = { 'x-dev-client-ip': '203.0.113.77' };
  if (init.origin !== null) headers['Origin'] = init.origin ?? ORIGIN;
  if (init.cookie !== undefined) headers['Cookie'] = init.cookie;
  const body = init.json !== undefined ? JSON.stringify(init.json) : init.raw;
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
  env.DB.sqlite.prepare('UPDATE "user" SET name = ? WHERE email = ?').run(email.split('@')[0] ?? '', email);
  return (response.headers.getSetCookie().find((line) => line.startsWith('qms.session_token=')) ?? '').split(';')[0] ?? '';
}

const idOf = (env: TestEnv, email: string): string => (env.DB.sqlite.prepare('SELECT id FROM "user" WHERE email = ?').get(email) as { id: string }).id;

function setPlanOf(env: TestEnv, email: string, plan: string, seats: number | null, endsAt: number | null): void {
  env.DB.sqlite.prepare('UPDATE "user" SET plan = ?, planSeats = ?, planEndsAt = ? WHERE email = ?')
    .run(plan, seats, endsAt === null ? null : new Date(endsAt).toISOString(), email);
}

async function mailTo(env: TestEnv, email: string): Promise<{ subject: string; text: string; html: string }[]> {
  return (await env.DB.prepare('SELECT subject, text, html FROM dev_mailbox WHERE recipient = ? ORDER BY at').bind(email).all<{ subject: string; text: string; html: string }>()).results;
}

const messageMail = async (env: TestEnv, email: string): Promise<{ subject: string; text: string; html: string }[]> =>
  (await mailTo(env, email)).filter((m) => /sent you a message|mentioned you in your team chat/.test(m.subject));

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

const codeOf = async (response: Response): Promise<string> => (await response.clone().json() as { code: string }).code;

type Summary = { id: string; kind: string; title: string; unread: number; canSend: boolean; preview: string };
type Listed = { team: { role: string } | null; conversations: Summary[]; people: { id: string }[]; emails: boolean };
type Message = { id: string; body: string; authorName: string; deleted: boolean; moderated: boolean; mine: boolean; canDelete: boolean; editedAt: number | null; authorGone: boolean };
type Page = { messages: Message[]; more: boolean; conversation: Summary };

type Team = {
  env: TestEnv;
  owner: string; admin: string; editor: string; viewer: string; stranger: string; other: string;
  ids: { owner: string; admin: string; editor: string; viewer: string; stranger: string; other: string };
};

const E = {
  owner: 'owner@studio.example.test', admin: 'admin@studio.example.test', editor: 'editor@studio.example.test',
  viewer: 'viewer@studio.example.test', stranger: 'stranger@elsewhere.example.test', other: 'owner@other.example.test',
};

/** A team of four, someone on no team, and the owner of another team. */
async function team(): Promise<Team> {
  const env = devEnv();
  const owner = await teamOwner(env, E.owner);
  const admin = await join(env, owner, E.admin, 'admin');
  const editor = await join(env, owner, E.editor, 'editor');
  const viewer = await join(env, owner, E.viewer, 'viewer');
  const stranger = await signIn(env, E.stranger);
  const other = await teamOwner(env, E.other);
  return {
    env, owner, admin, editor, viewer, stranger, other,
    ids: {
      owner: idOf(env, E.owner), admin: idOf(env, E.admin), editor: idOf(env, E.editor),
      viewer: idOf(env, E.viewer), stranger: idOf(env, E.stranger), other: idOf(env, E.other),
    },
  };
}

async function conversations(t: Team, who: string): Promise<Listed> {
  const response = await call(t.env, `${API}/conversations`, { cookie: who });
  expect(response.status).toBe(200);
  return await response.json() as Listed;
}

async function teamChatId(t: Team, who: string): Promise<string> {
  return (await conversations(t, who)).conversations.find((c) => c.kind === 'team')?.id ?? '';
}

async function directWith(t: Team, who: string, userId: string): Promise<string> {
  const response = await call(t.env, `${API}/conversations/direct`, { cookie: who, json: { userId } });
  expect(response.status, await response.clone().text()).toBe(200);
  return (await response.json() as { id: string }).id;
}

const post = (t: Team, who: string, id: string, body: unknown): Promise<Response> => call(t.env, `${API}/conversations/${id}/messages`, { cookie: who, json: { body } });
const page = async (t: Team, who: string, id: string, query = ''): Promise<Response> => call(t.env, `${API}/conversations/${id}/messages${query}`, { cookie: who });
const unread = async (t: Team, who: string): Promise<{ total: number; messages: number; mentions: number }> =>
  await (await call(t.env, `${API}/unread`, { cookie: who })).json() as { total: number; messages: number; mentions: number };

describe('team chat: who may read and write (D-206)', () => {
  it('lets everyone on an active team read and write it: owner, admin, editor and viewer', async () => {
    const t = await team();
    const id = await teamChatId(t, t.owner);
    for (const who of [t.owner, t.admin, t.editor, t.viewer]) {
      expect(await teamChatId(t, who)).toBe(id);
      expect((await post(t, who, id, 'Hello from me')).status).toBe(201);
    }
    const listed = await (await page(t, t.viewer, id)).json() as Page;
    expect(listed.messages).toHaveLength(4);
    expect(listed.messages.map((m) => m.authorName)).toEqual(['viewer', 'editor', 'admin', 'owner']);
    expect(listed.messages[0]?.mine).toBe(true);
  });

  it('refuses someone on no team, and the owner of another team', async () => {
    const t = await team();
    const id = await teamChatId(t, t.owner);
    expect((await conversations(t, t.stranger)).team).toBeNull();
    for (const who of [t.stranger, t.other]) {
      const read = await page(t, who, id);
      expect(read.status).toBe(who === t.stranger ? 403 : 404);
      expect((await post(t, who, id, 'Let me in')).status).toBe(who === t.stranger ? 403 : 404);
    }
    expect(await codeOf(await page(t, t.stranger, id))).toBe('NO_TEAM');
    // Signed out: nothing.
    expect((await call(t.env, `${API}/conversations/${id}/messages`)).status).toBe(401);
  });

  it('closes everything at once for someone removed, and keeps their past messages under their name', async () => {
    const t = await team();
    const id = await teamChatId(t, t.owner);
    expect((await post(t, t.editor, id, 'Before I go')).status).toBe(201);
    const dm = await directWith(t, t.editor, t.ids.viewer);
    expect((await post(t, t.editor, dm, 'Private note')).status).toBe(201);
    const removed = await call(t.env, `/api/team/members/${t.ids.editor}/remove`, { cookie: t.owner, json: {} });
    expect(removed.status, await removed.clone().text()).toBe(200);
    expect(await codeOf(await page(t, t.editor, id))).toBe('NO_TEAM');
    expect(await codeOf(await post(t, t.editor, id, 'Still here?'))).toBe('NO_TEAM');
    expect(await codeOf(await page(t, t.editor, dm))).toBe('NO_TEAM');
    // Their message stays, with their name.
    const left = await (await page(t, t.owner, id)).json() as Page;
    expect(left.messages[0]).toMatchObject({ body: 'Before I go', authorName: 'editor' });
    // The viewer can read the direct conversation still, but not write to someone who left.
    const viewerSide = await (await page(t, t.viewer, dm)).json() as Page;
    expect(viewerSide.conversation.canSend).toBe(false);
    expect(viewerSide.messages[0]?.body).toBe('Private note');
    expect(await codeOf(await post(t, t.viewer, dm, 'Hello?'))).toBe('CONVERSATION_CLOSED');
  });

  it('closes the team’s conversations when its plan ends, for the owner too', async () => {
    const t = await team();
    const id = await teamChatId(t, t.owner);
    setPlanOf(t.env, E.owner, 'team', 10, Date.now() - DAY_MS);
    for (const who of [t.owner, t.viewer]) {
      const refused = await page(t, who, id);
      expect(refused.status).toBe(403);
      expect(await codeOf(refused)).toBe('TEAM_ENDED');
      expect((await refused.json() as { message: string }).message).toContain('team messages are closed');
    }
    expect((await conversations(t, t.viewer)).conversations).toEqual([]);
    expect((await unread(t, t.viewer)).total).toBe(0);
  });

  it('never trusts an id from the browser: a conversation of another team is not found', async () => {
    const t = await team();
    const theirs = await teamChatId(t, t.other);
    expect((await page(t, t.owner, theirs)).status).toBe(404);
    expect((await page(t, t.owner, 'not-a-conversation')).status).toBe(404);
    expect((await call(t.env, `${API}/conversations/bad%20id/messages`, { cookie: t.owner })).status).toBe(404);
  });
});

describe('direct conversations (D-206)', () => {
  it('starts one a pair, readable and writable by its two people only', async () => {
    const t = await team();
    const dm = await directWith(t, t.viewer, t.ids.editor);
    expect(await directWith(t, t.editor, t.ids.viewer)).toBe(dm);
    expect((await post(t, t.viewer, dm, 'Just us')).status).toBe(201);
    expect((await post(t, t.editor, dm, 'Agreed')).status).toBe(201);
    const listed = await conversations(t, t.editor);
    expect(listed.conversations.map((c) => c.kind)).toEqual(['team', 'direct']);
    expect(listed.conversations[1]?.title).toBe('viewer');
  });

  it('cannot be read by the team’s owner or an admin, nor deleted by them', async () => {
    const t = await team();
    const dm = await directWith(t, t.viewer, t.ids.editor);
    const posted = await (await post(t, t.viewer, dm, 'Not for the boss')).json() as { message: { id: string } };
    for (const who of [t.owner, t.admin]) {
      expect((await page(t, who, dm)).status).toBe(404);
      expect((await post(t, who, dm, 'Reading along')).status).toBe(404);
      expect((await call(t.env, `${API}/conversations/${dm}/messages/${posted.message.id}`, { method: 'DELETE', cookie: who })).status).toBe(404);
      expect((await conversations(t, who)).conversations.some((c) => c.id === dm)).toBe(false);
    }
  });

  it('is refused with someone on another team, or no team, or oneself', async () => {
    const t = await team();
    for (const userId of [t.ids.other, t.ids.stranger]) {
      const refused = await call(t.env, `${API}/conversations/direct`, { cookie: t.viewer, json: { userId } });
      expect(refused.status).toBe(404);
      expect(await codeOf(refused)).toBe('NOT_ON_TEAM');
    }
    expect((await call(t.env, `${API}/conversations/direct`, { cookie: t.viewer, json: { userId: t.ids.viewer } })).status).toBe(400);
    expect(await codeOf(await call(t.env, `${API}/conversations/direct`, { cookie: t.stranger, json: { userId: t.ids.viewer } }))).toBe('NO_TEAM');
  });
});

describe('editing, deleting and moderation (D-206)', () => {
  it('lets the author edit and delete; deleted shows as deleted', async () => {
    const t = await team();
    const id = await teamChatId(t, t.owner);
    const { message } = await (await post(t, t.editor, id, 'Frist')).json() as { message: Message };
    const path = `${API}/conversations/${id}/messages/${message.id}`;
    expect((await call(t.env, path, { method: 'PATCH', cookie: t.viewer, json: { body: 'Hijacked' } })).status).toBe(403);
    expect((await call(t.env, path, { method: 'PATCH', cookie: t.editor, json: { body: 'First' } })).status).toBe(200);
    let listed = await (await page(t, t.viewer, id)).json() as Page;
    expect(listed.messages[0]).toMatchObject({ body: 'First', canDelete: false });
    expect(listed.messages[0]?.editedAt).not.toBeNull();
    expect((await call(t.env, path, { method: 'DELETE', cookie: t.viewer })).status).toBe(403);
    expect((await call(t.env, path, { method: 'DELETE', cookie: t.editor })).status).toBe(200);
    listed = await (await page(t, t.viewer, id)).json() as Page;
    expect(listed.messages[0]).toMatchObject({ body: '', deleted: true, moderated: false });
    // Own deletions are not moderation.
    expect(t.env.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'team.message.moderated'").get()).toEqual({ n: 0 });
  });

  it('lets the owner and an admin delete anyone’s team chat message, recorded in the audit log without its words', async () => {
    const t = await team();
    const id = await teamChatId(t, t.owner);
    for (const moderator of [t.owner, t.admin]) {
      const { message } = await (await post(t, t.viewer, id, 'Something unkind')).json() as { message: Message };
      expect((await page(t, moderator, id)).ok).toBe(true);
      const listed = await (await page(t, moderator, id)).json() as Page;
      expect(listed.messages[0]?.canDelete).toBe(true);
      expect((await call(t.env, `${API}/conversations/${id}/messages/${message.id}`, { method: 'DELETE', cookie: moderator })).status).toBe(200);
      const after = await (await page(t, t.viewer, id)).json() as Page;
      expect(after.messages.find((m) => m.id === message.id)).toMatchObject({ deleted: true, moderated: true, body: '' });
    }
    const audit = t.env.DB.sqlite.prepare("SELECT actor_id, target_id, detail FROM audit_log WHERE action = 'team.message.moderated' ORDER BY at").all() as { actor_id: string; detail: string }[];
    expect(audit.map((a) => a.actor_id)).toEqual([t.ids.owner, t.ids.admin]);
    expect(JSON.parse(audit[0]?.detail ?? '{}')).toMatchObject({ kind: 'team', author: t.ids.viewer, conversation: id });
    expect(audit.some((a) => a.detail.includes('unkind'))).toBe(false);
    // An editor cannot moderate.
    const { message } = await (await post(t, t.viewer, id, 'Another')).json() as { message: Message };
    expect((await call(t.env, `${API}/conversations/${id}/messages/${message.id}`, { method: 'DELETE', cookie: t.editor })).status).toBe(403);
  });
});

describe('what a message may be (D-206)', () => {
  it('keeps plain text of 1 to 4,000 characters, with control characters other than line breaks taken out', async () => {
    const t = await team();
    const id = await teamChatId(t, t.owner);
    for (const body of ['', '   \n  ', 'x'.repeat(MESSAGE_MAX + 1), 42, null]) {
      const refused = await post(t, t.viewer, id, body);
      expect(refused.status, String(body)).toBe(400);
    }
    expect((await post(t, t.viewer, id, 'x'.repeat(MESSAGE_MAX))).status).toBe(201);
    const { message } = await (await post(t, t.viewer, id, 'Line one\r\nLine\u0000 two\u0007\tend <b>bold</b>')).json() as { message: Message };
    expect(message.body).toBe('Line one\nLine twoend <b>bold</b>');
  });

  it('caps the body, and wants JSON from our own origin for every change', async () => {
    const t = await team();
    const id = await teamChatId(t, t.owner);
    const path = `${API}/conversations/${id}/messages`;
    expect((await call(t.env, path, { cookie: t.viewer, raw: JSON.stringify({ body: 'x'.repeat(40_000) }) })).status).toBe(413);
    expect((await call(t.env, path, { cookie: t.viewer, raw: 'not json' })).status).toBe(400);
    expect((await call(t.env, path, { cookie: t.viewer, raw: JSON.stringify({ body: 'hi' }), type: 'text/plain' })).status).toBe(403);
    expect((await call(t.env, path, { cookie: t.viewer, json: { body: 'hi' }, origin: 'https://evil.example.test' })).status).toBe(403);
    expect((await call(t.env, path, { cookie: t.viewer, json: { body: 'hi' }, origin: null })).status).toBe(403);
  });

  it('accepts mentions of people who can read the conversation only', async () => {
    const t = await team();
    const id = await teamChatId(t, t.owner);
    expect((await post(t, t.viewer, id, `Hi <@${t.ids.editor}>`)).status).toBe(201);
    expect(await codeOf(await post(t, t.viewer, id, `Hi <@${t.ids.other}>`))).toBe('NOT_ON_TEAM');
    const dm = await directWith(t, t.viewer, t.ids.editor);
    expect((await post(t, t.viewer, dm, `<@${t.ids.editor}> see this`)).status).toBe(201);
    expect(await codeOf(await post(t, t.viewer, dm, `<@${t.ids.owner}> see this`))).toBe('NOT_IN_CONVERSATION');
  });

  it('limits sending to sixty messages an account in ten minutes', async () => {
    const t = await team();
    const id = await teamChatId(t, t.owner);
    for (let i = 0; i < API_LIMITS.message.max; i += 1) {
      expect((await post(t, t.editor, id, `Message ${String(i)}`)).status).toBe(201);
    }
    const limited = await post(t, t.editor, id, 'One too many');
    expect(limited.status).toBe(429);
    expect(limited.headers.get('Retry-After')).not.toBeNull();
    expect((await post(t, t.viewer, id, 'Still fine')).status).toBe(201);
  });
});

describe('reading and paging (D-206)', () => {
  it('pages newest first with a cursor, and counts unread until read', async () => {
    const t = await team();
    const id = await teamChatId(t, t.owner);
    // After the viewer joined, and before now.
    const joined = (t.env.DB.sqlite.prepare('SELECT joined_at FROM team_member WHERE user_id = ?').get(t.ids.viewer) as { joined_at: number }).joined_at;
    for (let i = 0; i < MESSAGE_PAGE + 5; i += 1) {
      t.env.DB.sqlite.prepare('INSERT INTO team_message (id, conversation_id, author_id, body, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(`m-${String(i).padStart(3, '0')}`, id, t.ids.editor, `Number ${String(i)}`, joined + 1 + i);
    }
    // Every one of them in the past before anything reads them.
    while (Date.now() <= joined + MESSAGE_PAGE + 6) await new Promise((resolve) => { setTimeout(resolve, 5); });
    const first = await (await page(t, t.viewer, id)).json() as Page;
    expect(first.messages).toHaveLength(MESSAGE_PAGE);
    expect(first.more).toBe(true);
    expect(first.messages[0]?.body).toBe(`Number ${String(MESSAGE_PAGE + 4)}`);
    const oldest = first.messages[first.messages.length - 1];
    const row = t.env.DB.sqlite.prepare('SELECT created_at FROM team_message WHERE id = ?').get(oldest?.id ?? '') as { created_at: number };
    const second = await (await page(t, t.viewer, id, `?before=${String(row.created_at)}&beforeId=${oldest?.id ?? ''}`)).json() as Page;
    expect(second.messages.map((m) => m.body)).toEqual(['Number 4', 'Number 3', 'Number 2', 'Number 1', 'Number 0']);
    expect(second.more).toBe(false);
    expect((await page(t, t.viewer, id, '?before=abc')).status).toBe(400);

    expect((await unread(t, t.viewer)).messages).toBe(MESSAGE_PAGE + 5);
    expect((await unread(t, t.editor)).messages).toBe(0);
    expect((await call(t.env, `${API}/conversations/${id}/read`, { cookie: t.viewer, json: { upTo: Date.now() } })).status).toBe(200);
    expect((await unread(t, t.viewer)).messages).toBe(0);
  });

  it('does not count the team chat from before someone joined as unread', async () => {
    const t = await team();
    const id = await teamChatId(t, t.owner);
    await post(t, t.owner, id, 'Old news');
    t.env.DB.sqlite.prepare('UPDATE team_message SET created_at = created_at - 60000').run();
    const late = await join(t.env, t.owner, 'late@studio.example.test', 'viewer');
    expect((await unread({ ...t, viewer: late }, late)).messages).toBe(0);
    await post(t, t.owner, id, 'New news');
    expect((await unread(t, late)).messages).toBe(1);
  });
});

describe('email alerts (D-206)', () => {
  it('emails a direct message once in the quiet period, escaped, with a short preview and a link to the Inbox', async () => {
    const t = await team();
    const dm = await directWith(t, t.viewer, t.ids.editor);
    const long = `<script>alert(1)</script> ${'word '.repeat(80)}`;
    expect((await post(t, t.viewer, dm, long)).status).toBe(201);
    await post(t, t.viewer, dm, 'And another');
    let mail = await messageMail(t.env, E.editor);
    expect(mail).toHaveLength(1);
    expect(mail[0]?.subject).toBe('viewer sent you a message');
    expect(mail[0]?.text).toContain(`/inbox?c=${dm}`);
    expect(mail[0]?.html).not.toContain('<script>');
    expect(mail[0]?.html).toContain('&#60;script&#62;');
    // A preview, never the whole message.
    expect(mail[0]?.text).not.toContain('word '.repeat(40));
    expect(mail[0]?.text).not.toContain('And another');
    // The quiet period over, and still unread: another.
    t.env.DB.sqlite.prepare('UPDATE team_conversation_read SET notified_at = notified_at - ? WHERE user_id = ?').run(MENTION_QUIET_MS + 1000, t.ids.editor);
    await post(t, t.viewer, dm, 'Ping');
    mail = await messageMail(t.env, E.editor);
    expect(mail).toHaveLength(2);
    // Nobody is emailed about their own message.
    expect(await messageMail(t.env, E.viewer)).toHaveLength(0);
  });

  it('does not email someone reading the conversation now', async () => {
    const t = await team();
    const dm = await directWith(t, t.viewer, t.ids.editor);
    await call(t.env, `${API}/conversations/${dm}/read`, { cookie: t.editor, json: {} });
    await post(t, t.viewer, dm, 'You are here already');
    expect(await messageMail(t.env, E.editor)).toHaveLength(0);
  });

  it('emails people mentioned in the team chat, and nobody else', async () => {
    const t = await team();
    const id = await teamChatId(t, t.owner);
    await post(t, t.viewer, id, `<@${t.ids.admin}> could you look at this?`);
    expect((await messageMail(t.env, E.admin))[0]?.subject).toBe('viewer mentioned you in your team chat');
    expect((await messageMail(t.env, E.admin))[0]?.text).toContain('@admin could you look at this?');
    for (const email of [E.owner, E.editor, E.viewer]) expect(await messageMail(t.env, email)).toHaveLength(0);
  });

  it('honours the setting to turn message emails off', async () => {
    const t = await team();
    expect((await conversations(t, t.editor)).emails).toBe(true);
    expect((await call(t.env, `${API}/settings`, { method: 'PUT', cookie: t.editor, json: { emails: 'no' } })).status).toBe(400);
    expect((await call(t.env, `${API}/settings`, { method: 'PUT', cookie: t.editor, json: { emails: false } })).status).toBe(200);
    expect((await conversations(t, t.editor)).emails).toBe(false);
    const dm = await directWith(t, t.viewer, t.ids.editor);
    await post(t, t.viewer, dm, 'Quietly');
    expect(await messageMail(t.env, E.editor)).toHaveLength(0);
    // Still unread in the Inbox.
    expect((await unread(t, t.editor)).messages).toBe(1);
  });
});

describe('the Inbox (D-206)', () => {
  it('gathers mentions in messages and in design comments, and comments on designs you shared', async () => {
    const t = await team();
    const id = await teamChatId(t, t.owner);
    // The editor's design, shared, and two comments on it: one mentions the editor.
    const saved = await call(t.env, '/api/cloud/projects/design-1', { method: 'PUT', cookie: t.editor, json: { baseVersion: null, schemaVersion: 7, project: { id: 'design-1', name: 'Spring launch' }, media: [] } });
    expect(saved.status, await saved.clone().text()).toBe(200);
    // Seen the Inbox before the comments come.
    await call(t.env, `${API}/inbox`, { cookie: t.editor });
    t.env.DB.sqlite.prepare('UPDATE team_message_setting SET feed_read_at = feed_read_at - 1000 WHERE user_id = ?').run(t.ids.editor);
    expect((await call(t.env, '/api/cloud/projects/design-1/share', { cookie: t.editor, json: {} })).status).toBe(200);
    const base = `/api/cloud/team/${t.ids.editor}/design-1/comments`;
    expect((await call(t.env, base, { cookie: t.viewer, json: { body: 'Lovely colours', sceneIndex: 0, timeMs: 0 } })).status).toBe(201);
    expect((await call(t.env, base, { cookie: t.admin, json: { body: `<@${t.ids.editor}> the end`, sceneIndex: 0, timeMs: 0 } })).status).toBe(201);
    await post(t, t.owner, id, `<@${t.ids.editor}> stand-up at ten`);
    type Inbox = { items: { kind: string; unread: boolean; excerpt: string; designName?: string; conversationTitle?: string }[]; unread: number };
    const inbox = await (await call(t.env, `${API}/inbox`, { cookie: t.editor })).json() as Inbox;
    expect(inbox.items.map((i) => i.kind).sort()).toEqual(['comment-mention', 'comment-on-yours', 'message-mention']);
    expect(inbox.items.find((i) => i.kind === 'message-mention')).toMatchObject({ conversationTitle: 'Team chat', excerpt: '@editor stand-up at ten', unread: true });
    expect(inbox.items.find((i) => i.kind === 'comment-on-yours')).toMatchObject({ designName: 'Spring launch', excerpt: 'Lovely colours', unread: true });
    expect(inbox.unread).toBe(3);
    expect(await unread(t, t.editor)).toEqual({ total: 3, messages: 1, mentions: 2 });
    expect((await call(t.env, `${API}/inbox/read`, { cookie: t.editor, json: {} })).status).toBe(200);
    expect(await unread(t, t.editor)).toEqual({ total: 1, messages: 1, mentions: 0 });
    // Someone on no team has an empty Inbox.
    expect(await (await call(t.env, `${API}/inbox`, { cookie: t.stranger })).json()).toEqual({ items: [], unread: 0 });
  });
});

describe('deleting an account (D-206)', () => {
  it('removes its read markers and settings, and leaves its messages as "Deleted account" without words', async () => {
    const t = await team();
    const id = await teamChatId(t, t.owner);
    const dm = await directWith(t, t.viewer, t.ids.editor);
    await post(t, t.viewer, id, 'Team words');
    await post(t, t.viewer, dm, `Private words <@${t.ids.editor}>`);
    await call(t.env, `${API}/settings`, { method: 'PUT', cookie: t.viewer, json: { emails: false } });
    // Leave the team first, as a member must (the plan is the owner's).
    expect((await call(t.env, '/api/team/leave', { cookie: t.viewer, json: {} })).status).toBe(200);
    const deleted = await call(t.env, `${AUTH_BASE_PATH}/delete-user`, { cookie: t.viewer, json: {} });
    expect(deleted.status, await deleted.clone().text()).toBe(200);
    const count = (sql: string): number => (t.env.DB.sqlite.prepare(sql).get(t.ids.viewer) as { n: number }).n;
    expect(count('SELECT COUNT(*) AS n FROM team_conversation_read WHERE user_id = ?')).toBe(0);
    expect(count('SELECT COUNT(*) AS n FROM team_message_setting WHERE user_id = ?')).toBe(0);
    expect(count("SELECT COUNT(*) AS n FROM team_message WHERE author_id = ? AND body <> ''")).toBe(0);
    expect(count('SELECT COUNT(*) AS n FROM team_message WHERE author_id = ?')).toBe(2);
    const teamSide = await (await page(t, t.owner, id)).json() as Page;
    expect(teamSide.messages[0]).toMatchObject({ authorName: 'Deleted account', body: '', deleted: true, authorGone: true, canDelete: false });
    const editorSide = await (await page(t, t.editor, dm)).json() as Page;
    expect(editorSide.messages[0]).toMatchObject({ authorName: 'Deleted account', body: '' });
    expect(editorSide.conversation.canSend).toBe(false);
  });
});
