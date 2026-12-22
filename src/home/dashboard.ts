import type { TeamDesignSummary } from '@/cloud/teamDesigns';
import type { InboxItem } from '@/messages/rules';
import type { HomeDesign } from './designs';

/**
 * Home's dashboard (D-229): the greeting, the filter chips over "Recent
 * designs", and the words for the phone's "new mentions" strip. Pure, with the
 * clock and the facts passed in, so each rule is tested on its own.
 */

/* ── The greeting ──────────────────────────────────────────────────────── */

export type PartOfDay = 'morning' | 'afternoon' | 'evening';

/** Morning from 5 until noon, afternoon until 6 pm, evening after that and through the night. */
export function partOfDay(hour: number): PartOfDay {
  if (hour >= 5 && hour < 12) return 'morning';
  if (hour >= 12 && hour < 18) return 'afternoon';
  return 'evening';
}

/** "Good morning, Grace", or "Good morning" when there is no name to use. */
export function greeting(hour: number, first: string): string {
  const words = `Good ${partOfDay(hour)}`;
  const name = first.trim();
  return name === '' ? words : `${words}, ${name}`;
}

/* ── Recent designs and its chips ──────────────────────────────────────── */

/*
 * Starred designs (favourites) are not on this branch. When they land, add
 * 'starred' to RecentChip and CHIP_LABEL ("Starred"), to `chipsFor` after
 * 'all', to `designsLink` as `?view=starred`, to EMPTY, and a case in
 * `recentItems` that keeps the person's starred designs.
 */
export type RecentChip = 'all' | 'images' | 'videos' | 'shared';

export const CHIP_LABEL: Readonly<Record<RecentChip, string>> = {
  all: 'All',
  images: 'Images',
  videos: 'Videos',
  shared: 'Shared with team',
};

/** Two rows of four on a computer; a phone shows the first six. */
export const RECENT_LIMIT = 8;

/** The chips this person has: "Shared with team" only for someone on a team. */
export function chipsFor(onTeam: boolean): RecentChip[] {
  return onTeam ? ['all', 'images', 'videos', 'shared'] : ['all', 'images', 'videos'];
}

export type RecentItem =
  | { readonly kind: 'own'; readonly design: HomeDesign }
  | { readonly kind: 'team'; readonly design: TeamDesignSummary };

/**
 * What a chip shows, newest first. Images and Videos are the person's own
 * designs whose kind this device knows; a design kept only in the account
 * has no summary here, so its kind is unknown and it shows under All only.
 * Shared with team is the team's shared designs, the person's own included.
 */
export function recentItems(
  chip: RecentChip,
  designs: readonly HomeDesign[],
  team: readonly TeamDesignSummary[],
  limit = RECENT_LIMIT,
): RecentItem[] {
  if (chip === 'shared') {
    return [...team]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, limit)
      .map((design) => ({ kind: 'team', design }));
  }
  const mode = chip === 'images' ? 'showcase' : chip === 'videos' ? 'motionAd' : null;
  return designs
    // The kind from this device, else from the account (D-221).
    .filter((design) => mode === null || (design.summary?.mode ?? design.account?.mode) === mode)
    .slice(0, limit)
    .map((design) => ({ kind: 'own', design }));
}

/** "See all in Designs": the library (D-219) opened at the same filter, in its own address words. */
export function designsLink(chip: RecentChip): string {
  switch (chip) {
    case 'all': return '/designs';
    case 'images': return '/designs?kind=image';
    case 'videos': return '/designs?kind=video';
    case 'shared': return '/designs?view=shared';
  }
}

/** Each chip's empty state: what is missing, and the one thing to do about it. */
export const EMPTY: Readonly<Record<RecentChip, { readonly words: string; readonly action: string; readonly href: string }>> = {
  all: { words: 'No designs yet.', action: 'New image', href: '/studio?new=image' },
  images: { words: 'No images yet.', action: 'New image', href: '/studio?new=image' },
  videos: { words: 'No videos yet.', action: 'New video', href: '/studio?new=video' },
  shared: { words: 'Nothing is shared with your team yet. Share a design from its menu in the studio.', action: 'Open the studio', href: '/studio' },
};

/* ── The phone's strip ─────────────────────────────────────────────────── */

const isMention = (item: InboxItem): boolean => item.kind === 'message-mention' || item.kind === 'comment-mention';

/** "2 new mentions", "3 new mentions and comments"; null when nothing is new. */
export function forYouStrip(items: readonly InboxItem[]): string | null {
  const fresh = items.filter((item) => item.unread);
  if (fresh.length === 0) return null;
  const n = String(fresh.length);
  const all = fresh.every(isMention);
  if (fresh.length === 1) return all ? '1 new mention' : '1 new comment';
  if (all) return `${n} new mentions`;
  if (!fresh.some(isMention)) return `${n} new comments`;
  return `${n} new mentions and comments`;
}
