import { describe, expect, it } from 'vitest';
import { getLimits } from '@/entitlements';
import { TEMPLATE_MANIFEST } from '../manifest';
import { VIDEO_PURPOSES, purposeOf } from '../purpose';
import { AD_FILMS } from './films';

/**
 * The Video library (D-182): "the templates on Video are not much. I need
 * more templates." These hold the films to being real stories, mostly told
 * in photographs, and the groups to having more than one film each.
 */

const D182 = AD_FILMS.filter((film) => /^(social|news)-|^promo-(new-in|menu-special|property|grand-opening|review-reel|app-tour|event-recap)$/.test(film.id));

describe('the films added in D-182', () => {
  it('number at least sixteen, at least half of them with photographs', () => {
    expect(D182.length).toBeGreaterThanOrEqual(16);
    const withPhotos = D182.filter((film) => film.scenes.some((scene) => (scene.photoCount ?? 0) > 0));
    expect(withPhotos.length * 2).toBeGreaterThanOrEqual(D182.length);
  });

  it('cover social, business and news', () => {
    const categories = new Set(D182.map((film) => film.category));
    for (const category of ['Social Stories', 'News Films', 'Business Promos']) expect(categories).toContain(category);
  });

  it.each(D182.map((film) => [film.id, film] as const))('%s is a story: 3–6 beats, 8 seconds to the free length, free', (_id, film) => {
    expect(film.scenes.length).toBeGreaterThanOrEqual(3);
    expect(film.scenes.length).toBeLessThanOrEqual(6);
    expect(film.defaultDurationMs).toBeGreaterThanOrEqual(8_000);
    // Within the free video length (D-183: 30 seconds), at the calmer default pace.
    expect(film.defaultDurationMs).toBeLessThanOrEqual(getLimits('free', 'motionAd').maxDurationMs);
    expect(film.tier).toBe('free');
    // No two beats in a row are the same scene: each beat moves the story on.
    for (let i = 1; i < film.scenes.length; i++) expect(film.scenes[i]?.templateId).not.toBe(film.scenes[i - 1]?.templateId);
    // Varied transitions: more than one kind in a film of four or more beats.
    const kinds = new Set(film.scenes.slice(1).map((scene) => `${scene.transitionIn?.kind}:${scene.transitionIn && 'direction' in scene.transitionIn ? scene.transitionIn.direction : ''}`));
    if (film.scenes.length >= 4) expect(kinds.size).toBeGreaterThan(1);
  });

  it('write sample copy, not placeholders', () => {
    for (const film of D182) {
      for (const scene of film.scenes) {
        for (const text of Object.values(scene.texts ?? {})) {
          expect(text, film.id).not.toMatch(/lorem|ipsum|todo|xxx/i);
          expect(text.trim().length, film.id).toBeGreaterThan(0);
        }
      }
    }
  });
});

describe('video groups (D-182)', () => {
  it('hold at least two films each, so no heading opens on a single card', () => {
    const films = TEMPLATE_MANIFEST.filter((t) => t.kind === 'ad' && t.listed !== false);
    for (const purpose of VIDEO_PURPOSES) {
      expect(films.filter((t) => purposeOf(t) === purpose).length, purpose).toBeGreaterThanOrEqual(2);
    }
  });
});
