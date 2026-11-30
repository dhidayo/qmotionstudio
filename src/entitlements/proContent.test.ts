import { describe, expect, it } from 'vitest';
import { createProject } from '@/document/defaults';
import type { Overlay, Project } from '@/document/types';
import { summaryFor } from '@/templates/manifest';
import { getLimits } from './index';
import { describeProFeatures, exportNeedsAccount, proFeaturesIn, type ExportChoice } from './proContent';

/**
 * D-177: "The sign-in to export is only applicable when pro content is used."
 * Pro is what §12's limits gate, read against the Free plan.
 */

const FREE_DESIGN = 'pop-float';
const PRO_DESIGN = 'pop-blowout';
const PRO_AD = 'product-drop';

const picture = (shortEdge = 1080): ExportChoice => ({ kind: 'image', shortEdge });
const video = (durationMs = 6_000): ExportChoice => ({ kind: 'video', durationMs });

function project(templateId = FREE_DESIGN, extra: Partial<Project> = {}): Project {
  return { ...createProject({ templateId }), ...extra };
}

const clip = { content: { kind: 'customMedia', mediaId: 'media-1' } } as unknown as Overlay;

describe('the designs these tests rely on', () => {
  it('are the tiers the tests say', () => {
    expect(summaryFor(FREE_DESIGN)?.tier).toBe('free');
    expect(summaryFor(PRO_DESIGN)?.tier).toBe('pro');
    expect(summaryFor(PRO_AD)?.tier).toBe('pro');
  });
});

describe('what in an export is Pro (D-177)', () => {
  it('finds nothing in a Free design, as a picture up to full HD or as a video', () => {
    expect(proFeaturesIn(project(), picture())).toEqual([]);
    expect(proFeaturesIn(project(), video())).toEqual([]);
  });

  it('finds a Pro design in any scene, or the Pro ad a video was made from', () => {
    expect(proFeaturesIn(project(PRO_DESIGN), picture())).toEqual(['design']);
    const two = project();
    const scene = two.scenes[0];
    expect(scene).toBeDefined();
    if (!scene) return;
    expect(proFeaturesIn({ ...two, scenes: [scene, { ...scene, templateId: PRO_DESIGN }] }, video())).toEqual(['design']);
    expect(proFeaturesIn(project(FREE_DESIGN, { sourceAdTemplateId: PRO_AD }), video())).toEqual(['design']);
  });

  it('finds a video clip on top', () => {
    expect(proFeaturesIn(project(FREE_DESIGN, { overlays: [clip] }), video())).toEqual(['videoClip']);
  });

  it('finds a video longer than Free allows for its mode, and only for a video', () => {
    const ad = project(FREE_DESIGN, { mode: 'motionAd' });
    const cap = getLimits('free', 'motionAd').maxDurationMs;
    expect(proFeaturesIn(ad, video(cap))).toEqual([]);
    expect(proFeaturesIn(ad, video(cap + 1))).toEqual(['length']);
    expect(proFeaturesIn(project(), video(getLimits('free', 'showcase').maxDurationMs + 1))).toEqual(['length']);
  });

  it('finds a picture larger than Free saves', () => {
    expect(proFeaturesIn(project(), picture(getLimits('free', 'showcase').maxImageShortEdge))).toEqual([]);
    expect(proFeaturesIn(project(), picture(2160))).toEqual(['size']);
  });

  it('lists everything it finds, in order', () => {
    expect(proFeaturesIn(project(PRO_DESIGN, { overlays: [clip] }), picture(2160))).toEqual(['design', 'videoClip', 'size']);
  });
});

describe('whether an export asks to sign in (D-177)', () => {
  it('never asks of a Free export, signed in or out', () => {
    expect(exportNeedsAccount(project(), picture(), false)).toBe(false);
    expect(exportNeedsAccount(project(), video(), false)).toBe(false);
    expect(exportNeedsAccount(project(), video(), true)).toBe(false);
  });

  it('asks a signed-out person exporting anything Pro', () => {
    expect(exportNeedsAccount(project(PRO_DESIGN), picture(), false)).toBe(true);
    expect(exportNeedsAccount(project(FREE_DESIGN, { overlays: [clip] }), video(), false)).toBe(true);
    expect(exportNeedsAccount(project(), picture(2160), false)).toBe(true);
  });

  it('never asks someone signed in', () => {
    expect(exportNeedsAccount(project(PRO_DESIGN, { overlays: [clip] }), picture(2160), true)).toBe(false);
  });
});

describe('the prompt says why', () => {
  it('names what is Pro in plain words', () => {
    expect(describeProFeatures(['design'])).toBe('a Pro design');
    expect(describeProFeatures(['design', 'videoClip'])).toBe('a Pro design and a video clip');
    expect(describeProFeatures(['design', 'videoClip', 'size'])).toBe('a Pro design, a video clip and a picture larger than Free saves');
  });
});
