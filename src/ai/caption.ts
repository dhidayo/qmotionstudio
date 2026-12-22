import type { Aspect } from '@/core/types';
import { CAPTION_LIMITS, captionPlatformsFor, captionWarnings } from '@/export/sizes';

/**
 * A caption and its hashtags made ready to post (D-230), for the plans and
 * for "Write a caption" in Export. Apart from the plan's validator so Export
 * does not fetch the template catalogue with it.
 */

export const MAX_HASHTAGS = 8;
const MAX_HASHTAG_CHARS = 30;

/** Words cut to `max` characters at the last space, or mid-word only when there is no space at all. */
export function trimWords(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  if (max <= 0) return '';
  const cut = clean.slice(0, max + 1);
  const space = cut.lastIndexOf(' ');
  const out = space > 0 ? cut.slice(0, space) : clean.slice(0, max);
  return out.replace(/[\s,;:–—-]+$/u, '');
}

/** "#word" tags: letters, digits and underscores, each once, at most eight. */
export function cleanHashtags(tags: readonly unknown[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const tag of tags) {
    if (typeof tag !== 'string') continue;
    const word = tag.replace(/^#+/, '').replace(/[^\p{L}\p{N}_]/gu, '').slice(0, MAX_HASHTAG_CHARS);
    if (word.length === 0 || seen.has(word.toLowerCase())) continue;
    seen.add(word.toLowerCase());
    out.push(`#${word}`);
    if (out.length === MAX_HASHTAGS) break;
  }
  return out;
}

/**
 * The caption and its tags, within the strictest limit of the shape's
 * platforms (`captionWarnings`): the words are shortened, the tags kept.
 */
export function fitCaption(caption: unknown, hashtags: readonly unknown[], aspect: Aspect): string {
  const tags = cleanHashtags(hashtags).join(' ');
  const words = typeof caption === 'string' ? caption.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim() : '';
  const compose = (text: string): string => [text, tags].filter((part) => part.length > 0).join('\n\n');
  const limits = captionPlatformsFor([aspect]).map((platform) => CAPTION_LIMITS[platform]);
  const limit = Math.min(...limits, CAPTION_LIMITS.Instagram);
  let text = words;
  let full = compose(text);
  // Characters as a person counts them can be fewer than code units, so this only ever shortens enough.
  while (full.length > 0 && (captionWarnings(full, [aspect]).length > 0 || Array.from(full).length > limit)) {
    const room = Math.max(0, Array.from(text).length - Math.max(1, Array.from(full).length - limit));
    const next = trimWords(text, room);
    text = next.length < text.length ? next : text.slice(0, Math.max(0, text.length - 1));
    full = compose(text);
    if (text.length === 0) break;
  }
  return full;
}
