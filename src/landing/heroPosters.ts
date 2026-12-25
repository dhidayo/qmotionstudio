/**
 * A design's still picture as the landing page shows it (public/thumbs). `?v=` is THUMBS_REVISION
 * (templates/manifest.ts), written out so the page's first chunk does not load the manifest.
 */
export const THUMB = (id: string, aspect: string): string => `/thumbs/${id}.${aspect.replace(':', 'x')}.webp?v=7`;

/**
 * The hero's two stills (D-236). The tall one is the first screen's largest
 * picture, so both are fetched from the start beside the page's code
 * (index.html's `hero-preload`, applied by public/route-boot.js on the
 * landing page only), not after the page has drawn and asked for them.
 */
export const HERO_POSTERS = {
  tall: THUMB('flow-polaroid-pass', '9:16'),
  square: THUMB('tn-youtube-bold', '1:1'),
} as const;
