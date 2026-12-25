import { ASPECTS, type Aspect } from '@/core/types';
import { KIT_FONTS } from '@/brand/kit';
import type { TransitionKind } from '@/document/types';
import { DESIGN_PURPOSES, VIDEO_PURPOSES } from '@/templates/purpose';
import { LOOK_PRESETS } from '@/templates/_shared/look';
import { AI_MUSIC } from './catalogue';

/**
 * The shapes the model returns (D-230), as types and as the strict JSON
 * Schemas sent in `output_config.format`.
 *
 * Strict structured outputs: every field required, `additionalProperties:
 * false`, no `nullable`. A "none" is an empty string. Strict mode cannot hold
 * a length or a count, so the validator (plan.ts) enforces those: three
 * variations, one scene for an image, the slots' lengths. Texts are a list of
 * {slot, text} because strict mode cannot express a dictionary.
 *
 * Shared by the Worker (which sends the schema) and the studio (which
 * validates what comes back); nothing here touches the browser.
 */

export const PLAN_TRANSITIONS = ['cut', 'crossFade', 'push', 'wipe', 'zoomBlur', 'whiteFlash', 'scale'] as const satisfies readonly TransitionKind[];
export type PlanTransition = (typeof PLAN_TRANSITIONS)[number];

export type PlanText = { readonly slot: string; readonly text: string };

export type PlanScene = {
  readonly templateId: string;
  readonly durationMs: number;
  readonly transition: PlanTransition;
  /** The person's own photos, or the design's samples. */
  readonly photos: 'mine' | 'samples';
  readonly photoCount: number;
  readonly texts: readonly PlanText[];
};

export type DesignPlan = {
  readonly name: string;
  readonly mode: 'image' | 'video';
  readonly aspect: Aspect;
  readonly purpose: string;
  /** A film's id, or '' for scenes chosen one by one. */
  readonly filmId: string;
  /** A look's id, 'brand' for the person's kit, or 'design' for the design's own. */
  readonly lookId: string;
  /** A kit font, or 'design' for the template's own. */
  readonly fontHeadline: string;
  readonly fontBody: string;
  readonly useLogo: boolean;
  /** A background music id, or ''. */
  readonly musicId: string;
  readonly scenes: readonly PlanScene[];
  readonly caption: string;
  readonly hashtags: readonly string[];
};

export type PlanResponse = {
  /** Empty when the request is fine; otherwise a short reason it was declined. */
  readonly declined: string;
  readonly variations: readonly DesignPlan[];
};

/** "Change it by asking" (D-238): the open design's plan, changed as asked, or a reason to decline. */
export type ChangeResponse = {
  /** Empty when the change is fine; otherwise a short reason it was declined. */
  readonly declined: string;
  /** The whole plan after the change; things not asked about are as they were. */
  readonly plan: DesignPlan;
};

export type CaptionResponse = {
  readonly declined: string;
  readonly caption: string;
  readonly hashtags: readonly string[];
};

const LOOK_IDS = [...LOOK_PRESETS.map((look) => look.id), 'brand', 'design'];
const FONT_IDS = ['design', ...KIT_FONTS];
const MUSIC_IDS = ['', ...AI_MUSIC.map((sound) => sound.id)];
const PURPOSES = [...DESIGN_PURPOSES, ...VIDEO_PURPOSES];

const string = { type: 'string' } as const;
const strings = { type: 'array', items: string } as const;
const enumOf = (values: readonly string[]): { type: 'string'; enum: string[] } => ({ type: 'string', enum: [...values] });

function object(properties: Record<string, unknown>): Record<string, unknown> {
  return { type: 'object', properties, required: Object.keys(properties), additionalProperties: false };
}

const PLAN_SCENE_SCHEMA = object({
  templateId: string,
  durationMs: { type: 'integer' },
  transition: enumOf(PLAN_TRANSITIONS),
  photos: enumOf(['mine', 'samples']),
  photoCount: { type: 'integer' },
  texts: { type: 'array', items: object({ slot: string, text: string }) },
});

const DESIGN_PLAN_SCHEMA = object({
  name: string,
  mode: enumOf(['image', 'video']),
  aspect: enumOf(ASPECTS),
  purpose: enumOf(PURPOSES),
  filmId: string,
  lookId: enumOf(LOOK_IDS),
  fontHeadline: enumOf(FONT_IDS),
  fontBody: enumOf(FONT_IDS),
  useLogo: { type: 'boolean' },
  musicId: enumOf(MUSIC_IDS),
  scenes: { type: 'array', items: PLAN_SCENE_SCHEMA },
  caption: string,
  hashtags: strings,
});

/** `output_config.format.schema` for "Describe your design". */
export const PLAN_RESPONSE_SCHEMA: Record<string, unknown> = object({
  declined: string,
  variations: { type: 'array', items: DESIGN_PLAN_SCHEMA },
});

/** `output_config.format.schema` for "Change it by asking" (D-238): one plan, always given, even with a decline. */
export const CHANGE_RESPONSE_SCHEMA: Record<string, unknown> = object({
  declined: string,
  plan: DESIGN_PLAN_SCHEMA,
});

/** `output_config.format.schema` for "Write a caption". */
export const CAPTION_RESPONSE_SCHEMA: Record<string, unknown> = object({
  declined: string,
  caption: string,
  hashtags: strings,
});
