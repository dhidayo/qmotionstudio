import { describe, expect, it } from 'vitest';
import type { TeamDesignSummary } from '@/cloud/teamDesigns';
import type { InboxItem } from '@/messages/rules';
import type { DesignSummary } from '@/persist/summaries';
import type { HomeDesign } from './designs';
import { CHIP_LABEL, EMPTY, chipsFor, designsLink, forYouStrip, greeting, partOfDay, recentItems } from './dashboard';

const summary = (id: string, mode: DesignSummary['mode']): DesignSummary => ({ id, name: id, mode, aspect: '1:1', scenes: 1, createdAt: 0, savedAt: 0 });
const own = (id: string, at: number, mode: DesignSummary['mode'] | null): HomeDesign => ({
  id, name: id, at, where: 'account', summary: mode === null ? null : summary(id, mode), account: null,
});
const team = (projectId: string, updatedAt: number): TeamDesignSummary => ({
  ownerId: 'm1', ownerName: 'Ada Example', projectId, name: projectId, updatedAt, currentVersion: 1, sharedAt: 0, openThreads: 0, unread: 0,
});

describe('the greeting', () => {
  it('says the part of the day by the local hour', () => {
    expect([0, 4, 5, 11, 12, 17, 18, 23].map(partOfDay)).toEqual(['evening', 'evening', 'morning', 'morning', 'afternoon', 'afternoon', 'evening', 'evening']);
  });

  it('uses the first name when there is one', () => {
    expect(greeting(9, 'Grace')).toBe('Good morning, Grace');
    expect(greeting(14, '  ')).toBe('Good afternoon');
    expect(greeting(21, '')).toBe('Good evening');
  });
});

describe('the Recent designs chips', () => {
  const designs = [own('img1', 5, 'showcase'), own('vid1', 4, 'motionAd'), own('cloud', 3, null), own('img2', 2, 'showcase')];

  it('offers Shared with team only on a team', () => {
    expect(chipsFor(false)).toEqual(['all', 'starred', 'images', 'videos']);
    expect(chipsFor(true)).toEqual(['all', 'starred', 'images', 'videos', 'shared']);
    expect(CHIP_LABEL.shared).toBe('Shared with team');
  });

  it('All keeps every own design in order, up to the limit', () => {
    expect(recentItems('all', designs, []).map((item) => item.design.name)).toEqual(['img1', 'vid1', 'cloud', 'img2']);
    expect(recentItems('all', designs, [], 2)).toHaveLength(2);
  });

  it('Images and Videos keep the designs of that kind; one only in the account shows under All only', () => {
    expect(recentItems('images', designs, []).map((item) => item.design.name)).toEqual(['img1', 'img2']);
    expect(recentItems('videos', designs, []).map((item) => item.design.name)).toEqual(['vid1']);
  });

  it('Starred keeps the person’s starred designs, newest first', () => {
    const ids = new Set(designs.filter((d) => d.name === 'img2' || d.name === 'vid1').map((d) => d.id));
    expect(recentItems('starred', designs, [], 8, ids).map((item) => item.design.name)).toEqual(['vid1', 'img2']);
    expect(recentItems('starred', designs, [])).toEqual([]);
  });

  it('Shared with team is the team’s shared designs, newest first', () => {
    const items = recentItems('shared', designs, [team('old', 1), team('new', 9)]);
    expect(items.map((item) => [item.kind, item.design.name])).toEqual([['team', 'new'], ['team', 'old']]);
  });

  it('See all opens the library at the same filter', () => {
    expect(designsLink('all')).toBe('/designs');
    expect(designsLink('starred')).toBe('/designs?view=starred');
    expect(designsLink('images')).toBe('/designs?kind=image');
    expect(designsLink('videos')).toBe('/designs?kind=video');
    expect(designsLink('shared')).toBe('/designs?view=shared');
  });

  it('each chip has its own empty state with one action', () => {
    expect(EMPTY.videos).toEqual({ words: 'No videos yet.', action: 'New video', href: '/studio?new=video' });
    expect(EMPTY.images.href).toBe('/studio?new=image');
    expect(EMPTY.shared.action).toBe('Open Studio');
  });
});

describe('the phone’s strip', () => {
  const item = (kind: InboxItem['kind'], unread: boolean): InboxItem => ({ kind, unread } as InboxItem);

  it('counts what is new, in plain words', () => {
    expect(forYouStrip([])).toBeNull();
    expect(forYouStrip([item('comment-mention', false)])).toBeNull();
    expect(forYouStrip([item('comment-mention', true)])).toBe('1 new mention');
    expect(forYouStrip([item('comment-on-yours', true)])).toBe('1 new comment');
    expect(forYouStrip([item('comment-mention', true), item('message-mention', true)])).toBe('2 new mentions');
    expect(forYouStrip([item('comment-on-yours', true), item('comment-on-yours', true)])).toBe('2 new comments');
    expect(forYouStrip([item('comment-mention', true), item('comment-on-yours', true), item('message-mention', true)])).toBe('3 new mentions and comments');
  });
});
