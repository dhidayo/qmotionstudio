import { projectDesign, safeBox } from '@/core/render/bounds';
import type { TextMeasureContext } from '@/core/text/layout';
import type { Aspect, Palette, Size } from '@/core/types';
import { createBuildContext } from '@/templates/buildContext';
import type { SceneTemplate } from '@/templates/schema';
import { collect, sampleInputs, type Footprint } from './focusMeasure';

/**
 * How much of the frame the photo in focus covers (D-181) — for tests only.
 *
 * D-157 makes one photo the subject; D-181 makes it bold. This builds a
 * design with its sample photos and, at its library still and at every focus
 * peak over its length, reports the photo in focus as a share of the frame:
 * how much of its width and height the photo spans and how much of its area
 * it covers, counting only the part inside the frame.
 *
 * A focus peak is the moment a photo is largest during one spell in focus
 * (a run of samples where it is the heaviest photo by a clear margin). A
 * design with a single photo, or a pile, simply reports its top photo.
 */

const MEASURE: TextMeasureContext = {
  font: '',
  letterSpacing: '',
  textBaseline: 'alphabetic',
  measureText: (text: string) => ({ width: text.length * 10 }),
};
const PALETTE: Palette = { bg: '#0c0c11', surface: '#1b1b27', ink: '#f5f5f7', inkMuted: '#9a9aab', accent: '#7c6cf5' };

/** The photo in focus at one moment, as shares of the frame (0 to 1). */
export type Coverage = {
  readonly ms: number;
  readonly id: string;
  /** Share of the frame's width the photo spans, inside the frame. */
  readonly w: number;
  /** Share of the frame's height. */
  readonly h: number;
  /** Share of the frame's area. */
  readonly area: number;
  /** The photo's own box is wider than tall. */
  readonly landscape: boolean;
  /** How many times heavier than the next photo it is (99 when alone). */
  readonly ratio: number;
};

export type CoverageMeasurement = {
  readonly design: Size;
  readonly still: Coverage | null;
  /** Every spell in focus of at least `minSpellMs`, at its largest. */
  readonly peaks: readonly Coverage[];
};

/** The heaviest visible photo at `ms`, as `measureFocus` weighs them, and its lead over the next. */
function focusAt(layers: Parameters<typeof collect>[0], ms: number, design: Size): Coverage | null {
  const items: Footprint[] = [];
  collect(layers, ms, 0, 0, 1, items);
  const unit = Math.min(design.w, design.h);
  const visible = items
    .map((it) => {
      const l = Math.max(0, it.x - it.w / 2);
      const r = Math.min(design.w, it.x + it.w / 2);
      const t = Math.max(0, it.y - it.h / 2);
      const b = Math.min(design.h, it.y + it.h / 2);
      const vw = Math.max(0, r - l);
      const vh = Math.max(0, b - t);
      const share = it.w * it.h > 0 ? (vw * vh) / (it.w * it.h) : 0;
      return { it, vw, vh, weight: it.weight * share };
    })
    .filter((v) => v.weight > unit * unit * 0.002)
    .sort((a, b) => b.weight - a.weight);
  const top = visible[0];
  if (!top) return null;
  const second = visible[1];
  return {
    ms,
    id: top.it.id,
    w: top.vw / design.w,
    h: top.vh / design.h,
    area: (top.vw * top.vh) / (design.w * design.h),
    landscape: top.it.w > top.it.h * 1.02,
    ratio: second ? top.weight / second.weight : 99,
  };
}

/**
 * Builds `template` at `aspect` and measures the photo in focus at
 * `stillMs` and at every focus peak from `fromMs` to the end.
 */
export function measureCoverage(
  template: SceneTemplate,
  aspect: Aspect,
  options: { readonly stillMs?: number; readonly fromMs?: number; readonly stepMs?: number; readonly clear?: number; readonly minSpellMs?: number } = {},
): CoverageMeasurement {
  const design = projectDesign(aspect);
  const safe = safeBox(design);
  const ctx = createBuildContext({ design, safe, palette: PALETTE, durationMs: template.defaultDurationMs, measureContext: MEASURE });
  const layers = template.build(sampleInputs(template), ctx);
  const clear = options.clear ?? 1.5;
  const still = focusAt(layers, options.stillMs ?? 3_200, design);
  const step = options.stepMs ?? 100;
  // A photo flashing past the focus point mid-spin is not a spell in focus.
  const minSpell = options.minSpellMs ?? 400;
  const peaks: Coverage[] = [];
  let run: Coverage | null = null;
  let since = 0;
  const fromMs = options.fromMs ?? 1_200;
  const close = (endMs: number): void => {
    // A spell already under way when measuring starts, and only shrinking from there, is the opening's tail: its peak came earlier.
    const tail = run !== null && since === fromMs && run.ms === fromMs;
    if (run && endMs - since >= minSpell && !tail) peaks.push(run);
    run = null;
  };
  for (let ms = fromMs; ms < template.defaultDurationMs; ms += step) {
    const at = focusAt(layers, ms, design);
    const inFocus = at !== null && at.ratio >= clear ? at : null;
    if (run && (!inFocus || inFocus.id !== run.id)) close(ms);
    if (inFocus && !run) since = ms;
    if (inFocus && (!run || inFocus.area > run.area)) run = inFocus;
  }
  close(template.defaultDurationMs);
  return { design, still, peaks };
}

/** The shapes phones and feeds show, which D-181 holds to its floor. */
export const COVERAGE_ASPECTS: readonly Aspect[] = ['4:5', '9:16', '1:1', '16:9'];

/** What kind of floor a design is held to. */
export type CoverageKind = 'single' | 'collage';

/**
 * D-181's floor, the same in every shape: the photo in focus spans at least
 * 70% of the frame's width or 55% of its height. 55% is what a 1:1 or 16:9
 * frame has left for a photo under a two-line headline and above the content
 * floor; 70% across is what reads as bold on a phone held upright. Collages
 * (rings, marquees, tiles and moodboards of many photos, a shelf of products)
 * keep the arrangement in view, so their photo in focus is held to 55% of the
 * width or 45% of the height.
 */
export function coverageFloor(_aspect: Aspect, kind: CoverageKind): { readonly w: number; readonly h: number } {
  return kind === 'collage' ? { w: 0.55, h: 0.45 } : { w: 0.7, h: 0.55 };
}

/** Whether a measured photo meets the floor: either its width or its height share does. */
export function meetsFloor(c: Pick<Coverage, 'w' | 'h'>, aspect: Aspect, kind: CoverageKind): boolean {
  const floor = coverageFloor(aspect, kind);
  return c.w >= floor.w - 1e-6 || c.h >= floor.h - 1e-6;
}
