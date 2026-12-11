import { useEffect, useSyncExternalStore } from 'react';
import { applyBrandKit, loadKitTemplates } from '@/brand/applyKit';
import type { BrandKit } from '@/brand/kit';
import { activeKit, newDesignKit, readKits, subscribeKits, type KitState } from '@/brand/kitStore';
import type { MediaStore } from '@/media/store';
import { restoreMedia } from '@/persist/media';
import { useEditor } from '@/state/store';
import { loadSceneTemplate } from '@/templates/registry';
import { useMediaStore } from '@/ui/media/MediaProvider';

const NONE: KitState = { kits: [], active: null, forNew: false };

/** The kits on this device, kept in step with every change (D-196). */
export function useBrandKits(): KitState {
  return useSyncExternalStore(subscribeKits, readKits, () => NONE);
}

export function useActiveKit(): BrandKit | null {
  return activeKit(useBrandKits());
}

/**
 * The kit on the open design, every scene of it, as one undo step: its logo
 * brought in from this device first, and each scene's design loaded so its
 * fonts know which words are headlines. Says what happened.
 */
export async function applyKitToDesign(kit: BrandKit, store: MediaStore): Promise<string> {
  let usable = kit;
  const logoId = kit.logo?.mediaId ?? null;
  if (logoId !== null) {
    const { missing } = await restoreMedia(store, [logoId]);
    if (missing.length > 0) usable = { ...kit, logo: null };
  }
  const { project, dispatch } = useEditor.getState();
  const templates = await loadKitTemplates(project, loadSceneTemplate);
  dispatch(applyBrandKit(usable, templates));
  const scenes = project.scenes.length;
  if (usable !== kit) return `“${kit.name}” is on, without its logo: the picture is not on this device. Add it again in Brand kits.`;
  return scenes > 1 ? `“${kit.name}” is on all ${scenes} scenes. Undo takes it off.` : `“${kit.name}” is on. Undo takes it off.`;
}

/**
 * Keeps the logo of the kit new designs arrive in decoded and ready, so a
 * design picked from the library shows it at once (D-196).
 */
export function BrandKitMedia(): null {
  const store = useMediaStore();
  const state = useBrandKits();
  const logo = state.forNew ? newDesignKit()?.logo?.mediaId ?? null : null;
  useEffect(() => {
    if (logo === null) return;
    void restoreMedia(store, [logo]).catch((error: unknown) => {
      console.error('Could not load the brand kit’s logo.', error);
    });
  }, [logo, store]);
  return null;
}
