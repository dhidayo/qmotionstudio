import {
  COMMENT_MAX, MENTIONS_MAX, canDeleteComment, canEditTeamDesign, canResolve, canUnshare, cleanBody, mentionIds, plainBody,
  type CommentsAnswer, type DesignComment, type MentionSummary, type TeamDesignSummary, type TeamDesignsAnswer, type TeamPerson,
} from '../../src/cloud/teamDesigns';
import { can, type TeamRole } from '../../src/orders/teamRoles';
import { avatarSource } from '../../src/account/profileRules';
import { lapsedTeamDesignMessage } from '../../src/orders/teamLapse';
import type { D1Database } from '../env';
import { marks, slices } from '../sqlIn';
import { teamContextOf, type TeamContext } from '../orders/team';
import { lookOf } from '../../src/cloud/pictures';
import { getProject } from './store';
import { attachmentsOf, claimAttachments, dropAttachments, pendingAttachments } from '../attachmentStore';

/**
 * Team designs and comments (D-202), on top of cloud save (D-195) and team
 * roles (D-201).
 *
 * A design shared with a team stays in the sharer's space: their rows, their
 * media, their allowance. `team_design` only records that the sharer's team
 * may reach it. Every check starts from the caller's own team context
 * (`teamContextOf`), never from an id the browser sent: the design must be
 * shared with the team the caller is on, and the sharer must still be on it.
 */

/** Who someone is to a design reached through `/team/:owner/:project`. */
export type TeamSpace = {
  readonly ownerId: string;
  readonly projectId: string;
  /** The caller's team context, or null when they are on no team. */
  readonly context: TeamContext | null;
  /** The caller owns the space (they shared it). */
  readonly sharer: boolean;
  /** Shared with the caller's team now. */
  readonly shared: boolean;
};

type SharedRow = { team_owner_id: string; shared_by: string; shared_at: number };

async function sharedRow(db: D1Database, ownerId: string, projectId: string): Promise<SharedRow | null> {
  return db.prepare('SELECT team_owner_id, shared_by, shared_at FROM team_design WHERE project_owner_id = ? AND project_id = ?')
    .bind(ownerId, projectId).first<SharedRow>();
}

/**
 * The design `ownerId`/`projectId` as `actorId` may reach it, or null when
 * they may not reach it at all (a stranger, someone on another team, or a
 * design no longer shared). The sharer always reaches their own.
 */
export async function teamSpace(db: D1Database, actorId: string, ownerId: string, projectId: string, now: number): Promise<TeamSpace | null> {
  const [context, row] = await Promise.all([teamContextOf(db, actorId, now), sharedRow(db, ownerId, projectId)]);
  const sameTeam = context !== null && row !== null && row.team_owner_id === context.ownerId;
  if (ownerId === actorId) return { ownerId, projectId, context, sharer: true, shared: sameTeam };
  if (!sameTeam) return null;
  // The sharer must still be on the team: leaving unshares, and this holds even if that was missed.
  const sharer = await teamContextOf(db, ownerId, now);
  if (sharer === null || sharer.ownerId !== context.ownerId) return null;
  if (await getProject(db, ownerId, projectId) === null) return null;
  return { ownerId, projectId, context, sharer: false, shared: true };
}

/** What a team space allows: `view`, `edit` (save, restore, add media) or `comment`. */
export type TeamNeed = 'view' | 'edit' | 'comment';

export type Refusal = { readonly status: number; readonly code: string; readonly message: string };

export const VIEW_ONLY_MESSAGE = 'You can view this design and comment on it. Make a copy to change it.';

/** Why `space` does not allow `need`, or null when it does. */
export function refusalFor(space: TeamSpace, need: TeamNeed): Refusal | null {
  if (space.sharer && need !== 'comment') return null;
  const context = space.context;
  if (context === null || !space.shared) return { status: 404, code: 'NOT_SHARED', message: 'That design is not shared with your team.' };
  const role = context.role;
  if (need === 'view') return can(role, 'view-team-designs') ? null : { status: 403, code: 'FORBIDDEN', message: 'Your role cannot open team designs.' };
  if (need === 'edit' && !canEditTeamDesign(role, false)) return { status: 403, code: 'VIEW_ONLY', message: VIEW_ONLY_MESSAGE };
  if (need === 'comment' && !can(role, 'comment')) return { status: 403, code: 'FORBIDDEN', message: 'Your role cannot comment on team designs.' };
  if (!context.active) return { status: 403, code: 'TEAM_ENDED', message: endedMessage(context) };
  return null;
}

