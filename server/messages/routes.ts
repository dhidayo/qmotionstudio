import { MESSAGES_API, MESSAGE_ID_PATTERN } from '../../src/messages/rules';
import { recordAudit } from '../audit';
import type { AppConfig } from '../config';
import type { D1Database } from '../env';
import { teamMessageEmail } from '../orders/emails';
import type { Email } from '../plans/emails';
import { API_LIMITS, takeApiAllowance, type ApiLimit } from '../rateLimit';
import { readCapped } from '../cloud/routes';
import {
  archiveGroup, createGroup, deleteMessage, editMessage, emailPreview, inboxOf, leaveGroup, listConversations, listGroups, listMessages, readConversation,
  readInbox, readInboxItem, sendMessage, setEmails, startDirect, unreadOf, updateGroup,
} from './store';

/**
 * Team messages' API (D-206), under /api/team/messages:
 *
 *   GET    /conversations                          the caller's conversations, unread counts, the team's people, email setting
 *   POST   /conversations/direct                   { userId }: start or find a direct conversation with a teammate
 *   GET    /conversations/:id/messages             a page, newest first (?before=ms&beforeId=id)
 *   POST   /conversations/:id/messages             { body }: send
 *   PATCH  /conversations/:id/messages/:message    { body }: edit (its author)
 *   DELETE /conversations/:id/messages/:message    delete (its author; the owner and admins in the team chat, audited)
 *   POST   /conversations/:id/read                 { upTo }: read up to that time
 *   POST   /conversations/:id/leave                leave a group yourself (its people only; never the team chat or a direct one; audited; D-227)
 *   GET    /inbox                                  mentions and comments on the caller's designs
 *   POST   /inbox/read                             mark them read
 *   POST   /inbox/read-one                         { kind, id }: mark one of them read (D-214)
 *   GET    /unread                                 the badge's count
 *   PUT    /settings                               { emails }: email alerts on or off
 *   GET    /groups                                 every group on the team, its name and people (owner and admins; D-211)
 *   POST   /groups                                 { name, memberIds }: make a group (owner and admins, audited)
 *   PATCH  /groups/:id                             { name?, memberIds? }: rename it or change its people (audited)
 *   DELETE /groups/:id                             delete it and its messages (audited)
 *
 * Groups are read and written through /conversations like any other: only
 * by their people. Managing them uses the team-change rate limit (D-190).
 *
 * Every route takes the user from the server's session; every call asks
 * afresh who is on the team (server/messages/store.ts). Changes need one of
 * our origins and, where they carry a body, JSON; bodies are capped; each
 * route has a rate limit.
 */

export type MessagesDeps = {
  readonly db: D1Database;
  readonly config: AppConfig;
  readonly now: number;
  readonly ip: string | null;
  readonly account: () => Promise<{ readonly id: string } | null>;
  /** Sends an email in the background; never awaited by the answer. */
  readonly send?: (to: string, email: Email) => void;
};

function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra } });
}

const refuse = (status: number, code: string, message: string): Response => json({ code, message }, status);

type Call = { readonly request: Request; readonly deps: MessagesDeps; readonly userId: string; readonly params: readonly string[]; readonly body: Record<string, unknown> };
type Handler = (call: Call) => Promise<Response>;
type Route = { readonly method: string; readonly pattern: RegExp; readonly limit: ApiLimit; readonly handler: Handler; readonly body?: number };

/** The largest message is 4,000 characters; as JSON, escaped, well under this. */
const MESSAGE_BYTES = 32 * 1024;
const SMALL_BYTES = 4 * 1024;
/** A group's name and up to 200 people's ids. */
const GROUP_BYTES = 24 * 1024;

const ID = '([A-Za-z0-9-]{1,64})';

const list: Handler = async (call) => json(await listConversations(call.deps.db, call.userId, call.deps.now));

