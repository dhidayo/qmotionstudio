import type { InboxItem } from '@/messages/rules';

/**
 * Home's "For you" (D-213, D-216): what teammates need from the person, from
 * the Inbox's Mentions and comments. Unread only, mentions before comments on
 * the person's designs, newest first within each, at most five. Pure: seeing
 * them here never marks anything read; only the row's own Mark as read does,
 * one item at a time.
 */

export const FOR_YOU_LIMIT = 5;

const isMention = (item: InboxItem): boolean => item.kind === 'message-mention' || item.kind === 'comment-mention';

export function forYouItems(items: readonly InboxItem[], limit = FOR_YOU_LIMIT): InboxItem[] {
  return items
    .filter((item) => item.unread)
    .sort((a, b) => (isMention(a) === isMention(b) ? b.createdAt - a.createdAt : isMention(a) ? -1 : 1))
    .slice(0, limit);
}

/** Where Open goes: a comment opens the design at it; a message mention opens its conversation in the Inbox. */
export function forYouHref(item: InboxItem): string {
  if (item.kind === 'message-mention') return `/inbox?c=${encodeURIComponent(item.conversationId)}`;
  const query = new URLSearchParams({ design: `${item.ownerId}.${item.projectId}`, comment: item.id });
  return `/studio?${query.toString()}`;
}

/** Where it happened: the design's name, or the conversation's. */
export function forYouPlace(item: InboxItem): string {
  if (item.kind !== 'message-mention') return item.designName;
  if (item.conversationKind === 'team') return 'Team chat';
  if (item.conversationKind === 'direct') return 'Direct message';
  return item.conversationTitle;
}

/** What happened, in a few words: "mentioned you", "commented on your design". */
export function forYouWhat(item: InboxItem): string {
  return item.kind === 'comment-on-yours' ? 'commented on your design' : 'mentioned you';
}
