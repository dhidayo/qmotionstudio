import type { Page, Route } from '@playwright/test';
import type { ConversationSummary, ConversationsAnswer, InboxItem, MessagePerson, TeamMessage } from '../../src/messages/rules';

/**
 * A stand-in for team messages (D-206), for the specs that run against Vite
 * alone: the accessibility audit and the review pictures. Grace, the team's
 * owner (tests/support/fakeTeam.ts), with the team chat, direct
 * conversations with Ada and Joan, and an Inbox of mentions and comments. It
 * keeps what is sent, so the composer can be tried. The real API is tested
 * in server/teamMessages.test.ts and tests/accounts/teamMessages.spec.ts.
 * Every address is an example.test one.
 */

const MIN = 60_000;

function json(route: Route, status: number, body: unknown): Promise<void> {
  return route.fulfill({ status, contentType: 'application/json', headers: { 'Cache-Control': 'no-store' }, body: JSON.stringify(body) });
}

const PEOPLE: MessagePerson[] = [
  { id: 'owner', name: 'Grace Example', email: 'owner@acme.example.test', image: null },
  { id: 'm1', name: 'Ada Example', email: 'ada@acme.example.test', image: null },
  { id: 'm2', name: '', email: 'alan@acme.example.test', image: null },
  { id: 'm3', name: 'Joan Example', email: 'joan@freelance.example.test', image: null },
];

type Stored = { id: string; authorId: string; body: string; at: number; edited?: boolean; deleted?: boolean };