const direct: Handler = async (call) => {
  const result = await startDirect(call.deps.db, call.userId, call.body['userId'], call.deps.now);
  return result.ok ? json({ ok: true, id: result.id }) : refuse(result.status, result.code, result.message);
};

const page: Handler = async (call) => {
  const query = new URL(call.request.url).searchParams;
  const rawBefore = query.get('before');
  const before = rawBefore === null ? null : Number(rawBefore);
  const beforeId = query.get('beforeId');
  if ((before !== null && (!Number.isInteger(before) || before < 0)) || (beforeId !== null && !MESSAGE_ID_PATTERN.test(beforeId))) {
    return refuse(400, 'BAD_REQUEST', 'Ask for earlier messages by a time and a message id.');
  }
  const result = await listMessages(call.deps.db, call.userId, call.params[0] ?? '', { before, beforeId }, call.deps.now);
  if (!result.ok) return refuse(result.status, result.code, result.message);
  const { ok: _ok, ...answer } = result;
  return json(answer);
};

const send: Handler = async (call) => {
  const conversationId = call.params[0] ?? '';
  const result = await sendMessage(call.deps.db, call.userId, conversationId, call.body, call.deps.now);
  if (!result.ok) return refuse(result.status, result.code, result.message);
  if (result.notify.length > 0 && call.deps.send !== undefined) {
    const author = result.people.find((p) => p.id === call.userId);
    const preview = emailPreview(result.message.body, result.people);
    const link = `${call.deps.config.appUrl.replace(/\/+$/, '')}/inbox?c=${encodeURIComponent(conversationId)}`;
    for (const person of result.notify) {
      call.deps.send(person.email, teamMessageEmail({
        authorName: author === undefined ? '' : author.name !== '' ? author.name : author.email, why: person.why, preview, link, groupName: result.title ?? '',
      }));
    }
  }
  return json({ ok: true, message: result.message }, 201);
};

const edit: Handler = async (call) => {
  const result = await editMessage(call.deps.db, call.userId, call.params[0] ?? '', call.params[1] ?? '', call.body, call.deps.now);
  return result.ok ? json({ ok: true, message: result.message }) : refuse(result.status, result.code, result.message);
};

const remove: Handler = async (call) => {
  const [conversationId = '', messageId = ''] = call.params;
  const result = await deleteMessage(call.deps.db, call.userId, conversationId, messageId, call.deps.now);
  if (!result.ok) return refuse(result.status, result.code, result.message);
  // Moderation is recorded: who deleted whose message, where; never the words.
  if (result.moderated) {
    await recordAudit(call.deps.db, {
      action: 'team.message.moderated', actorId: call.userId, targetType: 'team_message', targetId: messageId,
      detail: { conversation: conversationId, kind: result.kind, author: result.authorId }, ip: call.deps.ip,
    }, call.deps.now);
  }
  return json({ ok: true });
};

const read: Handler = async (call) => {
  const result = await readConversation(call.deps.db, call.userId, call.params[0] ?? '', call.body['upTo'], call.deps.now);
  return result.ok ? json({ ok: true }) : refuse(result.status, result.code, result.message);
};

const inbox: Handler = async (call) => json(await inboxOf(call.deps.db, call.userId, call.deps.now));

const inboxRead: Handler = async (call) => {
  const result = await readInbox(call.deps.db, call.userId, call.deps.now);
  return result.ok ? json({ ok: true }) : refuse(result.status, result.code, result.message);
};

const inboxReadOne: Handler = async (call) => {
  const result = await readInboxItem(call.deps.db, call.userId, call.body['kind'], call.body['id'], call.deps.now);
  return result.ok ? json({ ok: true }) : refuse(result.status, result.code, result.message);
};

const unread: Handler = async (call) => json(await unreadOf(call.deps.db, call.userId, call.deps.now));

