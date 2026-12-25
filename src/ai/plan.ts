import type { Aspect, Palette } from '@/core/types';
import { contrast, KIT_FONTS } from '@/brand/kit';
import type { Transition } from '@/document/types';
import { limitsFor } from '@/plans/limits';
import { DESIGN_PURPOSES, VIDEO_PURPOSES } from '@/templates/purpose';
import { lookPreset } from '@/templates/_shared/look';
import { WORKSPACES, type WorkspaceId } from '@/templates/workspaces';
import { DEFAULT_TEMPLATE_ID } from '@/document/defaults';
import { AI_MUSIC, type DesignFact, type FilmFact, type SlotFact, type TemplateFact } from './catalogue';
import { AI_TEMPLATE_FACTS } from './catalogue.generated';
import { fitCaption, trimWords } from './caption';
import { PLAN_TRANSITIONS, type DesignPlan, type PlanResponse, type PlanTransition } from './schema';

export type { CaptionResponse, DesignPlan, PlanResponse, PlanScene, PlanText, PlanTransition } from './schema';
export { CAPTION_RESPONSE_SCHEMA, PLAN_RESPONSE_SCHEMA } from './schema';
export { MAX_HASHTAGS, cleanHashtags, fitCaption, trimWords } from './caption';

/**
 * A design plan from the model, made safe to build (D-230).
 *
 * The model chooses from the catalogue, but nothing it says is trusted: every
 * id is looked up, every length and count is held to the template's own, and
 * whatever cannot be used is replaced by the nearest thing that can. The
 * result always builds a normal, fully editable project from the existing
 * templates. Each change is noted in `fixes`, for the tests and for anyone
 * reading why a variation differs from what the model said.
 *
 *   template   unknown, unlisted, Pro on Free, or not made for the shape →
 *              the first free design for the plan's purpose, then the
 *              workspace's opener
 *   film       the same, for a video; its beats come from the film itself
 *   slot       unknown → dropped; a list slot said twice → its entries
 *              joined with the slot's separator
 *   text       over the slot's length → cut at a word (or entry) boundary,
 *              never mid-word as the renderer would
 *   duration   within the template's own range and the plan's limit
 *   photos     within the template's range; "mine" only when there are some
 *   image      exactly one scene, no film, no music
 *   name       `cleanName`, at most 80 characters
 *   font       unknown → the template's headline or body face
 *   look       'brand' only with a kit whose text reads on its background
 *              (contrast 4.5:1 or more), else the design's own
 *   caption    within the strictest limit of the shape's platforms
 *
 * Pure: facts default to the generated catalogue; the caller passes the
 * person's tier, kit and photo count.
 */

export type PlanKit = { readonly palette: Palette; readonly hasLogo: boolean };

export type PlanContext = {
  readonly tier: 'free' | 'pro';
  /** What the person chose in the prompt box. */
  readonly mode: 'image' | 'video';
  readonly aspect: Aspect;
  /** How many photos of their own the project will have. */
  readonly ownPhotos: number;
  readonly kit: PlanKit | null;
  readonly workspace: WorkspaceId;
  readonly facts?: readonly TemplateFact[];
  /**
   * Designs the open design already uses ("Change it by asking", D-238):
   * kept even when unlisted or past the person's tier, so a change never
   * swaps a scene nobody asked about. The shape must still fit.
   */
  readonly keep?: ReadonlySet<string>;
  /** The most scenes a video may have; a change keeps a video that has grown past the usual eight. */
  readonly maxScenes?: number;
};

export type ValidScene = {
  readonly templateId: string;
  readonly durationMs: number;
  /** Null on the first scene, for a cut, and for a film's beat (the film's own is kept). */
  readonly transitionIn: Transition | null;
  readonly photos: 'mine' | 'samples';
  readonly photoCount: number;
  readonly texts: Readonly<Record<string, string>>;
};

export type ValidPlan = {
  readonly name: string;
  readonly mode: 'image' | 'video';
  readonly aspect: Aspect;
  readonly purpose: string;
  readonly filmId: string;
  /** A look preset's id, 'brand', or 'design'. */
  readonly lookId: string;
  readonly fontHeadline: string;
  readonly fontBody: string;
  readonly useLogo: boolean;
  readonly musicId: string;
  readonly scenes: readonly ValidScene[];
  /** The caption with its hashtags, as it goes in the project. */
  readonly caption: string;
  readonly fixes: readonly string[];
};