function endedMessage(context: TeamContext): string {
  return lapsedTeamDesignMessage({ endedAt: context.endsAt ?? Date.now(), owner: context.role === 'owner' });
}

/* ── Sharing ────────────────────────────────────────────────────────────── */

export type ShareResult = { readonly ok: true; readonly teamOwnerId: string } | ({ readonly ok: false } & Refusal);

/** The sharer shares one of their own projects with the team they are on. */
export async function shareDesign(db: D1Database, actorId: string, projectId: string, now: number): Promise<ShareResult> {
  if (await getProject(db, actorId, projectId) === null) return { ok: false, status: 404, code: 'NOT_FOUND', message: 'Save this design to your account first, then share it.' };
  const context = await teamContextOf(db, actorId, now);
  if (context === null) return { ok: false, status: 403, code: 'NO_TEAM', message: 'You are not on a team.' };
  if (!can(context.role, 'edit-team-designs')) return { ok: false, status: 403, code: 'VIEW_ONLY', message: 'Viewers cannot share designs with the team. Ask your team owner or an admin.' };
  if (!context.active) return { ok: false, status: 403, code: 'TEAM_ENDED', message: endedMessage(context) };
  await db.prepare(`INSERT INTO team_design (team_owner_id, project_owner_id, project_id, shared_by, shared_at) VALUES (?, ?, ?, ?, ?)
                    ON CONFLICT (project_owner_id, project_id) DO UPDATE SET team_owner_id = excluded.team_owner_id, shared_by = excluded.shared_by, shared_at = excluded.shared_at`)
    .bind(context.ownerId, actorId, projectId, actorId, now).run();
  return { ok: true, teamOwnerId: context.ownerId };
}

/** Stops sharing: the sharer, or the owner or an admin of the team it is shared with. */
export async function unshareDesign(db: D1Database, actorId: string, ownerId: string, projectId: string, now: number): Promise<{ readonly ok: true } | ({ readonly ok: false } & Refusal)> {
  const row = await sharedRow(db, ownerId, projectId);
  const context = await teamContextOf(db, actorId, now);
  const sameTeam = row !== null && context !== null && context.ownerId === row.team_owner_id;
  if (row === null || (actorId !== ownerId && !sameTeam)) return { ok: false, status: 404, code: 'NOT_SHARED', message: 'That design is not shared with your team.' };
  if (!canUnshare(sameTeam ? context.role : null, actorId === ownerId)) {
    return { ok: false, status: 403, code: 'FORBIDDEN', message: 'Only the person who shared it, the team owner and admins can stop sharing a design.' };
  }
  await db.prepare('DELETE FROM team_design WHERE project_owner_id = ? AND project_id = ?').bind(ownerId, projectId).run();
  // No longer the team's, so in none of its folders (D-224).
  await db.prepare("DELETE FROM design_folder_item WHERE space = 'team' AND project_owner_id = ? AND project_id = ?").bind(ownerId, projectId).run();
  return { ok: true };
}

/** The team's people: the owner and every member, for mentions, with their pictures (D-204). */
export async function teamPeople(db: D1Database, teamOwnerId: string): Promise<TeamPerson[]> {
  const { results } = await db.prepare(`SELECT id, name, email, image FROM "user" WHERE id = ?1
                                        UNION SELECT u.id, u.name, u.email, u.image FROM team_member m JOIN "user" u ON u.id = m.user_id WHERE m.owner_id = ?1`)
    .bind(teamOwnerId).all<{ id: string; name: string; email: string; image: string | null }>();
  // Each person's picture (D-204): only one the app can show, never any other address.
  return results.map((r) => ({ id: r.id, name: r.name, email: r.email, image: avatarSource(r.image) }))
    .sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email));
}

/** One of the team's people with their role (D-205): what a member sees on the team console's People. */
export type RosterPerson = TeamPerson & { readonly role: TeamRole };

