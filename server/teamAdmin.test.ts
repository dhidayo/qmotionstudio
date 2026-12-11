import { beforeAll, describe, expect, it, vi } from 'vitest';
import { DAY_MS } from '../src/plans/trial';
import { verificationRecordName, verificationRecordValue } from '../src/orders/teamDomain';
import { AUTH_BASE_PATH } from './auth';
import { handleApi } from './app';
import type { Env } from './env';
import { claimDomain, dnsOverHttps, txtText, verifyDomain } from './orders/teamDomain';
import { teamContextOf } from './orders/team';
import { applyMigrations, memoryD1 } from './test/d1';
import { TEST_TOKEN } from './turnstile';

/*
 * Team administration (D-201), through the Worker's own `handleApi` on an
 * in-memory D1: roles and what each may do, invitations with a role, joining
 * on a trial or with a paid Pro of one's own (kept and given back), leaving,
 * and the company domain: claim, DNS verification with a stand-in resolver,
 * and the lock. Every address is an example.test one.
 */

const ORIGIN = 'http://localhost:8787';
type TestEnv = Env & { DB: ReturnType<typeof memoryD1> };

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
  };
}

// Nothing here reaches the network: a DNS lookup through `fetch` fails as a lookup failure.
beforeAll(() => { vi.stubGlobal('fetch', () => Promise.reject(new TypeError('offline in tests'))); });

const pending: Promise<unknown>[] = [];
const runtime = { dev: true, waitUntil: (promise: Promise<unknown>) => { pending.push(promise); } };
let visitor = 0;

