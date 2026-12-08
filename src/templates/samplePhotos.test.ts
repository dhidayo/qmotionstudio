import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createProject } from '@/document/defaults';
import * as actions from '@/document/actions';
import {
  B_STAND_INS,
  isLiveSample,
  LEGACY_SAMPLES,
  liveSample,
  SAMPLE_DESCRIPTIONS,
  SAMPLE_NAMES,
  SAMPLE_SHAPES,
  sampleMediaId,
  sampleNameOf,
  SET_A,
  SET_B,
  SET_C,
  type SampleName,
} from '@/media/sampleNames';
import { sampleNamesIn } from '@/media/samples';
import { expandAdTemplate } from './ad';
import { TEMPLATE_MANIFEST } from './manifest';
import { purposeOf, type Purpose } from './purpose';
import { loadTemplate } from './registry';
import { designSampleNames } from './samplePhotos';

/**
 * Every design opens on photographs that fit its purpose (D-184).
 *
 * The table below is the brief, written out independently of the mapping in
 * samplePhotos.ts, so a design moved to the wrong set fails here rather than
 * quietly opening on someone's birthday cake in a pricing post.
 */

const HEADSHOTS: readonly SampleName[] = ['c01-headshot-woman', 'c02-headshot-man', 'c03-headshot-young', 'c04-headshot-senior'];
const C_SCENES: readonly SampleName[] = SET_C.filter((name) => !HEADSHOTS.includes(name));
/** Set B as it is shown today: itself once it has arrived, its stand-ins until then. */
const B_SHOWN: readonly SampleName[] = SET_B.map(liveSample);

type Rule = {
  /** Where the photograph in focus — the first — must come from. */
  readonly lead: readonly SampleName[];
  /** Where any of its first ten may come from. */
  readonly allowed: readonly SampleName[];
};

const SOCIAL: Rule = { lead: SET_A, allowed: SET_A };
const PRODUCTS: Rule = { lead: B_SHOWN, allowed: [...B_SHOWN, ...SET_A] };
const PEOPLE: Rule = { lead: [...HEADSHOTS, ...C_SCENES], allowed: [...SET_C, ...SET_A] };
const NEWS: Rule = { lead: C_SCENES, allowed: [...C_SCENES, ...SET_A] };
const WORK: Rule = { lead: [...C_SCENES, ...SET_A], allowed: [...C_SCENES, ...B_SHOWN, ...SET_A] };

const BY_PURPOSE: Readonly<Record<Purpose, Rule>> = {
  'Photo galleries': SOCIAL,
  'Photo stacks': SOCIAL,
  Moodboards: SOCIAL,
  'Photo stories': SOCIAL,
  'Hero photos': SOCIAL,
  '3D & depth': SOCIAL,
  'Thumbnails & covers': SOCIAL,
  'Timelines & journeys': SOCIAL,
  'Before & after': SOCIAL,
  'Headlines & hooks': SOCIAL,
  'Calls to action': SOCIAL,
  'Lifestyle & looks': SOCIAL,
  'Recaps & memories': SOCIAL,
  'Thanks & celebrations': SOCIAL,
  'Tips & how-to': SOCIAL,
  Products: PRODUCTS,
  'Sales & prices': PRODUCTS,
  'Business posts': PRODUCTS,
  'Product launches & offers': PRODUCTS,
  'Shops, food & places': PRODUCTS,
  'People & teams': PEOPLE,
  'Quotes & reviews': PEOPLE,
  'News & updates': NEWS,
  'Events & dates': NEWS,
  'Events & webinars': NEWS,
  Announcements: NEWS,
  Hiring: NEWS,
  'Numbers & results': NEWS,
  'Customer stories & results': NEWS,
  'Business & apps': WORK,
  'Lists & how it works': WORK,
  'Brand & company': WORK,
};