/**
 * The team's people and their roles (D-205), for every member's People
 * section. The same people, names, addresses and pictures every member
 * already sees in a design's mentions (`teamPeople`), with each one's role;
 * nothing else (no join dates, no seats, no invitations).
 */
export async function teamRoster(db: D1Database, teamOwnerId: string): Promise<RosterPerson[]> {
  const [people, { results }] = await Promise.all([
    teamPeople(db, teamOwnerId),
    db.prepare('SELECT user_id, role FROM team_member WHERE owner_id = ?').bind(teamOwnerId).all<{ user_id: string; role: string }>(),
  ]);
  const roles = new Map(results.map((r) => [r.user_id, r.role]));
  const order: Record<TeamRole, number> = { owner: 0, admin: 1, editor: 2, viewer: 3 };
  return people
    .map((p): RosterPerson => {
      const role = p.id === teamOwnerId ? 'owner' : roles.get(p.id);
      return { ...p, role: role === 'admin' || role === 'viewer' || role === 'owner' ? role : 'editor' };
    })
    .sort((a, b) => order[a.role] - order[b.role] || (a.name || a.email).localeCompare(b.name || b.email));
}

/**
 * The caller's team and the designs shared with it, most recently changed
 * first. Each says how many of its Inbox items are unread for the caller
 * (D-214), by the Inbox's own rules (server/messages/store.ts): their
 * unread mentions in its comments, and, on a design they shared, comments
 * by others newer than when they last read the Inbox's comments and not
 * marked read one by one. Counted in the same query, so 200 designs are one
 * read. None on an ended team, whose Inbox is empty.
 */
export async function teamDesigns(db: D1Database, actorId: string, now: number): Promise<TeamDesignsAnswer> {
  const context = await teamContextOf(db, actorId, now);
  if (context === null) return { team: null, designs: [] };
  const { results } = await db.prepare(`
      SELECT d.project_owner_id, d.project_id, d.shared_at, p.name, p.updated_at, p.current_version, p.mode, p.aspect, p.picture_hash, u.name AS owner_name, u.email AS owner_email,
             (SELECT COUNT(*) FROM design_comment c WHERE c.project_owner_id = d.project_owner_id AND c.project_id = d.project_id
                AND c.parent_id IS NULL AND c.deleted_at IS NULL AND c.resolved_at IS NULL) AS open_threads,
             (SELECT COUNT(*) FROM design_comment_mention m
                JOIN design_comment c ON c.id = m.comment_id AND c.deleted_at IS NULL
               WHERE c.project_owner_id = d.project_owner_id AND c.project_id = d.project_id AND m.user_id = ?2 AND m.read_at IS NULL)
             + CASE WHEN d.project_owner_id = ?2 THEN
               (SELECT COUNT(*) FROM design_comment c
                 WHERE c.project_owner_id = d.project_owner_id AND c.project_id = d.project_id AND c.author_id != ?2 AND c.deleted_at IS NULL
                   AND NOT EXISTS (SELECT 1 FROM design_comment_mention dm WHERE dm.comment_id = c.id AND dm.user_id = ?2)
                   AND c.created_at > COALESCE((SELECT s.feed_read_at FROM team_message_setting s WHERE s.user_id = ?2), ?3)
                   AND NOT EXISTS (SELECT 1 FROM design_comment_read cr WHERE cr.user_id = ?2 AND cr.comment_id = c.id))
               ELSE 0 END AS unread
        FROM team_design d
        JOIN cloud_project p ON p.owner_id = d.project_owner_id AND p.id = d.project_id
        LEFT JOIN "user" u ON u.id = d.project_owner_id
       WHERE d.team_owner_id = ?1
         AND (d.project_owner_id = ?1 OR EXISTS (SELECT 1 FROM team_member m WHERE m.user_id = d.project_owner_id AND m.owner_id = ?1))
       ORDER BY p.updated_at DESC LIMIT 200`)
    .bind(context.ownerId, actorId, now)
    .all<{ project_owner_id: string; project_id: string; shared_at: number; name: string; updated_at: number; current_version: number; mode: string | null; aspect: string | null; picture_hash: string | null; owner_name: string | null; owner_email: string | null; open_threads: number; unread: number }>();
  const designs: TeamDesignSummary[] = results.map((r) => ({
    ownerId: r.project_owner_id,
    ownerName: r.owner_name !== null && r.owner_name !== '' ? r.owner_name : r.owner_email ?? '',
    projectId: r.project_id,
    name: r.name,
    updatedAt: r.updated_at,
    currentVersion: r.current_version,
    sharedAt: r.shared_at,
    openThreads: r.open_threads,
    unread: context.active ? r.unread : 0,
    // Its kind, shape and picture (D-221), as the sharer's list says them.
    ...lookOf(r),
    picture: r.picture_hash,
  }));
  return { team: { ownerId: context.ownerId, role: context.role, active: context.active, endsAt: context.endsAt }, designs };
}

