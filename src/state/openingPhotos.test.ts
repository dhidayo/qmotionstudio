import { describe, expect, it } from 'vitest';
import * as actions from '@/document/actions';
import { createProject, createSceneFrom, openingPhotoCount } from '@/document/defaults';
import type { PhotoInput, Project, Scene } from '@/document/types';
import { sampleMediaId } from '@/media/sampleNames';
import { heroProject } from '@/landing/heroRender';
import { HERO_DESIGNS, HERO_PHOTOS } from '@/landing/heroDesigns';
import { emptyVideo, starterProject } from './starter';
import { prepareTemplateChange } from './templateChange';
import { expandAdTemplate } from '@/templates/ad';
import { TEMPLATE_MANIFEST } from '@/templates/manifest';
import { loadSceneTemplate, loadTemplate } from '@/templates/registry';
import { beatSamples, designSamples } from '@/templates/samplePhotos';
import { WORKSPACE_IDS } from '@/templates/workspaces';
import { cycles } from '@/templates/_test/drawnPhotos';

/**
 * Every design opens showing each sample photograph once (D-185), by every
 * route there is to it: a link or a thumbnail, Start here and the library
 * (from each workspace's starter, and from an empty video), a new scene in a
 * film, a film itself, and the landing page.
 *
 * Two things are checked for each opening, in every frame shape the design
 * takes. Its spots hold different photographs, as far as the design's list
 * goes (at least ten; a design of twelve spots repeats from the start of its
 * list rather than leave a frame empty). And the design draws no spot as two
 * photographs (`cycles`, _test/drawnPhotos.ts): the team's six people from
 * four spots showed two faces twice, though their spots were all different.
 * A design that draws more than its list holds — a photo wall of forty
 * tiles — may come round again once every photograph on the list is shown.
 */

const DESIGNS = TEMPLATE_MANIFEST.filter((t) => t.kind === 'scene' && t.photoSlots.max > 0);
const FILMS = TEMPLATE_MANIFEST.filter((t) => t.kind === 'ad');

/** What is wrong with a scene as it opens, or nothing. `list` is the samples it was dealt from. */
async function faults(scene: Scene, list: readonly string[]): Promise<string[]> {
  const template = await loadSceneTemplate(scene.templateId);
  const ids = scene.inputs.photos.map((p) => p.mediaId);
  const shown = ids.slice(0, list.length);
  const out: string[] = [];
  const twice = shown.filter((id, i) => shown.indexOf(id) !== i);
  if (twice.length > 0) out.push(`${scene.templateId}: spots repeat ${twice.join(', ')}`);
  if (ids.length < list.length) {
    for (const aspect of template.supportedAspects) {
      if (cycles(template, scene, aspect)) out.push(`${scene.templateId} at ${aspect}: ${ids.length} spots, drawn as more photographs`);
    }
  }
  return out;
}

const firstScene = (project: Project): Scene => {
  const scene = project.scenes[0];
  if (!scene) throw new Error('no scene');
  return scene;
};

describe('a design opens on each sample once, by every route (D-185)', () => {
  it('a link and a thumbnail: the design’s own number of spots', async () => {
    const wrong: string[] = [];
    for (const t of DESIGNS) {
      const scene = firstScene(createProject({ templateId: t.id }));
      expect(scene.inputs.photos.length, t.id).toBe(t.photoSlots.default);
      wrong.push(...await faults(scene, designSamples(t.id)));
    }
    expect(wrong).toEqual([]);
  }, 120_000);

  it.each([...WORKSPACE_IDS, 'empty video'])('Start here and the library, from %s', async (from) => {
    const start = from === 'empty video' ? emptyVideo('9:16') : starterProject(from as typeof WORKSPACE_IDS[number]);
    const wrong: string[] = [];
    for (const t of DESIGNS) {
      const change = await prepareTemplateChange(start, t.id);
      const scene = firstScene(change.action.apply(start, actions.FIRST_SCENE));
      expect(scene.inputs.photos.length, t.id).toBeGreaterThanOrEqual(t.photoSlots.default ?? 0);
      wrong.push(...await faults(scene, designSamples(t.id)));
    }
    expect(wrong).toEqual([]);
  }, 120_000);

  it('a new scene in a film, from the scene picker', async () => {
    const from = firstScene(starterProject('both'));
    const wrong: string[] = [];
    for (const t of DESIGNS) {
      const template = await loadSceneTemplate(t.id);
      const scene = createSceneFrom(t.id, { durationMs: template.defaultDurationMs, photoCount: template.photoSlots.default, from });
      wrong.push(...await faults(scene, designSamples(t.id)));
    }
    expect(wrong).toEqual([]);
  }, 120_000);

  it.each(FILMS.map((t) => t.id))('%s: every beat', async (id) => {
    const film = await loadTemplate(id);
    if (film.kind !== 'ad') throw new Error(`${id} is not a film`);
    const wrong: string[] = [];
    for (const scene of await expandAdTemplate(film)) wrong.push(...await faults(scene, beatSamples(id, scene.templateId)));
    expect(wrong).toEqual([]);
  });

  it('the landing page’s designs', async () => {
    const wrong: string[] = [];
    for (const [turn, design] of HERO_DESIGNS.entries()) {
      const scene = firstScene(heroProject(design, turn));
      expect(scene.inputs.photos.length, design.templateId).toBe(openingPhotoCount(design.templateId));
      wrong.push(...await faults(scene, HERO_PHOTOS.map(sampleMediaId)));
    }
    expect(wrong).toEqual([]);
  });
});

describe('a person’s photos, fewer than a design’s people (D-185)', () => {
  const mine = ['upload:mine-1', 'upload:mine-2'];
  const spot = (mediaId: string): PhotoInput => ({ mediaId, frame: '3:4', sizeMode: 'template', sizePct: 100, cropMode: 'template' });

  it('picking the team keeps them once each and fills the rest with headshots', async () => {
    const base = createProject({ templateId: 'depth-parallax' });
    const scene = firstScene(base);
    const start: Project = { ...base, scenes: [{ ...scene, inputs: { ...scene.inputs, photos: mine.map(spot) } }] };
    for (const id of ['biz-team', 'biz-hiring']) {
      const change = await prepareTemplateChange(start, id);
      const picked = firstScene(change.action.apply(start, actions.FIRST_SCENE));
      const ids = picked.inputs.photos.map((p) => p.mediaId);
      expect(ids.slice(0, 2), id).toEqual(mine);
      expect(ids.length, id).toBe(6);
      expect(new Set(ids).size, id).toBe(6);
      expect(await faults(picked, designSamples(id))).toEqual([]);
    }
  });

  it('a film deals them once each in its team beat, and samples in the spots left', async () => {
    for (const id of ['promo-company-intro', 'promo-hiring']) {
      const film = await loadTemplate(id);
      if (film.kind !== 'ad') throw new Error(`${id} is not a film`);
      const beats = await expandAdTemplate(film, { photoIds: mine });
      const team = beats.find((scene) => scene.templateId === 'biz-team' || scene.templateId === 'biz-hiring');
      const ids = team?.inputs.photos.map((p) => p.mediaId) ?? [];
      expect(ids.length, id).toBe(6);
      expect(ids.filter((m) => mine.includes(m)).sort(), id).toEqual(mine);
      expect(new Set(ids).size, id).toBe(6);
    }
  });
});
