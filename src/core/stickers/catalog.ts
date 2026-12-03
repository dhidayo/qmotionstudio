import type { StickerCategory, StickerInfo } from './types';
import { STICKER_INFO } from './manifest';

/**
 * The sticker library (D-158), in picker order. Each entry's art lives in the
 * file for its category. Ids are permanent — projects store them — so a
 * sticker is never renamed, only added; an id this build does not know draws
 * nothing rather than failing.
 *
 * What is here is what the picker, the inspector and the layout read at
 * once, from a manifest written from the art files. The art downloads by
 * category when a design first needs it, and the renderer reads it from
 * src/core/art (D-180).
 */
export const STICKERS: readonly StickerInfo[] = STICKER_INFO;

export const STICKER_CATEGORIES: readonly StickerCategory[] = ['Social', 'Reactions', 'Badges', 'Pointers'];

const BY_ID = new Map<string, StickerInfo>(STICKERS.map((def) => [def.id, def]));

export function stickerDef(id: string): StickerInfo | undefined {
  return BY_ID.get(id);
}