export const VARIATIONS = 3;
export const MAX_VIDEO_SCENES = 8;
const TRANSITION_MS = 700;
const FLASH_MS = 600;
/** The body text reads on the background at this contrast or more (WCAG AA). */
export const BRAND_CONTRAST = 4.5;

type Facts = { readonly byId: ReadonlyMap<string, TemplateFact>; readonly list: readonly TemplateFact[] };

function factsOf(ctx: PlanContext): Facts {
  const list = ctx.facts ?? AI_TEMPLATE_FACTS;
  return { byId: new Map(list.map((fact) => [fact.id, fact])), list };
}

const isPurpose = (mode: 'image' | 'video', purpose: string): boolean =>
  (mode === 'image' ? (DESIGN_PURPOSES as readonly string[]) : (VIDEO_PURPOSES as readonly string[])).includes(purpose);

function usable(fact: TemplateFact | undefined, ctx: PlanContext): boolean {
  if (fact === undefined || !fact.aspects.includes(ctx.aspect)) return false;
  if (ctx.keep?.has(fact.id) === true) return true;
  return fact.listed && (ctx.tier === 'pro' || fact.tier === 'free');
}

function asDesign(fact: TemplateFact | undefined): DesignFact | undefined {
  return fact?.kind === 'scene' ? fact : undefined;
}

function asFilm(fact: TemplateFact | undefined): FilmFact | undefined {
  return fact?.kind === 'ad' ? fact : undefined;
}

/** The workspace's own picks first, then the catalogue in order. */
function candidates(facts: Facts, ctx: PlanContext, kind: 'scene' | 'ad'): TemplateFact[] {
  const picks = WORKSPACES[ctx.workspace].startHere[kind];
  const first = picks.map((id) => facts.byId.get(id)).filter((fact): fact is TemplateFact => fact !== undefined);
  return [...first, ...facts.list.filter((fact) => !picks.includes(fact.id))].filter((fact) => fact.kind === kind);
}

/** The design to use for `id`: itself, the first free one for the purpose, the opener, the default. */
export function pickDesign(id: string, purpose: string, ctx: PlanContext, facts: Facts = factsOf(ctx)): DesignFact {
  const own = asDesign(facts.byId.get(id));
  if (own !== undefined && usable(own, ctx)) return own;
  const forPurpose = candidates(facts, ctx, 'scene').find((fact) => fact.purpose === purpose && fact.tier === 'free' && usable(fact, ctx));
  if (forPurpose !== undefined) return forPurpose as DesignFact;
  const opener = asDesign(facts.byId.get(WORKSPACES[ctx.workspace].opener.templateId));
  if (opener !== undefined && usable(opener, ctx)) return opener;
  const anyFree = candidates(facts, ctx, 'scene').find((fact) => fact.tier === 'free' && usable(fact, ctx));
  if (anyFree !== undefined) return anyFree as DesignFact;
  const fallback = asDesign(facts.byId.get(DEFAULT_TEMPLATE_ID));
  if (fallback === undefined) throw new Error(`The default design ${DEFAULT_TEMPLATE_ID} is not in the catalogue.`);
  return fallback;
}

/** The film to use for `id`, or the first free one for the purpose; null when `id` is '' and none is wanted. */
export function pickFilm(id: string, purpose: string, ctx: PlanContext, facts: Facts = factsOf(ctx)): FilmFact {
  const own = asFilm(facts.byId.get(id));
  if (own !== undefined && usable(own, ctx)) return own;
  const all = candidates(facts, ctx, 'ad');
  const found = all.find((fact) => fact.purpose === purpose && fact.tier === 'free' && usable(fact, ctx))
    ?? all.find((fact) => fact.tier === 'free' && usable(fact, ctx))
    ?? all.find((fact) => fact.tier === 'free');
  if (found === undefined) throw new Error('The catalogue has no free film.');
  return found as FilmFact;
}

