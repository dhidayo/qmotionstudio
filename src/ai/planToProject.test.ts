import { describe, expect, it } from 'vitest';
import { DEFAULT_LOGO } from '@/document/defaults';
import { migrate } from '@/document/migrate';
import { emptyKit, kitPalette, type BrandKit } from '@/brand/kit';
import { soundMediaId, soundFor } from '@/audio/library';
import { lookPreset } from '@/templates/_shared/look';
import { designLook } from '@/templates/looks';
import type { DesignFact, FilmFact } from './catalogue';
import { AI_TEMPLATE_FACTS } from './catalogue.generated';
import { validatePlan, type DesignPlan, type PlanContext } from './plan';
import { buildProject, loadPlanTemplates, planToProject } from './planToProject';

/** The value, or the test fails here rather than later. */
function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('expected a value');
  return value;
}

/*
 * Plans written by hand, as the model might send them, made into projects:
 * images and videos, a look and the brand's, the person's photos and the
 * samples. Each must be an ordinary project that opens (`migrate`).
 */

const designs = AI_TEMPLATE_FACTS.filter((f): f is DesignFact => f.kind === 'scene' && f.listed);
const free = designs.find((f) => f.tier === 'free' && f.aspects.length === 5 && f.logo && f.photos.min >= 1 && f.slots.some((s) => s.list === undefined)) as DesignFact;
const second = designs.find((f) => f.tier === 'free' && f.aspects.length === 5 && f.id !== free.id && f.photos.max >= 2) as DesignFact;
const film = AI_TEMPLATE_FACTS.find((f): f is FilmFact => f.kind === 'ad' && f.listed && f.tier === 'free' && f.aspects.length === 5) as FilmFact;
const slot = must(free.slots.find((s) => s.list === undefined));

const kit: BrandKit = {
  ...emptyKit('Mama Tee Bakes', 1),
  colours: ['#14213d', '#fca311', '#ffffff'],
  fontHeadline: 'sys:georgia',
  fontBody: 'sys:verdana',
  logo: { ...DEFAULT_LOGO, mediaId: 'media_logo1' },
  handle: '@mamateebakes',
};

const ctx: PlanContext = { tier: 'free', mode: 'image', aspect: '4:5', ownPhotos: 2, kit: { palette: kitPalette(kit), hasLogo: true }, workspace: 'business' };
const own = ['media_aaa', 'media_bbb'];

function plan(over: Partial<DesignPlan>): DesignPlan {
  return {
    name: 'Bread Friday', mode: 'image', aspect: '4:5', purpose: free.purpose, filmId: '', lookId: 'design', fontHeadline: 'design', fontBody: 'design',
    useLogo: false, musicId: '', caption: 'Fresh from the oven.', hashtags: ['bread'],
    scenes: [{ templateId: free.id, durationMs: free.defaultMs, transition: 'cut', photos: 'mine', photoCount: 1, texts: [{ slot: slot.id, text: 'Fresh bread' }] }],
    ...over,
  };
}

