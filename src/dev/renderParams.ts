import { ASPECTS, type Aspect } from '@/core/types';

/**
 * Query parameters that steer what the artboard renders.
 *
 * These exist for the build scripts and the visual suite, not for users:
 * `npm run thumbs` drives the real app rather than reimplementing the renderer
 * (D-012), so it needs a way to say "this template, this aspect, this size,
 * this instant".
 *
 *   ?template=<id>   render a specific template
 *   ?scene=demo      the M1 render-core fixture
 *   ?scene=placeholder  the M0 aspect test card
 *   ?aspect=16:9     force an aspect
 *   ?frozen=<ms>     park the playhead at an exact time
 *   ?duration=<ms>   the scene's length, for a still taken on the design's own timing (D-181)
 *   ?thumb=<px>      cap the preview's short edge, for thumbnail capture
 *   ?perf=1          show the frame-rate readout on a phone, on the development server only (D-154, D-232)
 */
export type RenderParams = {
  readonly template: string | null;
  readonly scene: string | null;
  readonly aspect: Aspect | null;
  readonly frozenMs: number | null;
  readonly durationMs: number | null;
  readonly thumbShortEdge: number | null;
  readonly perf: boolean;
};

function parse(): RenderParams {
  try {
    const params = new URLSearchParams(location.search);

    const rawAspect = params.get('aspect');
    const aspect = rawAspect !== null && (ASPECTS as readonly string[]).includes(rawAspect)
      ? (rawAspect as Aspect)
      : null;

    const rawFrozen = params.get('frozen');
    const frozen = rawFrozen === null ? null : Number(rawFrozen);

    const rawDuration = params.get('duration');
    const duration = rawDuration === null ? null : Number(rawDuration);

    const rawThumb = params.get('thumb');
    const thumb = rawThumb === null ? null : Number(rawThumb);

    return {
      template: params.get('template'),
      scene: params.get('scene'),
      aspect,
      frozenMs: frozen !== null && Number.isFinite(frozen) ? frozen : null,
      durationMs: duration !== null && Number.isFinite(duration) && duration > 0 ? duration : null,
      thumbShortEdge: thumb !== null && Number.isFinite(thumb) && thumb > 0 ? thumb : null,
      perf: params.get('perf') === '1',
    };
  } catch {
    // No location — a worker or a test harness.
    return { template: null, scene: null, aspect: null, frozenMs: null, durationMs: null, thumbShortEdge: null, perf: false };
  }
}

let cached: RenderParams | null = null;

export function renderParams(): RenderParams {
  cached ??= parse();
  return cached;
}
