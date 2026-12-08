import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Aspect } from '@/core/types';
import { getLimits } from '@/entitlements';
import { TEMPLATE_MANIFEST } from './manifest';
import { loadTemplate, loadSceneTemplate } from './registry';
import type { AdTemplate } from './schema';
import { PACE } from './_families/kit';
import { focusTurns } from './_test/filmPace';

/**
 * D-183: "Transitions on the animated elements are too fast and before user
 * understands the element in focus, it goes to another."
 *
 * At the default pace (Steady), every photo a film's scene brings into focus
 * stays clearly the subject for about two seconds before the next takes over,
 * in every frame shape; and every film fits the free tier's 30 seconds.
 *
 * A turn is measured as D-157 measures focus: the heaviest photo at least
 * 1.5× the next. Turns that end in the first second are the entrance and the
 * incoming transition, as D-157's own test leaves out the first 1.2s.
 *
 *   PACE_REPORT=1 PACE_OUT=pace.txt npx vitest run src/templates/filmPace.test.ts
 *
 * writes every film's length and turns to a file.
 */

/** Scenes whose subject is not one photo at a time, so they have no turns (as in D-157's test). */
const NOT_TURNS: Readonly<Record<string, string>> = {
  'pd-compare': 'before and after: two photos compared across a divider',
  'split-pair': 'two photos meeting on a seam, compared side by side',
  'biz-webinar': 'the speaker beside their slides, a pair held together throughout',
  'biz-case-studies': 'windows stepping forward: the newest covers the ones behind',
  'depth-stack': 'a dealt stack: the front card covers the rest',
};

const ASPECTS: readonly Aspect[] = ['9:16', '4:5', '1:1', '16:9'];
/** About two seconds clearly in focus; the pace's own target is 2s within a 2.6s turn. */
const HELD_MS = 1_900;
const REPORT = process.env['PACE_REPORT'] === '1';

function lengthMs(film: AdTemplate): number {
  return film.scenes.reduce((total, ref, i) => {
    const overlap = i === 0 || ref.transitionIn === null || ref.transitionIn.kind === 'cut' ? 0 : ref.transitionIn.durationMs;
    return total + ref.durationMs - overlap;
  }, 0);
}

const filmIds = TEMPLATE_MANIFEST.filter((t) => t.kind === 'ad').map((t) => t.id);
const freeVideoMs = getLimits('free', 'motionAd').maxDurationMs;

describe('D-183: a calmer default pace', () => {
  it('turns last a pace of at least 2.6s', () => {
    expect(PACE.turnMs).toBeGreaterThanOrEqual(2_600);
  });

  it.each(filmIds)('%s plays within the free 30 seconds at Steady', async (id) => {
    const film = (await loadTemplate(id)) as AdTemplate;
    expect(freeVideoMs).toBe(30_000);
    expect(lengthMs(film)).toBeLessThanOrEqual(freeVideoMs);
  });

  it.each(filmIds)('%s gives every photo in focus about two seconds before the next', async (id) => {
    const film = (await loadTemplate(id)) as AdTemplate;
    const short: string[] = [];
    for (const ref of film.scenes) {
      if ((ref.photoCount ?? 0) < 2 || ref.templateId in NOT_TURNS) continue;
      const template = await loadSceneTemplate(ref.templateId);
      for (const aspect of ASPECTS) {
        if (!template.supportedAspects.includes(aspect)) continue;
        const turns = focusTurns(template, aspect, { durationMs: ref.durationMs, photos: ref.photoCount ?? 0 });
        for (const turn of turns) {
          if (!turn.handedOver || turn.toMs < 1_000) continue;
          if (turn.toMs - turn.fromMs < HELD_MS) short.push(`${ref.templateId} ${aspect} ${turn.fromMs}–${turn.toMs}ms`);
        }
      }
    }
    expect(short).toEqual([]);
  }, 60_000);
});

describe.skipIf(!REPORT)('D-183 pace report', () => {
  it('writes every film', async () => {
    const lines: string[] = [];
    for (const id of filmIds) {
      const film = (await loadTemplate(id)) as AdTemplate;
      lines.push(`${id} ${(lengthMs(film) / 1000).toFixed(1)}s`);
      for (const ref of film.scenes) {
        if ((ref.photoCount ?? 0) < 2 || ref.templateId in NOT_TURNS) continue;
        const template = await loadSceneTemplate(ref.templateId);
        const parts: string[] = [];
        for (const aspect of ASPECTS) {
          const turns = focusTurns(template, aspect, { durationMs: ref.durationMs, photos: ref.photoCount ?? 0 });
          const handed = turns.filter((t) => t.handedOver && t.toMs >= 1_000).map((t) => t.toMs - t.fromMs);
          parts.push(`${aspect}: ${turns.length} turns, held ${handed.map((ms) => (ms / 1000).toFixed(2)).join(' ')}`);
        }
        lines.push(`  ${ref.templateId} ${ref.durationMs}ms ×${ref.photoCount} | ${parts.join(' | ')}`);
      }
    }
    writeFileSync(process.env['PACE_OUT'] ?? 'pace-report.txt', lines.join('\n'));
    expect(lines.length).toBeGreaterThan(0);
  }, 600_000);
});
