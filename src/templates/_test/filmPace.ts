import type { Aspect } from '@/core/types';
import type { SceneTemplate } from '@/templates/schema';
import { measureFocus } from './focusMeasure';

/**
 * How long each photo stays the subject of a film's scene (D-183) — for tests
 * only.
 *
 * Measures the scene as a film builds it, at its beat's length and with its
 * beat's photos, every `stepMs`, and cuts the moments into turns: a stretch in
 * which one photo is clearly in focus (the heaviest at least `clear` times the
 * next, D-157's measure). A turn that ends because another photo takes over is
 * a handover; a turn the scene ends is not, since the transition carries the
 * eye on.
 */

export type FocusTurn = {
  readonly id: string;
  readonly fromMs: number;
  readonly toMs: number;
  /** Another photo took over after it, rather than the scene ending. */
  readonly handedOver: boolean;
};

export function focusTurns(
  template: SceneTemplate,
  aspect: Aspect,
  options: { readonly durationMs: number; readonly photos: number; readonly stepMs?: number; readonly clear?: number },
): readonly FocusTurn[] {
  const stepMs = options.stepMs ?? 50;
  const clear = options.clear ?? 1.5;
  const m = measureFocus(template, aspect, { fromMs: 0, stepMs, durationMs: options.durationMs, photos: options.photos });
  const runs: { id: string; fromMs: number; toMs: number }[] = [];
  let open: { id: string; fromMs: number; toMs: number } | null = null;
  for (const moment of m.moments) {
    const clearNow = moment.ratio >= clear;
    if (open && clearNow && moment.top.id === open.id && moment.ms - open.toMs <= stepMs * 1.5) {
      open.toMs = moment.ms;
      continue;
    }
    if (open) runs.push(open);
    open = clearNow ? { id: moment.top.id, fromMs: moment.ms, toMs: moment.ms } : null;
  }
  if (open) runs.push(open);
  // A flicker of a frame or two between turns of the same photo is one turn.
  const merged: { id: string; fromMs: number; toMs: number }[] = [];
  for (const run of runs) {
    const last = merged[merged.length - 1];
    if (last && last.id === run.id && run.fromMs - last.toMs <= stepMs * 4) last.toMs = run.toMs;
    else merged.push({ ...run });
  }
  return merged.map((run, i) => {
    const next = merged[i + 1];
    return { ...run, handedOver: next !== undefined && next.id !== run.id };
  });
}
