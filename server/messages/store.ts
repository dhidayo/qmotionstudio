import { MENTIONS_MAX, mentionIds, plainBody } from '../../src/cloud/teamDesigns';
import type { Attachment } from '../../src/messages/attachmentRules';
import { attachmentsOf, claimAttachments, dropAttachments, dropAttachmentsOf, pendingAttachments } from '../attachmentStore';
import { lapseDay } from '../../src/orders/teamLapse';
import type { TeamRole } from '../../src/orders/teamRoles';
import {
  GROUP_MEMBERS_MAX, MESSAGE_PAGE, MESSAGE_POLL_MS, canManageGroups, canModerate, cleanGroupName, cleanMessage, eventWords, isMessageEvent,
  type ConversationKind, type ConversationSummary, type ConversationsAnswer, type GroupsAnswer, type InboxAnswer, type InboxItem,
  type MessageEvent, type MessagePerson, type MessagesAnswer, type TeamMessage, type UnreadAnswer,
} from '../../src/messages/rules';
import { MENTION_QUIET_MS, mentionsOf, teamPeople } from '../cloud/team';
import type { D1Database, D1PreparedStatement } from '../env';
import { marks, slices } from '../sqlIn';
import { teamContextOf, type TeamContext } from '../orders/team';

/**
 * Team messaging (D-206): the team chat, direct conversations between two
 * people on the same team, and the Inbox.
 *
 * Every function starts from the caller's own team context
 * (`teamContextOf`), asked afresh on every call, never from an id the
 * browser sent: a conversation is reached only if it belongs to the team the
 * caller is on now, that team's plan is in force, and, for a direct
 * conversation, the caller is one of its two people. So leaving, being
 * removed or the team ending closes every conversation at once. Nobody else
 * reads a direct conversation: not the team's owner or admins, and not a
 * platform admin (there is no route for it).
 *
 * Groups (D-211) are reached the same way as a direct conversation: only by
 * the people in them (`team_conversation_member`), never by an archived one.
 * The owner and admins make and manage them and see every group's name and
 * people, but read one only once they are in it, and putting themselves in
 * writes a line the group's people see ("Ada added themselves to the group").
 */

export type Refusal = { readonly status: number; readonly code: string; readonly message: string };
type Failed = { readonly ok: false } & Refusal;

const refusal = (status: number, code: string, message: string): Failed => ({ ok: false, status, code, message });

export const NO_TEAM: Refusal = { status: 403, code: 'NO_TEAM', message: 'You are not on a team. Team messages are part of the Team plan.' };
const NOT_FOUND: Refusal = { status: 404, code: 'NOT_FOUND', message: 'That conversation is not one of yours.' };

/** Someone has the conversation open now: its poll marks it read about this often, so no email. */
export const MESSAGE_ACTIVE_MS = 2 * MESSAGE_POLL_MS + 6_000;

/** The caller on an active team, or why not. */
async function activeTeam(db: D1Database, actorId: string, now: number): Promise<TeamContext | Refusal> {
  const context = await teamContextOf(db, actorId, now);
  if (context === null) return NO_TEAM;
  if (!context.active) {
    const when = lapseDay(context.endsAt ?? now);
    const next = context.role === 'owner' ? 'Renew it to open them again.' : 'Ask your team owner to renew it.';
    return { status: 403, code: 'TEAM_ENDED', message: `Your team’s licence ended on ${when}, so team messages are closed. ${next}` };
  }
  return context;
}

const isRefusal = (value: TeamContext | Refusal): value is Refusal => 'status' in value;

/** When the caller's unread messages start: when they joined (a member), or the beginning (the owner). */
async function baselineOf(db: D1Database, actorId: string, context: TeamContext): Promise<number> {
  return context.role === 'owner' ? 0 : baselineFor(db, actorId, context.ownerId);
}

async function baselineFor(db: D1Database, userId: string, teamOwnerId: string): Promise<number> {
  if (userId === teamOwnerId) return 0;
  const row = await db.prepare('SELECT joined_at FROM team_member WHERE user_id = ? AND owner_id = ?').bind(userId, teamOwnerId).first<{ joined_at: number }>();
  return row?.joined_at ?? 0;
}

/* ── People ─────────────────────────────────────────────────────────────── */

const label = (p: { readonly name: string; readonly email: string }): string => (p.name !== '' ? p.name : p.email);

async function peopleOf(db: D1Database, teamOwnerId: string): Promise<MessagePerson[]> {
  return (await teamPeople(db, teamOwnerId)).map((p) => ({ id: p.id, name: p.name, email: p.email, image: p.image ?? null }));
}

/**
 * Names for the authors no longer on the team: their past messages stay,
 * under their name. No picture: only teammates are served pictures.
 */
async function formerPeople(db: D1Database, ids: readonly string[], known: ReadonlyMap<string, MessagePerson>): Promise<Map<string, MessagePerson>> {
  const missing = [...new Set(ids)].filter((id) => !known.has(id)).slice(0, 90);
  const out = new Map(known);
  if (missing.length === 0) return out;
  const marks = missing.map(() => '?').join(', ');
  const { results } = await db.prepare(`SELECT id, name, email FROM "user" WHERE id IN (${marks})`).bind(...missing).all<{ id: string; name: string; email: string }>();
  for (const r of results) out.set(r.id, { id: r.id, name: r.name, email: r.email, image: null });
  return out;
}

/* ── Conversations ──────────────────────────────────────────────────────── */

type ConversationRow = {
  id: string; team_owner_id: string; kind: ConversationKind; direct_key: string | null; title: string | null;
  created_at: number; last_message_at: number | null; archived_at: number | null;
};

const COLUMNS = 'id, team_owner_id, kind, direct_key, title, created_at, last_message_at, archived_at';

/** The team's own conversation, made the first time anyone asks. */
async function teamConversation(db: D1Database, teamOwnerId: string, actorId: string, now: number): Promise<ConversationRow> {
  const find = (): Promise<ConversationRow | null> =>
    db.prepare(`SELECT ${COLUMNS} FROM team_conversation WHERE team_owner_id = ? AND kind = 'team'`).bind(teamOwnerId).first<ConversationRow>();
  const known = await find();
  if (known !== null) return known;
  await db.prepare(`INSERT OR IGNORE INTO team_conversation (id, team_owner_id, kind, created_by, created_at) VALUES (?, ?, 'team', ?, ?)`)
    .bind(crypto.randomUUID(), teamOwnerId, actorId, now).run();
  const made = await find();
  if (made === null) throw new Error('The team conversation could not be made.');
  return made;
}

const directKey = (a: string, b: string): string => [a, b].sort().join(':');

/** The other person in a direct conversation, from its key. */
function otherIn(row: ConversationRow, actorId: string): string | null {
  if (row.kind !== 'direct' || row.direct_key === null) return null;
  const [a = '', b = ''] = row.direct_key.split(':');
  return a === actorId ? b : a;
}

/** The scope of conversations the caller may reach on their team, as SQL: ?1 the caller, ?2 the team. Never an archived group. */
const MINE = `SELECT c.id FROM team_conversation c
               WHERE c.team_owner_id = ?2 AND c.archived_at IS NULL
                 AND (c.kind = 'team' OR EXISTS (SELECT 1 FROM team_conversation_member cm WHERE cm.conversation_id = c.id AND cm.user_id = ?1))`;

