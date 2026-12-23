import { can, type TeamRole } from '../orders/teamRoles';
import type { DesignLook } from './pictures';
import type { Attachment } from '../messages/attachmentRules';

/**
 * Team designs and their comments (D-202): the rules the studio and the
 * Worker both read, so the panel never offers what the server would refuse.
 *
 * A team design is a cloud project its owner has shared with their team. It
 * stays in the sharer's space; members open it from there, editors save into
 * it, and everyone on the team can comment on it, pinned to a scene and a
 * moment. Pure and free of the DOM.
 */

/** The longest comment, in characters. */
export const COMMENT_MAX = 2000;

/** The most people one comment can mention. */
export const MENTIONS_MAX = 20;

/** How often the open panel asks for new comments, while the tab is visible. */
export const COMMENT_POLL_MS = 25_000;

/** A mention in a comment's text: `<@user id>`. The id is the account's, never a name or an address. */
export const MENTION_PATTERN = /<@([A-Za-z0-9_-]{1,64})>/g;

/** The ids a comment mentions, each once, in the order written. */
export function mentionIds(body: string): string[] {
  const seen = new Set<string>();
  for (const match of body.matchAll(MENTION_PATTERN)) {
    if (match[1] !== undefined) seen.add(match[1]);
  }
  return [...seen];
}

export type BodyPart = { readonly kind: 'text'; readonly text: string } | { readonly kind: 'mention'; readonly id: string };

/** A comment's text in pieces, for drawing as plain text with its mentions marked. Never HTML. */
export function bodyParts(body: string): BodyPart[] {
  const parts: BodyPart[] = [];
  let at = 0;
  for (const match of body.matchAll(MENTION_PATTERN)) {
    const index = match.index;
    if (index > at) parts.push({ kind: 'text', text: body.slice(at, index) });
    parts.push({ kind: 'mention', id: match[1] ?? '' });
    at = index + match[0].length;
  }
  if (at < body.length) parts.push({ kind: 'text', text: body.slice(at) });
  return parts;
}

/** The text with each mention as "@Name", for an email or a preview. */
export function plainBody(body: string, nameOf: (id: string) => string): string {
  return bodyParts(body).map((p) => (p.kind === 'text' ? p.text : `@${nameOf(p.id)}`)).join('');
}

