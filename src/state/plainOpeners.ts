import type { Aspect } from '@/core/types';

/** The browser key that asks for plain openers; see `plainOpeners`. */
export const PLAIN_OPENERS_KEY = 'ms.opener';

/** The frame of the video a first visit opens on: upright, as most social video is (D-234). */
export const FIRST_VIDEO_ASPECT: Aspect = '9:16';

/**
 * Plain openers, as before D-234, for the browser tests: on the development
 * server only, when this browser keeps `ms.opener` = `plain`, a first visit
 * opens the workspace's own starter and a new design opens without a template
 * picked at random, so a test sees the same design every time. A build never
 * reads the key.
 */
export function plainOpeners(): boolean {
  if (!import.meta.env.DEV) return false;
  try { return localStorage.getItem(PLAIN_OPENERS_KEY) === 'plain'; } catch { return false; }
}