/* ── Comments ───────────────────────────────────────────────────────────── */

type CommentRow = {
  id: string; parent_id: string | null; author_id: string; body: string; scene_index: number | null; time_ms: number | null;
  created_at: number; edited_at: number | null; deleted_at: number | null; resolved_at: number | null; resolved_by: string | null;
};

async function commentRow(db: D1Database, space: TeamSpace, id: string): Promise<CommentRow | null> {
  return db.prepare(`SELECT id, parent_id, author_id, body, scene_index, time_ms, created_at, edited_at, deleted_at, resolved_at, resolved_by
                       FROM design_comment WHERE project_owner_id = ? AND project_id = ? AND id = ?`)
    .bind(space.ownerId, space.projectId, id).first<CommentRow>();
}

const displayName = (person: TeamPerson | undefined, fallback = 'Someone who left the team'): string =>
  person === undefined ? fallback : person.name !== '' ? person.name : person.email;

/** The design's comments, oldest first, for someone who may view it. */
export async function listComments(db: D1Database, space: TeamSpace, actorId: string): Promise<CommentsAnswer> {
  const context = space.context;
  const people = context === null ? [] : await teamPeople(db, context.ownerId);
  const byId = new Map(people.map((p) => [p.id, p]));
  const { results } = await db.prepare(`SELECT id, parent_id, author_id, body, scene_index, time_ms, created_at, edited_at, deleted_at, resolved_at, resolved_by
                                          FROM design_comment WHERE project_owner_id = ? AND project_id = ? ORDER BY created_at, id LIMIT 2000`)
    .bind(space.ownerId, space.projectId).all<CommentRow>();
  const { results: unread } = await db.prepare(`SELECT m.comment_id FROM design_comment_mention m JOIN design_comment c ON c.id = m.comment_id
                                                 WHERE m.user_id = ? AND m.read_at IS NULL AND c.project_owner_id = ? AND c.project_id = ?`)
    .bind(actorId, space.ownerId, space.projectId).all<{ comment_id: string }>();
  const unreadIds = new Set(unread.map((r) => r.comment_id));
  // Files on the comments (D-234); none on a deleted one.
  const files = await attachmentsOf(db, 'comment', results.filter((r) => r.deleted_at === null).map((r) => r.id));
  const withReplies = new Set(results.filter((r) => r.parent_id !== null && r.deleted_at === null).map((r) => r.parent_id));
  const comments: DesignComment[] = results
    // A deleted comment is kept only as the head of a thread that still has replies.
    .filter((r) => r.deleted_at === null || (r.parent_id === null && withReplies.has(r.id)))
    .map((r) => ({
      id: r.id,
      parentId: r.parent_id,
      authorId: r.author_id,
      authorName: displayName(byId.get(r.author_id)),
      body: r.deleted_at === null ? r.body : '',
      sceneIndex: r.scene_index,
      timeMs: r.time_ms,
      createdAt: r.created_at,
      editedAt: r.edited_at,
      deleted: r.deleted_at !== null,
      resolvedAt: r.resolved_at,
      resolvedByName: r.resolved_by === null ? null : displayName(byId.get(r.resolved_by)),
      unread: unreadIds.has(r.id),
      attachments: r.deleted_at === null ? files.get(r.id) ?? [] : [],
    }));
  const role: TeamRole = context?.role ?? 'owner';
  return {
    comments,
    people,
    me: {
      id: actorId,
      role,
      canComment: context !== null && space.shared && can(role, 'comment') && context.active,
      canEdit: canEditTeamDesign(context?.role ?? null, space.sharer) && (space.sharer || context?.active === true),
    },
  };
}