/** "0:04", "1:12". */
export function clockWords(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(seconds / 60))}:${String(seconds % 60).padStart(2, '0')}`;
}

/** "Scene 2 · 0:04": where a comment is pinned. Scenes are counted from one for people. */
export function pinWords(sceneIndex: number | null, timeMs: number | null): string {
  const parts: string[] = [];
  if (sceneIndex !== null) parts.push(`Scene ${String(sceneIndex + 1)}`);
  if (timeMs !== null) parts.push(clockWords(timeMs));
  return parts.length === 0 ? 'The whole design' : parts.join(' · ');
}

/** A comment's text as typed: trimmed, and an error if it is empty or too long. */
export function cleanBody(value: unknown): { readonly ok: true; readonly body: string } | { readonly ok: false; readonly message: string } {
  if (typeof value !== 'string') return { ok: false, message: 'Write a comment first.' };
  // Control characters other than line breaks and tabs never belong in a comment.
  // eslint-disable-next-line no-control-regex
  const body = value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
  if (body.length === 0) return { ok: false, message: 'Write a comment first.' };
  if (body.length > COMMENT_MAX) return { ok: false, message: `A comment can be up to ${COMMENT_MAX.toLocaleString('en-GB')} characters.` };
  return { ok: true, body };
}

/* ── Who may do what ───────────────────────────────────────────────────── */

/** Whether this role saves into a team design (the sharer always can: it is their own). */
export function canEditTeamDesign(role: TeamRole | null, isSharer: boolean): boolean {
  return isSharer || (role !== null && can(role, 'edit-team-designs'));
}

/** Resolve or reopen a thread: its author, the owner, admins and editors. */
export function canResolve(role: TeamRole, isAuthor: boolean): boolean {
  return isAuthor || can(role, 'edit-team-designs');
}

/** Delete a comment: its author, the owner and admins. */
export function canDeleteComment(role: TeamRole, isAuthor: boolean): boolean {
  return isAuthor || role === 'owner' || role === 'admin';
}

/** Stop sharing a design: the person who shared it, the owner and admins. */
export function canUnshare(role: TeamRole | null, isSharer: boolean): boolean {
  return isSharer || role === 'owner' || role === 'admin';
}

/* ── What the API sends ────────────────────────────────────────────────── */

export type TeamPerson = {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  /** Their picture's address (D-204), or null for the default avatar. */
  readonly image?: string | null;
};

export type TeamDesignSummary = {
  readonly ownerId: string;
  readonly ownerName: string;
  readonly projectId: string;
  readonly name: string;
  readonly updatedAt: number;
  readonly currentVersion: number;
  readonly sharedAt: number;
  /** Threads not resolved. */
  readonly openThreads: number;
  /**
   * The caller's unread Inbox items on it (D-214): unread mentions of them in
   * its comments, plus, when they shared it, unread comments by others.
   */
  readonly unread: number;
  /** Its kind and shape (D-221), null when not known yet. */
  readonly mode?: DesignLook['mode'];
  readonly aspect?: DesignLook['aspect'];
  /** Its picture's SHA-256 (D-221), null until one has arrived. */
  readonly picture?: string | null;
};

export type TeamDesignsAnswer = {
  /** The caller on their team, or null when they are on none. */
  readonly team: { readonly ownerId: string; readonly role: TeamRole; readonly active: boolean; readonly endsAt: number | null } | null;
  readonly designs: readonly TeamDesignSummary[];
};

export type DesignComment = {
  readonly id: string;
  readonly parentId: string | null;
  readonly authorId: string;
  readonly authorName: string;
  /** Empty once deleted. */
  readonly body: string;
  readonly sceneIndex: number | null;
  readonly timeMs: number | null;
  readonly createdAt: number;
  readonly editedAt: number | null;
  readonly deleted: boolean;
  readonly resolvedAt: number | null;
  readonly resolvedByName: string | null;
  /** This comment mentions the caller, and they have not read it yet. */
  readonly unread: boolean;
  /** Files on it (D-234); none once it is deleted. Optional so older answers still read. */
  readonly attachments?: readonly Attachment[];
};

export type CommentsAnswer = {
  readonly comments: readonly DesignComment[];
  /** Everyone on the design's team, for mentions. */
  readonly people: readonly TeamPerson[];
  readonly me: { readonly id: string; readonly role: TeamRole; readonly canComment: boolean; readonly canEdit: boolean };
};

export type MentionSummary = {
  readonly commentId: string;
  readonly ownerId: string;
  readonly projectId: string;
  readonly designName: string;
  readonly authorName: string;
  /** The comment's opening words, with mentions as @Name. */
  readonly excerpt: string;
  readonly createdAt: number;
  readonly read: boolean;
};

/** The studio's address for a team design, opened at one comment (the mention email's link). */
export function designLink(appUrl: string, ownerId: string, projectId: string, commentId?: string): string {
  const query = new URLSearchParams({ design: `${ownerId}.${projectId}` });
  if (commentId !== undefined) query.set('comment', commentId);
  return `${appUrl.replace(/\/+$/, '')}/studio?${query.toString()}`;
}

/** The design and comment a studio address names, or null. */
export function parseDesignLink(search: string): { readonly ownerId: string; readonly projectId: string; readonly commentId: string | null } | null {
  const query = new URLSearchParams(search);
  const design = /^([A-Za-z0-9_-]{1,64})\.([A-Za-z0-9_-]{1,64})$/.exec(query.get('design') ?? '');
  if (design === null) return null;
  const comment = query.get('comment');
  return { ownerId: design[1] ?? '', projectId: design[2] ?? '', commentId: comment !== null && /^[A-Za-z0-9-]{1,64}$/.test(comment) ? comment : null };
}
