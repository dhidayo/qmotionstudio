import { describe, expect, it } from 'vitest';
import { CAPTION_LIMITS, captionWarnings } from '@/export/sizes';
import { PALETTES } from '@/templates/_shared/look';
import { WORKSPACES } from '@/templates/workspaces';
import { MAX_NAME } from '@/ui/projects/useProjectActions';
import type { DesignFact, FilmFact } from './catalogue';
import { AI_TEMPLATE_FACTS } from './catalogue.generated';
import {
  MAX_HASHTAGS, MAX_VIDEO_SCENES, PLAN_NAME_MAX, cleanHashtags, fallbackPlans, fitCaption, pickDesign, trimWords, validatePlan, validatePlans,
  type DesignPlan, type PlanContext, type PlanScene,
} from './plan';
import { PLAN_RESPONSE_SCHEMA } from './schema';

/** The value, or the test fails here rather than later. */
function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('expected a value');
  return value;
}

const designs = AI_TEMPLATE_FACTS.filter((f): f is DesignFact => f.kind === 'scene' && f.listed);
const films = AI_TEMPLATE_FACTS.filter((f): f is FilmFact => f.kind === 'ad' && f.listed);
const everyShape = (f: { aspects: readonly string[] }): boolean => f.aspects.length === 5;

const free = designs.find((f) => f.tier === 'free' && everyShape(f) && f.slots.some((s) => s.list === undefined && s.max >= 30) && f.photos.max >= 2) as DesignFact;
const pro = designs.find((f) => f.tier === 'pro' && everyShape(f)) as DesignFact;
const listed = designs.find((f) => f.tier === 'free' && everyShape(f) && f.slots.some((s) => s.list === 'words')) as DesignFact;
const freeFilm = films.find((f) => f.tier === 'free' && everyShape(f)) as FilmFact;
const textSlot = must(free.slots.find((s) => s.list === undefined && s.max >= 30));

const ctx: PlanContext = { tier: 'free', mode: 'image', aspect: '9:16', ownPhotos: 3, kit: null, workspace: 'social' };
const video: PlanContext = { ...ctx, mode: 'video' };

function scene(over: Partial<PlanScene> = {}): PlanScene {
  return { templateId: free.id, durationMs: free.defaultMs, transition: 'crossFade', photos: 'mine', photoCount: free.photos.default, texts: [], ...over };
}

function plan(over: Partial<DesignPlan> = {}): DesignPlan {
  return {
    name: 'Fresh bread Friday', mode: 'image', aspect: '9:16', purpose: free.purpose, filmId: '', lookId: 'design',
    fontHeadline: 'design', fontBody: 'design', useLogo: false, musicId: '', scenes: [scene()], caption: 'Warm loaves from 7am.', hashtags: ['bakery'],
    ...over,
  };
}

describe('the schema', () => {
  it('is strict: every object closed, every field required, no nullable', () => {
    const walk = (node: unknown): void => {
      if (node === null || typeof node !== 'object') return;
      const record = node as Record<string, unknown>;
      expect(record).not.toHaveProperty('nullable');
      if (record['type'] === 'object') {
        expect(record['additionalProperties']).toBe(false);
        expect([...(record['required'] as string[])].sort()).toEqual(Object.keys(record['properties'] as object).sort());
      }
      for (const value of Object.values(record)) walk(value);
    };
    walk(PLAN_RESPONSE_SCHEMA);
  });
});