const joiner = (sep: string): string => (sep === ',' ? ', ' : ` ${sep} `);

/** A list's entries joined and cut at an entry boundary, so no entry is left half written. */
function listText(entries: readonly string[], slot: SlotFact): string {
  const sep = slot.sep ?? ',';
  const clean = entries
    .flatMap((entry) => entry.split(sep))
    .map((entry) => entry.replace(/\s+/g, ' ').trim())
    .filter((entry) => entry.length > 0);
  if (slot.list === 'numbers') return trimWords(clean[0] ?? '', slot.max);
  const kept: string[] = [];
  for (const entry of clean) {
    const next = [...kept, entry].join(joiner(sep));
    if (next.length > slot.max) break;
    kept.push(entry);
  }
  return kept.length > 0 ? kept.join(joiner(sep)) : trimWords(clean[0] ?? '', slot.max);
}

/**
 * A project name as the studio keeps one (useProjectActions.cleanName): trimmed,
 * at most 80 characters, never empty. Repeated here so the validator runs in
 * plain Node (scripts/ai-eval.ts) without the studio's state; plan.test.ts
 * checks the two agree.
 */
export const PLAN_NAME_MAX = 80;
function cleanName(name: string, fallback: string): string {
  const trimmed = name.trim().slice(0, PLAN_NAME_MAX);
  return trimmed.length > 0 ? trimmed : fallback;
}

/** One of the model's lists, which the schema promises but nothing here takes on trust. */
function listOf<T>(value: readonly T[]): readonly T[] {
  const raw: unknown = value;
  return Array.isArray(raw) ? (raw as readonly T[]) : [];
}

/** The entries of a list that are objects; a null, a word or a list in their place is skipped, never read (D-232). */
function objectsOf<T extends object>(value: readonly T[]): readonly T[] {
  return listOf(value).filter((entry: unknown) => entry !== null && typeof entry === 'object' && !Array.isArray(entry));
}

/** The model's texts held to the design's slots. */
function slotTexts(texts: readonly { readonly slot: string; readonly text: string }[], design: DesignFact, fixes: string[]): Record<string, string> {
  const said = new Map<string, string[]>();
  for (const { slot, text } of texts) {
    if (typeof slot !== 'string' || typeof text !== 'string') continue;
    if (!design.slots.some((def) => def.id === slot)) {
      fixes.push(`${design.id}: dropped unknown slot "${slot}"`);
      continue;
    }
    said.set(slot, [...(said.get(slot) ?? []), text]);
  }
  const out: Record<string, string> = {};
  for (const slot of design.slots) {
    const entries = said.get(slot.id);
    if (entries === undefined) continue;
    let text: string;
    if (slot.list !== undefined) {
      text = listText(entries, slot);
    } else {
      if (entries.length > 1) fixes.push(`${design.id}: kept the first of ${String(entries.length)} texts for "${slot.id}"`);
      const first = entries[0] ?? '';
      const trimmed = trimWords(first, slot.max);
      if (trimmed.length < first.replace(/\s+/g, ' ').trim().length) fixes.push(`${design.id}: shortened "${slot.id}" to ${String(slot.max)} characters`);
      text = trimmed;
    }
    if (text !== '') out[slot.id] = text;
  }
  return out;
}

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

function duration(asked: unknown, design: DesignFact, limitMs: number, fallback: number): number {
  const wanted = typeof asked === 'number' && Number.isFinite(asked) && asked > 0 ? Math.round(asked) : fallback;
  return clamp(wanted, design.minMs, Math.min(design.maxMs, limitMs));
}

function photoCount(asked: unknown, design: DesignFact): number {
  const wanted = typeof asked === 'number' && Number.isFinite(asked) ? Math.round(asked) : design.photos.default;
  return clamp(wanted, design.photos.min, design.photos.max);
}

export function transitionFor(kind: PlanTransition): Transition | null {
  if (kind === 'cut') return null;
  if (kind === 'push' || kind === 'wipe') return { kind, durationMs: TRANSITION_MS, direction: kind === 'push' ? 'left' : 'right' };
  return { kind, durationMs: kind === 'whiteFlash' ? FLASH_MS : TRANSITION_MS };
}

