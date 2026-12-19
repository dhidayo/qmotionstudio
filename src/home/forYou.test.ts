import { describe, expect, it } from 'vitest';
import type { InboxItem } from '@/messages/rules';
import { forYouHref, forYouItems, forYouPlace } from './forYou';

const comment = (id: string, createdAt: number, kind: 'comment-mention' | 'comment-on-yours', unread = true): InboxItem => ({
  kind, id, ownerId: 'm1', projectId: 'prj_a', designName: 'Spring sale', authorName: 'Ada', excerpt: 'Looks good', createdAt, unread,
});
const message = (id: string, createdAt: number, unread = true): InboxItem => ({
  kind: 'message-mention', id, conversationId: 'c-team', conversationKind: 'team', conversationTitle: 'Team chat', authorName: 'Ada', excerpt: 'Hi', createdAt, unread,
});

describe('forYouItems (D-216)', () => {
  it('keeps five unread items, mentions first, newest first within each', () => {
    const items = [
      comment('y1', 900, 'comment-on-yours'),
      comment('m1', 100, 'comment-mention'),
      message('t1', 500),
      comment('y2', 950, 'comment-on-yours'),
      message('t2', 50),
      comment('m2', 300, 'comment-mention'),
      comment('y3', 10, 'comment-on-yours'),
      message('read', 999, false),
    ];
    expect(forYouItems(items).map((i) => i.id)).toEqual(['t1', 'm2', 'm1', 't2', 'y2']);
  });

  it('never changes what it is given: choosing items does not mark them read', () => {
    const items = [message('t1', 1), comment('c1', 2, 'comment-mention')];
    const before = JSON.stringify(items);
    forYouItems(items);
    expect(JSON.stringify(items)).toBe(before);
    expect(items.every((i) => i.unread)).toBe(true);
  });

  it('opens a comment at it in the studio, and a message mention in its Inbox conversation', () => {
    expect(forYouHref(comment('c9', 1, 'comment-mention'))).toBe('/studio?design=m1.prj_a&comment=c9');
    expect(forYouHref(message('t1', 1))).toBe('/inbox?c=c-team');
    expect(forYouPlace(message('t1', 1))).toBe('Team chat');
    expect(forYouPlace(comment('c9', 1, 'comment-on-yours'))).toBe('Spring sale');
  });
});
