import { ELEMENT_EFFECT_INFO, FRAME_EFFECT_INFO } from './manifest';
import type { ElementEffectInfo, FrameEffectInfo } from './types';

/**
 * The effect library, in one list per kind (D-100).
 *
 * Ids are stored in documents, so they are permanent: rename an effect's
 * `name` freely, never its `id`. An id the catalogue no longer knows draws
 * nothing rather than throwing — a project saved with an effect that has
 * since been retired still opens.
 *
 * What is here is what the editor reads at once: names, categories, settings
 * and timings, from a manifest written from the effects' own files. Their
 * drawing downloads by category when a design first needs it, and the
 * renderer reads it from src/core/art (D-180).
 */

export const FRAME_EFFECTS: readonly FrameEffectInfo[] = FRAME_EFFECT_INFO;

export const ELEMENT_EFFECTS: readonly ElementEffectInfo[] = ELEMENT_EFFECT_INFO;

const frameById = new Map(FRAME_EFFECTS.map((def) => [def.id, def]));
const elementById = new Map(ELEMENT_EFFECTS.map((def) => [def.id, def]));

export function frameEffect(id: string): FrameEffectInfo | undefined {
  return frameById.get(id);
}

export function elementEffect(id: string): ElementEffectInfo | undefined {
  return elementById.get(id);
}

/** A name for any effect id, for labels on the timeline and in lists. */
export function effectName(id: string): string {
  return frameById.get(id)?.name ?? elementById.get(id)?.name ?? id;
}
