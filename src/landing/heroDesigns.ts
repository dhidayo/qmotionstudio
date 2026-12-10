import type { SampleName } from '@/media/sampleNames';

/**
 * The two designs the landing page's hero plays (D-175), in the frame shape
 * each is shown in. Kept apart from the drawing code, which is a chunk of its
 * own, so the page, the tests and `npm run samples` can name them without
 * loading it.
 */
export const HERO_DESIGNS = [
  { templateId: 'flow-polaroid-pass', aspect: '9:16' },
  { templateId: 'tn-youtube-bold', aspect: '1:1' },
] as const;

/**
 * Warm, human and unlike each other (D-184): a party, the sea, a shop and
 * what it sells, a talk, a desk, a candle. Seven, because the polaroid pass
 * opens on seven prints (D-185) and must not show one twice; with four, three
 * of them came round again. Each design starts on a different one, so the two
 * pictures do not open on the same photograph.
 */
export const HERO_PHOTOS: readonly SampleName[] = [
  'a06-celebration-dance', 'a08-beach-friends', 'c07-shop-owner', 'b03-latte',
  'c06-conference-speaker', 'a07-creator-desk', 'b07-candle',
];

/**
 * How tall the hero's copy of each photograph is (D-186). The polaroid pass
 * draws a print at most 535 pixels tall (a 264×469 picture on a desktop, at
 * twice the screen), and a print is cropped to fill, so a photograph as wide
 * as 4:5 or wider needs exactly its height there; the thumbnail design needs
 * 220. A phone needs 400. So the hero fetches these, written beside the
 * samples by `npm run samples`, at 540 tall: 125KB for the seven, where the
 * full photographs the studio and exports draw are 404KB.
 */
export const HERO_PHOTO_HEIGHT = 540;

export function heroPhotoUrl(name: SampleName): string {
  return `/samples/hero/${name}.webp`;
}
