import { writeFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import type { Aspect } from '@/core/types';
import { sceneVariant } from '../catalog';
import { TEMPLATE_MANIFEST } from '../manifest';
import { purposeOf } from '../purpose';
import { loadSceneTemplate } from '../registry';
import { COVERAGE_ASPECTS, coverageFloor, measureCoverage, type Coverage } from './focusCoverage';

/**
 * Writes D-181's coverage table when COVERAGE_REPORT names a file (a .md; a
 * .json of the raw numbers is written beside it). Skipped otherwise.
 *
 *   COVERAGE_REPORT=focus-coverage.md npx vitest run src/templates/_test/focusCoverage.report.test.ts
 */

const OUT = process.env['COVERAGE_REPORT'];

type Row = {
  id: string;
  name: string;
  purpose: string;
  family: string;
  stillMs: number;
  durationMs: number;
  shapes: Partial<Record<Aspect, { still: Coverage | null; median: Coverage | null; worst: Coverage | null; peaks: number }>>;
  score: number;
};

/** How far a photo is towards the single-photo floor: 1 meets it. */
function score(c: Coverage | null, aspect: Aspect): number {
  if (!c) return 0;
  const f = coverageFloor(aspect, 'single');
  return Math.max(c.w / f.w, c.h / f.h);
}

const pct = (v: number | undefined): string => (v === undefined ? '–' : `${Math.round(v * 100)}`);
const cell = (c: Coverage | null | undefined): string => (c ? `${pct(c.w)}/${pct(c.h)}/${pct(c.area)}` : '–');

describe.skipIf(!OUT)('D-181 coverage report', () => {
  it('measures every photo design', async () => {
    const rows: Row[] = [];
    for (const t of TEMPLATE_MANIFEST) {
      if (t.kind !== 'scene' || t.listed === false || t.photoSlots.max === 0) continue;
      const template = await loadSceneTemplate(t.id);
      const row: Row = { id: t.id, name: t.name, purpose: purposeOf(t), family: sceneVariant(t.id)?.family ?? t.category, stillMs: t.posterAtMs ?? 3_200, durationMs: template.defaultDurationMs, shapes: {}, score: 99 };
      for (const aspect of COVERAGE_ASPECTS) {
        if (!t.supportedAspects.includes(aspect)) continue;
        const m = measureCoverage(template, aspect, { stillMs: t.posterAtMs ?? 3_200 });
        const sorted = [...m.peaks].sort((a, b) => score(a, aspect) - score(b, aspect));
        const median = sorted[Math.floor(sorted.length / 2)] ?? null;
        const worst = sorted[0] ?? null;
        row.shapes[aspect] = { still: m.still, median, worst, peaks: m.peaks.length };
        row.score = Math.min(row.score, score(m.still, aspect));
      }
      rows.push(row);
    }
    const path = OUT ?? '';
    writeFileSync(path.replace(/\.md$/, '.json'), JSON.stringify(rows, null, 1));
    const purposes = [...new Set(rows.map((r) => r.purpose))];
    const lines: string[] = [
      '# Focus coverage (D-181)',
      '',
      'Each cell: the photo in focus as width / height / area, in % of the frame. "still" is the library still;',
      '"median" and "worst" are over the focus peaks across the design\'s length. Score: the still\'s worst shape',
      'against the single-photo floor (1.00 meets it). Sorted smallest first within each purpose.',
      '',
    ];
    for (const purpose of purposes) {
      const group = rows.filter((r) => r.purpose === purpose).sort((a, b) => a.score - b.score);
      lines.push(`## ${purpose}`, '');
      lines.push('| design | family | score | 4:5 still | 4:5 median | 4:5 worst | 9:16 still | 9:16 median | 9:16 worst | 1:1 still | 1:1 median | 16:9 still | 16:9 median |');
      lines.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|');
      for (const r of group) {
        const s = r.shapes;
        lines.push(
          `| ${r.name} (${r.id}) | ${r.family} | ${r.score.toFixed(2)} | ${cell(s['4:5']?.still)} | ${cell(s['4:5']?.median)} | ${cell(s['4:5']?.worst)} | ${cell(s['9:16']?.still)} | ${cell(s['9:16']?.median)} | ${cell(s['9:16']?.worst)} | ${cell(s['1:1']?.still)} | ${cell(s['1:1']?.median)} | ${cell(s['16:9']?.still)} | ${cell(s['16:9']?.median)} |`,
        );
      }
      lines.push('');
    }
    writeFileSync(path, lines.join('\n'));
  }, 600_000);
});
