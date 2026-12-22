import type { Aspect } from '@/core/types';
import type { Project } from '@/document/types';
import { summaryFor } from '@/templates/manifest';
import { fileStem } from './config';

/**
 * One design, every frame size (D-191).
 *
 * The owner: "Resize for every platform: one design, four frame sizes;
 * caption copied for the share sheet." Export lists each frame shape with the
 * places it suits, and saves the design in as many of them as are ticked.
 * The project keeps the shape it is edited in; the other sizes are the same
 * document drawn in another frame, exactly as the frame shape switch draws it.
 *
 * The one place a shape's name and its platforms are written down: Export's
 * Sizes and the phone's Frame shape sheet both read it, so the two never
 * describe a shape differently.
 */

export type FrameSize = {
  /** A short name for the shape. */
  readonly name: string;
  /** Where it is posted, in plain words. */
  readonly platforms: string;
  /** The platforms whose caption limits apply to a post in this shape. */
  readonly captionPlatforms: readonly CaptionPlatform[];
};

export const FRAME_SIZES: Readonly<Record<Aspect, FrameSize>> = {
  '9:16': { name: 'Story', platforms: 'Reels, TikTok, Shorts, Stories', captionPlatforms: ['Instagram', 'TikTok'] },
  '4:5': { name: 'Portrait', platforms: 'Instagram and Facebook feed', captionPlatforms: ['Instagram'] },
  '1:1': { name: 'Square', platforms: 'Instagram, LinkedIn, Facebook posts', captionPlatforms: ['Instagram', 'LinkedIn'] },
  '16:9': { name: 'Wide', platforms: 'YouTube, X, LinkedIn video', captionPlatforms: ['X', 'LinkedIn'] },
  '4:3': { name: 'Classic', platforms: 'Slides, blog posts', captionPlatforms: [] },
};

/** The order Export lists them in: the tall shapes people post most first. It never changes, so rows never jump. */
export const SIZE_ORDER: readonly Aspect[] = ['9:16', '4:5', '1:1', '16:9', '4:3'];

// ── Captions ────────────────────────────────────────────────────────────────

export type CaptionPlatform = 'X' | 'Instagram' | 'TikTok' | 'LinkedIn';

/**
 * The longest caption each platform takes, in characters, strictest first.
 * Each limit's source is noted beside `SHARE_TARGETS` in `src/share/targets.ts` (D-225).
 */
export const CAPTION_LIMITS: Readonly<Record<CaptionPlatform, number>> = {
  X: 280,
  Instagram: 2_200,
  TikTok: 2_200,
  LinkedIn: 3_000,
};

export const CAPTION_PLATFORMS: readonly CaptionPlatform[] = ['X', 'Instagram', 'TikTok', 'LinkedIn'];

/** Characters as a person counts them: an emoji, a flag or an accented letter is one, not two. */
export function captionLength(caption: string): number {
  if (typeof Intl.Segmenter !== 'function') return Array.from(caption).length;
  let count = 0;
  for (const _ of new Intl.Segmenter('en-GB', { granularity: 'grapheme' }).segment(caption)) count += 1;
  return count;
}

/** The platforms of the ticked sizes, each once, strictest first. */
export function captionPlatformsFor(aspects: readonly Aspect[]): readonly CaptionPlatform[] {
  const wanted = new Set(aspects.flatMap((aspect) => FRAME_SIZES[aspect].captionPlatforms));
  return CAPTION_PLATFORMS.filter((platform) => wanted.has(platform));
}

export type CaptionWarning = { readonly platform: CaptionPlatform; readonly limit: number; readonly over: number };

/** Each ticked size's platform whose limit the caption passes, and by how much. */
export function captionWarnings(caption: string, aspects: readonly Aspect[]): readonly CaptionWarning[] {
  const length = captionLength(caption);
  return captionPlatformsFor(aspects)
    .map((platform) => ({ platform, limit: CAPTION_LIMITS[platform], over: length - CAPTION_LIMITS[platform] }))
    .filter((warning) => warning.over > 0);
}

// ── Which sizes a design takes ──────────────────────────────────────────────

export type SizeAvailability =
  | { readonly aspect: Aspect; readonly available: true }
  | { readonly aspect: Aspect; readonly available: false; readonly reason: string };

/**
 * Whether each frame shape can be exported, by the designs' own word
 * (`supportedAspects`, §6.5): a design not made for a shape is not offered in
 * it, with the design named. The shape being edited is always offered, since
 * it is the one on screen.
 */
export function sizeAvailability(project: Project, aspect: Aspect): SizeAvailability {
  if (aspect === project.aspect) return { aspect, available: true };
  for (const scene of project.scenes) {
    const summary = summaryFor(scene.templateId);
    if (summary === undefined || summary.supportedAspects.includes(aspect)) continue;
    return { aspect, available: false, reason: `${summary.name} is not made for this shape.` };
  }
  return { aspect, available: true };
}

/** `my-post-9x16.mp4`: the shape in the name, so two sizes of one video never overwrite each other. */
export function sizedFileName(projectName: string, aspect: Aspect, extension: string): string {
  return `${fileStem(projectName)}-${aspect.replace(':', 'x')}.${extension}`;
}
