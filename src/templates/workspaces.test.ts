import { describe, expect, it } from 'vitest';
import { ASPECTS } from '@/core/types';
import { designSamples } from './samplePhotos';
import { openingPhotoCount } from '@/document/defaults';
import { getLimits } from '@/entitlements';
import { adFilm } from './catalog';
import { CATEGORIES, summaryFor, templatesForMode } from './manifest';
import { DESIGN_PURPOSES, VIDEO_PURPOSES, purposeOf } from './purpose';
import {
  START_HERE, WORKSPACE_IDS, WORKSPACES, defaultFolded, effectiveFolded, foldedAfterSwitch,
  groupOrder, isWorkspaceId, knownFolds, libraryGroups, orderWithin, startHereFor, topGroups,
} from './workspaces';

/**
 * "Set up for" (D-149): the same library, arranged per workspace — never
 * smaller. These hold the arrangement to that.
 */

const sorted = (list: readonly string[]): string[] => [...list].sort();
const KINDS = ['scene', 'ad'] as const;

describe('workspaces (D-149)', () => {
  it('every workspace lists every purpose exactly once', () => {
    for (const id of WORKSPACE_IDS) {
      expect(sorted(groupOrder(id, 'scene')), id).toEqual(sorted(DESIGN_PURPOSES));
      expect(sorted(groupOrder(id, 'ad')), id).toEqual(sorted(VIDEO_PURPOSES));
    }
  });

  it('"everything" is the library as it was: usual order, nothing folded, and a best-of pick (D-182)', () => {
    const both = WORKSPACES.both;
    expect(both.designOrder).toEqual(DESIGN_PURPOSES);
    expect(both.videoOrder).toEqual(VIDEO_PURPOSES);
    expect(both.startHere.scene.length).toBeGreaterThanOrEqual(4);
    expect(both.startHere.ad.length).toBeGreaterThanOrEqual(4);
    expect(both.startHereCaption).not.toBeNull();
    expect(new Set(Object.values(WORKSPACES).map((w) => w.startHereCaption)).size, 'each caption its own').toBe(WORKSPACE_IDS.length);
    expect(both.leadIn).toEqual({});
    expect(defaultFolded('both')).toEqual([]);
    expect(both.opener).toEqual({ templateId: 'depth-parallax', aspect: '9:16', photoCount: 3, durationMs: 10_000 });
  });

  it('social opens on photo galleries, business on business posts, news on dates', () => {
    expect(groupOrder('social', 'scene')[0]).toBe('Photo galleries');
    expect(groupOrder('social', 'ad')[0]).toBe('Recaps & memories');
    expect(groupOrder('business', 'scene')[0]).toBe('Business posts');
    expect(groupOrder('business', 'ad')[0]).toBe('Product launches & offers');
    expect(groupOrder('news', 'scene')[0]).toBe('Events & dates');
    expect(groupOrder('news', 'ad')[0]).toBe('Announcements');
  });

  it('every pick is a real, listed, free design of the right kind, and a free-length film', () => {
    for (const id of WORKSPACE_IDS) {
      for (const kind of KINDS) {
        const picks = WORKSPACES[id].startHere[kind];
        expect(new Set(picks).size, `${id} ${kind} repeats`).toBe(picks.length);
        for (const pick of picks) {
          const summary = summaryFor(pick);
          expect(summary, pick).toBeDefined();
          expect(summary?.kind, pick).toBe(kind);
          expect(summary?.listed, pick).not.toBe(false);
          expect(summary?.tier, pick).toBe('free');
          if (kind === 'ad') expect(summary?.durationMs ?? 0, pick).toBeLessThanOrEqual(getLimits('free', 'motionAd').maxDurationMs);
        }
      }
      expect(WORKSPACES[id].startHere.scene.length).toBeGreaterThanOrEqual(4);
      expect(WORKSPACES[id].startHere.ad.length).toBeGreaterThanOrEqual(4);
    }
  });

  it('each opener is a listed design that takes every frame shape and its photo count', () => {
    const openers = new Set<string>();
    for (const id of WORKSPACE_IDS) {
      const { templateId, aspect, photoCount } = WORKSPACES[id].opener;
      openers.add(templateId);
      const summary = summaryFor(templateId);
      expect(summary?.kind, templateId).toBe('scene');
      expect(summary?.listed, templateId).not.toBe(false);
      expect(ASPECTS).toContain(aspect);
      for (const shape of ASPECTS) expect(summary?.supportedAspects, `${templateId} ${shape}`).toContain(shape);
      expect(photoCount).toBeGreaterThanOrEqual(summary?.photoSlots.min ?? 0);
      expect(photoCount).toBeLessThanOrEqual(summary?.photoSlots.max ?? 0);
      expect(photoCount).toBeLessThanOrEqual(designSamples(templateId).length);
      // The design's own number (D-185), as a link to it would open.
      expect(photoCount, templateId).toBe(openingPhotoCount(templateId));
    }
    expect(openers.size, 'each workspace opens on its own design').toBe(WORKSPACE_IDS.length);
  });

  it('Start here is never a purpose or a category', () => {
    expect(DESIGN_PURPOSES as readonly string[]).not.toContain(START_HERE);
    expect(VIDEO_PURPOSES as readonly string[]).not.toContain(START_HERE);
    expect(CATEGORIES).not.toContain(START_HERE);
  });

  it('only known ids are workspaces', () => {
    expect(isWorkspaceId('social')).toBe(true);
    for (const bad of ['Social', '', 'everything', null, 42, undefined]) expect(isWorkspaceId(bad)).toBe(false);
  });

  it('social brings the coverflows, the soft pops and the parallax forward, and keeps the rest in order', () => {
    const galleries = templatesForMode('showcase').filter((t) => purposeOf(t) === 'Photo galleries');
    const ordered = orderWithin('social', 'Photo galleries', galleries);
    const flows = galleries.filter((t) => t.id.startsWith('flow-'));
    expect(ordered.slice(0, flows.length).map((t) => t.id)).toEqual(flows.map((t) => t.id));
    expect(ordered.slice(flows.length).map((t) => t.id)).toEqual(galleries.filter((t) => !t.id.startsWith('flow-')).map((t) => t.id));

    const moods = templatesForMode('showcase').filter((t) => purposeOf(t) === 'Moodboards');
    expect(orderWithin('social', 'Moodboards', moods).slice(0, 4).map((t) => t.id)).toEqual(['pop-flip', 'pop-scatter', 'pop-dream', 'pop-float']);

    const depth = templatesForMode('showcase').filter((t) => purposeOf(t) === '3D & depth');
    expect(orderWithin('social', '3D & depth', depth)[0]?.id).toBe('depth-parallax');

    for (const id of ['business', 'news', 'both'] as const) expect(orderWithin(id, 'Photo galleries', galleries)).toBe(galleries);
  });

  it('every design appears in exactly one group, whatever the workspace or filter', () => {
    for (const id of WORKSPACE_IDS) {
      for (const kind of KINDS) {
        const all = templatesForMode(kind === 'ad' ? 'motionAd' : 'showcase');
        const inputs = [all, all.filter((t) => t.tier === 'free')];
        for (const templates of inputs) {
          for (const narrowed of [false, true]) {
            const layout = libraryGroups({ templates, workspace: id, kind, narrowed });
            const listed = layout.groups.flatMap((g) => g.templates.map((t) => t.id));
            expect(sorted(listed), `${id} ${kind}`).toEqual(sorted(templates.map((t) => t.id)));
            expect(layout.groups.every((g) => g.templates.length > 0)).toBe(true);
            const picks = layout.startHere.map((t) => t.id);
            expect(new Set(picks).size).toBe(picks.length);
            for (const pick of picks) expect(templates.map((t) => t.id)).toContain(pick);
            if (narrowed) expect(picks).toEqual([]);
          }
        }
      }
    }
  });

  it('below Start here, the groups change with the purpose (D-160)', () => {
    const all = templatesForMode('showcase');
    const first = (id: (typeof WORKSPACE_IDS)[number]): string | undefined =>
      libraryGroups({ templates: all, workspace: id, kind: 'scene', narrowed: false }).groups[0]?.name;
    expect(first('social')).toBe('Photo galleries');
    expect(first('business')).toBe('Business posts');
    expect(first('news')).toBe('Events & dates');
    // Every group is a purpose: no category heading can come back.
    const names = libraryGroups({ templates: all, workspace: 'social', kind: 'scene', narrowed: false }).groups.map((g) => g.name);
    for (const name of names) expect(DESIGN_PURPOSES as readonly string[], name).toContain(name);
  });

  it('old folds: category names are dropped, Start here and purposes kept in order (D-160)', () => {
    // Also proves no category shares a name with a purpose, or dropping one would drop the other.
    expect(knownFolds(CATEGORIES)).toEqual([]);
    const mixed = ['Moodboards', CATEGORIES[0] ?? '', START_HERE, 'Hiring', CATEGORIES[1] ?? '', 'Photo galleries'];
    expect(knownFolds(mixed)).toEqual(['Moodboards', START_HERE, 'Hiring', 'Photo galleries']);
    expect(knownFolds([])).toEqual([]);
  });

  it('"everything" by purpose groups exactly as the library always has', () => {
    const all = templatesForMode('showcase');
    const layout = libraryGroups({ templates: all, workspace: 'both', kind: 'scene', narrowed: false });
    const before = DESIGN_PURPOSES
      .map((purpose) => ({ name: purpose, ids: all.filter((t) => purposeOf(t) === purpose).map((t) => t.id) }))
      .filter((g) => g.ids.length > 0);
    expect(layout.groups.map((g) => ({ name: g.name, ids: g.templates.map((t) => t.id) }))).toEqual(before);
  });

  /*
   * D-182: "The start here seems not to be showing relevant ones for the
   * category selected." These hold every pick to its purpose.
   */
  describe('Start here fits the purpose (D-182)', () => {
    const own = ['social', 'business', 'news'] as const;

    it('every pick sits in one of its workspace\'s first groups', () => {
      // Scenes: the first six of twenty groups; films: the first four of twelve.
      const reach = { scene: 6, ad: 4 } as const;
      for (const id of own) {
        for (const kind of KINDS) {
          const first = groupOrder(id, kind).slice(0, reach[kind]);
          for (const pick of WORKSPACES[id].startHere[kind]) {
            const summary = summaryFor(pick);
            if (summary === undefined) throw new Error(`${pick} is not in the library`);
            expect(first, `${id} ${kind}: ${pick} is in ${purposeOf(summary)}`).toContain(purposeOf(summary));
          }
        }
      }
    });

    it('Social picks are photo-led: every one carries photographs', () => {
      for (const kind of KINDS) {
        for (const pick of WORKSPACES.social.startHere[kind]) {
          const summary = summaryFor(pick);
          expect(summary?.photoSlots.max ?? 0, pick).toBeGreaterThan(0);
        }
      }
      // A film is photo-led when most of its beats show photographs, not one.
      for (const pick of WORKSPACES.social.startHere.ad) {
        const film = adFilm(pick);
        if (film === undefined) throw new Error(`${pick} is not a catalogue film`);
        const withPhotos = film.scenes.filter((scene) => (scene.photoCount ?? 0) > 0).length;
        expect(withPhotos * 2, pick).toBeGreaterThanOrEqual(film.scenes.length);
      }
    });

    it('no two workspaces lead with the same film', () => {
      const leads = own.map((id) => WORKSPACES[id].startHere.ad[0]);
      expect(new Set(leads).size).toBe(leads.length);
    });

    it('All\'s picks span the purposes: a different group each, from every workspace\'s own picks', () => {
      for (const kind of KINDS) {
        const picks = WORKSPACES.both.startHere[kind];
        const groups = picks.map((pick) => {
          const summary = summaryFor(pick);
          if (summary === undefined) throw new Error(`${pick} is not in the library`);
          return purposeOf(summary);
        });
        expect(new Set(groups).size, `${kind}: ${groups.join(', ')}`).toBe(picks.length);
      }
      for (const id of own) {
        const shared = WORKSPACES.both.startHere.ad.filter((pick) => WORKSPACES[id].startHere.ad.includes(pick));
        expect(shared.length, `All shows something from ${id}`).toBeGreaterThan(0);
      }
    });

    it('every pick is in the library a person sees, in both kinds and every workspace', () => {
      for (const id of WORKSPACE_IDS) {
        for (const kind of KINDS) {
          const all = templatesForMode(kind === 'ad' ? 'motionAd' : 'showcase');
          const shown = libraryGroups({ templates: all, workspace: id, kind, narrowed: false }).startHere.map((t) => t.id);
          expect(shown, `${id} ${kind}`).toEqual(WORKSPACES[id].startHere[kind]);
        }
      }
    });

    it('switching to any purpose opens Start here, even where every group was folded', () => {
      for (const id of WORKSPACE_IDS) expect(foldedAfterSwitch([START_HERE, 'Hiring'], id), id).not.toContain(START_HERE);
      expect(foldedAfterSwitch([START_HERE, 'Hiring'], 'both')).toEqual(['Hiring']);
    });
  });

  it('Start here keeps pick order and drops picks a filter has removed', () => {
    const all = templatesForMode('showcase');
    expect(startHereFor('social', 'scene', all).map((t) => t.id)).toEqual(WORKSPACES.social.startHere.scene);
    const without = all.filter((t) => t.id !== 'flow-coverflow');
    expect(startHereFor('social', 'scene', without).map((t) => t.id)).not.toContain('flow-coverflow');
  });

  it('folds: defaults until the person folds something, and a switch opens the top groups', () => {
    expect(effectiveFolded(null, 'social').has('Moodboards')).toBe(true);
    expect(effectiveFolded(null, 'social').has('Photo galleries')).toBe(false);
    expect(effectiveFolded(null, 'social').has(START_HERE)).toBe(false);
    expect(effectiveFolded([], 'social').size, 'an empty stored list wins').toBe(0);
    expect(topGroups('business')).toEqual([START_HERE, 'Business posts', 'Product launches & offers']);
    expect(foldedAfterSwitch([START_HERE, 'Business posts', 'Moodboards', 'Product launches & offers'], 'business')).toEqual(['Moodboards']);
    expect(foldedAfterSwitch(['Headlines & hooks'], 'both')).toEqual(['Headlines & hooks']);
  });

  it('never calls itself a mode, a workspace or an environment on screen', () => {
    for (const id of WORKSPACE_IDS) {
      const w = WORKSPACES[id];
      const words = [w.name, w.short, w.line, w.startHereCaption ?? '', w.toast, w.tour.design?.wide ?? '', w.tour.design?.phone ?? '', w.tour.photos ?? ''];
      for (const text of words) expect(text, text).not.toMatch(/\bmode\b|workspace|environment/i);
    }
  });
});
