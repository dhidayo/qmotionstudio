import { GROUP_MEMBERS_MAX, cleanGroupName } from './rules';

/**
 * The New group and Edit group form's rules (D-211), pure so they are tested
 * without a page: what is wrong with a draft, and the smallest change to send.
 */

export type GroupDraft = { readonly name: string; readonly memberIds: readonly string[] };

/** What stops the draft being saved, in the form's words, or null. */
export function draftProblem(draft: GroupDraft): string | null {
  const name = cleanGroupName(draft.name);
  if (!name.ok) return name.message;
  if (draft.memberIds.length === 0) return 'Choose at least one person for the group.';
  if (draft.memberIds.length > GROUP_MEMBERS_MAX) return `A group can have up to ${String(GROUP_MEMBERS_MAX)} people.`;
  return null;
}

/** Only what changed from the group as it was; null when nothing did. */
export function groupPatch(before: GroupDraft, after: GroupDraft): { name?: string; memberIds?: string[] } | null {
  const patch: { name?: string; memberIds?: string[] } = {};
  const name = cleanGroupName(after.name);
  if (name.ok && name.name !== before.name) patch.name = name.name;
  const was = new Set(before.memberIds);
  const now = new Set(after.memberIds);
  if (was.size !== now.size || [...now].some((id) => !was.has(id))) patch.memberIds = [...now];
  return Object.keys(patch).length === 0 ? null : patch;
}

/**
 * The note under the people when a manager is about to put themselves in a
 * group they are not in: they will read it, and its people will be told.
 */
export function selfAddNote(meId: string, before: readonly string[], after: readonly string[]): string | null {
  if (before.includes(meId) || !after.includes(meId)) return null;
  return 'Adding yourself lets you read this group’s messages. Its people will see “added themselves to the group”, and it is recorded.';
}

/**
 * What leaving a group does, said before it is done (D-227). `others` is how
 * many other people are in it: the last to leave is told the group stays.
 */
export function leaveWords(title: string, others: number): { readonly question: string; readonly detail: readonly string[] } {
  const detail = [
    'You will stop getting its messages, and it leaves your Inbox.',
    'Your earlier messages stay in the group, and its people will see that you left.',
    'Someone who manages the group, your team’s owner or an admin, can add you back.',
  ];
  if (others === 0) detail.push('You are the last person in it. The group stays for your team’s owner and admins to add people to or delete.');
  return { question: `Leave “${title}”?`, detail };
}

/** Said once someone has left a group, for everyone and for screen readers. */
export const leftWords = (title: string): string => `You left “${title}”.`;
