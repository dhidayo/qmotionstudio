import type { Project } from '@/document/types';
import { decodeImage } from './image/decode';
import type { MediaStore } from './store';

import { sampleMediaId, sampleNameOf, SAMPLE_NAMES, type SampleName } from './sampleNames';

/**
 * The bundled sample photographs (§8.1's "Try sample photos"): fetching and
 * decoding them. What they are — names, sets, shapes, descriptions — is in
 * sampleNames.ts, and which design shows which is templates/samplePhotos.ts
 * (D-184).
 *
 * Real photography, sized and encoded from `assets/samples/` by
 * `npm run samples` (D-049, D-184). Provenance and the prompts that produced
 * them are recorded in assets/samples/PROVENANCE.md and SHOT-LIST.md.
 */

export {
  B_STAND_INS,
  isLiveSample,
  isSampleId,
  LEGACY_SAMPLES,
  liveSample,
  SAMPLE_DESCRIPTIONS,
  SAMPLE_NAMES,
  SAMPLE_SHAPES,
  sampleMediaId,
  sampleNameOf,
  SET_A,
  SET_B,
  SET_C,
  type SampleName,
  type SampleShape,
} from './sampleNames';

export function sampleUrl(name: SampleName): string {
  return `/samples/${name}.webp`;
}

/**
 * The samples a project shows — on its scenes' photo spots and as photos on
 * top — once each, sorted. What the editor fetches for the document it is
 * showing, and what a live library preview fetches for its trial copy (D-160).
 */
export function sampleNamesIn(project: Project): readonly SampleName[] {
  const names = new Set<SampleName>();
  for (const scene of project.scenes) {
    for (const photo of scene.inputs.photos) {
      const name = sampleNameOf(photo.mediaId);
      if (name) names.add(name);
    }
  }
  for (const overlay of project.overlays) {
    // Text, and anything else drawn without a picture, has no media to fetch.
    if (!('mediaId' in overlay.content)) continue;
    const name = sampleNameOf(overlay.content.mediaId);
    if (name) names.add(name);
  }
  return [...names].sort();
}

/**
 * Loads samples into the media store.
 *
 * Fetched on demand rather than bundled, and — since D-049 made these real
 * photographs — only the ones a document actually references. The full set is
 * well over two megabytes; a design shows the few its spots need, from the set
 * that fits its purpose (D-184), and fetching the rest on the chance that
 * someone presses "Try sample photos" would be megabytes spent on a maybe. A
 * film expands to reference more, and this runs again for the ones that are
 * new.
 *
 * Already-loaded samples are skipped, so calling this repeatedly is cheap.
 */
export async function loadSamples(
  store: MediaStore,
  options: { artboardLongestEdge: number; names?: readonly SampleName[] },
): Promise<void> {
  const names = options.names ?? SAMPLE_NAMES;

  await Promise.all(
    names.map(async (name) => {
      const id = sampleMediaId(name);
      if (store.has(id)) return;

      const response = await fetch(sampleUrl(name));
      if (!response.ok) {
        // §16: never swallow. A missing sample means `npm run samples` has not
        // been run, which is a setup problem worth saying out loud.
        throw new Error(
          `Sample "${name}" is missing (${response.status}). Run \`npm run samples\` to generate it.`,
        );
      }

      const entry = await decodeImage(await response.blob(), {
        id,
        name,
        artboardLongestEdge: options.artboardLongestEdge,
        use: 'preview',
      });
      store.set(entry);
    }),
  );
}
