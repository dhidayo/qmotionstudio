import type { TeamRole } from '../orders/teamRoles';
import type { Attachment } from './attachmentRules';

/**
 * Team messaging (D-206): the rules the Inbox and the Worker both read, so
 * the page never offers what the server would refuse. Pure and free of the
 * DOM.
 *
 * A team has one conversation for everyone on it (the team chat) and a
 * direct conversation for each pair of people on it. A conversation has a
 * kind, so groups can be added later without changing the data. Mentions
 * are the comments' own (`<@id>`, src/cloud/teamDesigns.ts).
 */

export const MESSAGES_API = '/api/team/messages';

/** The longest message, in characters. */
export const MESSAGE_MAX = 4000;

/** Messages in one page of a conversation. */
export const MESSAGE_PAGE = 30;

/** How often an open conversation or Inbox asks for news, while the tab is visible (10 to 15 seconds). */
export const MESSAGE_POLL_MS = 12_000;

/** How often it asks while the tab is hidden: rarely, as a back-off. */
export const MESSAGE_POLL_HIDDEN_MS = 120_000;

/** How often the menu's unread badge asks, and on focus. */
export const UNREAD_POLL_MS = 60_000;

export type ConversationKind = 'team' | 'direct' | 'group';

/** A message's text as typed: line breaks kept, other control characters removed, trimmed; an error if empty or too long. */
export function cleanMessage(value: unknown): { readonly ok: true; readonly body: string } | { readonly ok: false; readonly message: string } {
  if (typeof value !== 'string') return { ok: false, message: 'Write a message first.' };
  // Every control character but the line break goes, tabs included.
  // eslint-disable-next-line no-control-regex
  const body = value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, '').trim();
  if (body.length === 0) return { ok: false, message: 'Write a message first.' };
  if (body.length > MESSAGE_MAX) return { ok: false, message: `A message can be up to ${MESSAGE_MAX.toLocaleString('en-GB')} characters.` };
  return { ok: true, body };
}

/** Deleting someone else's message: the owner and admins, in the team chat only. Nobody moderates a direct conversation or a group. */
export function canModerate(role: TeamRole, kind: ConversationKind): boolean {
  return kind === 'team' && (role === 'owner' || role === 'admin');
}

/* ── Groups (D-211) ─────────────────────────────────────────────────────── */

/** The longest group name, in characters. */
export const GROUP_NAME_MAX = 60;

/** The most people in one group: more than any team's seats. */
export const GROUP_MEMBERS_MAX = 200;

/** Making, renaming, changing and archiving groups: the team's owner and admins. */
export function canManageGroups(role: TeamRole): boolean {
  return role === 'owner' || role === 'admin';
}

/** A group's name as typed: one line, spaces collapsed, trimmed; an error if empty or too long. */
export function cleanGroupName(value: unknown): { readonly ok: true; readonly name: string } | { readonly ok: false; readonly message: string } {
  if (typeof value !== 'string') return { ok: false, message: 'Give the group a name.' };
  // eslint-disable-next-line no-control-regex
  const name = value.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (name.length === 0) return { ok: false, message: 'Give the group a name.' };
  if (name.length > GROUP_NAME_MAX) return { ok: false, message: `A group name can be up to ${String(GROUP_NAME_MAX)} characters.` };
  return { ok: true, name };
}

/** A line the app writes in a group rather than a person (see server/migrations/0900_team_groups.sql). */
export type MessageEvent = 'created' | 'renamed' | 'added' | 'removed' | 'self-added' | 'left';

export const MESSAGE_EVENTS: readonly MessageEvent[] = ['created', 'renamed', 'added', 'removed', 'self-added', 'left'];

export const isMessageEvent = (value: unknown): value is MessageEvent => typeof value === 'string' && (MESSAGE_EVENTS as readonly string[]).includes(value);