/** Someone to email about a mention. */
export type Notify = { readonly userId: string; readonly email: string; readonly name: string };

export type CommentInput = { readonly body?: unknown; readonly parentId?: unknown; readonly sceneIndex?: unknown; readonly timeMs?: unknown; readonly attachmentIds?: unknown };

type Written = { readonly ok: true; readonly id: string; readonly notify: readonly Notify[]; readonly people: readonly TeamPerson[] } | ({ readonly ok: false } & Refusal);

const bad = (message: string): { ok: false } & Refusal => ({ ok: false, status: 400, code: 'BAD_REQUEST', message });

/** Mentions only of people on the design's team; the author is never notified of their own. */
function checkMentions(body: string, people: readonly TeamPerson[]): string[] | Refusal {
  const ids = mentionIds(body);
  if (ids.length > MENTIONS_MAX) return { status: 400, code: 'BAD_REQUEST', message: `A comment can mention up to ${String(MENTIONS_MAX)} people.` };
  const known = new Set(people.map((p) => p.id));
  if (ids.some((id) => !known.has(id))) return { status: 400, code: 'NOT_ON_TEAM', message: 'You can only mention people on this design’s team.' };
  return ids;
}

/** How long a second mention on the same design waits for the first to be read before it emails again. */
export const MENTION_QUIET_MS = 10 * 60_000;

/**
 * Records `ids` as mentioned in comment `commentId`, and returns who to email:
 * once a person a comment (the primary key holds that), and not again while
 * an email about this design from the last ten minutes is still unread.
 */
async function mention(db: D1Database, space: TeamSpace, commentId: string, authorId: string, ids: readonly string[], people: readonly TeamPerson[], now: number): Promise<Notify[]> {
  const byId = new Map(people.map((p) => [p.id, p]));
  const others = [...new Set(ids)].filter((id) => id !== authorId);
  if (others.length === 0) return [];
  // Every mention in one trip; only those newly added can email.
  const added = await db.batch(others.map((id) => db.prepare('INSERT OR IGNORE INTO design_comment_mention (comment_id, user_id) VALUES (?, ?)').bind(commentId, id)));
  const fresh = others.filter((_, at) => added[at]?.meta.changes === 1);
  // Who already has an unread email about this design from the last ten minutes, for all of them at once.
  const waiting = new Set<string>();
  for (const slice of slices(fresh)) {
    const { results } = await db.prepare(`SELECT DISTINCT m.user_id FROM design_comment_mention m JOIN design_comment c ON c.id = m.comment_id
                                           WHERE m.user_id IN (${marks(slice.length)}) AND m.read_at IS NULL AND m.notified_at > ? AND c.project_owner_id = ? AND c.project_id = ?`)
      .bind(...slice, now - MENTION_QUIET_MS, space.ownerId, space.projectId).all<{ user_id: string }>();
    for (const row of results) waiting.add(row.user_id);
  }
  const notify: Notify[] = [];
  for (const id of fresh) {
    const person = byId.get(id);
    if (waiting.has(id) || person === undefined || person.email === '') continue;
    notify.push({ userId: id, email: person.email, name: person.name });
  }
  if (notify.length > 0) {
    await db.batch(notify.map((n) => db.prepare('UPDATE design_comment_mention SET notified_at = ? WHERE comment_id = ? AND user_id = ?').bind(now, commentId, n.userId)));
  }
  return notify;
}

function pin(value: unknown, max: number): number | null | undefined {
  if (value === null || value === undefined) return null;
  return Number.isInteger(value) && (value as number) >= 0 && (value as number) <= max ? value as number : undefined;
}