async function call(env: Env, path: string, init: { cookie?: string; body?: unknown; lookupTxt?: (name: string) => Promise<readonly string[]> } = {}): Promise<Response> {
  const headers: Record<string, string> = { 'x-dev-client-ip': '203.0.113.201', Origin: ORIGIN };
  if (init.cookie !== undefined) headers['Cookie'] = init.cookie;
  if (init.body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await handleApi(new Request(`${ORIGIN}${path}`, {
    method: init.body === undefined ? 'GET' : 'POST',
    headers,
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  }), env, init.lookupTxt === undefined ? runtime : { ...runtime, lookupTxt: init.lookupTxt });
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

async function idOf(env: TestEnv, email: string): Promise<string> {
  return (await env.DB.prepare('SELECT id FROM "user" WHERE email = ?').bind(email).first<{ id: string }>())?.id ?? '';
}

function setPlanOf(env: TestEnv, email: string, plan: string, seats: number | null, endsAt: number | null): void {
  env.DB.sqlite.prepare('UPDATE "user" SET plan = ?, planSeats = ?, planEndsAt = ? WHERE email = ?')
    .run(plan, seats, endsAt === null ? null : new Date(endsAt).toISOString(), email);
}

type UserPlan = { plan: string; planEndsAt: string | null; planSeats: number | null };
async function planOf(env: TestEnv, email: string): Promise<UserPlan> {
  return (await env.DB.prepare('SELECT plan, planEndsAt, planSeats FROM "user" WHERE email = ?').bind(email).first<UserPlan>()) ?? { plan: '', planEndsAt: null, planSeats: null };
}

async function mailTo(env: TestEnv, email: string): Promise<{ subject: string; text: string; html: string }[]> {
  return (await env.DB.prepare('SELECT subject, text, html FROM dev_mailbox WHERE recipient = ? ORDER BY at').bind(email).all<{ subject: string; text: string; html: string }>()).results;
}

async function tokenFor(env: TestEnv, email: string): Promise<string> {
  const invite = (await mailTo(env, email)).filter((m) => m.subject.startsWith('You are invited')).pop();
  return /invite=([A-Za-z0-9_-]+)/.exec(invite?.text ?? '')?.[1] ?? '';
}

async function codeOf(response: Response): Promise<string> {
  return (await response.json() as { code: string }).code;
}

type Answer = {
  context: { ownerId: string; role: string; active: boolean; endsAt: number | null } | null;
  team: { endsAt: number | null; members: { email: string; role: string; locked: boolean }[]; invites: { email: string; role: string; id: string }[]; domain: { domain: string; verifiedAt: number | null; lockMembers: boolean } | null } | null;
  membership: { role: string; lockedBy: string | null; returnsTo: { plan: string; endsAt: number | null } } | null;
  domainSetup: { ownDomain: string | null; publicProvider: boolean; record: { name: string; value: string } | null } | null;
};

async function teamOfCookie(env: TestEnv, cookie: string): Promise<Answer> {
  return await (await call(env, '/api/team', { cookie })).json() as Answer;
}

/** An owner with a Team plan of `seats` for 30 days, and their session. */
async function teamOwner(env: TestEnv, email: string, seats = 8): Promise<string> {
  const cookie = await signIn(env, email);
  setPlanOf(env, email, 'team', seats, Date.now() + 30 * DAY_MS);
  return cookie;
}

/** Invites `email` as `role` from `by`, and signs them in and accepts; their session. */
async function join(env: TestEnv, by: string, email: string, role?: string): Promise<string> {
  const sent = await call(env, '/api/team/invites', { cookie: by, body: role === undefined ? { email } : { email, role } });
  expect(sent.status, await sent.clone().text()).toBe(201);
  const cookie = await signIn(env, email);
  const accepted = await call(env, '/api/team/accept', { cookie, body: { token: await tokenFor(env, email) } });
  expect(accepted.status, await accepted.clone().text()).toBe(200);
  return cookie;
}

describe('roles on a team (D-201)', () => {
  it('invites with a role, editor by default, and keeps each role to what it may do', async () => {
    const env = devEnv();
    const owner = await teamOwner(env, 'owner@roles.example.test');
    const admin = await join(env, owner, 'admin1@roles.example.test', 'admin');
    await join(env, owner, 'admin2@roles.example.test', 'admin');
    const editor = await join(env, owner, 'ed@roles.example.test');
    const viewer = await join(env, owner, 'vi@roles.example.test', 'viewer');
    // The invitation email names the role.
    expect((await mailTo(env, 'vi@roles.example.test')).find((m) => m.subject.startsWith('You are invited'))?.text).toContain('as a viewer');

    const answer = await teamOfCookie(env, owner);
    expect(answer.context?.role).toBe('owner');
    expect(answer.team?.members.map((m) => [m.email, m.role])).toEqual([
      ['admin1@roles.example.test', 'admin'], ['admin2@roles.example.test', 'admin'], ['ed@roles.example.test', 'editor'], ['vi@roles.example.test', 'viewer'],
    ]);
    expect(await codeOf(await call(env, '/api/team/invites', { cookie: owner, body: { email: 'x@roles.example.test', role: 'owner' } }))).toBe('BAD_ROLE');

    // The admin sees the team but not the renewal date or the domain; an editor sees only their membership.
    const asAdmin = await teamOfCookie(env, admin);
    expect(asAdmin.context?.role).toBe('admin');
    expect(asAdmin.team?.members).toHaveLength(4);
    expect(asAdmin.team?.endsAt).toBeNull();
    expect(asAdmin.domainSetup).toBeNull();
    const asEditor = await teamOfCookie(env, editor);
    expect(asEditor.team).toBeNull();
    expect(asEditor.membership?.role).toBe('editor');

    // An admin invites editors and viewers, never admins.
    const adminInvitesAdmin = await call(env, '/api/team/invites', { cookie: admin, body: { email: 'a3@roles.example.test', role: 'admin' } });
    expect(adminInvitesAdmin.status).toBe(400);
    expect(await codeOf(adminInvitesAdmin)).toBe('BAD_ROLE');
    expect((await call(env, '/api/team/invites', { cookie: admin, body: { email: 'v2@roles.example.test', role: 'viewer' } })).status).toBe(201);
    // An editor or a viewer cannot invite at all.
    expect((await call(env, '/api/team/invites', { cookie: editor, body: { email: 'v3@roles.example.test' } })).status).toBe(403);
    expect((await call(env, '/api/team/invites', { cookie: viewer, body: { email: 'v3@roles.example.test' } })).status).toBe(403);

    const ids = {
      owner: await idOf(env, 'owner@roles.example.test'),
      admin2: await idOf(env, 'admin2@roles.example.test'),
      editor: await idOf(env, 'ed@roles.example.test'),
      viewer: await idOf(env, 'vi@roles.example.test'),
    };
    // An admin cannot touch the owner or another admin.
    expect((await call(env, `/api/team/members/${ids.owner}/remove`, { cookie: admin, body: {} })).status).toBe(404);
    expect((await call(env, `/api/team/members/${ids.admin2}/remove`, { cookie: admin, body: {} })).status).toBe(403);
    expect((await call(env, `/api/team/members/${ids.admin2}/role`, { cookie: admin, body: { role: 'viewer' } })).status).toBe(403);
    expect((await call(env, `/api/team/members/${ids.owner}/role`, { cookie: admin, body: { role: 'viewer' } })).status).toBe(404);
    // …nor make one.
    expect((await call(env, `/api/team/members/${ids.editor}/role`, { cookie: admin, body: { role: 'admin' } })).status).toBe(403);
    // It can move editors and viewers between the two, and remove them.
    expect((await call(env, `/api/team/members/${ids.editor}/role`, { cookie: admin, body: { role: 'viewer' } })).status).toBe(200);
    expect((await teamOfCookie(env, editor)).membership?.role).toBe('viewer');
    expect((await call(env, `/api/team/members/${ids.editor}/role`, { cookie: admin, body: { role: 'nonsense' } })).status).toBe(400);
    // An editor or viewer manages nobody.
    expect((await call(env, `/api/team/members/${ids.viewer}/remove`, { cookie: editor, body: {} })).status).toBe(403);

    // Invitations: an admin withdraws those for editors and viewers only.
    const owners = await call(env, '/api/team/invites', { cookie: owner, body: { email: 'a4@roles.example.test', role: 'admin' } });
    const adminInvite = (await owners.json() as Answer & { invite: { id: string } }).invite.id;
    expect((await call(env, `/api/team/invites/${adminInvite}/revoke`, { cookie: admin, body: {} })).status).toBe(403);
    const viewerInvite = (await teamOfCookie(env, owner)).team?.invites.find((i) => i.email === 'v2@roles.example.test')?.id ?? '';
    expect((await call(env, `/api/team/invites/${viewerInvite}/revoke`, { cookie: admin, body: {} })).status).toBe(200);
    expect((await call(env, `/api/team/invites/${adminInvite}/revoke`, { cookie: owner, body: {} })).status).toBe(200);

    // The owner makes and unmakes admins; it is recorded.
    expect((await call(env, `/api/team/members/${ids.admin2}/role`, { cookie: owner, body: { role: 'editor' } })).status).toBe(200);
    expect((await call(env, `/api/team/members/${ids.viewer}/role`, { cookie: owner, body: { role: 'admin' } })).status).toBe(200);
    const audit = (await env.DB.prepare("SELECT before, after FROM audit_log WHERE action = 'team.role-changed' ORDER BY at").all<{ before: string; after: string }>()).results;
    expect(audit.map((a) => JSON.parse(a.after) as { role: string }).map((a) => a.role)).toEqual(['viewer', 'editor', 'admin']);

    // The admin removes a viewer: they are on Free again and told.
    expect((await call(env, `/api/team/members/${ids.editor}/remove`, { cookie: admin, body: {} })).status).toBe(200);
    expect((await planOf(env, 'ed@roles.example.test')).plan).toBe('free');
    expect((await mailTo(env, 'ed@roles.example.test')).some((m) => m.subject.startsWith('You have left a team'))).toBe(true);

    // The shared helper the next package builds on.
    expect(await teamContextOf(env.DB, ids.owner, Date.now())).toMatchObject({ ownerId: ids.owner, role: 'owner', active: true });
    expect(await teamContextOf(env.DB, ids.viewer, Date.now())).toMatchObject({ ownerId: ids.owner, role: 'admin', active: true });
    expect(await teamContextOf(env.DB, ids.editor, Date.now())).toBeNull();
  });
});

describe('joining and leaving (D-201)', () => {
  it('ends a running trial on joining, and leaving goes back to Free', async () => {
    const env = devEnv();
    const owner = await teamOwner(env, 'owner@trial.example.test');
    await call(env, '/api/team/invites', { cookie: owner, body: { email: 'trial@trial.example.test' } });
    const member = await signIn(env, 'trial@trial.example.test');
    const memberId = await idOf(env, 'trial@trial.example.test');
    const now = Date.now();
    env.DB.sqlite.prepare('INSERT INTO plan_trial (user_id, email_key, plan, started_at, ends_at) VALUES (?, ?, ?, ?, ?)').run(memberId, 'key-trial', 'pro', now - DAY_MS, now + 6 * DAY_MS);
    expect((await call(env, '/api/team/accept', { cookie: member, body: { token: await tokenFor(env, 'trial@trial.example.test') } })).status).toBe(200);
    expect((await planOf(env, 'trial@trial.example.test')).plan).toBe('team');
    const trial = await env.DB.prepare('SELECT ends_at FROM plan_trial WHERE user_id = ?').bind(memberId).first<{ ends_at: number }>();
    expect(trial?.ends_at).toBeLessThanOrEqual(Date.now());
    expect((await teamOfCookie(env, member)).membership?.returnsTo.plan).toBe('free');

    const left = await call(env, '/api/team/leave', { cookie: member, body: {} });
    expect(left.status, await left.clone().text()).toBe(200);
    expect((await left.json() as { returnsTo: { plan: string } }).returnsTo.plan).toBe('free');
    expect(await planOf(env, 'trial@trial.example.test')).toEqual({ plan: 'free', planEndsAt: null, planSeats: null });
    // The owner is told, in plain text and simple HTML.
    const notice = (await mailTo(env, 'owner@trial.example.test')).find((m) => m.subject.startsWith('Someone has left your team'));
    expect(notice?.text).toContain('trial@trial.example.test has left your team');
    expect(notice?.html).toContain('<!doctype html>');
    // Recorded, and the seat is free.
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'team.left'").first<{ n: number }>())?.n).toBe(1);
    expect((await teamOfCookie(env, owner)).team?.members).toHaveLength(0);
    // Leaving twice, or as the owner, is refused.
    expect((await call(env, '/api/team/leave', { cookie: member, body: {} })).status).toBe(404);
    const ownerLeaves = await call(env, '/api/team/leave', { cookie: owner, body: {} });
    expect(ownerLeaves.status).toBe(409);
    expect(await codeOf(ownerLeaves)).toBe('OWNER');
  });

  it('keeps a paid Pro of their own while on the team, and gives it back on leaving or removal while in date', async () => {
    const env = devEnv();
    const owner = await teamOwner(env, 'owner@pro.example.test');
    const proEnds = Date.now() + 60 * DAY_MS;
    await call(env, '/api/team/invites', { cookie: owner, body: { email: 'pro@pro.example.test' } });
    await call(env, '/api/team/invites', { cookie: owner, body: { email: 'pro2@pro.example.test' } });
    const member = await signIn(env, 'pro@pro.example.test');
    setPlanOf(env, 'pro@pro.example.test', 'pro', null, proEnds);
    expect((await call(env, '/api/team/accept', { cookie: member, body: { token: await tokenFor(env, 'pro@pro.example.test') } })).status).toBe(200);
    expect((await planOf(env, 'pro@pro.example.test')).plan).toBe('team');
    expect((await teamOfCookie(env, member)).membership?.returnsTo).toEqual({ plan: 'pro', seats: null, endsAt: proEnds });
    // Leaving gives the Pro back, to its own end date.
    expect((await call(env, '/api/team/leave', { cookie: member, body: {} })).status).toBe(200);
    expect(await planOf(env, 'pro@pro.example.test')).toEqual({ plan: 'pro', planEndsAt: new Date(proEnds).toISOString(), planSeats: null });

    // A kept Pro that has ended by the time of removal is not given back: Free.
    const second = await signIn(env, 'pro2@pro.example.test');
    setPlanOf(env, 'pro2@pro.example.test', 'pro', null, Date.now() + 5 * DAY_MS);
    expect((await call(env, '/api/team/accept', { cookie: second, body: { token: await tokenFor(env, 'pro2@pro.example.test') } })).status).toBe(200);
    env.DB.sqlite.prepare('UPDATE team_member SET own_plan_ends_at = ? WHERE user_id = ?').run(Date.now() - 1, await idOf(env, 'pro2@pro.example.test'));
    expect((await call(env, `/api/team/members/${await idOf(env, 'pro2@pro.example.test')}/remove`, { cookie: owner, body: {} })).status).toBe(200);
    expect((await planOf(env, 'pro2@pro.example.test')).plan).toBe('free');

    // The owner of a Team plan of their own cannot join another team.
    const other = await teamOwner(env, 'owner2@pro.example.test');
    await call(env, '/api/team/invites', { cookie: owner, body: { email: 'owner2@pro.example.test' } });
    const refused = await call(env, '/api/team/accept', { cookie: other, body: { token: await tokenFor(env, 'owner2@pro.example.test') } });
    expect(await codeOf(refused)).toBe('OWNS_TEAM');
  });
});

describe('the company domain (D-201)', () => {
  it('claims only the owner\'s own domain, never a public provider\'s, and once per domain', async () => {
    const env = devEnv();
    const owner = await teamOwner(env, 'owner@acme.example.test');
    const ownerId = await idOf(env, 'owner@acme.example.test');
    expect(await codeOf(await call(env, '/api/team/domain/claim', { cookie: owner, body: { domain: 'other.example.test' } }))).toBe('NOT_OWN_DOMAIN');
    // A member cannot set it up.
    const member = await join(env, owner, 'ada@acme.example.test', 'admin');
    expect((await call(env, '/api/team/domain/claim', { cookie: member, body: {} })).status).toBe(403);
    // A public provider's domain is refused (the list is in src/orders/teamDomain.ts; here a stand-in for it).
    const publicOnly = (domain: string): boolean => domain === 'acme.example.test';
    expect(await claimDomain(env.DB, { id: ownerId, email: 'owner@acme.example.test' }, null, Date.now(), publicOnly)).toEqual({ ok: false, reason: 'public-provider' });

    const claimed = await call(env, '/api/team/domain/claim', { cookie: owner, body: {} });
    expect(claimed.status, await claimed.clone().text()).toBe(200);
    const answer = await claimed.json() as Answer;
    expect(answer.team?.domain).toMatchObject({ domain: 'acme.example.test', verifiedAt: null, lockMembers: false });
    expect(answer.domainSetup?.record?.name).toBe(verificationRecordName('acme.example.test'));
    expect(answer.domainSetup?.record?.value).toMatch(/-verify=[0-9a-f]{36}$/);
    // Locking needs it proved first.
    expect(await codeOf(await call(env, '/api/team/domain/lock', { cookie: owner, body: { lock: true } }))).toBe('NOT_VERIFIED');
    // Through `fetch`, which fails in tests: a lookup failure, said as such.
    const failed = await call(env, '/api/team/domain/verify', { cookie: owner, body: {} });
    expect(failed.status).toBe(502);
    expect(await codeOf(failed)).toBe('LOOKUP_FAILED');

    // Proved by this team, another team cannot claim it.
    const value = answer.domainSetup?.record?.value ?? '';
    expect((await verifyDomain(env.DB, ownerId, () => Promise.resolve([value]), Date.now())).ok).toBe(true);
    const rival = await teamOwner(env, 'rival@acme.example.test');
    expect(await codeOf(await call(env, '/api/team/domain/claim', { cookie: rival, body: {} }))).toBe('TAKEN');
    const actions = (await env.DB.prepare("SELECT action FROM audit_log WHERE action LIKE 'team.domain-%' ORDER BY at").all<{ action: string }>()).results.map((a) => a.action);
    expect(actions).toEqual(['team.domain-claimed']);
  });

  it('verifies by DNS TXT through the given resolver: a match, no match, and a failed lookup', async () => {
    const env = devEnv();
    await teamOwner(env, 'owner@dns.example.test');
    const ownerId = await idOf(env, 'owner@dns.example.test');
    const claimed = await claimDomain(env.DB, { id: ownerId, email: 'owner@dns.example.test' }, null, Date.now());
    expect(claimed.ok).toBe(true);
    const token = (await env.DB.prepare('SELECT verify_token FROM team_domain WHERE owner_id = ?').bind(ownerId).first<{ verify_token: string }>())?.verify_token ?? '';
    const asked: string[] = [];
    const answer = (texts: string[]) => (name: string): Promise<readonly string[]> => { asked.push(name); return Promise.resolve(texts); };

    expect(await verifyDomain(env.DB, ownerId, answer(['v=spf1 -all', verificationRecordValue('wrong')]), Date.now())).toEqual({ ok: false, reason: 'no-record' });
    expect(await verifyDomain(env.DB, ownerId, () => Promise.reject(new Error('timed out')), Date.now())).toEqual({ ok: false, reason: 'lookup-failed' });
    const done = await verifyDomain(env.DB, ownerId, answer([verificationRecordValue(token)]), Date.now());
    expect(done.ok && done.domain.verifiedAt !== null).toBe(true);
    expect(asked).toEqual([verificationRecordName('dns.example.test'), verificationRecordName('dns.example.test')]);
  });

  it('reads Cloudflare\'s DNS over HTTPS answers', async () => {
    const answers: Record<string, Response> = {
      found: Response.json({ Status: 0, Answer: [{ type: 16, data: '"part-one" "part-two"' }, { type: 5, data: 'alias.example.test.' }] }),
      none: Response.json({ Status: 3 }),
      broken: new Response('no', { status: 503 }),
    };
    const seen: { url: string; accept: string | null }[] = [];
    const fetcher = ((input: string, init?: RequestInit) => {
      seen.push({ url: input, accept: new Headers(init?.headers).get('accept') });
      const name = new URL(input).searchParams.get('name') ?? '';
      return Promise.resolve(answers[name.split('.')[0] ?? ''] ?? Response.json({ Status: 2 }));
    }) as typeof fetch;
    const lookup = dnsOverHttps(fetcher);
    expect(await lookup('found.example.test')).toEqual(['part-onepart-two']);
    expect(seen[0]).toEqual({ url: 'https://cloudflare-dns.com/dns-query?name=found.example.test&type=TXT', accept: 'application/dns-json' });
    expect(await lookup('none.example.test')).toEqual([]);
    await expect(lookup('broken.example.test')).rejects.toThrow();
    await expect(lookup('servfail.example.test')).rejects.toThrow();
    expect(txtText('"a\\"b"')).toBe('a"b');
  });

  it('keeps members on the domain from leaving while locked, frees them when unlocked or when the plan ends', async () => {
    const env = devEnv();
    const owner = await teamOwner(env, 'owner@lock.example.test');
    const ownerId = await idOf(env, 'owner@lock.example.test');
    const onDomain = await join(env, owner, 'ada@lock.example.test');
    const offDomain = await join(env, owner, 'bob@elsewhere.example.test');
    await join(env, owner, 'cy@lock.example.test', 'viewer');
    await call(env, '/api/team/domain/claim', { cookie: owner, body: {} });
    const token = (await env.DB.prepare('SELECT verify_token FROM team_domain WHERE owner_id = ?').bind(ownerId).first<{ verify_token: string }>())?.verify_token ?? '';
    // Verified through the route, with the stand-in resolver in place of DNS over HTTPS.
    const verified = await call(env, '/api/team/domain/verify', { cookie: owner, body: {}, lookupTxt: () => Promise.resolve([verificationRecordValue(token)]) });
    expect(verified.status, await verified.clone().text()).toBe(200);
    expect((await verified.json() as Answer).team?.domain?.verifiedAt).not.toBeNull();

    const locked = await call(env, '/api/team/domain/lock', { cookie: owner, body: { lock: true } });
    expect(locked.status, await locked.clone().text()).toBe(200);
    expect((await locked.json() as Answer).team?.members.map((m) => [m.email, m.locked])).toEqual([
      ['ada@lock.example.test', true], ['bob@elsewhere.example.test', false], ['cy@lock.example.test', true],
    ]);
    // The member on the domain cannot leave, and is told why.
    expect((await teamOfCookie(env, onDomain)).membership?.lockedBy).toBe('lock.example.test');
    const refused = await call(env, '/api/team/leave', { cookie: onDomain, body: {} });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ code: 'LOCKED', message: 'Your organisation, lock.example.test, manages your place on this team. Ask your team owner if you need to leave.' });
    // Nor join another team.
    const other = await teamOwner(env, 'owner2@lock.example.test');
    await call(env, '/api/team/invites', { cookie: other, body: { email: 'ada@lock.example.test' } });
    expect(await codeOf(await call(env, '/api/team/accept', { cookie: onDomain, body: { token: await tokenFor(env, 'ada@lock.example.test') } }))).toBe('LOCKED');
    // A member on another domain can always leave.
    expect((await call(env, '/api/team/leave', { cookie: offDomain, body: {} })).status).toBe(200);
    // The owner can still remove a locked member.
    expect((await call(env, `/api/team/members/${await idOf(env, 'cy@lock.example.test')}/remove`, { cookie: owner, body: {} })).status).toBe(200);

    // The team plan ending frees them…
    setPlanOf(env, 'owner@lock.example.test', 'team', 8, Date.now() - 1);
    expect((await teamOfCookie(env, onDomain)).membership?.lockedBy).toBeNull();
    setPlanOf(env, 'owner@lock.example.test', 'team', 8, Date.now() + 30 * DAY_MS);
    expect((await teamOfCookie(env, onDomain)).membership?.lockedBy).toBe('lock.example.test');
    // …and so does turning the lock off.
    expect((await call(env, '/api/team/domain/lock', { cookie: owner, body: { lock: false } })).status).toBe(200);
    expect((await call(env, '/api/team/leave', { cookie: onDomain, body: {} })).status).toBe(200);

    const actions = (await env.DB.prepare("SELECT action FROM audit_log WHERE action LIKE 'team.domain-%' ORDER BY at").all<{ action: string }>()).results.map((a) => a.action);
    expect(actions).toEqual(['team.domain-claimed', 'team.domain-verified', 'team.domain-locked', 'team.domain-unlocked']);
  });

  it('limits verification attempts', async () => {
    const env = devEnv();
    const owner = await teamOwner(env, 'owner@limit.example.test');
    await call(env, '/api/team/domain/claim', { cookie: owner, body: {} });
    const statuses: number[] = [];
    for (let i = 0; i < 11; i += 1) statuses.push((await call(env, '/api/team/domain/verify', { cookie: owner, body: {} })).status);
    expect(statuses.slice(0, 10).every((s) => s === 502)).toBe(true);
    expect(statuses[10]).toBe(429);
  });
});