/** Names in a list: "Grace", "Grace and Alan", "Grace, Alan and Ada". */
export function nameList(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? 'nobody';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1] ?? ''}`;
}

/**
 * A group's line in words: "Ada created the group", "Ada added Grace and
 * Alan", "Ada added themselves to the group". `detail` is the line's stored
 * body: the people as <@id>, or the new name.
 */
export function eventWords(event: MessageEvent, actor: string, detail: string, nameOf: (id: string) => string): string {
  const people = [...detail.matchAll(/<@([A-Za-z0-9_-]{1,64})>/g)].map((m) => nameOf(m[1] ?? ''));
  switch (event) {
    case 'created': return `${actor} created the group`;
    case 'renamed': return `${actor} renamed the group to “${detail}”`;
    case 'added': return `${actor} added ${nameList(people)}`;
    case 'removed': return `${actor} removed ${nameList(people)}`;
    case 'self-added': return `${actor} added themselves to the group`;
    case 'left': return `${actor} left the group`;
  }
}

/** A conversation's id or a message's, as the server makes them. */
export const MESSAGE_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;

/* ── Links in a message ─────────────────────────────────────────────────── */

export type TextPiece = { readonly kind: 'text'; readonly text: string } | { readonly kind: 'link'; readonly text: string; readonly href: string };

const LINK = /\bhttps?:\/\/[^\s<>"']+/gi;

/**
 * Text cut into plain words and web addresses, so an address can be drawn as
 * a plain link. Nothing is fetched or previewed; only http and https.
 * Punctuation at the end of an address is left out of it.
 */
export function linkPieces(text: string): TextPiece[] {
  const pieces: TextPiece[] = [];
  let at = 0;
  for (const match of text.matchAll(LINK)) {
    let href = match[0];
    while (/[.,;:!?)\]]$/.test(href)) href = href.slice(0, -1);
    const index = match.index;
    if (index > at) pieces.push({ kind: 'text', text: text.slice(at, index) });
    pieces.push({ kind: 'link', text: href, href });
    at = index + href.length;
  }
  if (at < text.length) pieces.push({ kind: 'text', text: text.slice(at) });
  return pieces;
}

/* ── What the API sends ─────────────────────────────────────────────────── */

export type MessagePerson = {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly image: string | null;
};

export type ConversationSummary = {
  readonly id: string;
  readonly kind: ConversationKind;
  /** "Team chat", the other person's name, or the group's name. */
  readonly title: string;
  /** A direct conversation's other person; null for the team chat and a group. */
  readonly with: MessagePerson | null;
  /** A group's people (D-211), by id; null for the team chat and a direct conversation. */
  readonly members: readonly string[] | null;
  /** The other person is still on the team (always true for the team chat). */
  readonly canSend: boolean;
  readonly unread: number;
  readonly lastMessageAt: number | null;
  /** The newest message's opening words, mentions as @Name; empty if none or deleted. */
  readonly preview: string;
};

export type TeamMessage = {
  readonly id: string;
  readonly authorId: string;
  /** "Deleted account" once the author's account is gone. */
  readonly authorName: string;
  readonly authorImage: string | null;
  /** Empty once deleted. Mentions as `<@id>`. */
  readonly body: string;
  readonly createdAt: number;
  readonly editedAt: number | null;
  readonly deleted: boolean;
  /** Deleted by the owner or an admin, not its author. */
  readonly moderated: boolean;
  readonly authorGone: boolean;
  readonly mine: boolean;
  /** The caller may delete it: their own, or moderation in the team chat. */
  readonly canDelete: boolean;
  /** A line the app wrote in a group (D-211), drawn as words between the messages; null for a message. */
  readonly event: MessageEvent | null;
  /** Files on it (D-234), in the order they were attached; none once it is deleted. */
  readonly attachments: readonly Attachment[];
};

export type MessagesAnswer = {
  readonly conversation: ConversationSummary;
  /** Newest first. */
  readonly messages: readonly TeamMessage[];
  /** There are older ones: ask again with `before` the oldest's time. */
  readonly more: boolean;
  /** Everyone on the team, for mentions and names. */
  readonly people: readonly MessagePerson[];
  readonly me: { readonly id: string; readonly role: TeamRole };
};

export type ConversationsAnswer = {
  /** The caller's team, or null when they are on none (or it has ended). */
  readonly team: { readonly ownerId: string; readonly role: TeamRole; readonly active: boolean; readonly endsAt: number | null } | null;
  readonly conversations: readonly ConversationSummary[];
  readonly people: readonly MessagePerson[];
  readonly me: { readonly id: string } | null;
  readonly emails: boolean;
};

/** A group as the owner and admins manage it (D-211): its name and people, never its messages. */
export type GroupSummary = {
  readonly id: string;
  readonly title: string;
  readonly memberIds: readonly string[];
  /** The caller is in it, so can read it. */
  readonly member: boolean;
  readonly createdAt: number;
};

export type GroupsAnswer = { readonly groups: readonly GroupSummary[] };

export type InboxItem =
  | {
    readonly kind: 'message-mention';
    readonly id: string;
    readonly conversationId: string;
    readonly conversationKind: ConversationKind;
    readonly conversationTitle: string;
    readonly authorName: string;
    readonly excerpt: string;
    readonly createdAt: number;
    readonly unread: boolean;
  }
  | {
    readonly kind: 'comment-mention' | 'comment-on-yours';
    readonly id: string;
    readonly ownerId: string;
    readonly projectId: string;
    readonly designName: string;
    readonly authorName: string;
    readonly excerpt: string;
    readonly createdAt: number;
    readonly unread: boolean;
  };

export type InboxAnswer = { readonly items: readonly InboxItem[]; readonly unread: number };

export type UnreadAnswer = {
  /** Messages plus the Inbox's mentions and comments, as the badge shows. */
  readonly total: number;
  readonly messages: number;
  readonly mentions: number;
};

/** "3 unread", "None unread": the badge's words for a screen reader. */
export function unreadWords(count: number): string {
  return count === 0 ? 'None unread' : `${String(count)} unread`;
}

/** The badge's figure: "99+" past 99. */
export function badgeFigure(count: number): string {
  return count > 99 ? '99+' : String(count);
}