describe('validatePlan', () => {
  it('passes a good image plan through unchanged', () => {
    const result = validatePlan(plan({ scenes: [scene({ texts: [{ slot: textSlot.id, text: 'Fresh bread' }] })] }), ctx);
    expect(result.fixes).toEqual([]);
    expect(result.scenes).toHaveLength(1);
    expect(result.scenes[0]).toMatchObject({ templateId: free.id, photos: 'mine', texts: { [textSlot.id]: 'Fresh bread' }, transitionIn: null });
    expect(result.caption).toBe('Warm loaves from 7am.\n\n#bakery');
  });

  it('replaces an unknown design with the first free one for the purpose', () => {
    const result = validatePlan(plan({ scenes: [scene({ templateId: 'no-such-design' })] }), ctx);
    const chosen = designs.find((f) => f.id === result.scenes[0]?.templateId);
    expect(chosen?.tier).toBe('free');
    expect(chosen?.purpose).toBe(free.purpose);
    expect(result.fixes.join()).toContain('no-such-design');
  });

  it('keeps Pro designs from Free, and gives them to Pro', () => {
    const asked = plan({ purpose: pro.purpose, scenes: [scene({ templateId: pro.id })] });
    expect(validatePlan(asked, ctx).scenes[0]?.templateId).not.toBe(pro.id);
    expect(validatePlan(asked, { ...ctx, tier: 'pro' }).scenes[0]?.templateId).toBe(pro.id);
  });

  it('falls back to the workspace opener when the purpose has no design', () => {
    const result = validatePlan(plan({ purpose: 'Hiring', scenes: [scene({ templateId: 'nope' })] }), { ...ctx, workspace: 'business' });
    expect(result.scenes[0]?.templateId).toBe(WORKSPACES.business.opener.templateId);
  });

  it('never offers a design that is not made for the shape', () => {
    const narrow = designs.find((f) => !f.aspects.includes('16:9'));
    if (narrow === undefined) return;
    const result = validatePlan(plan({ aspect: '16:9', scenes: [scene({ templateId: narrow.id })] }), { ...ctx, aspect: '16:9', tier: 'pro' });
    expect(result.scenes[0]?.templateId).not.toBe(narrow.id);
  });

  it('drops unknown slots and cuts long words at a word', () => {
    const long = 'Our sourdough is proved for thirty six hours and baked before sunrise every single day of the week';
    const result = validatePlan(plan({ scenes: [scene({ texts: [{ slot: 'made-up', text: 'x' }, { slot: textSlot.id, text: long }] })] }), ctx);
    const text = result.scenes[0]?.texts[textSlot.id] ?? '';
    expect(result.scenes[0]?.texts).not.toHaveProperty('made-up');
    expect(text.length).toBeLessThanOrEqual(textSlot.max);
    expect(long.startsWith(text)).toBe(true);
    expect(long.charAt(text.length)).toBe(' ');
  });

  it('joins a list slot said more than once with its separator, cut at an entry', () => {
    const slot = must(listed.slots.find((s) => s.list === 'words'));
    const entries = Array.from({ length: 40 }, (_, i) => `Item ${String(i + 1)}`);
    const result = validatePlan(plan({ purpose: listed.purpose, scenes: [scene({ templateId: listed.id, photoCount: listed.photos.default, texts: entries.map((text) => ({ slot: slot.id, text })) })] }), ctx);
    const text = result.scenes[0]?.texts[slot.id] ?? '';
    const sep = slot.sep ?? ',';
    expect(text.length).toBeLessThanOrEqual(slot.max);
    expect(text.startsWith(`Item 1${sep === ',' ? ', ' : ` ${sep} `}Item 2`)).toBe(true);
    expect(text.split(sep).map((e) => e.trim()).every((e) => /^Item \d+$/.test(e))).toBe(true);
  });

  it('holds durations and photo counts to the design and the plan', () => {
    const short = validatePlan(plan({ scenes: [scene({ durationMs: 1, photoCount: 999 })] }), ctx);
    expect(short.scenes[0]?.durationMs).toBe(free.minMs);
    expect(short.scenes[0]?.photoCount).toBe(free.photos.max);
    const long = validatePlan(plan({ scenes: [scene({ durationMs: 10_000_000, photoCount: -4 })] }), ctx);
    expect(long.scenes[0]?.durationMs).toBe(Math.min(free.maxMs, 60_000));
    expect(long.scenes[0]?.photoCount).toBe(free.photos.min);
  });

  it('uses samples when the person has no photos', () => {
    expect(validatePlan(plan(), { ...ctx, ownPhotos: 0 }).scenes[0]?.photos).toBe('samples');
  });

  it('gives an image exactly one scene, no film and no music', () => {
    const result = validatePlan(plan({ filmId: freeFilm.id, musicId: 'upbeat-pulse', scenes: [scene(), scene(), scene()] }), ctx);
    expect(result.scenes).toHaveLength(1);
    expect(result.filmId).toBe('');
    expect(result.musicId).toBe('');
    expect(result.mode).toBe('image');
  });

  it('follows the mode and shape the person chose', () => {
    const result = validatePlan(plan({ mode: 'video', aspect: '16:9' }), ctx);
    expect(result.mode).toBe('image');
    expect(result.aspect).toBe('9:16');
  });

  it('takes a film’s beats, with the texts said for each', () => {
    const first = AI_TEMPLATE_FACTS.find((f) => f.id === freeFilm.beats[0]?.templateId) as DesignFact;
    const slot = first.slots[0];
    const result = validatePlan(plan({
      mode: 'video', filmId: freeFilm.id, purpose: freeFilm.purpose, musicId: 'upbeat-pulse',
      scenes: [scene({ templateId: first.id, texts: slot ? [{ slot: slot.id, text: 'Hello' }] : [] }), ...Array.from({ length: 20 }, () => scene())],
    }), video);
    expect(result.filmId).toBe(freeFilm.id);
    expect(result.scenes.map((s) => s.templateId)).toEqual(freeFilm.beats.map((b) => b.templateId).slice(0, result.scenes.length));
    if (slot) expect(result.scenes[0]?.texts[slot.id]).toBe('Hello');
    expect(result.musicId).toBe('upbeat-pulse');
  });

  it('builds a video scene by scene: transitions after the first, at most eight, within the plan’s length', () => {
    const many = Array.from({ length: 12 }, () => scene({ durationMs: free.minMs, transition: 'push' }));
    const result = validatePlan(plan({ mode: 'video', purpose: 'Announcements', scenes: many }), video);
    expect(result.filmId).toBe('');
    expect(result.scenes.length).toBeLessThanOrEqual(MAX_VIDEO_SCENES);
    expect(result.scenes[0]?.transitionIn).toBeNull();
    expect(result.scenes[1]?.transitionIn?.kind).toBe('push');
    const long = validatePlan(plan({ mode: 'video', purpose: 'Announcements', scenes: Array.from({ length: 8 }, () => scene({ durationMs: free.maxMs })) }), video);
    expect(long.scenes.reduce((n, s) => n + s.durationMs, 0)).toBeLessThanOrEqual(30_000);
  });

  it('gives a video with no scenes and no film a film for its purpose', () => {
    const result = validatePlan(plan({ mode: 'video', purpose: 'Hiring', scenes: [] }), video);
    expect(films.find((f) => f.id === result.filmId)?.tier).toBe('free');
  });

  it('cleans the name', () => {
    expect(validatePlan(plan({ name: `  ${'A'.repeat(200)}  ` }), ctx).name).toHaveLength(80);
    expect(validatePlan(plan({ name: '   ' }), ctx).name).toBe(free.name);
    // The same rule as the studio's own names.
    expect(PLAN_NAME_MAX).toBe(MAX_NAME);
  });

  it('keeps known fonts and replaces unknown ones', () => {
    const result = validatePlan(plan({ fontHeadline: 'sys:georgia', fontBody: 'Comic Sans' }), ctx);
    expect(result.fontHeadline).toBe('sys:georgia');
    expect(result.fontBody).toBe('body');
    expect(validatePlan(plan({ fontHeadline: 'nope' }), ctx).fontHeadline).toBe('headline');
  });

  it('uses the brand look only when its text reads on its background', () => {
    const good = { palette: PALETTES.navy.palette, hasLogo: true };
    const poor = { palette: { ...PALETTES.navy.palette, ink: '#1a2a50' }, hasLogo: true };
    expect(validatePlan(plan({ lookId: 'brand' }), { ...ctx, kit: good }).lookId).toBe('brand');
    expect(validatePlan(plan({ lookId: 'brand' }), { ...ctx, kit: poor }).lookId).toBe('design');
    expect(validatePlan(plan({ lookId: 'brand' }), ctx).lookId).toBe('design');
    expect(validatePlan(plan({ lookId: 'tartan' }), ctx).lookId).toBe('design');
    expect(validatePlan(plan({ lookId: 'cream' }), ctx).lookId).toBe('cream');
  });

  it('puts a logo on only when the kit has one', () => {
    expect(validatePlan(plan({ useLogo: true }), ctx).useLogo).toBe(false);
    expect(validatePlan(plan({ useLogo: true }), { ...ctx, kit: { palette: PALETTES.paper.palette, hasLogo: true } }).useLogo).toBe(true);
  });

  it('keeps at most three variations', () => {
    expect(validatePlans({ variations: [plan(), plan(), plan(), plan()] }, ctx)).toHaveLength(3);
    expect(validatePlans({ variations: [] }, ctx)).toEqual([]);
  });

  it('skips entries that are not objects: a null variation, scene or text never throws (D-232)', () => {
    const scene = plan().scenes[0];
    if (scene === undefined) throw new Error('The sample plan has a scene.');
    const odd = { variations: [null, plan({ scenes: [null, { ...scene, texts: [null, 'words', [], ...scene.texts] }] } as unknown as Partial<DesignPlan>), 'plan', 7] } as unknown as Parameters<typeof validatePlans>[0];
    const plans = validatePlans(odd, ctx);
    expect(plans).toHaveLength(1);
    expect(plans[0]?.scenes).toHaveLength(1);
    const video = { variations: [plan({ mode: 'video', filmId: '', scenes: [null, scene, null] } as unknown as Partial<DesignPlan>)] } as unknown as Parameters<typeof validatePlans>[0];
    expect(() => validatePlans(video, { ...ctx, mode: 'video' })).not.toThrow();
  });
});

