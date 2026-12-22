import type { Aspect } from '@/core/types';

/**
 * Each frame shape's name and where it is posted (D-191): the one place they
 * are written down. Export's Sizes, the phone's Frame shape sheet, the
 * studio's shape box and new designs' names ("Story, 19 Dec", D-219) all
 * read it. Free of imports, so the site's pages can use it without the
 * templates or the editor; ./sizes.ts re-exports it with the rest.
 */

export type CaptionPlatform = 'X' | 'Instagram' | 'TikTok' | 'LinkedIn';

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

