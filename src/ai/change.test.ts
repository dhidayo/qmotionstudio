import { describe, expect, it } from 'vitest';
import { soundMediaId } from '@/audio/library';
import { emptyKit, kitPalette, type BrandKit } from '@/brand/kit';
import { DEFAULT_LOGO } from '@/document/defaults';
import * as actions from '@/document/actions';
import { migrate } from '@/document/migrate';
import type { Project } from '@/document/types';
import { commit, emptyHistory, undo } from '@/state/undo';
import { lookPreset } from '@/templates/_shared/look';
import type { Template } from '@/templates/schema';
import { AI_MUSIC, type DesignFact } from './catalogue';
import { AI_TEMPLATE_FACTS } from './catalogue.generated';
import {
  CHANGE_UNDO_LABEL, changeContext, checkBoth, describeDesign, designIds, matchScenes, newScenes, plainNotes, planChange, splitCaption,
} from './change';
import { validatePlan, type DesignPlan } from './plan';
import { buildProject, loadPlanTemplates } from './planToProject';

/** The value, or the test fails here rather than later. */
function must<T>(value: T | undefined | null): T {
  if (value === undefined || value === null) throw new Error('expected a value');
  return value;
}

/*
 * "Change it by asking" (D-238) without the AI: a design is described as a
 * plan, the plan is changed by hand as the model might change it, and the
 * difference is made into one undoable step. What the plan does not describe
 * — the person's layers on top, their recorded voice, their own photos in a
 * kept scene — must come through untouched.
 */

const designs = AI_TEMPLATE_FACTS.filter((f): f is DesignFact => f.kind === 'scene' && f.listed && f.tier === 'free' && f.aspects.includes('9:16'));
const plain = designs.filter((f) => f.slots.some((s) => s.list === undefined) && f.photos.min >= 1);
const [a, b, c, d] = [must(plain[0]), must(plain[1]), must(plain[2]), must(plain[3])];
const slotOf = (fact: DesignFact): string => must(fact.slots.find((s) => s.list === undefined)).id;
const music = must(AI_MUSIC.find((sound) => sound.loop !== undefined));
const otherMusic = must(AI_MUSIC.find((sound) => sound.loop !== undefined && sound.id !== music.id));

const kit: BrandKit = {
  ...emptyKit('Mama Tee Bakes', 1),
  colours: ['#14213d', '#fca311', '#ffffff'],
  fontHeadline: 'sys:georgia',
  fontBody: 'sys:verdana',
  logo: { ...DEFAULT_LOGO, mediaId: 'media_logo1' },
  handle: '@mamateebakes',
};
const own = ['media_aaa', 'media_bbb'];

function videoPlan(): DesignPlan {
  return {
    name: 'Bread Friday', mode: 'video', aspect: '9:16', purpose: '', filmId: '', lookId: 'cream', fontHeadline: 'design', fontBody: 'design',
    useLogo: false, musicId: music.id, caption: 'Fresh from the oven.', hashtags: ['bread'],
    scenes: [a, b, c].map((fact, index) => ({
      templateId: fact.id, durationMs: fact.defaultMs, transition: index === 0 ? 'cut' as const : 'crossFade' as const,
      photos: 'mine' as const, photoCount: fact.photos.min, texts: [{ slot: slotOf(fact), text: `Words ${String(index + 1)}` }],
    })),
  };
}

const ctxFor = (project: Project): ReturnType<typeof changeContext> =>
  changeContext(project, { tier: 'free', kit, ownPhotos: own.length, workspace: 'business' });

/** A video made as Describe your design makes one, then given the person's own layer and recorded voice. */
async function made(): Promise<{ project: Project; templates: Map<string, Template> }> {
  const base = videoPlan();
  const valid = validatePlan(base, { tier: 'free', mode: 'video', aspect: '9:16', ownPhotos: own.length, kit: { palette: kitPalette(kit), hasLogo: true }, workspace: 'business' });
  const templates = await loadPlanTemplates(valid);
  let project = buildProject(valid, templates, { kit, photoIds: own });
  const layer = actions.makeOverlay({ kind: 'photo', mediaId: 'media_layer' }, { startMs: 0, endMs: 2_000, track: 0 });
  const voice = actions.makeAudioClip('media_voice', { durationMs: 4_000 });
  project = { ...project, overlays: [layer], audio: [...project.audio, voice] };
  return { project, templates: new Map(templates) };
}

