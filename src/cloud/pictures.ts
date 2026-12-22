import { ASPECTS, type Aspect } from '../core/types';
import { CLOUD_API } from './rules';

/**
 * Design pictures in the account (D-221), in one place for the studio and
 * the Worker. Pure and free of the DOM, so the server imports exactly what
 * the app checks against.
 *
 * The studio draws a small picture of each design after a save (D-214,
 * src/persist/picture.ts). Kept on the device only, a design opened on
 * another device showed an empty card; now the picture also goes to the
 * account, once each time it changes, so every device's list shows it.
 * The account's list also says each design's kind (Image or Video) and
 * shape, copied by the server from the document at each save.
 */

/** About 320 pixels wide is tens of kilobytes; this leaves room for a PNG from a browser that makes nothing else. */
export const CLOUD_PICTURE_MAX_BYTES = 512 * 1024;

export type CloudPictureType = 'image/webp' | 'image/jpeg' | 'image/png';
export const CLOUD_PICTURE_TYPES: readonly CloudPictureType[] = ['image/webp', 'image/jpeg', 'image/png'];

export function isCloudPictureType(type: string): type is CloudPictureType {
  return (CLOUD_PICTURE_TYPES as readonly string[]).includes(type);
}

export type DesignMode = 'showcase' | 'motionAd';

/** A design's kind and shape as the account keeps them; null when not known (saved before D-221, or not a value the studio makes). */
export type DesignLook = { readonly mode: DesignMode | null; readonly aspect: Aspect | null };

/** The kind and shape of a saved project, checked: only the values the studio makes are kept. */
export function lookOf(project: unknown): DesignLook {
  const p = typeof project === 'object' && project !== null ? project as Record<string, unknown> : {};
  const mode = p['mode'] === 'showcase' || p['mode'] === 'motionAd' ? p['mode'] : null;
  const aspect = typeof p['aspect'] === 'string' && (ASPECTS as readonly string[]).includes(p['aspect']) ? p['aspect'] as Aspect : null;
  return { mode, aspect };
}

/** Where a design's picture is: the person's own, or a team design's in its sharer's space (D-202). */
export function picturePath(projectId: string, ownerId?: string): string {
  return ownerId === undefined
    ? `${CLOUD_API}/projects/${encodeURIComponent(projectId)}/picture`
    : `${CLOUD_API}/team/${encodeURIComponent(ownerId)}/${encodeURIComponent(projectId)}/picture`;
}

/** A picture's address, own or a team design's: its answer keeps its own private caching (server/app.ts `finish`). */
export const PICTURE_PATH_PATTERN = /^\/api\/cloud\/(projects\/[A-Za-z0-9_-]{1,64}|team\/[A-Za-z0-9_-]{1,64}\/[A-Za-z0-9_-]{1,64})\/picture$/;
