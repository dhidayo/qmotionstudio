import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as TeamLinks from '@/cloud/teamLinks';
import type { CommentsAnswer } from '@/cloud/teamDesigns';
import type { TeamLink } from '@/cloud/teamLinks';

/** The open design's team link, as the test sets it. */
let link: TeamLink | null = null;
vi.mock('@/cloud/teamLinks', async (importOriginal) => ({
  ...await importOriginal<typeof TeamLinks>(),
  useTeamLink: () => link,
}));
vi.mock('idb-keyval', () => ({
  createStore: () => new Map(),
  get: () => Promise.resolve(undefined),
  set: () => Promise.resolve(),
  del: () => Promise.resolve(),
  keys: () => Promise.resolve([]),
}));

const { CommentsButton, CommentsHost, isShared } = await import('./CommentsPanel');
const { useComments } = await import('./commentsState');
const { useNotes } = await import('./notesState');

const shared: TeamLink = { ownerId: 'user_owner', ownerName: 'Grace Example', role: 'editor', active: true, endsAt: null };
const note = (id: string, resolved = false) => ({ id, body: 'x', sceneIndex: 0, timeMs: 0, createdAt: 1, editedAt: null, resolvedAt: resolved ? 2 : null });
/**
 * Drawn as on a server, a zustand store gives its first state, so the notes
 * are set there too.
 */
function setNotes(notes: ReturnType<typeof note>[]): void {
  useNotes.setState({ notes });
  Object.assign(useNotes.getInitialState(), { notes });
}
const draw = (phone = false): string => renderToStaticMarkup(createElement(CommentsButton, { phone }));

/** The panel, open, on a shared design whose comments have arrived. */
function drawPanel(): string {
  const data: CommentsAnswer = {
    comments: [],
    people: [{ id: 'm2', name: 'Grace Example', email: 'grace@example.test' }],
    me: { id: 'm1', role: 'editor', canComment: true, canEdit: true },
  };
  useComments.setState({ open: true, data });
  Object.assign(useComments.getInitialState(), { open: true, data });
  return renderToStaticMarkup(createElement(CommentsHost));
}

beforeEach(() => {
  link = null;
  setNotes([]);
});

describe('the Comments button (D-210)', () => {
  it('shows on a design that is not shared, signed in or not, on a computer and a phone', () => {
    expect(draw()).toContain('data-comments-button="notes"');
    expect(draw(true)).toContain('data-comments-button="notes"');
    expect(draw()).toContain('Comments');
  });

  it('counts the open private notes on a design that is not shared', () => {
    setNotes([note('note_1'), note('note_2'), note('note_3', true)]);
    const html = draw();
    expect(html).toContain('data-comments-count');
    expect(html).toContain('2 open notes');
    setNotes([note('note_1')]);
    expect(draw()).toContain('1 open note');
  });

  it('counts the team’s open threads and this person’s open private notes on a shared design', () => {
    link = shared;
    setNotes([note('note_1'), note('note_2'), note('note_3', true)]);
    const html = draw();
    expect(html).toContain('data-comments-button="team"');
    // No comments read yet: the two open notes.
    expect(html).toContain('2 open items');
  });

  it('treats a design no longer shared as not shared: private notes', () => {
    link = { ...shared, lost: true };
    expect(draw()).toContain('data-comments-button="notes"');
    expect(isShared(link)).toBe(false);
    expect(isShared(shared)).toBe(true);
    expect(isShared(null)).toBe(false);
  });

  it('on a shared design, asks who can see a new comment, with Team chosen', () => {
    link = shared;
    const html = drawPanel();
    expect(html).toContain('Who can see this');
    expect(html).toMatch(/<input[^>]*data-audience="team"[^>]*checked=""/);
    expect(html).not.toMatch(/<input[^>]*data-audience="me"[^>]*checked=""/);
    // The box is the team's, with @ for people.
    expect(html).toContain('Type @ to mention someone on your team.');
  });
});