describe('buildProject', () => {
  it('makes an image in a look, with the person’s photos', async () => {
    const valid = validatePlan(plan({ lookId: 'cream' }), ctx);
    const project = buildProject(valid, await loadPlanTemplates(valid), { kit, photoIds: own });
    expect(migrate(project).ok).toBe(true);
    expect(project).toMatchObject({ mode: 'showcase', aspect: '4:5', name: 'Bread Friday', caption: 'Fresh from the oven.\n\n#bread', photoLibrary: own });
    expect(project.scenes).toHaveLength(1);
    const scene = must(project.scenes[0]);
    expect(scene.templateId).toBe(free.id);
    expect(scene.inputs.texts[slot.id]).toBe('Fresh bread');
    expect(scene.inputs.look.palette).toEqual(lookPreset('cream')?.palette);
    expect(scene.inputs.photos[0]?.mediaId).toBe('media_aaa');
    expect(scene.inputs.logo.mediaId).toBeNull();
    expect(project.audio).toEqual([]);
  });

  it('makes an image in the brand: its colours, fonts and logo with the handle', async () => {
    const valid = validatePlan(plan({ lookId: 'brand', useLogo: true }), ctx);
    const project = buildProject(valid, await loadPlanTemplates(valid), { kit, photoIds: own });
    const scene = must(project.scenes[0]);
    expect(scene.inputs.look.palette).toEqual(kitPalette(kit));
    expect(scene.inputs.logo).toMatchObject({ mediaId: 'media_logo1', lockup: true, lockupText: '@mamateebakes' });
    expect(project.brand.fontHeadline).toBe('sys:georgia');
    const faces = Object.values(scene.inputs.styleOverrides.texts).map((style) => style.fontId);
    expect(faces.every((face) => face === 'sys:georgia' || face === 'sys:verdana')).toBe(true);
  });

  it('makes an image in the design’s own look with samples', async () => {
    const valid = validatePlan(plan({ scenes: [{ ...must(plan({}).scenes[0]), photos: 'samples' }] }), { ...ctx, ownPhotos: 0, kit: null });
    const project = buildProject(valid, await loadPlanTemplates(valid), { kit: null, photoIds: [] });
    const scene = must(project.scenes[0]);
    expect(scene.inputs.look).toEqual(designLook(free.id));
    expect(scene.inputs.photos.every((photo) => photo.mediaId.startsWith('sample:'))).toBe(true);
    expect(project.photoLibrary).toBeUndefined();
  });

  it('uses the person’s own photos in every spot when they have some, never unrelated samples (D-232)', async () => {
    const valid = validatePlan(plan({ scenes: [{ ...must(plan({}).scenes[0]), photos: 'samples', photoCount: 3 }] }), ctx);
    const project = buildProject(valid, await loadPlanTemplates(valid), { kit: null, photoIds: own });
    const ids = must(project.scenes[0]).inputs.photos.map((photo) => photo.mediaId);
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.every((id) => own.includes(id))).toBe(true);
    expect(project.photoLibrary).toEqual(own);
  });

  it('makes a video scene by scene, with transitions and music under it', async () => {
    const valid = validatePlan(plan({
      mode: 'video', purpose: 'Announcements', musicId: 'lofi-haze', lookId: 'navy', fontHeadline: 'sys:impact',
      scenes: [
        { templateId: free.id, durationMs: 4_000, transition: 'cut', photos: 'mine', photoCount: 1, texts: [{ slot: slot.id, text: 'Open Saturday' }] },
        { templateId: second.id, durationMs: 4_000, transition: 'push', photos: 'samples', photoCount: 2, texts: [] },
      ],
    }), { ...ctx, mode: 'video' });
    const project = buildProject(valid, await loadPlanTemplates(valid), { kit, photoIds: own });
    expect(migrate(project).ok).toBe(true);
    expect(project.mode).toBe('motionAd');
    expect(project.scenes.map((s) => s.templateId)).toEqual([free.id, second.id]);
    expect(project.scenes[0]?.transitionIn).toBeNull();
    expect(project.scenes[1]?.transitionIn?.kind).toBe('push');
    expect(project.scenes[1]?.inputs.look.palette).toEqual(lookPreset('navy')?.palette);
    expect(project.audio).toHaveLength(1);
    expect(soundFor(must(project.audio[0]).mediaId)?.id).toBe('lofi-haze');
    expect(project.audio[0]?.fitsVideo).toBe(true);
    expect(project.audio[0]?.mediaId).toBe(soundMediaId(must(soundFor('sound:lofi-haze'))));
  });

  it('makes a video from a film: its beats, its own words where the plan says none, its transitions', async () => {
    const valid = validatePlan(plan({ mode: 'video', filmId: film.id, purpose: film.purpose, scenes: [] }), { ...ctx, mode: 'video' });
    const templates = await loadPlanTemplates(valid);
    const project = buildProject(valid, templates, { kit: null, photoIds: [] });
    expect(migrate(project).ok).toBe(true);
    expect(project.sourceAdTemplateId).toBe(film.id);
    expect(project.scenes.map((s) => s.templateId)).toEqual(valid.scenes.map((s) => s.templateId));
    const filmTemplate = templates.get(film.id);
    if (filmTemplate?.kind !== 'ad') throw new Error('film not loaded');
    expect(project.scenes[0]?.inputs.texts).toEqual(filmTemplate.scenes[0]?.texts ?? {});
    expect(project.scenes[1]?.transitionIn).toEqual(filmTemplate.scenes[1]?.transitionIn ?? null);
  });

  it('opens through the one entry point too', async () => {
    const project = await planToProject(validatePlan(plan({}), ctx), { kit: null, photoIds: own });
    expect(migrate(project).ok).toBe(true);
  });

  it('refuses a plan whose templates were not loaded', () => {
    expect(() => buildProject(validatePlan(plan({}), ctx), new Map(), { kit: null, photoIds: [] })).toThrow(/not loaded/);
  });
});
