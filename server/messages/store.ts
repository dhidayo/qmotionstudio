import { MENTIONS_MAX, mentionIds, plainBody } from '../../src/cloud/teamDesigns';
import { lapseDay } from '../../src/orders/teamLapse';
import type { TeamRole } from '../../src/orders/teamRoles';
import {
  MESSAGE_PAGE, MESSAGE_POLL_MS, canModerate, cleanMessage,
  type ConversationKind, type ConversationSummary, type ConversationsAnswer, type InboxAnswer, type InboxItem, type MessagePerson,
  type MessagesAnswer, type TeamMessage, type UnreadAnswer,
} from '../../src/messages/rules';
import { MENTION_QUIET_MS, mentionsOf, teamPeople } from '../cloud/team';
import type { D1Database } from '../env';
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

type ConversationRow = { id: string; team_owner_id: string; kind: ConversationKind; direct_key: string | null; created_at: number; last_message_at: number | null };

const COLUMNS = 'id, team_owner_id, kind, direct_key, created_at, last_message_at';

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

/** The scope of conversations the caller may reach on their team, as SQL: ?1 the caller, ?2 the team. */
const MINE = `SELECT c.id FROM team_conversation c
               WHERE c.team_owner_id = ?2
                 AND (c.kind = 'team' OR EXISTS (SELECT 1 FROM team_conversation_member cm WHERE cm.conversation_id = c.id AND cm.user_id = ?1))`;

/** Unread messages in each conversation the caller may reach: by others, not deleted, after their read marker. */
async function unreadByConversation(db: D1Database, actorId: string, context: TeamContext, baseline: number): Promise<Map<string, number>> {
  const { results } = await db.prepare(`
      SELECT m.conversation_id AS id, COUNT(*) AS n
        FROM team_message m
        LEFT JOIN team_conversation_read r ON r.conversation_id = m.conversation_id AND r.user_id = ?1
       WHERE m.conversation_id IN (${MINE})
         AND m.author_id != ?1 AND m.deleted_at IS NULL AND m.created_at > COALESCE(r.last_read_at, ?3)
       GROUP BY m.conversation_id`)
    .bind(actorId, context.ownerId, baseline).all<{ id: string; n: number }>();
  return new Map(results.map((r) => [r.id, r.n]));
}