/** A font id the kit can use, or the template's own face. */
function fontOf(asked: unknown, fallback: 'headline' | 'body', fixes: string[]): string {
  if (asked === 'design' || (typeof asked === 'string' && KIT_FONTS.includes(asked))) return asked;
  fixes.push(`unknown font "${String(asked)}" → ${fallback}`);
  return fallback;
}

/** 'brand' only with a kit whose text reads on its background; any other unknown → the design's own. */
function lookOf(asked: unknown, ctx: PlanContext, fixes: string[]): string {
  if (asked === 'brand') {
    if (ctx.kit !== null && contrast(ctx.kit.palette.ink, ctx.kit.palette.bg) >= BRAND_CONTRAST) return 'brand';
    fixes.push(ctx.kit === null ? 'no brand kit → the design’s own look' : 'brand text does not read on its background → the design’s own look');
    return 'design';
  }
  if (asked === 'design' || (typeof asked === 'string' && lookPreset(asked) !== undefined)) return asked;
  fixes.push(`unknown look "${String(asked)}" → the design’s own`);
  return 'design';
}

/** One variation, made safe. */
export function validatePlan(raw: DesignPlan, ctx: PlanContext): ValidPlan {
  const facts = factsOf(ctx);
  const fixes: string[] = [];
  const mode = ctx.mode;
  if (raw.mode !== mode) fixes.push(`mode ${raw.mode} → ${mode}`);
  if (raw.aspect !== ctx.aspect) fixes.push(`shape ${raw.aspect} → ${ctx.aspect}`);
  const limitMs = limitsFor(ctx.tier, mode === 'image' ? 'showcase' : 'motionAd').maxDurationMs;
  const asked = objectsOf(raw.scenes);
  let purpose = typeof raw.purpose === 'string' ? raw.purpose : '';
  const photosOf = (wanted: unknown): 'mine' | 'samples' => (wanted === 'mine' && ctx.ownPhotos > 0 ? 'mine' : 'samples');

  let filmId = '';
  let scenes: ValidScene[];
  if (mode === 'image') {
    if (asked.length !== 1) fixes.push(`image with ${String(asked.length)} scenes → 1`);
    if (typeof raw.filmId === 'string' && raw.filmId !== '') fixes.push('image takes no film');
    const first = asked[0];
    const design = pickDesign(first?.templateId ?? '', purpose, ctx, facts);
    if (first?.templateId !== design.id) fixes.push(`design "${String(first?.templateId)}" → ${design.id}`);
    scenes = [{
      templateId: design.id,
      durationMs: duration(first?.durationMs, design, limitMs, design.defaultMs),
      transitionIn: null,
      photos: photosOf(first?.photos),
      photoCount: photoCount(first?.photoCount, design),
      texts: slotTexts(objectsOf(first?.texts ?? []), design, fixes),
    }];
    if (!isPurpose('image', purpose)) purpose = design.purpose;
  } else {
    const wantsFilm = typeof raw.filmId === 'string' && raw.filmId !== '';
    if (wantsFilm || asked.length === 0) {
      const film = pickFilm(wantsFilm ? raw.filmId : '', purpose, ctx, facts);
      if (film.id !== raw.filmId) fixes.push(`film "${raw.filmId}" → ${film.id}`);
      filmId = film.id;
      scenes = film.beats.map((beat, index) => {
        const design = asDesign(facts.byId.get(beat.templateId));
        if (design === undefined) throw new Error(`Film ${film.id} names an unknown design ${beat.templateId}.`);
        const said = asked[index];
        return {
          templateId: design.id,
          durationMs: duration(said?.durationMs, design, limitMs, beat.durationMs),
          transitionIn: null,
          photos: photosOf(said?.photos),
          photoCount: said === undefined ? design.photos.default : photoCount(said.photoCount, design),
          texts: slotTexts(objectsOf(said?.texts ?? []), design, fixes),
        };
      });
      if (asked.length > film.beats.length) fixes.push(`dropped ${String(asked.length - film.beats.length)} scenes past the film's beats`);
      if (!isPurpose('video', purpose)) purpose = film.purpose;
    } else {
      const most = Math.max(MAX_VIDEO_SCENES, ctx.maxScenes ?? 0);
      if (asked.length > most) fixes.push(`kept the first ${String(most)} of ${String(asked.length)} scenes`);
      scenes = asked.slice(0, most).map((said, index) => {
        const design = pickDesign(said.templateId, purpose, ctx, facts);
        if (said.templateId !== design.id) fixes.push(`design "${said.templateId}" → ${design.id}`);
        const kind: PlanTransition = (PLAN_TRANSITIONS as readonly string[]).includes(said.transition) ? said.transition : 'crossFade';
        return {
          templateId: design.id,
          durationMs: duration(said.durationMs, design, limitMs, design.defaultMs),
          transitionIn: index === 0 ? null : transitionFor(kind),
          photos: photosOf(said.photos),
          photoCount: photoCount(said.photoCount, design),
          texts: slotTexts(objectsOf(said.texts), design, fixes),
        };
      });
      if (!isPurpose('video', purpose)) purpose = 'Brand & company';
    }
    // The whole video within the plan's limit: later scenes go first.
    let total = 0;
    const kept: ValidScene[] = [];
    for (const scene of scenes) {
      if (total + scene.durationMs > limitMs) {
        const left = limitMs - total;
        const design = asDesign(facts.byId.get(scene.templateId));
        if (kept.length === 0 || (design !== undefined && left >= design.minMs)) kept.push({ ...scene, durationMs: Math.max(design?.minMs ?? 0, left) });
        fixes.push(`video cut to ${String(limitMs / 1000)}s`);
        break;
      }
      total += scene.durationMs;
      kept.push(scene);
    }
    scenes = kept;
  }

  const fallbackName = facts.byId.get(filmId === '' ? scenes[0]?.templateId ?? '' : filmId)?.name ?? 'New design';
  const music = mode === 'video' && AI_MUSIC.some((sound) => sound.id === raw.musicId) ? raw.musicId : '';
  if (mode === 'image' && typeof raw.musicId === 'string' && raw.musicId !== '') fixes.push('image takes no music');
  return {
    name: cleanName(typeof raw.name === 'string' ? raw.name : '', fallbackName),
    mode,
    aspect: ctx.aspect,
    purpose,
    filmId,
    lookId: lookOf(raw.lookId, ctx, fixes),
    fontHeadline: fontOf(raw.fontHeadline, 'headline', fixes),
    fontBody: fontOf(raw.fontBody, 'body', fixes),
    useLogo: (raw.useLogo as unknown) === true && ctx.kit?.hasLogo === true,
    musicId: music,
    scenes,
    caption: fitCaption(raw.caption, listOf(raw.hashtags), ctx.aspect),
    fixes,
  };
}