describe('captions', () => {
  it('cleans hashtags: one hash, letters and digits, each once, at most eight', () => {
    expect(cleanHashtags(['#Lagos', 'lagos', '##small biz!', '', 7, 'Ọjà'])).toEqual(['#Lagos', '#smallbiz', '#Ọjà']);
    expect(cleanHashtags(Array.from({ length: 20 }, (_, i) => `tag${String(i)}`))).toHaveLength(MAX_HASHTAGS);
  });

  it('fits the strictest platform of the shape, keeping the tags', () => {
    const long = 'Fresh bread every morning. '.repeat(40);
    const wide = fitCaption(long, ['bakery'], '16:9');
    expect(captionWarnings(wide, ['16:9'])).toEqual([]);
    expect(Array.from(wide).length).toBeLessThanOrEqual(CAPTION_LIMITS.X);
    expect(wide.endsWith('\n\n#bakery')).toBe(true);
    expect(fitCaption(long, [], '9:16').length).toBeLessThanOrEqual(CAPTION_LIMITS.Instagram);
    expect(fitCaption('', [], '1:1')).toBe('');
  });
});

describe('trimWords', () => {
  it('cuts at the last space before the limit', () => {
    expect(trimWords('Fresh bread every morning', 12)).toBe('Fresh bread');
    expect(trimWords('Supercalifragilistic', 5)).toBe('Super');
    expect(trimWords('  spaced   out  ', 20)).toBe('spaced out');
  });
});

describe('fallbackPlans', () => {
  it('gives three free designs in the shape for an image, and three films for a video', () => {
    const images = fallbackPlans(ctx);
    expect(images).toHaveLength(3);
    for (const p of images) {
      const fact = designs.find((f) => f.id === p.scenes[0]?.templateId);
      expect(fact?.tier).toBe('free');
      expect(fact?.aspects).toContain('9:16');
    }
    const videos = fallbackPlans(video);
    expect(videos).toHaveLength(3);
    expect(new Set(videos.map((p) => p.filmId)).size).toBe(3);
  });

  it('picks a design for any purpose', () => {
    expect(pickDesign('', 'Not a purpose', ctx).tier).toBe('free');
  });
});
