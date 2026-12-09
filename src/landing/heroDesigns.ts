/**
 * The two designs the landing page's hero plays (D-175), in the frame shape
 * each is shown in. Kept apart from the drawing code, which is a chunk of its
 * own, so the page and the tests can name them without loading it.
 */
export const HERO_DESIGNS = [
  { templateId: 'flow-polaroid-pass', aspect: '9:16' },
  { templateId: 'tn-youtube-bold', aspect: '1:1' },
] as const;