/** The model's three variations, made safe; at most three, and none when it gave none. */
export function validatePlans(response: Pick<PlanResponse, 'variations'>, ctx: PlanContext): ValidPlan[] {
  const variations = objectsOf(response.variations);
  return variations.slice(0, VARIATIONS).map((plan) => validatePlan(plan, ctx));
}

/**
 * Three plans from the templates alone, when the model could not give any
 * (D-230): the workspace's own picks for the mode, free and in the shape,
 * with each design's own words.
 */
export function fallbackPlans(ctx: PlanContext): ValidPlan[] {
  const facts = factsOf(ctx);
  const kind = ctx.mode === 'image' ? 'scene' : 'ad';
  const picks = candidates(facts, ctx, kind).filter((fact) => fact.tier === 'free' && usable(fact, ctx)).slice(0, VARIATIONS);
  return picks.map((fact) => validatePlan({
    name: fact.name,
    mode: ctx.mode,
    aspect: ctx.aspect,
    purpose: fact.purpose,
    filmId: fact.kind === 'ad' ? fact.id : '',
    lookId: 'design',
    fontHeadline: 'design',
    fontBody: 'design',
    useLogo: ctx.kit?.hasLogo === true,
    musicId: '',
    scenes: fact.kind === 'scene'
      ? [{ templateId: fact.id, durationMs: fact.defaultMs, transition: 'cut', photos: 'mine', photoCount: fact.photos.default, texts: [] }]
      : [],
    caption: '',
    hashtags: [],
  }, ctx));
}
