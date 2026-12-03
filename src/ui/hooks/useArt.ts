import { useEffect, useState } from 'react';
import { artGroupLoaded, loadArt, type ArtGroup } from '@/core/art/load';
import { useEditor } from '@/state/store';
import { saveAndReload } from '@/ui/shell/reload';
import { designFailureMessage, isChunkLoadError } from '@/ui/shell/failures';

/**
 * The interface's side of drawing effects and stickers on demand (D-180,
 * src/core/art/load.ts).
 */

let said = false;

/**
 * Says that an effect's or a sticker's drawing did not download, with Reload
 * (D-171) — once: the artboard, a library preview and a picker tile all
 * waiting on the same download would otherwise say it three times. What was
 * waiting for it stays as it was rather than drawing without it.
 */
export function sayArtFailed(error: unknown): void {
  console.error('Could not load the drawing for an effect or a sticker.', error);
  if (said) return;
  said = true;
  useEditor.getState().showToast(designFailureMessage(error), {
    sticky: true,
    urgent: true,
    ...(isChunkLoadError(error) ? { action: { label: 'Reload', run: () => { saveAndReload(useEditor.getState().project); } } } : {}),
  });
}

/**
 * Whether these groups' drawing is here, fetching it if not. True at once
 * for art already here, so a tile whose art has arrived draws in its first
 * frame; false until it lands otherwise, while the tile draws nothing.
 */
export function useArtLoaded(groups: readonly ArtGroup[]): boolean {
  const key = groups.join(',');
  const here = groups.every(artGroupLoaded);
  const [, arrived] = useState(0);
  useEffect(() => {
    if (here) return;
    let live = true;
    loadArt(key.split(',').filter((group) => group.length > 0) as ArtGroup[])
      .then(() => { if (live) arrived((n) => n + 1); })
      .catch(sayArtFailed);
    return () => { live = false; };
  }, [key, here]);
  return here;
}