const settings: Handler = async (call) => {
  const result = await setEmails(call.deps.db, call.userId, call.body['emails']);
  return result.ok ? json({ ok: true, emails: result.emails }) : refuse(result.status, result.code, result.message);
};

const groups: Handler = async (call) => {
  const result = await listGroups(call.deps.db, call.userId, call.deps.now);
  if (!result.ok) return refuse(result.status, result.code, result.message);
  return json({ groups: result.groups });
};

/** Who changed which group, how: never a message's words. */
async function auditGroup(call: Call, action: string, groupId: string, detail: Readonly<Record<string, string | number | boolean | null>>): Promise<void> {
  await recordAudit(call.deps.db, { action, actorId: call.userId, targetType: 'team_group', targetId: groupId, detail, ip: call.deps.ip }, call.deps.now);
}

const groupCreate: Handler = async (call) => {
  const result = await createGroup(call.deps.db, call.userId, call.body, call.deps.now);
  if (!result.ok) return refuse(result.status, result.code, result.message);
  await auditGroup(call, 'team.group.created', result.id, { team: result.teamOwnerId, members: result.memberIds.join(',') });
  return json({ ok: true, id: result.id }, 201);
};

const groupUpdate: Handler = async (call) => {
  const groupId = call.params[0] ?? '';
  const result = await updateGroup(call.deps.db, call.userId, groupId, call.body, call.deps.now);
  if (!result.ok) return refuse(result.status, result.code, result.message);
  if (result.renamed) await auditGroup(call, 'team.group.renamed', groupId, { team: result.teamOwnerId });
  if (result.selfAdded) await auditGroup(call, 'team.group.self-added', groupId, { team: result.teamOwnerId });
  const added = result.added.filter((id) => id !== call.userId);
  if (added.length > 0 || result.removed.length > 0) await auditGroup(call, 'team.group.members-changed', groupId, { team: result.teamOwnerId, added: added.join(','), removed: result.removed.join(',') });
  return json({ ok: true });
};

const groupArchive: Handler = async (call) => {
  const groupId = call.params[0] ?? '';
  const result = await archiveGroup(call.deps.db, call.userId, groupId, call.deps.now);
  if (!result.ok) return refuse(result.status, result.code, result.message);
  await auditGroup(call, 'team.group.archived', groupId, { team: result.teamOwnerId });
  return json({ ok: true });
};

/** The caller takes themselves out of a group (D-227): there is no id of anyone else to send. */
const groupLeave: Handler = async (call) => {
  const groupId = call.params[0] ?? '';
  const result = await leaveGroup(call.deps.db, call.userId, groupId, call.deps.now);
  if (!result.ok) return refuse(result.status, result.code, result.message);
  if (result.left) await auditGroup(call, 'team.group.left', groupId, { team: result.teamOwnerId });
  return json({ ok: true });
};

const CONVERSATION = `^/conversations/${ID}`;