/** Designs whose set is not their group's, and why. */
const EXCEPTIONS: Readonly<Record<string, Rule>> = {
  // Product designs listed under another group are still about a product.
  'pd-compare': PRODUCTS,
  'pd-spec-sheet': PRODUCTS,
  'pd-price-reveal': PRODUCTS,
  // A feed of social posts.
  'biz-social-feed': SOCIAL,
  // The webinar's speaker is a round portrait beside her name.
  'biz-webinar': PEOPLE,
  // A company's event, not a weekend away.
  'promo-event-recap': NEWS,
  // "Back in stock": a product's story.
  'social-post': PRODUCTS,
};

/** Designs that frame a portrait beside a name — the only ones a headshot may land in. */
const PORTRAIT_DESIGNS = new Set(['biz-team', 'biz-speakers', 'biz-hiring', 'biz-org-chart', 'biz-testimonials', 'kinetic-quote', 'biz-webinar']);

const DESIGNS = TEMPLATE_MANIFEST.filter((t) => t.listed !== false);
const SCENES = DESIGNS.filter((t) => t.kind === 'scene' && t.photoSlots.max > 0);
const FILMS = DESIGNS.filter((t) => t.kind === 'ad');

function ruleFor(id: string, kind: 'scene' | 'ad'): Rule {
  return EXCEPTIONS[id] ?? BY_PURPOSE[purposeOf({ id, kind })];
}

describe('every design opens on its purpose’s set (D-184)', () => {
  it.each(DESIGNS.map((t) => [t.id, t.kind] as const))('%s', (id, kind) => {
    const names = designSampleNames(id, kind).slice(0, 10);
    const rule = ruleFor(id, kind);
    expect(rule.lead, `${id} leads with ${names[0] ?? 'nothing'}`).toContain(names[0]);
    for (const name of names) expect(rule.allowed, `${id} shows ${name}`).toContain(name);
    for (const name of names) expect(LEGACY_SAMPLES as readonly string[], `${id} shows a landscape`).not.toContain(name);
  });

  it('a new project opens on its design’s own samples', () => {
    for (const t of SCENES) {
      const project = createProject({ templateId: t.id, photoCount: t.photoSlots.max });
      const shown = project.scenes[0]?.inputs.photos.map((p) => sampleNameOf(p.mediaId)) ?? [];
      expect(shown.slice(0, 10), t.id).toEqual(designSampleNames(t.id).slice(0, Math.min(10, t.photoSlots.max)));
    }
  });

  it('picking a design deals its samples, and keeps the person’s photos', () => {
    const start = actions.addYourPhotos(['upload:mine'], { maxPhotos: 4 }).apply(createProject({ photoCount: 4 }), { sceneIndex: 0 });
    const picked = actions.setTemplate('biz-team', { photoSlots: { min: 3, max: 9 } }).apply(start, { sceneIndex: 0 });
    const ids = picked.scenes[0]?.inputs.photos.map((p) => p.mediaId) ?? [];
    expect(ids[0]).toBe('upload:mine');
    expect(ids.slice(1)).toEqual(['c01-headshot-woman', 'c02-headshot-man', 'c03-headshot-young'].map((n) => sampleMediaId(n as SampleName)));
  });

  it('only a design that frames a portrait beside a name opens on a headshot', () => {
    for (const t of DESIGNS) {
      if (PORTRAIT_DESIGNS.has(t.id) || t.photoSlots.max === 0) continue;
      const names = designSampleNames(t.id, t.kind).slice(0, Math.max(1, Math.min(10, t.photoSlots.max)));
      for (const name of names) expect(HEADSHOTS, `${t.id} shows ${name}`).not.toContain(name);
    }
  });
});

