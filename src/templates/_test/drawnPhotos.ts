import { projectDesign, safeBox } from '@/core/render/bounds';
import type { TextMeasureContext } from '@/core/text/layout';
import type { Aspect, Layer } from '@/core/types';
import type { PhotoInput, Scene } from '@/document/types';
import { createBuildContext } from '../buildContext';
import type { SceneTemplate } from '../schema';

/**
 * What a design actually draws from a scene's photos (D-185) — for tests only.
 *
 * A design may draw one spot's photograph more than once without showing it
 * twice: as the slices of a card that breaks apart, a reflection, the faces
 * of a slot reel, the copy of a marquee row that wraps. What a person sees as
 * the same picture twice is a design with fewer spots than places, cycling
 * round them: six people from four spots. That is what `cycles` finds. Given
 * one spot more, such a design hands a place it was filling with an earlier
 * spot's photograph to the new one, so the earlier spots are drawn less;
 * a design that draws each spot once in its own place draws them just as
 * often as before.
 */

const MEASURE: TextMeasureContext = { font: '', letterSpacing: '', textBaseline: 'alphabetic', measureText: (t: string) => ({ width: t.length * 10 }) };

function collect(layers: readonly Layer[], out: string[]): void {
  for (const layer of layers) {
    if (layer.type === 'image' || layer.type === 'video') out.push(layer.props.mediaId);
    if (layer.type === 'group' || layer.type === 'mask') collect(layer.children, out);
  }
}

/** Every image layer's photograph, in the order the design builds them. */
export function drawnIds(template: SceneTemplate, scene: Scene, aspect: Aspect, photos: readonly PhotoInput[] = scene.inputs.photos): string[] {
  const design = projectDesign(aspect);
  const ctx = createBuildContext({ design, safe: safeBox(design), palette: scene.inputs.look.palette, durationMs: scene.durationMs, measureContext: MEASURE });
  const out: string[] = [];
  collect(template.build({ ...scene.inputs, photos }, ctx), out);
  return out;
}

/** Whether the design fills some place with a spot it has already drawn, though it has room for another (see above). */
export function cycles(template: SceneTemplate, scene: Scene, aspect: Aspect): boolean {
  const photos = scene.inputs.photos;
  if (photos.length === 0 || photos.length >= template.photoSlots.max) return false;
  const probe: PhotoInput = { mediaId: '__probe__', frame: '3:4', sizeMode: 'template', sizePct: 100, cropMode: 'template' };
  const own = new Set(photos.map((p) => p.mediaId));
  const count = (ids: readonly string[]): number => ids.filter((id) => own.has(id)).length;
  return count(drawnIds(template, scene, aspect, [...photos, probe])) < count(drawnIds(template, scene, aspect));
}
