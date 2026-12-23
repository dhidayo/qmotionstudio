import { afterEach, describe, expect, it } from 'vitest';
import * as actions from '@/document/actions';
import { createProject } from '@/document/defaults';
import { clearUntouched, isUntouchedNew, markUntouched } from '@/document/untouched';
import { templatesForMode } from '@/templates/manifest';
import { purposeOf } from '@/templates/purpose';
import { WORKSPACES } from '@/templates/workspaces';
import { freshDesign, openerChoices, pickOpener } from './freshDesign';
import { hasWork } from './starter';

/** D-234: new designs open on a design picked at random, and are not kept until changed. */

afterEach(() => { clearUntouched(); });

describe('the designs a new start may open on', () => {
  it('Video picks from video designs and Image from image designs', () => {
    expect(openerChoices('motionAd', '9:16', 'pro', 'both').every((t) => t.kind === 'ad')).toBe(true);
    expect(openerChoices('showcase', '4:5', 'pro', 'both').every((t) => t.kind === 'scene')).toBe(true);
  });

  it('offers free designs on the free plan, and only ones that fit the frame', () => {
    const free = openerChoices('showcase', '1:1', 'free', 'both');
    expect(free.length).toBeGreaterThan(1);
    expect(free.every((t) => t.tier === 'free' && t.supportedAspects.includes('1:1'))).toBe(true);
  });

  it('prefers the purposes this person put first', () => {
    const order = WORKSPACES.business.designOrder;
    const first = new Set<string>(order.slice(0, Math.ceil(order.length / 2)));
    const picks = openerChoices('showcase', '4:5', 'pro', 'business');
    expect(picks.length).toBeGreaterThan(1);
    expect(picks.every((t) => first.has(purposeOf(t)))).toBe(true);
  });

  it('falls back to every usable design when the preferred purposes have none', () => {
    const lone = templatesForMode('motionAd').filter((t) => t.tier === 'free').slice(0, 1);
    const aspect = lone[0]?.supportedAspects[0] ?? '9:16';
    expect(openerChoices('motionAd', aspect, 'free', 'social', lone)).toHaveLength(1);
  });
});

describe('picking one', () => {
  const choices = templatesForMode('showcase').slice(0, 4);
  const id = (at: number): string | undefined => choices[at]?.id;

  it('takes the place the random number lands on', () => {
    expect(pickOpener(choices, [], () => 0)?.id).toBe(id(0));
    expect(pickOpener(choices, [], () => 0.999)?.id).toBe(id(3));
  });

  it('skips recent picks while others remain', () => {
    const skip = choices.slice(0, 3).map((t) => t.id);
    expect(pickOpener(choices, skip, () => 0)?.id).toBe(id(3));
  });

  it('uses the whole list again once every design was picked recently', () => {
    expect(pickOpener(choices, choices.map((t) => t.id), () => 0)?.id).toBe(id(0));
  });

  it('gives nothing when there is nothing to pick', () => {
    expect(pickOpener([], [])).toBeNull();
  });
});

describe('a new design', () => {
  it('opens untouched, so nothing keeps it, and the first change makes it work', async () => {
    const project = await freshDesign('showcase', '4:5');
    expect(project.mode).toBe('showcase');
    expect(isUntouchedNew(project)).toBe(true);
    expect(hasWork(project)).toBe(false);
    const renamed = actions.renameProject('Spring sale').apply(project, { sceneIndex: 0 });
    expect(isUntouchedNew(renamed)).toBe(false);
    expect(hasWork(renamed)).toBe(true);
    // One way: back to the start is still a design that was worked on.
    expect(isUntouchedNew(project)).toBe(false);
  });

  it('only the design that was opened counts as untouched', () => {
    const one = createProject();
    markUntouched(one);
    expect(isUntouchedNew(createProject())).toBe(false);
    expect(isUntouchedNew(one)).toBe(true);
  });
});