/** A new comment, or a reply. The caller has `comment` on the space. */
export async function createComment(db: D1Database, space: TeamSpace, actorId: string, input: CommentInput, now: number): Promise<Written> {
  // Files sent up first (D-234): the caller's own, in this design's team. A comment may be files alone.
  const files = space.context === null ? { ok: true as const, ids: [] as readonly string[] } : await pendingAttachments(db, actorId, space.context.ownerId, input.attachmentIds);
  if (!files.ok) return bad(files.message);
  if (space.context === null && input.attachmentIds !== undefined && input.attachmentIds !== null) return bad('Files can be shared on a team’s designs only.');
  const bare = files.ids.length > 0 && (input.body === undefined || input.body === null || (typeof input.body === 'string' && input.body.trim() === ''));
  const cleaned = bare ? { ok: true as const, body: '' } : cleanBody(input.body);
  if (!cleaned.ok) return bad(cleaned.message);
  const sceneIndex = pin(input.sceneIndex, 999);
  const timeMs = pin(input.timeMs, 24 * 60 * 60_000);
  if (sceneIndex === undefined || timeMs === undefined) return bad('Pin the comment to a scene and a moment in the design.');
  let parentId: string | null = null;
  if (input.parentId !== null && input.parentId !== undefined) {
    if (typeof input.parentId !== 'string' || input.parentId.length > 64) return bad('Reply to a comment on this design.');
    const parent = await commentRow(db, space, input.parentId);
    // Replies are one level deep: to a thread, not to a reply.
    if (parent === null || parent.parent_id !== null || parent.deleted_at !== null) return { ok: false, status: 404, code: 'NOT_FOUND', message: 'That comment is not on this design any more.' };
    parentId = parent.id;
  }
  const people = space.context === null ? [] : await teamPeople(db, space.context.ownerId);
  const ids = checkMentions(cleaned.body, people);
  if (!Array.isArray(ids)) return { ok: false, ...ids };
  const id = crypto.randomUUID();
  await db.prepare(`INSERT INTO design_comment (id, project_owner_id, project_id, author_id, parent_id, body, scene_index, time_ms, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(id, space.ownerId, space.projectId, actorId, parentId, cleaned.body, sceneIndex, timeMs, now).run();
  await claimAttachments(db, files.ids, 'comment', id);
  // A reply reopens nothing by itself; it does keep the thread's place by its own time.
  const notify = await mention(db, space, id, actorId, ids, people, now);
  return { ok: true, id, notify, people };
}

/** Its author changes a comment's words. New mentions are notified as on a new comment. */
export async function editComment(db: D1Database, space: TeamSpace, actorId: string, commentId: string, input: CommentInput, now: number): Promise<Written> {
  const row = await commentRow(db, space, commentId);
  if (row === null || row.deleted_at !== null) return { ok: false, status: 404, code: 'NOT_FOUND', message: 'That comment is not on this design any more.' };
  if (row.author_id !== actorId) return { ok: false, status: 403, code: 'FORBIDDEN', message: 'Only the person who wrote a comment can change it.' };
  const cleaned = cleanBody(input.body);
  if (!cleaned.ok) return bad(cleaned.message);
  const people = space.context === null ? [] : await teamPeople(db, space.context.ownerId);
  const ids = checkMentions(cleaned.body, people);
  if (!Array.isArray(ids)) return { ok: false, ...ids };
  await db.prepare('UPDATE design_comment SET body = ?, edited_at = ? WHERE id = ?').bind(cleaned.body, now, commentId).run();
  // Mentions taken out are taken out of the list too.
  const marks = ids.map(() => '?').join(', ');
  await db.prepare(`DELETE FROM design_comment_mention WHERE comment_id = ?${ids.length === 0 ? '' : ` AND user_id NOT IN (${marks})`}`).bind(commentId, ...ids).run();
  const notify = await mention(db, space, commentId, actorId, ids, people, now);
  return { ok: true, id: commentId, notify, people };
}

export type Changed = { readonly ok: true } | ({ readonly ok: false } & Refusal);

/** Deletes a comment: its author, the owner or an admin. Its words go; a thread with replies keeps its place. */
export async function deleteComment(db: D1Database, space: TeamSpace, actorId: string, commentId: string, now: number): Promise<Changed> {
  const row = await commentRow(db, space, commentId);
  if (row === null || row.deleted_at !== null) return { ok: false, status: 404, code: 'NOT_FOUND', message: 'That comment is not on this design any more.' };
  const role = space.context?.role ?? null;
  if (role === null || !canDeleteComment(role, row.author_id === actorId)) {
    return { ok: false, status: 403, code: 'FORBIDDEN', message: 'Only the person who wrote it, the team owner and admins can delete a comment.' };
  }
  await db.prepare("UPDATE design_comment SET body = '', deleted_at = ? WHERE id = ?").bind(now, commentId).run();
  await dropAttachments(db, 'comment', [commentId], now);
  await db.prepare('DELETE FROM design_comment_mention WHERE comment_id = ?').bind(commentId).run();
  return { ok: true };
}

/** Resolves a thread, or reopens it: its author, the owner, admins and editors. */
export async function resolveThread(db: D1Database, space: TeamSpace, actorId: string, commentId: string, resolved: boolean, now: number): Promise<Changed> {
  const row = await commentRow(db, space, commentId);
  if (row === null || row.parent_id !== null) return { ok: false, status: 404, code: 'NOT_FOUND', message: 'That thread is not on this design any more.' };
  const role = space.context?.role ?? null;
  if (role === null || !canResolve(role, row.author_id === actorId)) {
    return { ok: false, status: 403, code: 'FORBIDDEN', message: 'Viewers can resolve only the threads they started.' };
  }
  await db.prepare('UPDATE design_comment SET resolved_at = ?, resolved_by = ? WHERE id = ?')
    .bind(resolved ? now : null, resolved ? actorId : null, commentId).run();
  return { ok: true };
}

/** The caller has read these comments on this design: their mentions in them are read. */
export async function markRead(db: D1Database, space: TeamSpace, actorId: string, ids: readonly string[], now: number): Promise<number> {
  const clean = ids.filter((id) => typeof id === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(id)).slice(0, 500);
  if (clean.length === 0) return 0;
  const marks = clean.map(() => '?').join(', ');
  const done = await db.prepare(`UPDATE design_comment_mention SET read_at = ? WHERE user_id = ? AND read_at IS NULL AND comment_id IN (
                                   SELECT id FROM design_comment WHERE project_owner_id = ? AND project_id = ? AND id IN (${marks}))`)
    .bind(now, actorId, space.ownerId, space.projectId, ...clean).run();
  return done.meta.changes;
}

/** The caller's latest mentions on designs they can still reach, and how many are unread. */
export async function mentionsOf(db: D1Database, actorId: string, now: number): Promise<{ readonly mentions: MentionSummary[]; readonly unread: number }> {
  const context = await teamContextOf(db, actorId, now);
  if (context === null) return { mentions: [], unread: 0 };
  const reach = `FROM design_comment_mention m
                   JOIN design_comment c ON c.id = m.comment_id AND c.deleted_at IS NULL
                   JOIN team_design d ON d.project_owner_id = c.project_owner_id AND d.project_id = c.project_id AND d.team_owner_id = ?2
                   JOIN cloud_project p ON p.owner_id = c.project_owner_id AND p.id = c.project_id
                  WHERE m.user_id = ?1`;
  const [{ results }, count, people] = await Promise.all([
    db.prepare(`SELECT m.comment_id, m.read_at, c.body, c.created_at, c.author_id, c.project_owner_id, c.project_id, p.name ${reach} ORDER BY c.created_at DESC LIMIT 20`)
      .bind(actorId, context.ownerId)
      .all<{ comment_id: string; read_at: number | null; body: string; created_at: number; author_id: string; project_owner_id: string; project_id: string; name: string }>(),
    db.prepare(`SELECT COUNT(*) AS n ${reach} AND m.read_at IS NULL`).bind(actorId, context.ownerId).first<{ n: number }>(),
    teamPeople(db, context.ownerId),
  ]);
  const byId = new Map(people.map((p) => [p.id, p]));
  const nameOf = (id: string): string => displayName(byId.get(id), 'someone');
  return {
    unread: count?.n ?? 0,
    mentions: results.map((r) => {
      const text = plainBody(r.body, nameOf).replace(/\s+/g, ' ');
      return {
        commentId: r.comment_id,
        ownerId: r.project_owner_id,
        projectId: r.project_id,
        designName: r.name,
        authorName: nameOf(r.author_id),
        excerpt: text.length > 140 ? `${text.slice(0, 139)}…` : text,
        createdAt: r.created_at,
        read: r.read_at !== null,
      };
    }),
  };
}

/** For the mention email: the comment as plain text, mentions as @Name. */
export function emailText(body: string, people: readonly TeamPerson[]): string {
  const byId = new Map(people.map((p) => [p.id, p]));
  return plainBody(body, (id) => displayName(byId.get(id), 'someone')).slice(0, COMMENT_MAX);
}
