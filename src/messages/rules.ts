import type { TeamRole } from '../orders/teamRoles';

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

/** Deleting someone else's message: the owner and admins, in the team chat only. Nobody moderates a direct conversation. */
export function canModerate(role: TeamRole, kind: ConversationKind): boolean {
  return kind === 'team' && (role === 'owner' || role === 'admin');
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
  /** "Team chat", or the other person's name. */
  readonly title: string;
  /** A direct conversation's other person; null for the team chat. */
  readonly with: MessagePerson | null;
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

export type InboxItem =
  | {
    readonly kind: 'message-mention';
    readonly id: string;
    readonly conversationId: string;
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