/** The design described, the plan changed by `edit`, and the change worked out and applied as the studio does. */
async function change(project: Project, templates: Map<string, Template>, edit: (plan: DesignPlan) => DesignPlan) {
  const described = describeDesign(project, templates, kit);
  if (!described.ok) throw new Error(described.reason);
  const { before, after } = checkBoth(described.plan, edit(structuredClone(described.plan)), ctxFor(project));
  const all = new Map([...templates, ...await loadPlanTemplates(after)]);
  const built = newScenes(project, before, after, matchScenes(before.scenes, after.scenes), all, { kit, photoIds: own });
  const planned = planChange(project, before, after, built, all, { kit });
  const next = planned.action === null ? project : planned.action.apply(project, { sceneIndex: 0 });
  return { described: described.plan, planned, next };
}

describe('describeDesign', () => {
  it('reads a design made from the catalogue as its plan', async () => {
    const { project, templates } = await made();
    const described = describeDesign(project, templates, kit);
    if (!described.ok) throw new Error(described.reason);
    expect(described.plan).toMatchObject({ mode: 'video', aspect: '9:16', lookId: 'cream', musicId: music.id, caption: 'Fresh from the oven.', hashtags: ['bread'], filmId: '' });
    expect(described.plan.scenes.map((s) => s.templateId)).toEqual([a.id, b.id, c.id]);
    expect(described.plan.scenes[0]?.photos).toBe('mine');
    expect(described.plan.scenes[1]?.texts).toContainEqual({ slot: slotOf(b), text: 'Words 2' });
    expect(described.colours).toEqual(project.scenes[0]?.inputs.look.palette);
  });

  it('says plainly when a design is not built from layouts it knows', async () => {
    const { project, templates } = await made();
    const strange = { ...project, scenes: project.scenes.map((s, i) => (i === 1 ? { ...s, templateId: 'not-a-design' } : s)) };
    const described = describeDesign(strange, templates, kit);
    expect(described.ok).toBe(false);
    if (!described.ok) expect(described.reason).toMatch(/cannot be changed by asking.*change anything by hand/);
  });

  it('splits a caption from its hashtags', () => {
    expect(splitCaption('Fresh bread.\n\n#bread #lagos')).toEqual({ caption: 'Fresh bread.', hashtags: ['bread', 'lagos'] });
    expect(splitCaption('Fresh bread #today')).toEqual({ caption: 'Fresh bread #today', hashtags: [] });
    expect(splitCaption('')).toEqual({ caption: '', hashtags: [] });
  });
});

