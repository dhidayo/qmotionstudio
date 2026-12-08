import type { LogoSettings, Scene } from '@/document/types';
import {
  DEFAULT_LOOK,
  emptySceneInputs,
  newId,
  dealPhotos,
} from '@/document/defaults';
import { lookPreset, withLookPreset } from './_shared/look';
import { loadSceneTemplate } from './registry';
import { beatSamples } from './samplePhotos';
import type { AdTemplate } from './schema';

/**
 * Expanding an ad template into scenes (D-013).
 *
 * §7 gives a Motion Ad template a `scenes: SceneTemplateRef[]` array rather
 * than a `build()`. It is not a second kind of drawable: it is a recipe that
 * produces ordinary `Scene` documents, which the renderer then treats exactly
 * like the one scene Showcase mode edits. The ad template is not consulted
 * again after this — the user is free to retime a beat, swap a template or
 * delete a scene, and nothing snaps back.
 *
 * This runs once, when the template is picked, and never in the render loop.
 */

export type ExpandOptions = {
  /** Photos to deal out across the beats. Defaults to the film's own samples (D-184). */
  readonly photoIds?: readonly string[];
  /**
   * The person's logo, put on every beat (D-098). The ad's own palette still
   * applies — it is part of the design being chosen — but a logo is theirs,
   * and losing it on every template change meant re-adding it every time.
   */
  readonly logo?: LogoSettings;
};

export async function expandAdTemplate(
  template: AdTemplate,
  options: ExpandOptions = {},
): Promise<Scene[]> {
  const own = options.photoIds?.length ? options.photoIds : null;

  // Sub-templates are loaded here rather than during the render: the expansion
  // needs each one's photo slot defaults, and the renderer is about to need
  // their build() anyway, so paying for both fetches at once avoids a beat of
  // blank frames when the playhead first reaches scene four.
  const subTemplates = await Promise.all(
    template.scenes.map((ref) => loadSceneTemplate(ref.templateId)),
  );

  // The film's look (D-121): its palette and the ground it sits on.
  const preset = template.paletteId === undefined ? undefined : lookPreset(template.paletteId);
  const look = preset ? withLookPreset(DEFAULT_LOOK, preset) : DEFAULT_LOOK;

  // A cursor across the photo pool rather than a reset per scene: consecutive
  // beats showing the same photograph is the single thing that makes an
  // auto-filled ad look broken. The samples keep one cursor for each list
  // they are dealt from (D-184): the film's own set, and the headshots its
  // portrait beats take.
  let cursor = 0;
  const sampleCursors = new Map<string, number>();

  return template.scenes.map((ref, index) => {
    const sub = subTemplates[index];
    if (!sub) throw new Error(`expandAdTemplate: "${ref.templateId}" did not resolve.`);

    const count = Math.max(
      sub.photoSlots.min,
      Math.min(ref.photoCount ?? sub.photoSlots.default, sub.photoSlots.max),
    );

    /*
     * The person's photos once each per beat, samples in the spots left over
     * (D-152) — repeats filled every spot, leaving "Add photo" nowhere to go.
     * The next beat opens on the next photograph, never the same first one.
     */
    /*
     * Samples (D-184) come from the film's set — set A for a social film, B
     * for a shop's, C's scenes for news — except on a beat whose design sets
     * portraits beside names, which takes the headshots. The cursor runs on
     * through the list, so a beat of up to ten spots never shows one twice
     * and the next beat opens on a picture this one did not.
     */
    const samples = beatSamples(template.id, ref.templateId);
    let photos;
    if (own !== null) {
      photos = dealPhotos(own, count, cursor, samples);
      const used = Math.min(count, own.length);
      cursor += used === own.length ? 1 : used;
    } else {
      const key = samples.join(',');
      const start = sampleCursors.get(key) ?? 0;
      photos = Array.from({ length: count }, (_, i) => {
        const mediaId = samples[(start + i) % samples.length] ?? samples[0] ?? '';
        return { mediaId, frame: '3:4' as const, sizeMode: 'template' as const, sizePct: 100, cropMode: 'template' as const };
      });
      sampleCursors.set(key, start + count);
    }

    const scene: Scene = {
      id: newId('scn'),
      templateId: ref.templateId,
      durationMs: ref.durationMs,
      // D-004 again: the first beat has nothing to transition from.
      transitionIn: index === 0 ? null : ref.transitionIn,
      inputs: {
        ...emptySceneInputs(),
        photos,
        texts: { ...ref.texts },
        look,
        ...(options.logo ? { logo: options.logo } : {}),
      },
    };
    return scene;
  });
}

/** Total run time of an ad template, with D-004's overlaps taken out. */
export function adDurationMs(template: AdTemplate): number {
  return template.scenes.reduce((total, ref, i) => {
    const overlap = i === 0 || ref.transitionIn === null || ref.transitionIn.kind === 'cut'
      ? 0
      : ref.transitionIn.durationMs;
    return total + ref.durationMs - overlap;
  }, 0);
}
