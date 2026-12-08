import { describe, expect, it } from 'vitest';
import type { Aspect } from '@/core/types';
import { TEMPLATE_MANIFEST } from '../manifest';
import { loadSceneTemplate } from '../registry';
import { COVERAGE_ASPECTS, coverageFloor, measureCoverage, meetsFloor, type Coverage, type CoverageKind } from '../_test/focusCoverage';

/**
 * D-181: the photo in focus is bold. In every photo design and every shape a
 * phone or feed shows, the photo in focus at the library still, and at every
 * focus peak across the design's length, covers the floor's share of the
 * frame (`coverageFloor`): 70% of the width or 55% of the height, or for a
 * collage 55% of the width or 45% of the height.
 */

/** Arrangements of many photos, where the one in focus leads without hiding the rest. */
const COLLAGE = /^(ring-|mq-|tile-|halo-|depth-spotlight$|pd-lineup$|pd-finishes$|split-grid$)/;

type Allowed = { readonly ids: RegExp; readonly shapes?: readonly Aspect[]; readonly reason: string };

/** The designs held to less, each with why. Keep it short: an entry that no longer fails is an error. */
const ALLOWED: readonly Allowed[] = [
  { ids: /^(tn|bp)-/, reason: 'Covers are word-led: the headline must read at thumbnail size, so the photograph shares the frame with it.' },
  { ids: /^biz-(team|hiring|speakers|org-chart|logo-wall|testimonials|process-photos|project-board|how-it-works)$/, reason: 'Every photo is a portrait, logo or screen with its own name or words beside it, which a bold photo would cover.' },
  { ids: /^biz-(social-feed|webinar|case-studies)$/, reason: 'The photo sits inside a mock-up (a feed post, a webinar card, a case-study slide) drawn at the size of the real thing.' },
  { ids: /^kinetic-(quote|swap)$/, reason: 'Type-led: the photo is a portrait beside the quote, or a panel behind the swapping word.' },
  { ids: /^tl-(zigzag|spine|arc)$/, reason: 'Photos either side of the line, or above an arch: the neighbours\' labels and the curve bound the photo in focus.' },
  { ids: /^tl-(track|metro|focus|clothesline)$/, shapes: ['1:1', '16:9', '9:16'], reason: 'The line and every milestone\'s label stay in view across the frame, below or beside the photo in focus.' },
  { ids: /^pd-(spec-sheet|price-reveal|callouts)$/, reason: 'The specs, price or callouts sit beside or under the product, at a size that reads.' },
  { ids: /^pd-(unbox|turntable|lineup)$/, reason: 'The box and its flaps, the plinth or the shelves need room below and beside the products.' },
  { ids: /^split-grid$/, reason: 'A grid of before-and-after pairs side by side: no one photo leads.' },
];

const allowed = (id: string, aspect: Aspect): boolean => ALLOWED.some((a) => a.ids.test(id) && (a.shapes?.includes(aspect) ?? true));

const DESIGNS = TEMPLATE_MANIFEST.filter((t) => t.kind === 'scene' && t.listed !== false && t.photoSlots.max > 0);

const show = (c: Coverage): string => `${Math.round(c.w * 100)}% × ${Math.round(c.h * 100)}% at ${c.ms} ms`;

describe('D-181: the photo in focus is bold', () => {
  const failing = new Set<string>();

  for (const t of DESIGNS) {
    const kind: CoverageKind = COLLAGE.test(t.id) ? 'collage' : 'single';
    it(`${t.id} (${kind})`, async () => {
      const template = await loadSceneTemplate(t.id);
      const misses: string[] = [];
      for (const aspect of COVERAGE_ASPECTS) {
        if (!t.supportedAspects.includes(aspect)) continue;
        const m = measureCoverage(template, aspect, { stillMs: t.posterAtMs ?? 3_200 });
        const floor = coverageFloor(aspect, kind);
        const moments = [...(m.still ? [m.still] : []), ...m.peaks];
        for (const c of moments) {
          if (meetsFloor(c, aspect, kind)) continue;
          if (allowed(t.id, aspect)) { failing.add(`${t.id} ${aspect}`); continue; }
          misses.push(`${aspect}: ${show(c)} (floor ${Math.round(floor.w * 100)}% wide or ${Math.round(floor.h * 100)}% tall)`);
        }
      }
      expect(misses).toEqual([]);
    }, 60_000);
  }

  it('every allow-list entry is still needed', () => {
    const idle = ALLOWED.filter((a) => ![...failing].some((key) => {
      const [id, aspect] = key.split(' ') as [string, Aspect];
      return a.ids.test(id) && (a.shapes?.includes(aspect) ?? true);
    }));
    expect(idle.map((a) => a.ids.source)).toEqual([]);
  });
});