function previewOf(body: string, nameOf: (id: string) => string, max = 120): string {
  const text = plainBody(body, nameOf).replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** The caller's conversations: the team chat first, then direct ones, most recent first. */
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
                 WHERE c.team_owner_id = ?2 AND c.kind = 'direct'`).bind(actorId, context.ownerId).all<ConversationRow>(),
  ]);
  const [unread, { results: lasts }] = await Promise.all([
    unreadByConversation(db, actorId, context, baseline),
    db.prepare(`SELECT conversation_id, body, deleted_at FROM (
                  SELECT m.conversation_id, m.body, m.deleted_at,
                         ROW_NUMBER() OVER (PARTITION BY m.conversation_id ORDER BY m.created_at DESC, m.id DESC) AS rn
                    FROM team_message m WHERE m.conversation_id IN (${MINE})) WHERE rn = 1`)
      .bind(actorId, context.ownerId).all<{ conversation_id: string; body: string; deleted_at: number | null }>(),
  ]);
  const byId = new Map(people.map((p) => [p.id, p]));
  const everyone = await formerPeople(db, directs.map((d) => otherIn(d, actorId) ?? ''), byId);
  const nameOf = (id: string): string => { const p = everyone.get(id); return p === undefined ? 'someone' : label(p); };
  const last = new Map(lasts.map((l) => [l.conversation_id, l.deleted_at === null ? previewOf(l.body, nameOf) : 'Message deleted']));
  const summary = (row: ConversationRow): ConversationSummary => {
    const otherId = otherIn(row, actorId);
    const other = otherId === null ? null : everyone.get(otherId) ?? { id: otherId, name: '', email: '', image: null };
    return {
      id: row.id,
      kind: row.kind,
      title: other === null ? 'Team chat' : label(other) || 'Deleted account',
      with: other,
      canSend: otherId === null || byId.has(otherId),
      unread: unread.get(row.id) ?? 0,
      lastMessageAt: row.last_message_at,
      preview: last.get(row.id) ?? '',
    };
  };
  const direct = directs.map(summary).sort((a, b) => (b.lastMessageAt ?? 0) - (a.lastMessageAt ?? 0) || a.title.localeCompare(b.title));
  return { team, conversations: [summary(own), ...direct], people, me: { id: actorId }, emails };
}

/** A conversation the caller may reach now, with the team's people, or why not. */
type Reached = {
  readonly ok: true;
  readonly context: TeamContext;
  readonly row: ConversationRow;
  readonly people: MessagePerson[];
  /** The other person in a direct conversation is still on the team (always true for the team chat). */
  readonly canSend: boolean;
};

export async function reach(db: D1Database, actorId: string, conversationId: string, now: number): Promise<Reached | Failed> {
  const context = await activeTeam(db, actorId, now);
  if (isRefusal(context)) return { ok: false, ...context };
  const row = await db.prepare(`SELECT ${COLUMNS} FROM team_conversation WHERE id = ? AND team_owner_id = ?`).bind(conversationId, context.ownerId).first<ConversationRow>();
  if (row === null) return { ok: false, ...NOT_FOUND };
  if (row.kind !== 'team') {
    // One of its people, or nothing: the team's owner and admins included.
    const member = await db.prepare('SELECT 1 AS hit FROM team_conversation_member WHERE conversation_id = ? AND user_id = ?').bind(row.id, actorId).first<{ hit: number }>();
    if (member === null) return { ok: false, ...NOT_FOUND };
  }
  const people = await peopleOf(db, context.ownerId);
  const other = otherIn(row, actorId);
  return { ok: true, context, row, people, canSend: other === null || people.some((p) => p.id === other) };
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
  for (const id of [actorId, otherId]) {
    await db.prepare('INSERT OR IGNORE INTO team_conversation_member (conversation_id, user_id, added_at) VALUES (?, ?, ?)').bind(row.id, id, now).run();
  }
  return { ok: true, id: row.id };
}

/* ── Messages ───────────────────────────────────────────────────────────── */

type MessageRow = {
  id: string; author_id: string; body: string; created_at: number; edited_at: number | null;
  deleted_at: number | null; deleted_by: string | null; author_gone: number;
};

const MESSAGE_COLUMNS = 'id, author_id, body, created_at, edited_at, deleted_at, deleted_by, author_gone';

function toMessage(r: MessageRow, actorId: string, role: TeamRole, kind: ConversationKind, people: ReadonlyMap<string, MessagePerson>): TeamMessage {
  const author = people.get(r.author_id);
  const gone = r.author_gone === 1;
  const deleted = r.deleted_at !== null;
  const mine = r.author_id === actorId && !gone;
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
    canDelete: !deleted && (mine || canModerate(role, kind)),
  };
}

function summaryOf(reached: Reached, actorId: string, people: ReadonlyMap<string, MessagePerson>, unread: number): ConversationSummary {
  const otherId = otherIn(reached.row, actorId);
  const other = otherId === null ? null : people.get(otherId) ?? { id: otherId, name: '', email: '', image: null };
  return {
    id: reached.row.id,
    kind: reached.row.kind,
    title: other === null ? 'Team chat' : label(other) || 'Deleted account',
    with: other,
    canSend: reached.canSend,
    unread,
    lastMessageAt: reached.row.last_message_at,
    preview: '',
  };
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
  return {
    ok: true,
    conversation: summaryOf(reached, actorId, everyone, unread),
    messages: page.map((r) => toMessage(r, actorId, reached.context.role, reached.row.kind, everyone)),
    more: results.length > MESSAGE_PAGE,
    people: reached.people,
    me: { id: actorId, role: reached.context.role },
  };
}

/** Someone to email about a message. */
export type MessageNotify = { readonly userId: string; readonly email: string; readonly name: string; readonly why: 'direct' | 'mention' };

type Sent = { readonly ok: true; readonly message: TeamMessage; readonly notify: readonly MessageNotify[]; readonly people: readonly MessagePerson[]; readonly kind: ConversationKind } | Failed;

/** Mentions only of people who can read the conversation: anyone on the team in the team chat, the other person in a direct one. */
function checkMentions(body: string, reached: Reached, actorId: string): string[] | Refusal {
  const ids = mentionIds(body);
  if (ids.length > MENTIONS_MAX) return { status: 400, code: 'BAD_REQUEST', message: `A message can mention up to ${String(MENTIONS_MAX)} people.` };
  const other = otherIn(reached.row, actorId);
  const allowed = new Set(other === null ? reached.people.map((p) => p.id) : [actorId, other]);
  if (ids.some((id) => !allowed.has(id))) {
    return other === null
      ? { status: 400, code: 'NOT_ON_TEAM', message: 'You can only mention people on your team.' }
      : { status: 400, code: 'NOT_IN_CONVERSATION', message: 'You can only mention the person you are writing to here.' };
  }
  return ids;
}

const closed = (): Failed => refusal(403, 'CONVERSATION_CLOSED', 'This person is no longer on your team, so you cannot write to them here.');

/** A new message from the caller. */
export async function sendMessage(db: D1Database, actorId: string, conversationId: string, input: { readonly body?: unknown }, now: number): Promise<Sent> {
  const reached = await reach(db, actorId, conversationId, now);
  if (!reached.ok) return reached;
  if (!reached.canSend) return closed();
  const cleaned = cleanMessage(input.body);
  if (!cleaned.ok) return refusal(400, 'BAD_REQUEST', cleaned.message);
  const ids = checkMentions(cleaned.body, reached, actorId);
  if (!Array.isArray(ids)) return { ok: false, ...ids };
  const id = crypto.randomUUID();
  await db.prepare('INSERT INTO team_message (id, conversation_id, author_id, body, created_at) VALUES (?, ?, ?, ?, ?)')
    .bind(id, conversationId, actorId, cleaned.body, now).run();
  await db.prepare('UPDATE team_conversation SET last_message_at = ? WHERE id = ?').bind(now, conversationId).run();
  for (const mentioned of ids) {
    if (mentioned !== actorId) await db.prepare('INSERT OR IGNORE INTO team_message_mention (message_id, user_id) VALUES (?, ?)').bind(id, mentioned).run();
  }
  // The writer has read their own message.
  await markConversationRead(db, actorId, conversationId, now, now);
  const notify = await whoToEmail(db, reached, actorId, ids, now);
  const byId = new Map(reached.people.map((p) => [p.id, p]));
  const row: MessageRow = { id, author_id: actorId, body: cleaned.body, created_at: now, edited_at: null, deleted_at: null, deleted_by: null, author_gone: 0 };
  return { ok: true, message: toMessage(row, actorId, reached.context.role, reached.row.kind, byId), notify, people: reached.people, kind: reached.row.kind };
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
  if (row.author_id !== actorId) return refusal(403, 'FORBIDDEN', 'Only the person who wrote a message can change it.');
  if (!reached.canSend) return closed();
  const cleaned = cleanMessage(input.body);
  if (!cleaned.ok) return refusal(400, 'BAD_REQUEST', cleaned.message);
  const ids = checkMentions(cleaned.body, reached, actorId);
  if (!Array.isArray(ids)) return { ok: false, ...ids };
  await db.prepare('UPDATE team_message SET body = ?, edited_at = ? WHERE id = ?').bind(cleaned.body, now, messageId).run();
  await db.prepare('DELETE FROM team_message_mention WHERE message_id = ?').bind(messageId).run();
  for (const mentioned of ids) {
    if (mentioned !== actorId) await db.prepare('INSERT OR IGNORE INTO team_message_mention (message_id, user_id) VALUES (?, ?)').bind(messageId, mentioned).run();
  }
  const byId = new Map(reached.people.map((p) => [p.id, p]));
  return {
    ok: true,
    message: toMessage({ ...row, body: cleaned.body, edited_at: now }, actorId, reached.context.role, reached.row.kind, byId),
    notify: [],
    people: reached.people,
    kind: reached.row.kind,
  };
}

/** Deletes a message: its author, or the owner or an admin in the team chat. Its words go; its place stays. */
export async function deleteMessage(db: D1Database, actorId: string, conversationId: string, messageId: string, now: number):
  Promise<{ readonly ok: true; readonly moderated: boolean; readonly authorId: string; readonly kind: ConversationKind } | Failed> {
  const reached = await reach(db, actorId, conversationId, now);
  if (!reached.ok) return reached;
  const row = await messageRow(db, conversationId, messageId);
  if (row === null || row.deleted_at !== null) return { ok: false, ...GONE };
  const mine = row.author_id === actorId;
  if (!mine && !canModerate(reached.context.role, reached.row.kind)) {
    return refusal(403, 'FORBIDDEN', 'Only the person who wrote it, the team owner and admins can delete a message in the team chat.');
  }
  await db.prepare("UPDATE team_message SET body = '', deleted_at = ?, deleted_by = ? WHERE id = ?").bind(now, actorId, messageId).run();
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
 * direct conversation, and people mentioned in the team chat. Never the
 * writer; never someone who turned these emails off; never someone reading
 * the conversation now (they marked it read in the last half minute);
 * and at most one email a person a conversation in the quiet period
 * (`MENTION_QUIET_MS`). Each one emailed is noted, for that quiet period.
 */
async function whoToEmail(db: D1Database, reached: Reached, actorId: string, mentioned: readonly string[], now: number): Promise<MessageNotify[]> {
  const other = otherIn(reached.row, actorId);
  const wanted: { id: string; why: 'direct' | 'mention' }[] = other !== null
    ? [{ id: other, why: 'direct' }]
    : mentioned.filter((id) => id !== actorId).map((id) => ({ id, why: 'mention' as const }));
  const byId = new Map(reached.people.map((p) => [p.id, p]));
  const out: MessageNotify[] = [];
  for (const { id, why } of wanted) {
    const person = byId.get(id);
    if (person === undefined || person.email === '' || !await emailsOn(db, id)) continue;
    const place = await db.prepare('SELECT seen_at, notified_at FROM team_conversation_read WHERE conversation_id = ? AND user_id = ?')
      .bind(reached.row.id, id).first<{ seen_at: number | null; notified_at: number | null }>();
    if (place?.seen_at !== null && place?.seen_at !== undefined && place.seen_at > now - MESSAGE_ACTIVE_MS) continue;
    if (place?.notified_at !== null && place?.notified_at !== undefined && place.notified_at > now - MENTION_QUIET_MS) continue;
    // A first row starts where their unread messages start, so noting the email never makes old messages unread.
    const start = await baselineFor(db, id, reached.context.ownerId);
    await db.prepare(`INSERT INTO team_conversation_read (conversation_id, user_id, last_read_at, notified_at) VALUES (?, ?, ?, ?)
                      ON CONFLICT (conversation_id, user_id) DO UPDATE SET notified_at = excluded.notified_at`).bind(reached.row.id, id, start, now).run();
    out.push({ userId: id, email: person.email, name: person.name, why });
  }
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
    db.prepare(`SELECT mm.message_id, m.conversation_id, m.author_id, m.author_gone, m.body, m.created_at, c.kind, c.direct_key, r.last_read_at
                  FROM team_message_mention mm
                  JOIN team_message m ON m.id = mm.message_id AND m.deleted_at IS NULL
                  JOIN team_conversation c ON c.id = m.conversation_id
                  LEFT JOIN team_conversation_read r ON r.conversation_id = m.conversation_id AND r.user_id = ?1
                 WHERE mm.user_id = ?1 AND m.conversation_id IN (${MINE})
                 ORDER BY m.created_at DESC LIMIT 30`)
      .bind(actorId, context.ownerId)
      .all<{ message_id: string; conversation_id: string; author_id: string; author_gone: number; body: string; created_at: number; kind: ConversationKind; direct_key: string | null; last_read_at: number | null }>(),
    db.prepare(`SELECT c.id, c.body, c.created_at, c.author_id, c.project_owner_id, c.project_id, p.name ${ON_YOURS} ORDER BY c.created_at DESC LIMIT 20`)
      .bind(actorId, context.ownerId)
      .all<{ id: string; body: string; created_at: number; author_id: string; project_owner_id: string; project_id: string; name: string }>(),
  ]);
  const byId = new Map(people.map((p) => [p.id, p]));
  const everyone = await formerPeople(db, [...inMessages.map((m) => m.author_id), ...onYours.map((c) => c.author_id)], byId);
  const nameOf = (id: string): string => { const p = everyone.get(id); return p === undefined ? 'someone' : label(p); };
  const items: InboxItem[] = [
    ...inMessages.map((m): InboxItem => {
      const other = m.kind === 'direct' ? otherIn({ id: m.conversation_id, team_owner_id: context.ownerId, kind: m.kind, direct_key: m.direct_key, created_at: 0, last_message_at: null }, actorId) : null;
      return {
        kind: 'message-mention',
        id: m.message_id,
        conversationId: m.conversation_id,
        conversationTitle: other === null ? 'Team chat' : nameOf(other),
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
      authorName: nameOf(c.author_id), excerpt: previewOf(c.body, nameOf, 140), createdAt: c.created_at, unread: c.created_at > seen,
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
    db.prepare(`SELECT COUNT(*) AS n ${ON_YOURS} AND c.created_at > ?3`).bind(actorId, context.ownerId, seen).first<{ n: number }>(),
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

/* ── Account deletion ───────────────────────────────────────────────────── */

/**
 * The account is being deleted: its read markers, mentions and settings go;
 * its messages lose their words and show "Deleted account", their rows kept
 * so the conversations still read in order.
 */
export async function forgetMessagesOf(db: D1Database, userId: string, now: number): Promise<{ readonly messages: number }> {
  await db.prepare('DELETE FROM team_conversation_read WHERE user_id = ?').bind(userId).run();
  await db.prepare('DELETE FROM team_message_setting WHERE user_id = ?').bind(userId).run();
  await db.prepare('DELETE FROM team_message_mention WHERE user_id = ? OR message_id IN (SELECT id FROM team_message WHERE author_id = ?)').bind(userId, userId).run();
  const done = await db.prepare(`UPDATE team_message SET body = '', author_gone = 1, edited_at = NULL, deleted_at = COALESCE(deleted_at, ?), deleted_by = COALESCE(deleted_by, author_id)
                                  WHERE author_id = ?`).bind(now, userId).run();
  return { messages: done.meta.changes };
}