describe('no photograph twice in one scene, up to ten spots (D-184)', () => {
  it.each(DESIGNS.map((t) => [t.id, t.kind] as const))('%s has ten different samples', (id, kind) => {
    const names = designSampleNames(id, kind);
    expect(names.length).toBeGreaterThanOrEqual(10);
    expect(new Set(names.slice(0, 10)).size).toBe(10);
  });

  it('a scene grown spot by spot to ten shows ten different photographs', () => {
    for (const t of SCENES) {
      const spots = Math.min(10, t.photoSlots.max);
      let project = createProject({ templateId: t.id, photoCount: Math.max(1, t.photoSlots.min) });
      for (let n = Math.max(1, t.photoSlots.min) + 1; n <= spots; n++) {
        project = actions.setPhotoCount(n, { min: t.photoSlots.min, max: t.photoSlots.max }).apply(project, { sceneIndex: 0 });
      }
      const ids = project.scenes[0]?.inputs.photos.map((p) => p.mediaId) ?? [];
      expect(new Set(ids).size, t.id).toBe(ids.length);
    }
  });

  it.each(FILMS.map((t) => t.id))('%s: every beat shows each sample once, from the film’s set or headshots', async (id) => {
    const template = await loadTemplate(id);
    if (template.kind !== 'ad') throw new Error(`${id} is not a film`);
    const scenes = await expandAdTemplate(template);
    const rule = ruleFor(id, 'ad');
    let previousFirst: string | undefined;
    for (const scene of scenes) {
      const ids = scene.inputs.photos.map((p) => p.mediaId);
      if (ids.length <= 10) expect(new Set(ids).size, `${id} ${scene.templateId}`).toBe(ids.length);
      for (const mediaId of ids) {
        const name = sampleNameOf(mediaId);
        expect(name, mediaId).not.toBeNull();
        if (name === null) continue;
        const allowed = PORTRAIT_DESIGNS.has(scene.templateId) ? [...rule.allowed, ...HEADSHOTS] : rule.allowed;
        expect(allowed, `${id} ${scene.templateId} shows ${name}`).toContain(name);
      }
      // Neighbouring beats do not open on the same picture.
      if (ids[0] !== undefined && previousFirst !== undefined) expect(ids[0], `${id} ${scene.templateId}`).not.toBe(previousFirst);
      if (ids[0] !== undefined) previousFirst = ids[0];
    }
  });
});

describe('the sample files (D-184)', () => {
  const root = process.cwd();

  it('every photograph has a description and a shape', () => {
    for (const name of SAMPLE_NAMES) {
      expect(SAMPLE_DESCRIPTIONS[name].length, name).toBeGreaterThan(10);
      expect(SAMPLE_SHAPES[name], name).toBeDefined();
    }
  });

  it('every photograph shown today is encoded, with its source beside it', () => {
    for (const name of SAMPLE_NAMES.filter(isLiveSample)) {
      expect(existsSync(resolve(root, `public/samples/${name}.webp`)), `public/samples/${name}.webp`).toBe(true);
      expect(existsSync(resolve(root, `assets/samples/${name}.jpg`)), `assets/samples/${name}.jpg`).toBe(true);
    }
  });

  it('each stand-in for set B is a different photograph that is itself shown today', () => {
    const standIns = Object.values(B_STAND_INS);
    expect(new Set(standIns).size).toBe(standIns.length);
    for (const name of standIns) expect(isLiveSample(name), name).toBe(true);
  });
});

describe('old sample ids still resolve (D-184)', () => {
  it.each([...LEGACY_SAMPLES])('sample:%s', (name) => {
    expect(sampleNameOf(`sample:${name}`)).toBe(name);
    expect(existsSync(resolve(process.cwd(), `public/samples/${name}.webp`))).toBe(true);
  });

  it('a project saved with the landscapes fetches them', () => {
    const base = createProject();
    const scene = base.scenes[0];
    if (!scene) throw new Error('no scene');
    const saved = { ...base, scenes: [{ ...scene, inputs: { ...scene.inputs, photos: ['sample:dune', 'sample:reef'].map((mediaId) => ({ mediaId, frame: '3:4' as const, sizeMode: 'template' as const, sizePct: 100, cropMode: 'template' as const })) } }] };
    expect(sampleNamesIn(saved)).toEqual(['dune', 'reef']);
  });
});