describe('planChange', () => {
  it('changes nothing when the plan comes back as it went', async () => {
    const { project, templates } = await made();
    const { planned, next } = await change(project, templates, (plan) => plan);
    expect(planned.action).toBeNull();
    expect(planned.changes).toEqual([]);
    expect(next).toBe(project);
  });

  it('rewords one scene and keeps everything else of it', async () => {
    const { project, templates } = await made();
    const cropped = { ...project, scenes: project.scenes.map((s, i) => (i === 1 ? { ...s, inputs: { ...s.inputs, slotTransforms: { x: { dx: 0.1 } } as never } } : s)) };
    const { planned, next } = await change(cropped, templates, (plan) => {
      const scene = must(plan.scenes[1]);
      return { ...plan, scenes: plan.scenes.map((s, i) => (i === 1 ? { ...scene, texts: [{ slot: slotOf(b), text: 'Fresh every Friday' }] } : s)) };
    });
    expect(next.scenes[1]?.inputs.texts[slotOf(b)]).toBe('Fresh every Friday');
    expect(next.scenes[1]?.id).toBe(cropped.scenes[1]?.id);
    expect(next.scenes[1]?.inputs.slotTransforms).toEqual(cropped.scenes[1]?.inputs.slotTransforms);
    expect(next.scenes[1]?.inputs.photos).toEqual(cropped.scenes[1]?.inputs.photos);
    expect(next.scenes[0]).toBe(cropped.scenes[0]);
    expect(planned.changes).toEqual([expect.stringMatching(/^Scene 2: .+ reworded$/)]);
    expect(migrate(JSON.parse(JSON.stringify(next))).ok).toBe(true);
  });

  it('adds a scene, keeps the layers and the voice, and is one undo step', async () => {
    const { project, templates } = await made();
    const { planned, next } = await change(project, templates, (plan) => ({
      ...plan,
      scenes: [...plan.scenes.slice(0, 2), { templateId: d.id, durationMs: d.defaultMs, transition: 'push', photos: 'mine', photoCount: d.photos.min, texts: [{ slot: slotOf(d), text: 'We deliver' }] }, ...plan.scenes.slice(2)],
    }));
    expect(next.scenes.map((s) => s.templateId)).toEqual([a.id, b.id, d.id, c.id]);
    expect(next.scenes[2]?.inputs.texts[slotOf(d)]).toBe('We deliver');
    expect(next.scenes[2]?.transitionIn?.kind).toBe('push');
    expect(next.scenes[3]?.id).toBe(project.scenes[2]?.id);
    // The new scene wears the design's colours, as the others do.
    expect(next.scenes[2]?.inputs.look.palette).toEqual(project.scenes[0]?.inputs.look.palette);
    // The person's photos are dealt into it, not samples only.
    expect(next.scenes[2]?.inputs.photos.some((p) => own.includes(p.mediaId))).toBe(true);
    expect(next.overlays).toEqual(project.overlays);
    expect(next.audio.find((clip) => clip.mediaId === 'media_voice')).toEqual(project.audio.find((clip) => clip.mediaId === 'media_voice'));
    expect(planned.changes[0]).toMatch(/^Added scene 3: /);
    expect(migrate(JSON.parse(JSON.stringify(next))).ok).toBe(true);

    const action = must(planned.action);
    const done = commit(emptyHistory, project, action.apply(project, { sceneIndex: 0 }), { label: action.label });
    expect(done.history.past).toHaveLength(1);
    expect(done.history.past[0]?.label).toBe(CHANGE_UNDO_LABEL);
    expect(undo(done.history, done.project).project).toEqual(project);
  });

  it('removes and reorders scenes, keeping each kept scene as it was', async () => {
    const { project, templates } = await made();
    const { planned, next } = await change(project, templates, (plan) => ({ ...plan, scenes: [must(plan.scenes[2]), must(plan.scenes[1])] }));
    expect(next.scenes.map((s) => s.id)).toEqual([project.scenes[2]?.id, project.scenes[1]?.id]);
    expect(next.scenes[0]?.transitionIn).toBeNull();
    expect(next.scenes[1]?.transitionIn).not.toBeNull();
    expect(next.scenes[1]?.inputs).toEqual(project.scenes[1]?.inputs);
    expect(planned.changes).toEqual(expect.arrayContaining([expect.stringMatching(/^Removed “.+” \(was scene 1\)$/), 'Scenes put in a new order']));
  });

  it('shares a new length across the scenes', async () => {
    const { project, templates } = await made();
    const { planned, next } = await change(project, templates, (plan) => ({
      ...plan,
      scenes: plan.scenes.map((s) => ({ ...s, durationMs: 5_000 })),
    }));
    const facts = [a, b, c];
    next.scenes.forEach((scene, i) => {
      const fact = must(facts[i]);
      expect(scene.durationMs).toBe(Math.min(fact.maxMs, Math.max(fact.minMs, 5_000)));
    });
    const total = next.scenes.reduce((sum, s) => sum + s.durationMs, 0);
    const was = project.scenes.reduce((sum, s) => sum + s.durationMs, 0);
    if (total !== was) expect(planned.changes).toContainEqual(expect.stringMatching(/^Length: about /));
  });

  it('changes the colours of every scene, or keeps them for "design"', async () => {
    const { project, templates } = await made();
    const navy = must(lookPreset('navy'));
    const { planned, next } = await change(project, templates, (plan) => ({ ...plan, lookId: 'navy' }));
    for (const scene of next.scenes) expect(scene.inputs.look.palette).toEqual(navy.palette);
    expect(planned.changes).toContain(`Colours: ${navy.label}`);
    const kept = await change(project, templates, (plan) => ({ ...plan, lookId: 'design' }));
    expect(kept.planned.action).toBeNull();
  });

  it('swaps only the library music; the recorded voice stays', async () => {
    const { project, templates } = await made();
    const { planned, next } = await change(project, templates, (plan) => ({ ...plan, musicId: otherMusic.id }));
    expect(next.audio.map((clip) => clip.mediaId)).toEqual([soundMediaId(otherMusic), 'media_voice']);
    expect(planned.changes).toContain(`Music: ${otherMusic.name}`);
    const silent = await change(project, templates, (plan) => ({ ...plan, musicId: '' }));
    expect(silent.next.audio.map((clip) => clip.mediaId)).toEqual(['media_voice']);
  });

  it('rewrites the caption and the name only when they change', async () => {
    const { project, templates } = await made();
    const { planned, next } = await change(project, templates, (plan) => ({ ...plan, caption: 'Warm bread, every Friday.', name: 'Friday bread' }));
    expect(next.caption).toBe('Warm bread, every Friday.\n\n#bread');
    expect(next.name).toBe('Friday bread');
    expect(planned.changes).toEqual(['Caption rewritten', 'Name: “Friday bread”']);
  });

  it('gives an image a new layout with the person’s photos and keeps their layer', async () => {
    const imagePlan: DesignPlan = { ...videoPlan(), mode: 'image', aspect: '4:5', musicId: '', scenes: [must(videoPlan().scenes[0])] };
    const ctx = { tier: 'free' as const, mode: 'image' as const, aspect: '4:5' as const, ownPhotos: 2, kit: { palette: kitPalette(kit), hasLogo: true }, workspace: 'business' as const };
    const valid = validatePlan(imagePlan, ctx);
    const templates = new Map(await loadPlanTemplates(valid));
    const layer = actions.makeOverlay({ kind: 'photo', mediaId: 'media_layer' }, { startMs: 0, endMs: 2_000, track: 0 });
    const project = { ...buildProject(valid, templates, { kit, photoIds: own }), overlays: [layer] };
    const target = must(designs.find((f) => f.aspects.includes('4:5') && f.id !== a.id && f.photos.min >= 1 && f.slots.some((s) => s.list === undefined)));
    const { planned, next } = await change(project, templates, (plan) => ({
      ...plan, scenes: [{ ...must(plan.scenes[0]), templateId: target.id, texts: [{ slot: slotOf(target), text: 'Fresh bread' }] }],
    }));
    expect(next.scenes).toHaveLength(1);
    expect(next.scenes[0]?.templateId).toBe(target.id);
    expect(next.scenes[0]?.inputs.photos.some((p) => own.includes(p.mediaId))).toBe(true);
    expect(next.overlays).toEqual([layer]);
    expect(planned.changes).toEqual([`New layout: ${target.name}`]);
  });

  it('keeps a design the person already uses, even one not offered for new designs', async () => {
    const { project, templates } = await made();
    const hidden = AI_TEMPLATE_FACTS.map((fact) => (fact.id === b.id ? { ...fact, listed: false } : fact));
    const ctx = changeContext(project, { tier: 'free', kit, ownPhotos: 2, workspace: 'business', facts: hidden });
    const described = describeDesign(project, templates, kit, hidden);
    if (!described.ok) throw new Error(described.reason);
    expect(validatePlan(described.plan, ctx).scenes.map((s) => s.templateId)).toEqual(designIds(project));
    const fresh = validatePlan(described.plan, { ...ctx, keep: new Set() });
    expect(fresh.scenes[1]?.templateId).not.toBe(b.id);
  });
});

describe('plainNotes', () => {
  it('turns the checker’s notes into plain words, once each', () => {
    expect(plainNotes(['x: shortened "headline" to 20 characters', 'y: shortened "subline" to 40 characters', 'video cut to 30s', 'mode image → video'])).toEqual([
      'Some words were shortened to fit their space.',
      'The video was kept within your plan’s length.',
    ]);
  });
});