export async function fakeMessages(page: Page, { unread = true }: { readonly unread?: boolean } = {}): Promise<void> {
  const now = Date.now();
  const me = 'owner';
  const threads = new Map<string, Stored[]>([
    ['c-team', [
      // A shared design (D-208): a design link on the app's own address, drawn as an outlined card.
      { id: 't1', authorId: 'm1', body: 'Morning all. The café menu board is ready for a look: {origin}/studio?design=m1.prj_menuboard', at: now - 180 * MIN },
      { id: 't2', authorId: 'owner', body: 'Thanks Ada. I will go through them after lunch.', at: now - 170 * MIN, edited: true },
      { id: 't3', authorId: 'm2', body: '', at: now - 120 * MIN, deleted: true },
      { id: 't4', authorId: 'm3', body: 'The brand colours are on https://brand.example.test/colours if anyone needs them.', at: now - 40 * MIN },
      { id: 't5', authorId: 'm1', body: '<@owner> could you sign off the café menu board before Friday?', at: now - 6 * MIN },
    ]],
    ['c-ada', [
      { id: 'a1', authorId: 'owner', body: 'Have you got a minute for the launch teaser?', at: now - 30 * MIN },
      { id: 'a2', authorId: 'm1', body: 'Yes. I trimmed the opening to two seconds.\nIt reads much better on a phone now.', at: now - 12 * MIN },
      { id: 'a3', authorId: 'm1', body: 'Shall I share it with the team?', at: now - 11 * MIN },
    ]],
    ['c-joan', [
      { id: 'j1', authorId: 'm3', body: 'Thanks for adding me to the team.', at: now - 2 * 24 * 60 * MIN },
      { id: 'j2', authorId: 'owner', body: 'Welcome aboard, Joan.', at: now - 2 * 24 * 60 * MIN + 5 * MIN },
    ]],
  ]);
  const read = new Map<string, number>([['c-team', unread ? now - 30 * MIN : now], ['c-ada', unread ? now - 20 * MIN : now], ['c-joan', now]]);
  let feedRead = unread ? now - 60 * MIN : now;
  let emails = true;
  const byId = new Map(PEOPLE.map((p) => [p.id, p]));
  const label = (p: MessagePerson | undefined): string => (p === undefined ? 'someone' : p.name !== '' ? p.name : p.email);

  // The app's own address, for the shared design's link: whatever port the tests run on.
  let origin = '';
  const toMessage = (m: Stored): TeamMessage => ({
    id: m.id, authorId: m.authorId, authorName: label(byId.get(m.authorId)), authorImage: null,
    body: m.deleted === true ? '' : m.body.replaceAll('{origin}', origin), createdAt: m.at, editedAt: m.edited === true ? m.at + MIN : null,
    deleted: m.deleted === true, moderated: false, authorGone: false, mine: m.authorId === me, canDelete: m.deleted !== true,
  });
  const unreadIn = (id: string): number => (threads.get(id) ?? []).filter((m) => m.authorId !== me && m.deleted !== true && m.at > (read.get(id) ?? 0)).length;
  const summary = (id: string): ConversationSummary => {
    const list = threads.get(id) ?? [];
    const last = list[list.length - 1];
    const other = id === 'c-ada' ? byId.get('m1') ?? null : id === 'c-joan' ? byId.get('m3') ?? null : null;
    return {
      id, kind: other === null ? 'team' : 'direct', title: other === null ? 'Team chat' : label(other), with: other, canSend: true,
      unread: unreadIn(id), lastMessageAt: last?.at ?? null,
      preview: last === undefined ? '' : last.deleted === true ? 'Message deleted' : last.body.replace(/<@owner>/g, '@Grace Example').replace(/\s+/g, ' ').slice(0, 120),
    };
  };
  const feed = (): InboxItem[] => [
    { kind: 'message-mention', id: 't5', conversationId: 'c-team', conversationTitle: 'Team chat', authorName: 'Ada Example', excerpt: '@Grace Example could you sign off the café menu board before Friday?', createdAt: now - 6 * MIN, unread: unreadIn('c-team') > 0 },
    { kind: 'comment-mention', id: 'c1r', ownerId: 'm1', projectId: 'prj_menuboard', designName: 'Café menu board', authorName: 'Ada Example', excerpt: '@Grace Example is the price big enough here?', createdAt: now - 25 * MIN, unread: now - 25 * MIN > feedRead },
    { kind: 'comment-on-yours', id: 'c7', ownerId: 'owner', projectId: 'prj_springsale', designName: 'Spring sale', authorName: 'Joan Example', excerpt: 'The last scene could hold a moment longer.', createdAt: now - 50 * MIN, unread: now - 50 * MIN > feedRead },
    { kind: 'comment-on-yours', id: 'c6', ownerId: 'owner', projectId: 'prj_springsale', designName: 'Spring sale', authorName: 'alan@acme.example.test', excerpt: 'Love the new photo.', createdAt: now - 26 * 60 * MIN, unread: false },
  ];
  const feedUnread = (): number => feed().filter((i) => i.kind !== 'message-mention' && i.unread).length;

  await page.route('**/api/team/messages/**', async (route) => {
    const request = route.request();
    origin = new URL(request.url()).origin;
    const path = new URL(request.url()).pathname.replace('/api/team/messages', '');
    const method = request.method();
    const body = (request.postDataJSON() ?? {}) as Record<string, unknown>;
    if (path === '/conversations' && method === 'GET') {
      const answer: ConversationsAnswer = {
        team: { ownerId: 'owner', role: 'owner', active: true, endsAt: now + 30 * 24 * 60 * MIN },
        conversations: ['c-team', 'c-ada', 'c-joan'].map(summary), people: PEOPLE, me: { id: me }, emails,
      };
      return json(route, 200, answer);
    }
    if (path === '/unread') {
      const messages = ['c-team', 'c-ada', 'c-joan'].reduce((sum, id) => sum + unreadIn(id), 0);
      return json(route, 200, { total: messages + feedUnread(), messages, mentions: feedUnread() });
    }
    if (path === '/inbox' && method === 'GET') return json(route, 200, { items: feed(), unread: feedUnread() + (unreadIn('c-team') > 0 ? 1 : 0) });
    if (path === '/inbox/read') { feedRead = Date.now(); return json(route, 200, { ok: true }); }
    if (path === '/settings') { emails = body['emails'] === true; return json(route, 200, { ok: true, emails }); }
    if (path === '/conversations/direct') return json(route, 200, { ok: true, id: body['userId'] === 'm3' ? 'c-joan' : 'c-ada' });
    const match = /^\/conversations\/([a-z-]+)\/(messages|read)(?:\/([a-z0-9-]+))?$/.exec(path);
    const id = match?.[1] ?? '';
    const list = threads.get(id);
    if (match === null || list === undefined) return json(route, 404, { code: 'NOT_FOUND', message: 'That conversation is not one of yours.' });
    if (match[2] === 'read') { read.set(id, Math.max(read.get(id) ?? 0, Number(body['upTo']) || Date.now())); return json(route, 200, { ok: true }); }
    if (method === 'GET') {
      return json(route, 200, {
        conversation: summary(id), messages: [...list].reverse().map(toMessage), more: id === 'c-team', people: PEOPLE, me: { id: me, role: 'owner' },
      });
    }
    const text = typeof body['body'] === 'string' ? body['body'] : '';
    if (method === 'POST') {
      if (text.includes('fail')) return json(route, 503, { code: 'UNAVAILABLE', message: 'We could not send that just now. Your message is still in the box; try again.' });
      const made: Stored = { id: `n${String(list.length + 1)}`, authorId: me, body: text, at: Date.now() };
      list.push(made);
      return json(route, 201, { ok: true, message: toMessage(made) });
    }
    const target = list.find((m) => m.id === match[3]);
    if (target === undefined) return json(route, 404, { code: 'NOT_FOUND', message: 'That message is not in this conversation any more.' });
    if (method === 'PATCH') { target.body = text; target.edited = true; return json(route, 200, { ok: true, message: toMessage(target) }); }
    if (method === 'DELETE') { target.deleted = true; target.body = ''; return json(route, 200, { ok: true }); }
    return json(route, 405, { code: 'METHOD_NOT_ALLOWED' });
  });
}

/** Someone signed in on no team: the messages API answers as the Worker does for them. */
export async function fakeNoTeamMessages(page: Page): Promise<void> {
  await page.route('**/api/team/messages/**', async (route) => {
    const path = new URL(route.request().url()).pathname.replace('/api/team/messages', '');
    if (path === '/conversations') return json(route, 200, { team: null, conversations: [], people: [], me: { id: 'u1' }, emails: true });
    if (path === '/unread') return json(route, 200, { total: 0, messages: 0, mentions: 0 });
    return json(route, 403, { code: 'NO_TEAM', message: 'You are not on a team. Team messages are part of the Team plan.' });
  });
}