const ROUTES: readonly Route[] = [
  { method: 'GET', pattern: /^\/conversations$/, limit: API_LIMITS.messageRead, handler: list },
  { method: 'POST', pattern: /^\/conversations\/direct$/, limit: API_LIMITS.messageWrite, handler: direct, body: SMALL_BYTES },
  { method: 'GET', pattern: new RegExp(`${CONVERSATION}/messages$`), limit: API_LIMITS.messageRead, handler: page },
  { method: 'POST', pattern: new RegExp(`${CONVERSATION}/messages$`), limit: API_LIMITS.message, handler: send, body: MESSAGE_BYTES },
  { method: 'PATCH', pattern: new RegExp(`${CONVERSATION}/messages/${ID}$`), limit: API_LIMITS.messageWrite, handler: edit, body: MESSAGE_BYTES },
  { method: 'DELETE', pattern: new RegExp(`${CONVERSATION}/messages/${ID}$`), limit: API_LIMITS.messageWrite, handler: remove },
  { method: 'POST', pattern: new RegExp(`${CONVERSATION}/read$`), limit: API_LIMITS.messageWrite, handler: read, body: SMALL_BYTES },
  { method: 'POST', pattern: new RegExp(`${CONVERSATION}/leave$`), limit: API_LIMITS.team, handler: groupLeave },
  { method: 'GET', pattern: /^\/inbox$/, limit: API_LIMITS.messageRead, handler: inbox },
  { method: 'POST', pattern: /^\/inbox\/read$/, limit: API_LIMITS.messageWrite, handler: inboxRead, body: SMALL_BYTES },
  { method: 'POST', pattern: /^\/inbox\/read-one$/, limit: API_LIMITS.messageWrite, handler: inboxReadOne, body: SMALL_BYTES },
  { method: 'GET', pattern: /^\/unread$/, limit: API_LIMITS.messageRead, handler: unread },
  { method: 'PUT', pattern: /^\/settings$/, limit: API_LIMITS.messageWrite, handler: settings, body: SMALL_BYTES },
  { method: 'GET', pattern: /^\/groups$/, limit: API_LIMITS.messageRead, handler: groups },
  { method: 'POST', pattern: /^\/groups$/, limit: API_LIMITS.team, handler: groupCreate, body: GROUP_BYTES },
  { method: 'PATCH', pattern: new RegExp(`^/groups/${ID}$`), limit: API_LIMITS.team, handler: groupUpdate, body: GROUP_BYTES },
  { method: 'DELETE', pattern: new RegExp(`^/groups/${ID}$`), limit: API_LIMITS.team, handler: groupArchive },
];

/** A change from one of our own pages: its Origin, and JSON where it carries a body. */
function fromSite(request: Request, config: AppConfig, carriesBody: boolean): boolean {
  const origin = request.headers.get('Origin');
  if (origin === null || !config.origins.includes(origin)) return false;
  return !carriesBody || (request.headers.get('Content-Type') ?? '').toLowerCase().startsWith('application/json');
}

/** Answers a path under /api/team/messages, or null for any other path. */
export async function handleMessagesApi(request: Request, path: string, deps: MessagesDeps): Promise<Response | null> {
  if (path !== MESSAGES_API && !path.startsWith(`${MESSAGES_API}/`)) return null;
  const rest = path.slice(MESSAGES_API.length);
  let route: Route | null = null;
  let params: string[] = [];
  let known = false;
  for (const candidate of ROUTES) {
    const match = candidate.pattern.exec(rest);
    if (match === null) continue;
    known = true;
    if (candidate.method !== request.method) continue;
    route = candidate;
    params = match.slice(1);
    break;
  }
  if (route === null) return known ? refuse(405, 'METHOD_NOT_ALLOWED', 'Not like that.') : refuse(404, 'NOT_FOUND', 'There is nothing here.');
  const account = await deps.account();
  if (account === null) return refuse(401, 'UNAUTHORIZED', 'Sign in to read your messages.');
  if (route.method !== 'GET' && !fromSite(request, deps.config, route.body !== undefined)) {
    return refuse(403, 'FORBIDDEN', 'Changes come from the site only.');
  }
  const verdict = await takeApiAllowance(deps.db, route.limit, account.id, deps.now);
  if (!verdict.allowed) {
    return json({ code: 'TOO_MANY_REQUESTS', message: 'Too many messages for now. Wait a few minutes, then try again.' }, 429, { 'Retry-After': String(verdict.retryAfterSeconds) });
  }
  let body: Record<string, unknown> = {};
  if (route.body !== undefined) {
    const bytes = await readCapped(request, route.body);
    if (bytes === null) return refuse(413, 'TOO_LARGE', 'That is too long to send.');
    try {
      const parsed = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('not an object');
      body = parsed as Record<string, unknown>;
    } catch {
      return refuse(400, 'BAD_REQUEST', 'Send it as JSON.');
    }
  }
  return route.handler({ request, deps, userId: account.id, params, body });
}
