import type { Aspect } from '@/core/types';
import { FRAME_SIZES } from '@/export/frameSizes';
import type { ProjectMode } from './types';

/**
 * A design's name (D-099, D-219): the one set of rules for the studio's
 * title, its project list and the library's Rename, so a name typed in any
 * of them is cleaned the same way. Pure, and free of the editor, so the
 * site's pages (the library at `/designs`) can use it without loading it.
 *
 * A new design is named for what it is and when it was started, "Story,
 * 19 Dec" (an image) or "Story video, 19 Dec", in place of "Untitled image"
 * on every new design: twenty designs called "Untitled image" cannot be told
 * apart in a list.
 */

export const MAX_NAME = 80;

/** Trimmed, bounded, and never empty: a nameless design cannot be found again. */
export function cleanName(name: string, fallback = 'Untitled design'): string {
  const trimmed = name.trim().slice(0, MAX_NAME);
  return trimmed.length > 0 ? trimmed : fallback;
}

/** "Spring sale copy": what Make a copy calls the copy, within the limit. */
export function copyName(name: string): string {
  return `${name} copy`.slice(0, MAX_NAME);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

/** "19 Dec": the day, then the short month, in British order, on this device's calendar. */
export function shortDate(at: number): string {
  const date = new Date(at);
  return `${String(date.getDate())} ${MONTHS[date.getMonth()] ?? ''}`;
}

/** "Story" for an image, "Story video" for a video: the shape's own name (src/export/sizes.ts). */
export function designKind(mode: ProjectMode, aspect: Aspect): string {
  const shape = FRAME_SIZES[aspect].name;
  return mode === 'motionAd' ? `${shape} video` : shape;
}

/** A new design's name: "Story, 19 Dec", "Wide video, 3 Jan". */
export function defaultDesignName(mode: ProjectMode, aspect: Aspect, at: number): string {
  return cleanName(`${designKind(mode, aspect)}, ${shortDate(at)}`);
}

const KINDS: ReadonlySet<string> = new Set(
  (Object.keys(FRAME_SIZES) as Aspect[]).flatMap((aspect) => [designKind('showcase', aspect), designKind('motionAd', aspect)]),
);

/**
 * Whether `name` is still the name a design started on `createdAt` was
 * given, whatever its mode or shape now: changing the frame shape or the
 * mode does not rename it, so the name is still the one it was given.
 */
export function isDefaultName(name: string, createdAt: number): boolean {
  const comma = name.lastIndexOf(', ');
  if (comma < 0) return false;
  return KINDS.has(name.slice(0, comma)) && name.slice(comma + 2) === shortDate(createdAt);
}