/** Unread messages in each conversation the caller may reach: by others, not deleted, not a group's own lines, after their read marker. */
async function unreadByConversation(db: D1Database, actorId: string, context: TeamContext, baseline: number): Promise<Map<string, number>> {
  const { results } = await db.prepare(`
      SELECT m.conversation_id AS id, COUNT(*) AS n
        FROM team_message m
        LEFT JOIN team_conversation_read r ON r.conversation_id = m.conversation_id AND r.user_id = ?1
       WHERE m.conversation_id IN (${MINE})
         AND m.author_id != ?1 AND m.deleted_at IS NULL AND m.event IS NULL AND m.created_at > COALESCE(r.last_read_at, ?3)
       GROUP BY m.conversation_id`)
    .bind(actorId, context.ownerId, baseline).all<{ id: string; n: number }>();
  return new Map(results.map((r) => [r.id, r.n]));
}

function previewOf(body: string, nameOf: (id: string) => string, max = 120): string {
  const text = plainBody(body, nameOf).replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** Each group's people, by group, for the groups the caller is in (or, `all`, every group on the team). */
async function groupMembers(db: D1Database, actorId: string, teamOwnerId: string, all = false): Promise<Map<string, string[]>> {
  const { results } = await db.prepare(`SELECT cm.conversation_id AS id, cm.user_id FROM team_conversation_member cm
                                          JOIN team_conversation c ON c.id = cm.conversation_id
                                         WHERE c.team_owner_id = ?2 AND c.kind = 'group' AND c.archived_at IS NULL
                                           AND (?3 = 1 OR EXISTS (SELECT 1 FROM team_conversation_member me WHERE me.conversation_id = c.id AND me.user_id = ?1))
                                         ORDER BY cm.added_at, cm.user_id`)
    .bind(actorId, teamOwnerId, all ? 1 : 0).all<{ id: string; user_id: string }>();
  const out = new Map<string, string[]>();
  for (const r of results) out.set(r.id, [...(out.get(r.id) ?? []), r.user_id]);
  return out;
}

/** A conversation as the list shows it. */
function summarise(row: ConversationRow, actorId: string, everyone: ReadonlyMap<string, MessagePerson>, onTeam: (id: string) => boolean, extra: {
  readonly unread: number; readonly preview: string; readonly members: readonly string[] | null;
}): ConversationSummary {
  const otherId = otherIn(row, actorId);
  const other = otherId === null ? null : everyone.get(otherId) ?? { id: otherId, name: '', email: '', image: null };
  const title = row.kind === 'group' ? row.title ?? 'Group' : other === null ? 'Team chat' : label(other) || 'Deleted account';
  return {
    id: row.id,
    kind: row.kind,
    title,
    with: other,
    members: row.kind === 'group' ? (extra.members ?? []).filter(onTeam) : null,
    canSend: otherId === null || onTeam(otherId),
    unread: extra.unread,
    lastMessageAt: row.last_message_at,
    preview: extra.preview,
  };
}

const byRecent = (a: ConversationSummary, b: ConversationSummary): number => (b.lastMessageAt ?? 0) - (a.lastMessageAt ?? 0) || a.title.localeCompare(b.title);

/** The caller's conversations: the team chat first, then their groups, then direct ones, most recent first. */
export async function listConversations(db: D1Database, actorId: string, now: number): Promise<ConversationsAnswer> {
  const emails = await emailsOn(db, actorId);
  const context = await teamContextOf(db, actorId, now);
  if (context === null) return { team: null, conversations: [], people: [], me: { id: actorId }, emails };
  const team = { ownerId: context.ownerId, role: context.role, active: context.active, endsAt: context.endsAt };
  if (!context.active) return { team, conversations: [], people: [], me: { id: actorId }, emails };
  const own = await teamConversation(db, context.ownerId, actorId, now);
  const [people, baseline, { results: directs }] = await Promise.all([
    peopleOf(db, context.ownerId),
    baselineOf(db, actorId, context),
    db.prepare(`SELECT ${COLUMNS.split(', ').map((c) => `c.${c}`).join(', ')} FROM team_conversation c
                  JOIN team_conversation_member m ON m.conversation_id = c.id AND m.user_id = ?1
                 WHERE c.team_owner_id = ?2 AND c.kind IN ('direct', 'group') AND c.archived_at IS NULL`).bind(actorId, context.ownerId).all<ConversationRow>(),
  ]);
  const [unread, members, { results: lasts }] = await Promise.all([
    unreadByConversation(db, actorId, context, baseline),
    groupMembers(db, actorId, context.ownerId),
    db.prepare(`SELECT conversation_id, author_id, author_gone, body, deleted_at, event FROM (
                  SELECT m.conversation_id, m.author_id, m.author_gone, m.body, m.deleted_at, m.event,
                         ROW_NUMBER() OVER (PARTITION BY m.conversation_id ORDER BY m.created_at DESC, m.id DESC) AS rn
                    FROM team_message m WHERE m.conversation_id IN (${MINE})) WHERE rn = 1`)
      .bind(actorId, context.ownerId).all<{ conversation_id: string; author_id: string; author_gone: number; body: string; deleted_at: number | null; event: string | null }>(),
  ]);
  const byId = new Map(people.map((p) => [p.id, p]));
  const everyone = await formerPeople(db, [...directs.map((d) => otherIn(d, actorId) ?? ''), ...lasts.filter((l) => l.event !== null).map((l) => l.author_id)], byId);
  const nameOf = (id: string): string => { const p = everyone.get(id); return p === undefined ? 'someone' : label(p); };
  const last = new Map(lasts.map((l) => [l.conversation_id, isMessageEvent(l.event)
    ? eventWords(l.event, l.author_gone === 1 ? 'Deleted account' : nameOf(l.author_id), l.body, nameOf)
    : l.deleted_at !== null ? 'Message deleted' : l.body === '' ? 'Sent a file' : previewOf(l.body, nameOf)]));
  const summary = (row: ConversationRow): ConversationSummary =>
    summarise(row, actorId, everyone, (id) => byId.has(id), { unread: unread.get(row.id) ?? 0, preview: last.get(row.id) ?? '', members: members.get(row.id) ?? null });
  const groups = directs.filter((d) => d.kind === 'group').map(summary).sort(byRecent);
  const direct = directs.filter((d) => d.kind === 'direct').map(summary).sort(byRecent);
  return { team, conversations: [summary(own), ...groups, ...direct], people, me: { id: actorId }, emails };
}

/** A conversation the caller may reach now, with the team's people, or why not. */
type Reached = {
  readonly ok: true;
  readonly context: TeamContext;
  readonly row: ConversationRow;
  readonly people: MessagePerson[];
  /** The other person in a direct conversation is still on the team (always true for the team chat and a group). */
  readonly canSend: boolean;
  /** A group's people still on the team (D-211); null for the team chat and a direct conversation. */
  readonly members: readonly string[] | null;
};

export async function reach(db: D1Database, actorId: string, conversationId: string, now: number): Promise<Reached | Failed> {
  const context = await activeTeam(db, actorId, now);
  if (isRefusal(context)) return { ok: false, ...context };
  const row = await db.prepare(`SELECT ${COLUMNS} FROM team_conversation WHERE id = ? AND team_owner_id = ?`).bind(conversationId, context.ownerId).first<ConversationRow>();
  if (row === null || row.archived_at !== null) return { ok: false, ...NOT_FOUND };
  if (row.kind !== 'team') {
    // One of its people, or nothing: the team's owner and admins included.
    const member = await db.prepare('SELECT 1 AS hit FROM team_conversation_member WHERE conversation_id = ? AND user_id = ?').bind(row.id, actorId).first<{ hit: number }>();
    if (member === null) return { ok: false, ...NOT_FOUND };
  }
  const people = await peopleOf(db, context.ownerId);
  const other = otherIn(row, actorId);
  const onTeam = new Set(people.map((p) => p.id));
  const members = row.kind === 'group' ? (await groupMembersOf(db, row.id)).filter((id) => onTeam.has(id)) : null;
  return { ok: true, context, row, people, canSend: other === null || onTeam.has(other), members };
}

async function groupMembersOf(db: D1Database, conversationId: string): Promise<string[]> {
  const { results } = await db.prepare('SELECT user_id FROM team_conversation_member WHERE conversation_id = ? ORDER BY added_at, user_id').bind(conversationId).all<{ user_id: string }>();
  return results.map((r) => r.user_id);
}

/** Starts a direct conversation with someone on the caller's team, or finds the one there is. */
export async function startDirect(db: D1Database, actorId: string, otherId: unknown, now: number): Promise<{ readonly ok: true; readonly id: string } | Failed> {
  const context = await activeTeam(db, actorId, now);
  if (isRefusal(context)) return { ok: false, ...context };
  if (typeof otherId !== 'string' || otherId === actorId) return refusal(400, 'BAD_REQUEST', 'Choose someone on your team to write to.');
  const people = await peopleOf(db, context.ownerId);
  if (!people.some((p) => p.id === otherId)) return refusal(404, 'NOT_ON_TEAM', 'You can only write to people on your team.');
  const key = directKey(actorId, otherId);
  await db.prepare(`INSERT OR IGNORE INTO team_conversation (id, team_owner_id, kind, direct_key, created_by, created_at) VALUES (?, ?, 'direct', ?, ?, ?)`)
    .bind(crypto.randomUUID(), context.ownerId, key, actorId, now).run();
  const row = await db.prepare(`SELECT id FROM team_conversation WHERE team_owner_id = ? AND kind = 'direct' AND direct_key = ?`).bind(context.ownerId, key).first<{ id: string }>();
  if (row === null) throw new Error('The direct conversation could not be made.');
  await db.batch([actorId, otherId].map((id) => db.prepare('INSERT OR IGNORE INTO team_conversation_member (conversation_id, user_id, added_at) VALUES (?, ?, ?)').bind(row.id, id, now)));
  return { ok: true, id: row.id };
}

/* ── Messages ───────────────────────────────────────────────────────────── */

type MessageRow = {
  id: string; author_id: string; body: string; created_at: number; edited_at: number | null;
  deleted_at: number | null; deleted_by: string | null; author_gone: number; event: string | null;
};

const MESSAGE_COLUMNS = 'id, author_id, body, created_at, edited_at, deleted_at, deleted_by, author_gone, event';

function toMessage(
  r: MessageRow, actorId: string, role: TeamRole, kind: ConversationKind, people: ReadonlyMap<string, MessagePerson>, attachments: readonly Attachment[] = [],
): TeamMessage {
  const author = people.get(r.author_id);
  const gone = r.author_gone === 1;
  const deleted = r.deleted_at !== null;
  const mine = r.author_id === actorId && !gone;
  const event = isMessageEvent(r.event) ? r.event : null;
  return {
    id: r.id,
    authorId: r.author_id,
    authorName: gone ? 'Deleted account' : author === undefined ? 'Someone who left the team' : label(author),
    authorImage: gone ? null : author?.image ?? null,
    body: deleted ? '' : r.body,
    createdAt: r.created_at,
    editedAt: deleted ? null : r.edited_at,
    deleted,
    moderated: deleted && r.deleted_by !== null && r.deleted_by !== r.author_id,
    authorGone: gone,
    mine,
    // A group's own lines are the app's record of who joined and left: nobody changes or deletes them.
    canDelete: event === null && !deleted && (mine || canModerate(role, kind)),
    event,
    // Files on it (D-234); none once it is deleted.
    attachments: deleted ? [] : attachments,
  };
}

function summaryOf(reached: Reached, actorId: string, people: ReadonlyMap<string, MessagePerson>, unread: number): ConversationSummary {
  const onTeam = new Set(reached.people.map((p) => p.id));
  return summarise(reached.row, actorId, people, (id) => onTeam.has(id), { unread, preview: '', members: reached.members });
}

/** A page of a conversation, newest first, before the cursor (a time, and the id at that time). */
export async function listMessages(db: D1Database, actorId: string, conversationId: string, cursor: { readonly before: number | null; readonly beforeId: string | null }, now: number): Promise<({ readonly ok: true } & MessagesAnswer) | Failed> {
  const reached = await reach(db, actorId, conversationId, now);
  if (!reached.ok) return reached;
  const before = cursor.before ?? Number.MAX_SAFE_INTEGER;
  const beforeId = cursor.beforeId ?? '￿';
  const { results } = await db.prepare(`SELECT ${MESSAGE_COLUMNS} FROM team_message
                                         WHERE conversation_id = ?1 AND (created_at < ?2 OR (created_at = ?2 AND id < ?3))
                                         ORDER BY created_at DESC, id DESC LIMIT ?4`)
    .bind(conversationId, before, beforeId, MESSAGE_PAGE + 1).all<MessageRow>();
  const page = results.slice(0, MESSAGE_PAGE);
  const byId = new Map(reached.people.map((p) => [p.id, p]));
  const otherId = otherIn(reached.row, actorId);
  const everyone = await formerPeople(db, [...page.map((r) => r.author_id), ...(otherId === null ? [] : [otherId])], byId);
  const unread = (await unreadByConversation(db, actorId, reached.context, await baselineOf(db, actorId, reached.context))).get(conversationId) ?? 0;
  const files = await attachmentsOf(db, 'message', page.filter((r) => r.deleted_at === null && r.event === null).map((r) => r.id));
  return {
    ok: true,
    conversation: summaryOf(reached, actorId, everyone, unread),
    messages: page.map((r) => toMessage(r, actorId, reached.context.role, reached.row.kind, everyone, files.get(r.id) ?? [])),
    more: results.length > MESSAGE_PAGE,
    people: reached.people,
    me: { id: actorId, role: reached.context.role },
  };
}

/** Someone to email about a message. */
export type MessageNotify = { readonly userId: string; readonly email: string; readonly name: string; readonly why: 'direct' | 'mention' | 'group' };

type Sent = {
  readonly ok: true; readonly message: TeamMessage; readonly notify: readonly MessageNotify[]; readonly people: readonly MessagePerson[];
  readonly kind: ConversationKind;
  /** A group's name, for its emails; null otherwise. */
  readonly title: string | null;
} | Failed;

/**
 * Mentions only of people who can read the conversation: anyone on the team
 * in the team chat, the other person in a direct one, the group's people in a
 * group (D-211), so a mention never tells anyone else a group exists.
 */
function checkMentions(body: string, reached: Reached, actorId: string): string[] | Refusal {
  const ids = mentionIds(body);
  if (ids.length > MENTIONS_MAX) return { status: 400, code: 'BAD_REQUEST', message: `A message can mention up to ${String(MENTIONS_MAX)} people.` };
  const other = otherIn(reached.row, actorId);
  const allowed = new Set(reached.members ?? (other === null ? reached.people.map((p) => p.id) : [actorId, other]));
  if (ids.some((id) => !allowed.has(id))) {
    if (reached.members !== null) return { status: 400, code: 'NOT_IN_CONVERSATION', message: 'You can only mention people in this group.' };
    return other === null
      ? { status: 400, code: 'NOT_ON_TEAM', message: 'You can only mention people on your team.' }
      : { status: 400, code: 'NOT_IN_CONVERSATION', message: 'You can only mention the person you are writing to here.' };
  }
  return ids;
}

const closed = (): Failed => refusal(403, 'CONVERSATION_CLOSED', 'This person is no longer on your team, so you cannot write to them here.');

/** A new message from the caller. */
export async function sendMessage(
  db: D1Database, actorId: string, conversationId: string, input: { readonly body?: unknown; readonly attachmentIds?: unknown }, now: number,
): Promise<Sent> {
  const reached = await reach(db, actorId, conversationId, now);
  if (!reached.ok) return reached;
  if (!reached.canSend) return closed();
  // Files sent up first (D-234): the caller's own, in this team. A message may be files alone.
  const files = await pendingAttachments(db, actorId, reached.context.ownerId, input.attachmentIds);
  if (!files.ok) return refusal(400, 'BAD_REQUEST', files.message);
  const bare = files.ids.length > 0 && (input.body === undefined || input.body === null || (typeof input.body === 'string' && input.body.trim() === ''));
  const cleaned = bare ? { ok: true as const, body: '' } : cleanMessage(input.body);
  if (!cleaned.ok) return refusal(400, 'BAD_REQUEST', cleaned.message);
  const ids = checkMentions(cleaned.body, reached, actorId);
  if (!Array.isArray(ids)) return { ok: false, ...ids };
  const id = crypto.randomUUID();
  await db.prepare('INSERT INTO team_message (id, conversation_id, author_id, body, created_at) VALUES (?, ?, ?, ?, ?)')
    .bind(id, conversationId, actorId, cleaned.body, now).run();
  await claimAttachments(db, files.ids, 'message', id);
  await db.prepare('UPDATE team_conversation SET last_message_at = ? WHERE id = ?').bind(now, conversationId).run();
  await recordMentions(db, id, ids, actorId);
  // The writer has read their own message.
  await markConversationRead(db, actorId, conversationId, now, now);
  const notify = await whoToEmail(db, reached, actorId, ids, now);
  const byId = new Map(reached.people.map((p) => [p.id, p]));
  const row: MessageRow = { id, author_id: actorId, body: cleaned.body, created_at: now, edited_at: null, deleted_at: null, deleted_by: null, author_gone: 0, event: null };
  return {
    ok: true, message: toMessage(row, actorId, reached.context.role, reached.row.kind, byId, files.attachments), notify, people: reached.people, kind: reached.row.kind, title: reached.row.title,
  };
}

/** The people a message mentions, in one trip to the database; the writer is never one. */
async function recordMentions(db: D1Database, messageId: string, ids: readonly string[], actorId: string): Promise<void> {
  const rows = ids.filter((id) => id !== actorId)
    .map((id) => db.prepare('INSERT OR IGNORE INTO team_message_mention (message_id, user_id) VALUES (?, ?)').bind(messageId, id));
  if (rows.length > 0) await db.batch(rows);
}

async function messageRow(db: D1Database, conversationId: string, messageId: string): Promise<MessageRow | null> {
  return db.prepare(`SELECT ${MESSAGE_COLUMNS} FROM team_message WHERE id = ? AND conversation_id = ?`).bind(messageId, conversationId).first<MessageRow>();
}

const GONE: Refusal = { status: 404, code: 'NOT_FOUND', message: 'That message is not in this conversation any more.' };

/** Its author changes a message's words. Mentions follow the new words; nobody is emailed again. */
export async function editMessage(db: D1Database, actorId: string, conversationId: string, messageId: string, input: { readonly body?: unknown }, now: number): Promise<Sent> {
  const reached = await reach(db, actorId, conversationId, now);
  if (!reached.ok) return reached;
  const row = await messageRow(db, conversationId, messageId);
  if (row === null || row.deleted_at !== null) return { ok: false, ...GONE };
  if (row.event !== null) return refusal(403, 'FORBIDDEN', 'A group’s own lines cannot be changed.');
  if (row.author_id !== actorId) return refusal(403, 'FORBIDDEN', 'Only the person who wrote a message can change it.');
  if (!reached.canSend) return closed();
  const cleaned = cleanMessage(input.body);
  if (!cleaned.ok) return refusal(400, 'BAD_REQUEST', cleaned.message);
  const ids = checkMentions(cleaned.body, reached, actorId);
  if (!Array.isArray(ids)) return { ok: false, ...ids };
  await db.batch([
    db.prepare('UPDATE team_message SET body = ?, edited_at = ? WHERE id = ?').bind(cleaned.body, now, messageId),
    db.prepare('DELETE FROM team_message_mention WHERE message_id = ?').bind(messageId),
  ]);
  await recordMentions(db, messageId, ids, actorId);
  const byId = new Map(reached.people.map((p) => [p.id, p]));
  const files = await attachmentsOf(db, 'message', [messageId]);
  return {
    ok: true,
    message: toMessage({ ...row, body: cleaned.body, edited_at: now }, actorId, reached.context.role, reached.row.kind, byId, files.get(messageId) ?? []),
    notify: [],
    people: reached.people,
    kind: reached.row.kind,
    title: reached.row.title,
  };
}

/** Deletes a message: its author, or the owner or an admin in the team chat. Its words go; its place stays. */
export async function deleteMessage(db: D1Database, actorId: string, conversationId: string, messageId: string, now: number):
  Promise<{ readonly ok: true; readonly moderated: boolean; readonly authorId: string; readonly kind: ConversationKind } | Failed> {
  const reached = await reach(db, actorId, conversationId, now);
  if (!reached.ok) return reached;
  const row = await messageRow(db, conversationId, messageId);
  if (row === null || row.deleted_at !== null) return { ok: false, ...GONE };
  if (row.event !== null) return refusal(403, 'FORBIDDEN', 'A group’s own lines cannot be deleted.');
  const mine = row.author_id === actorId;
  if (!mine && !canModerate(reached.context.role, reached.row.kind)) {
    return refusal(403, 'FORBIDDEN', 'Only the person who wrote it, the team owner and admins can delete a message in the team chat.');
  }
  await db.prepare("UPDATE team_message SET body = '', deleted_at = ?, deleted_by = ? WHERE id = ?").bind(now, actorId, messageId).run();
  await dropAttachments(db, 'message', [messageId], now);
  await db.prepare('DELETE FROM team_message_mention WHERE message_id = ?').bind(messageId).run();
  return { ok: true, moderated: !mine, authorId: row.author_id, kind: reached.row.kind };
}

/** The caller has read the conversation up to `upTo` (never later than now, never earlier than before). */
async function markConversationRead(db: D1Database, actorId: string, conversationId: string, upTo: number, now: number): Promise<void> {
  await db.prepare(`INSERT INTO team_conversation_read (conversation_id, user_id, last_read_at, seen_at) VALUES (?, ?, ?, ?)
                    ON CONFLICT (conversation_id, user_id) DO UPDATE SET last_read_at = MAX(last_read_at, excluded.last_read_at), seen_at = excluded.seen_at`)
    .bind(conversationId, actorId, upTo, now).run();
}

export async function readConversation(db: D1Database, actorId: string, conversationId: string, upTo: unknown, now: number): Promise<{ readonly ok: true } | Failed> {
  const reached = await reach(db, actorId, conversationId, now);
  if (!reached.ok) return reached;
  const at = typeof upTo === 'number' && Number.isFinite(upTo) && upTo > 0 ? Math.min(upTo, now) : now;
  await markConversationRead(db, actorId, conversationId, at, now);
  return { ok: true };
}

/* ── Email alerts ───────────────────────────────────────────────────────── */

async function emailsOn(db: D1Database, userId: string): Promise<boolean> {
  const row = await db.prepare('SELECT emails FROM team_message_setting WHERE user_id = ?').bind(userId).first<{ emails: number }>();
  return row === null || row.emails === 1;
}

export async function setEmails(db: D1Database, userId: string, on: unknown): Promise<{ readonly ok: true; readonly emails: boolean } | Failed> {
  if (typeof on !== 'boolean') return refusal(400, 'BAD_REQUEST', 'Say whether to email you about messages: true or false.');
  await db.prepare(`INSERT INTO team_message_setting (user_id, emails) VALUES (?, ?)
                    ON CONFLICT (user_id) DO UPDATE SET emails = excluded.emails`).bind(userId, on ? 1 : 0).run();
  return { ok: true, emails: on };
}

/**
 * Who to email about a new message, D-202's way: the other person in a
 * direct conversation, and people mentioned in the team chat or a group. Never the
 * writer; never someone who turned these emails off; never someone reading
 * the conversation now (they marked it read in the last half minute);
 * and at most one email a person a conversation in the quiet period
 * (`MENTION_QUIET_MS`). Each one emailed is noted, for that quiet period.
 */
async function whoToEmail(db: D1Database, reached: Reached, actorId: string, mentioned: readonly string[], now: number): Promise<MessageNotify[]> {
  const other = otherIn(reached.row, actorId);
  const mentionWhy = reached.row.kind === 'group' ? 'group' as const : 'mention' as const;
  const wanted: { id: string; why: MessageNotify['why'] }[] = other !== null
    ? [{ id: other, why: 'direct' }]
    : mentioned.filter((id) => id !== actorId).map((id) => ({ id, why: mentionWhy }));
  const byId = new Map(reached.people.map((p) => [p.id, p]));
  const candidates = wanted.filter(({ id }) => (byId.get(id)?.email ?? '') !== '');
  if (candidates.length === 0) return [];
  /*
   * Everyone's email setting, place in the conversation and day they joined,
   * a few queries for all of them rather than three for each.
   */
  const emailsOff = new Set<string>();
  const places = new Map<string, { seen_at: number | null; notified_at: number | null }>();
  const joined = new Map<string, number>();
  for (const ids of slices(candidates.map((c) => c.id))) {
    const [settings, reads, members] = await Promise.all([
      db.prepare(`SELECT user_id, emails FROM team_message_setting WHERE user_id IN (${marks(ids.length)})`).bind(...ids).all<{ user_id: string; emails: number }>(),
      db.prepare(`SELECT user_id, seen_at, notified_at FROM team_conversation_read WHERE conversation_id = ? AND user_id IN (${marks(ids.length)})`)
        .bind(reached.row.id, ...ids).all<{ user_id: string; seen_at: number | null; notified_at: number | null }>(),
      db.prepare(`SELECT user_id, joined_at FROM team_member WHERE owner_id = ? AND user_id IN (${marks(ids.length)})`)
        .bind(reached.context.ownerId, ...ids).all<{ user_id: string; joined_at: number }>(),
    ]);
    for (const row of settings.results) if (row.emails !== 1) emailsOff.add(row.user_id);
    for (const row of reads.results) places.set(row.user_id, row);
    for (const row of members.results) joined.set(row.user_id, row.joined_at);
  }
  const out: MessageNotify[] = [];
  const notes: D1PreparedStatement[] = [];
  for (const { id, why } of candidates) {
    const person = byId.get(id);
    if (person === undefined || emailsOff.has(id)) continue;
    const place = places.get(id);
    if (place?.seen_at !== null && place?.seen_at !== undefined && place.seen_at > now - MESSAGE_ACTIVE_MS) continue;
    if (place?.notified_at !== null && place?.notified_at !== undefined && place.notified_at > now - MENTION_QUIET_MS) continue;
    // A first row starts where their unread messages start, so noting the email never makes old messages unread.
    const start = id === reached.context.ownerId ? 0 : joined.get(id) ?? 0;
    notes.push(db.prepare(`INSERT INTO team_conversation_read (conversation_id, user_id, last_read_at, notified_at) VALUES (?, ?, ?, ?)
                      ON CONFLICT (conversation_id, user_id) DO UPDATE SET notified_at = excluded.notified_at`).bind(reached.row.id, id, start, now));
    out.push({ userId: id, email: person.email, name: person.name, why });
  }
  if (notes.length > 0) await db.batch(notes);
  return out;
}

/** The email's few words of the message: plain text, mentions as @Name, at most 140 characters. */
export function emailPreview(body: string, people: readonly MessagePerson[]): string {
  const byId = new Map(people.map((p) => [p.id, p]));
  return previewOf(body, (id) => { const p = byId.get(id); return p === undefined ? 'someone' : label(p); }, 140);
}

/* ── The Inbox ──────────────────────────────────────────────────────────── */

/** When the caller last read the Inbox's comments, made "now" the first time it is asked, so old comments are not news. */
async function feedReadAt(db: D1Database, userId: string, now: number): Promise<number> {
  await db.prepare('INSERT OR IGNORE INTO team_message_setting (user_id, emails, feed_read_at) VALUES (?, 1, ?)').bind(userId, now).run();
  await db.prepare('UPDATE team_message_setting SET feed_read_at = ? WHERE user_id = ? AND feed_read_at IS NULL').bind(now, userId).run();
  const row = await db.prepare('SELECT feed_read_at FROM team_message_setting WHERE user_id = ?').bind(userId).first<{ feed_read_at: number }>();
  return row?.feed_read_at ?? now;
}

/** Comments by others on designs the caller shared with their team, which do not mention them (those are mentions). */
const ON_YOURS = `FROM design_comment c
                    JOIN team_design d ON d.project_owner_id = c.project_owner_id AND d.project_id = c.project_id AND d.team_owner_id = ?2
                    JOIN cloud_project p ON p.owner_id = c.project_owner_id AND p.id = c.project_id
                   WHERE c.project_owner_id = ?1 AND c.author_id != ?1 AND c.deleted_at IS NULL
                     AND NOT EXISTS (SELECT 1 FROM design_comment_mention dm WHERE dm.comment_id = c.id AND dm.user_id = ?1)`;

/** One of those comments the caller marked read on its own (D-214), whatever `feed_read_at` says. */
const READ_ONE = 'EXISTS (SELECT 1 FROM design_comment_read cr WHERE cr.user_id = ?1 AND cr.comment_id = c.id)';

/**
 * The Inbox's "Mentions and comments": mentions of the caller in messages
 * and in design comments, and comments on the designs they shared, newest
 * first. Someone on no team, or on an ended one, has none.
 */
export async function inboxOf(db: D1Database, actorId: string, now: number): Promise<InboxAnswer> {
  const context = await activeTeam(db, actorId, now);
  if (isRefusal(context)) return { items: [], unread: 0 };
  const [seen, baseline, people, designMentions] = await Promise.all([
    feedReadAt(db, actorId, now), baselineOf(db, actorId, context), peopleOf(db, context.ownerId), mentionsOf(db, actorId, now),
  ]);
  const [{ results: inMessages }, { results: onYours }] = await Promise.all([
    db.prepare(`SELECT mm.message_id, m.conversation_id, m.author_id, m.author_gone, m.body, m.created_at, c.kind, c.direct_key, c.title, r.last_read_at
                  FROM team_message_mention mm
                  JOIN team_message m ON m.id = mm.message_id AND m.deleted_at IS NULL
                  JOIN team_conversation c ON c.id = m.conversation_id
                  LEFT JOIN team_conversation_read r ON r.conversation_id = m.conversation_id AND r.user_id = ?1
                 WHERE mm.user_id = ?1 AND m.conversation_id IN (${MINE})
                 ORDER BY m.created_at DESC LIMIT 30`)
      .bind(actorId, context.ownerId)
      .all<{ message_id: string; conversation_id: string; author_id: string; author_gone: number; body: string; created_at: number; kind: ConversationKind; direct_key: string | null; title: string | null; last_read_at: number | null }>(),
    db.prepare(`SELECT c.id, c.body, c.created_at, c.author_id, c.project_owner_id, c.project_id, p.name, ${READ_ONE} AS read_one ${ON_YOURS} ORDER BY c.created_at DESC LIMIT 20`)
      .bind(actorId, context.ownerId)
      .all<{ id: string; body: string; created_at: number; author_id: string; project_owner_id: string; project_id: string; name: string; read_one: number }>(),
  ]);
  const byId = new Map(people.map((p) => [p.id, p]));
  const everyone = await formerPeople(db, [...inMessages.map((m) => m.author_id), ...onYours.map((c) => c.author_id)], byId);
  const nameOf = (id: string): string => { const p = everyone.get(id); return p === undefined ? 'someone' : label(p); };
  const items: InboxItem[] = [
    ...inMessages.map((m): InboxItem => {
      const other = m.kind === 'direct'
        ? otherIn({ id: m.conversation_id, team_owner_id: context.ownerId, kind: m.kind, direct_key: m.direct_key, title: null, created_at: 0, last_message_at: null, archived_at: null }, actorId)
        : null;
      return {
        kind: 'message-mention',
        id: m.message_id,
        conversationId: m.conversation_id,
        conversationKind: m.kind,
        conversationTitle: m.kind === 'group' ? m.title ?? 'Group' : other === null ? 'Team chat' : nameOf(other),
        authorName: m.author_gone === 1 ? 'Deleted account' : nameOf(m.author_id),
        excerpt: previewOf(m.body, nameOf, 140),
        createdAt: m.created_at,
        unread: m.created_at > (m.last_read_at ?? baseline),
      };
    }),
    ...designMentions.mentions.map((d): InboxItem => ({
      kind: 'comment-mention', id: d.commentId, ownerId: d.ownerId, projectId: d.projectId, designName: d.designName,
      authorName: d.authorName, excerpt: d.excerpt, createdAt: d.createdAt, unread: !d.read,
    })),
    ...onYours.map((c): InboxItem => ({
      kind: 'comment-on-yours', id: c.id, ownerId: c.project_owner_id, projectId: c.project_id, designName: c.name,
      authorName: nameOf(c.author_id), excerpt: previewOf(c.body, nameOf, 140), createdAt: c.created_at, unread: c.created_at > seen && c.read_one !== 1,
    })),
  ].sort((a, b) => b.createdAt - a.createdAt).slice(0, 50);
  const counted = await feedUnread(db, actorId, context, seen);
  return { items, unread: counted + items.filter((i) => i.kind === 'message-mention' && i.unread).length };
}

/** Unread design mentions and unread comments on the caller's designs. */
async function feedUnread(db: D1Database, actorId: string, context: TeamContext, seen: number): Promise<number> {
  const [mentions, onYours] = await Promise.all([
    db.prepare(`SELECT COUNT(*) AS n FROM design_comment_mention m
                  JOIN design_comment c ON c.id = m.comment_id AND c.deleted_at IS NULL
                  JOIN team_design d ON d.project_owner_id = c.project_owner_id AND d.project_id = c.project_id AND d.team_owner_id = ?2
                 WHERE m.user_id = ?1 AND m.read_at IS NULL`).bind(actorId, context.ownerId).first<{ n: number }>(),
    db.prepare(`SELECT COUNT(*) AS n ${ON_YOURS} AND c.created_at > ?3 AND NOT ${READ_ONE}`).bind(actorId, context.ownerId, seen).first<{ n: number }>(),
  ]);
  return (mentions?.n ?? 0) + (onYours?.n ?? 0);
}

/** The caller has read the Inbox's mentions and comments: design mentions are marked read, and the comments seen. */
export async function readInbox(db: D1Database, actorId: string, now: number): Promise<{ readonly ok: true } | Failed> {
  const context = await activeTeam(db, actorId, now);
  if (isRefusal(context)) return { ok: false, ...context };
  await feedReadAt(db, actorId, now);
  await db.prepare('UPDATE team_message_setting SET feed_read_at = ? WHERE user_id = ?').bind(now, actorId).run();
  await db.prepare('UPDATE design_comment_mention SET read_at = ? WHERE user_id = ? AND read_at IS NULL').bind(now, actorId).run();
  return { ok: true };
}

const NO_ITEM: Refusal = { status: 404, code: 'NOT_FOUND', message: 'That is not in your Inbox.' };
const INBOX_KINDS: readonly InboxItem['kind'][] = ['message-mention', 'comment-mention', 'comment-on-yours'];
const ITEM_ID = /^[A-Za-z0-9-]{1,64}$/;

/**
 * The caller has read one Inbox item (D-214), from Home or the Inbox:
 *
 * - a mention in a message: its conversation is read up to that message,
 *   never further and never back from where it was;
 * - a mention in a design comment: that mention is read, for the caller only;
 * - someone's comment on a design the caller shared: that comment is read
 *   (`design_comment_read`), leaving the others as they were.
 *
 * An item that does not exist, or is not in the caller's own Inbox, is
 * "not found" either way, so the answer never says that it exists.
 */
export async function readInboxItem(db: D1Database, actorId: string, kind: unknown, id: unknown, now: number): Promise<{ readonly ok: true } | Failed> {
  if (typeof kind !== 'string' || !(INBOX_KINDS as readonly string[]).includes(kind) || typeof id !== 'string') {
    return refusal(400, 'BAD_REQUEST', 'Say which Inbox item to mark read.');
  }
  const context = await activeTeam(db, actorId, now);
  if (isRefusal(context)) return { ok: false, ...context };
  if (!ITEM_ID.test(id)) return { ok: false, ...NO_ITEM };
  if (kind === 'message-mention') {
    const found = await db.prepare(`SELECT m.conversation_id, m.created_at, r.last_read_at
                                      FROM team_message_mention mm
                                      JOIN team_message m ON m.id = mm.message_id AND m.deleted_at IS NULL
                                      LEFT JOIN team_conversation_read r ON r.conversation_id = m.conversation_id AND r.user_id = ?1
                                     WHERE mm.user_id = ?1 AND mm.message_id = ?3 AND m.conversation_id IN (${MINE})`)
      .bind(actorId, context.ownerId, id).first<{ conversation_id: string; created_at: number; last_read_at: number | null }>();
    if (found === null) return { ok: false, ...NO_ITEM };
    // Read already (by its marker, or by joining after it): nothing moves.
    const from = found.last_read_at ?? await baselineOf(db, actorId, context);
    if (found.created_at > from) {
      // Not `seen_at`: marking an item read is not having the conversation open, so its emails are unchanged.
      await db.prepare(`INSERT INTO team_conversation_read (conversation_id, user_id, last_read_at) VALUES (?, ?, ?)
                        ON CONFLICT (conversation_id, user_id) DO UPDATE SET last_read_at = MAX(last_read_at, excluded.last_read_at)`)
        .bind(found.conversation_id, actorId, found.created_at).run();
    }
    return { ok: true };
  }
  if (kind === 'comment-mention') {
    const found = await db.prepare(`SELECT m.read_at FROM design_comment_mention m
                                      JOIN design_comment c ON c.id = m.comment_id AND c.deleted_at IS NULL
                                      JOIN team_design d ON d.project_owner_id = c.project_owner_id AND d.project_id = c.project_id AND d.team_owner_id = ?2
                                      JOIN cloud_project p ON p.owner_id = c.project_owner_id AND p.id = c.project_id
                                     WHERE m.user_id = ?1 AND m.comment_id = ?3`)
      .bind(actorId, context.ownerId, id).first<{ read_at: number | null }>();
    if (found === null) return { ok: false, ...NO_ITEM };
    await db.prepare('UPDATE design_comment_mention SET read_at = ? WHERE user_id = ? AND comment_id = ? AND read_at IS NULL').bind(now, actorId, id).run();
    return { ok: true };
  }
  const found = await db.prepare(`SELECT c.id ${ON_YOURS} AND c.id = ?3`).bind(actorId, context.ownerId, id).first<{ id: string }>();
  if (found === null) return { ok: false, ...NO_ITEM };
  await db.prepare('INSERT OR IGNORE INTO design_comment_read (user_id, comment_id, read_at) VALUES (?, ?, ?)').bind(actorId, id, now).run();
  return { ok: true };
}

/** For the menus' badge: unread messages, and unread mentions and comments in the Inbox. */
export async function unreadOf(db: D1Database, actorId: string, now: number): Promise<UnreadAnswer> {
  const context = await teamContextOf(db, actorId, now);
  if (context === null || !context.active) return { total: 0, messages: 0, mentions: 0 };
  const [byConversation, seen] = await Promise.all([
    baselineOf(db, actorId, context).then((baseline) => unreadByConversation(db, actorId, context, baseline)),
    feedReadAt(db, actorId, now),
  ]);
  const messages = [...byConversation.values()].reduce((sum, n) => sum + n, 0);
  const mentions = await feedUnread(db, actorId, context, seen);
  return { total: messages + mentions, messages, mentions };
}

/* ── Groups (D-211) ─────────────────────────────────────────────────────── */

const NOT_MANAGER: Refusal = { status: 403, code: 'FORBIDDEN', message: 'Only the team’s owner and admins can manage groups.' };
const NO_GROUP: Refusal = { status: 404, code: 'NOT_FOUND', message: 'That group is not on your team.' };

/** The caller on an active team, allowed to manage its groups, or why not. */
async function manager(db: D1Database, actorId: string, now: number): Promise<TeamContext | Refusal> {
  const context = await activeTeam(db, actorId, now);
  if (isRefusal(context)) return context;
  return canManageGroups(context.role) ? context : NOT_MANAGER;
}

/** A group's chosen people: ids of people on the team now, no repeats, one at least. */
async function cleanMembers(db: D1Database, teamOwnerId: string, value: unknown): Promise<{ readonly ok: true; readonly ids: string[] } | Failed> {
  if (!Array.isArray(value) || value.some((id) => typeof id !== 'string')) return refusal(400, 'BAD_REQUEST', 'Choose the group’s people from your team.');
  const ids = [...new Set(value as string[])];
  if (ids.length === 0) return refusal(400, 'BAD_REQUEST', 'Choose at least one person for the group.');
  if (ids.length > GROUP_MEMBERS_MAX) return refusal(400, 'BAD_REQUEST', `A group can have up to ${String(GROUP_MEMBERS_MAX)} people.`);
  const onTeam = new Set((await peopleOf(db, teamOwnerId)).map((p) => p.id));
  if (ids.some((id) => !onTeam.has(id))) return refusal(400, 'NOT_ON_TEAM', 'You can only add people on your team to a group.');
  return { ok: true, ids };
}

async function groupRow(db: D1Database, teamOwnerId: string, groupId: string): Promise<ConversationRow | null> {
  const row = await db.prepare(`SELECT ${COLUMNS} FROM team_conversation WHERE id = ? AND team_owner_id = ? AND kind = 'group' AND archived_at IS NULL`)
    .bind(groupId, teamOwnerId).first<ConversationRow>();
  return row;
}

/** A line the app writes in a group (see `MessageEvent`). */
async function writeEvent(db: D1Database, conversationId: string, actorId: string, event: MessageEvent, detail: string, now: number): Promise<void> {
  await db.prepare('INSERT INTO team_message (id, conversation_id, author_id, body, created_at, event) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(crypto.randomUUID(), conversationId, actorId, detail, now, event).run();
  await db.prepare('UPDATE team_conversation SET last_message_at = ? WHERE id = ?').bind(now, conversationId).run();
}

/** Puts people in a group. What came before counts as read for them: they can read it, but it is not news. */
async function addMembers(db: D1Database, conversationId: string, ids: readonly string[], now: number): Promise<void> {
  if (ids.length === 0) return;
  await db.batch(ids.flatMap((id) => [
    db.prepare('INSERT OR IGNORE INTO team_conversation_member (conversation_id, user_id, added_at) VALUES (?, ?, ?)').bind(conversationId, id, now),
    db.prepare(`INSERT INTO team_conversation_read (conversation_id, user_id, last_read_at) VALUES (?, ?, ?)
                ON CONFLICT (conversation_id, user_id) DO UPDATE SET last_read_at = MAX(last_read_at, excluded.last_read_at)`).bind(conversationId, id, now),
  ]));
}

const tokens = (ids: readonly string[]): string => ids.map((id) => `<@${id}>`).join(' ');

/** Every group on the caller's team, with its people: for the owner and admins only, and never its messages. */
export async function listGroups(db: D1Database, actorId: string, now: number): Promise<({ readonly ok: true } & GroupsAnswer) | Failed> {
  const context = await manager(db, actorId, now);
  if (isRefusal(context)) return { ok: false, ...context };
  const [{ results }, members, people] = await Promise.all([
    db.prepare(`SELECT ${COLUMNS} FROM team_conversation WHERE team_owner_id = ? AND kind = 'group' AND archived_at IS NULL ORDER BY created_at`)
      .bind(context.ownerId).all<ConversationRow>(),
    groupMembers(db, actorId, context.ownerId, true),
    peopleOf(db, context.ownerId),
  ]);
  const onTeam = new Set(people.map((p) => p.id));
  return {
    ok: true,
    groups: results.map((row) => {
      const ids = (members.get(row.id) ?? []).filter((id) => onTeam.has(id));
      return { id: row.id, title: row.title ?? 'Group', memberIds: ids, member: ids.includes(actorId), createdAt: row.created_at };
    }).sort((a, b) => a.title.localeCompare(b.title, 'en-GB')),
  };
}

/** The owner or an admin makes a named group of people on the team. */
export async function createGroup(db: D1Database, actorId: string, input: { readonly name?: unknown; readonly memberIds?: unknown }, now: number):
  Promise<{ readonly ok: true; readonly id: string; readonly teamOwnerId: string; readonly memberIds: readonly string[] } | Failed> {
  const context = await manager(db, actorId, now);
  if (isRefusal(context)) return { ok: false, ...context };
  const name = cleanGroupName(input.name);
  if (!name.ok) return refusal(400, 'BAD_REQUEST', name.message);
  const members = await cleanMembers(db, context.ownerId, input.memberIds);
  if (!members.ok) return members;
  const id = crypto.randomUUID();
  await db.prepare(`INSERT INTO team_conversation (id, team_owner_id, kind, title, created_by, created_at) VALUES (?, ?, 'group', ?, ?, ?)`)
    .bind(id, context.ownerId, name.name, actorId, now).run();
  await addMembers(db, id, members.ids, now);
  await writeEvent(db, id, actorId, 'created', '', now);
  return { ok: true, id, teamOwnerId: context.ownerId, memberIds: members.ids };
}

export type GroupChange = {
  readonly ok: true;
  readonly teamOwnerId: string;
  readonly renamed: boolean;
  readonly added: readonly string[];
  readonly removed: readonly string[];
  /** The caller put themselves in a group they could not read before: audited, and shown to its people. */
  readonly selfAdded: boolean;
};

/**
 * The owner or an admin renames a group or changes its people. Each change
 * is written in the group as a line its people see; putting oneself in is
 * its own line ("Ada added themselves to the group").
 */
export async function updateGroup(db: D1Database, actorId: string, groupId: string, input: { readonly name?: unknown; readonly memberIds?: unknown }, now: number):
  Promise<GroupChange | Failed> {
  const context = await manager(db, actorId, now);
  if (isRefusal(context)) return { ok: false, ...context };
  const row = await groupRow(db, context.ownerId, groupId);
  if (row === null) return { ok: false, ...NO_GROUP };
  let name: string | null = null;
  if (input.name !== undefined) {
    const cleaned = cleanGroupName(input.name);
    if (!cleaned.ok) return refusal(400, 'BAD_REQUEST', cleaned.message);
    if (cleaned.name !== row.title) name = cleaned.name;
  }
  let added: string[] = [];
  let removed: string[] = [];
  if (input.memberIds !== undefined) {
    const members = await cleanMembers(db, context.ownerId, input.memberIds);
    if (!members.ok) return members;
    const current = await groupMembersOf(db, groupId);
    added = members.ids.filter((id) => !current.includes(id));
    removed = current.filter((id) => !members.ids.includes(id));
  }
  if (name !== null) {
    await db.prepare('UPDATE team_conversation SET title = ? WHERE id = ?').bind(name, groupId).run();
    await writeEvent(db, groupId, actorId, 'renamed', name, now);
  }
  const selfAdded = added.includes(actorId);
  const othersAdded = added.filter((id) => id !== actorId);
  if (added.length > 0) await addMembers(db, groupId, added, now);
  if (selfAdded) await writeEvent(db, groupId, actorId, 'self-added', '', now);
  if (othersAdded.length > 0) await writeEvent(db, groupId, actorId, 'added', tokens(othersAdded), now);
  if (removed.length > 0) {
    const marks = removed.map(() => '?').join(', ');
    await db.prepare(`DELETE FROM team_conversation_member WHERE conversation_id = ? AND user_id IN (${marks})`).bind(groupId, ...removed).run();
    const othersRemoved = removed.filter((id) => id !== actorId);
    if (othersRemoved.length > 0) await writeEvent(db, groupId, actorId, 'removed', tokens(othersRemoved), now);
    if (removed.includes(actorId)) await writeEvent(db, groupId, actorId, 'left', '', now);
  }
  return { ok: true, teamOwnerId: context.ownerId, renamed: name !== null, added, removed, selfAdded };
}

/**
 * Someone in a group leaves it themselves (D-227): only their own place, never
 * anyone else's, and only a group's: the team chat is everyone's and a direct
 * conversation has two people by definition. It is reached as any other
 * conversation (`reach`), so the caller must be on the team and in the group.
 * The group's people see "Ada left the group"; the leaver's messages stay.
 * Nobody hands anything over: groups are managed by the team's owner and
 * admins, not by the people in them, so a group is never left unmanaged,
 * even when its last person leaves.
 */
export async function leaveGroup(db: D1Database, actorId: string, conversationId: string, now: number): Promise<{ readonly ok: true; readonly teamOwnerId: string; readonly left: boolean } | Failed> {
  const reached = await reach(db, actorId, conversationId, now);
  if (!reached.ok) return reached;
  if (reached.row.kind === 'team') return refusal(400, 'NOT_A_GROUP', 'The team chat is for everyone on the team, so it cannot be left.');
  if (reached.row.kind !== 'group') return refusal(400, 'NOT_A_GROUP', 'Only a group can be left. A direct conversation stays between the two of you.');
  const gone = await db.prepare('DELETE FROM team_conversation_member WHERE conversation_id = ? AND user_id = ?').bind(conversationId, actorId).run();
  // Two presses at once leave once and write one line.
  const left = gone.meta.changes > 0;
  if (left) await writeEvent(db, conversationId, actorId, 'left', '', now);
  return { ok: true, teamOwnerId: reached.context.ownerId, left };
}

/**
 * The owner or an admin deletes a group. Its messages, mentions, read markers
 * and people go at once; only the archived row stays, so the audit log's
 * entries still point at something. Nobody can open it again.
 */
export async function archiveGroup(db: D1Database, actorId: string, groupId: string, now: number): Promise<{ readonly ok: true; readonly teamOwnerId: string } | Failed> {
  const context = await manager(db, actorId, now);
  if (isRefusal(context)) return { ok: false, ...context };
  const row = await groupRow(db, context.ownerId, groupId);
  if (row === null) return { ok: false, ...NO_GROUP };
  await db.prepare('UPDATE team_conversation SET archived_at = ? WHERE id = ? AND archived_at IS NULL').bind(now, groupId).run();
  await db.prepare('DELETE FROM team_message_mention WHERE message_id IN (SELECT id FROM team_message WHERE conversation_id = ?)').bind(groupId).run();
  await db.prepare('DELETE FROM team_message WHERE conversation_id = ?').bind(groupId).run();
  await db.prepare('DELETE FROM team_conversation_read WHERE conversation_id = ?').bind(groupId).run();
  await db.prepare('DELETE FROM team_conversation_member WHERE conversation_id = ?').bind(groupId).run();
  return { ok: true, teamOwnerId: context.ownerId };
}

/* ── Account deletion ───────────────────────────────────────────────────── */

/**
 * The account is being deleted: its read markers, mentions and settings go;
 * its messages lose their words and show "Deleted account", their rows kept
 * so the conversations still read in order.
 */
export async function forgetMessagesOf(db: D1Database, userId: string, now: number): Promise<{ readonly messages: number }> {
  await db.prepare('DELETE FROM team_conversation_read WHERE user_id = ?').bind(userId).run();
  await db.prepare("DELETE FROM team_conversation_member WHERE user_id = ? AND EXISTS (SELECT 1 FROM team_conversation c WHERE c.id = conversation_id AND c.kind = 'group')").bind(userId).run();
  await db.prepare('DELETE FROM team_message_setting WHERE user_id = ?').bind(userId).run();
  // Every file they sent, on messages and comments (D-234): marked now, removed by the daily job.
  await dropAttachmentsOf(db, userId, now);
  await db.prepare('DELETE FROM design_comment_read WHERE user_id = ?').bind(userId).run();
  await db.prepare('DELETE FROM team_message_mention WHERE user_id = ? OR message_id IN (SELECT id FROM team_message WHERE author_id = ?)').bind(userId, userId).run();
  const done = await db.prepare(`UPDATE team_message SET body = '', author_gone = 1, edited_at = NULL, deleted_at = COALESCE(deleted_at, ?), deleted_by = COALESCE(deleted_by, author_id)
                                  WHERE author_id = ?`).bind(now, userId).run();
  return { messages: done.meta.changes };
}
