import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoredTeamLink } from './meta';

/*
 * Which team designs a person can only view (D-202), the answer every
 * editing control in the studio asks through `useViewOnly` (D-203). The
 * device's store is stood in for: each test signs in afresh with its links.
 */
let stored = new Map<string, StoredTeamLink>();
vi.mock('./meta', () => ({
  readTeamLinks: vi.fn(() => Promise.resolve(new Map(stored))),
  writeTeamLink: vi.fn(() => Promise.resolve()),
  forgetTeamLink: vi.fn(() => Promise.resolve()),
}));

const { isViewOnly, loadTeamLinks, teamLinkOf } = await import('./teamLinks');

const base: StoredTeamLink = { ownerId: 'owner', ownerName: 'Grace Example', role: 'viewer', active: true, endsAt: null };
let who = 0;

async function signInWith(links: Record<string, StoredTeamLink>, account = 'me'): Promise<void> {
  stored = new Map(Object.entries(links));
  // Signed out between tests, so each reads its own links.
  who += 1;
  await loadTeamLinks(null);
  await loadTeamLinks(`${account}-${who}`);
}

describe('isViewOnly', () => {
  beforeEach(() => { stored = new Map(); });

  it('is false for a project with no link: a person’s own design', () => {
    expect(isViewOnly(null)).toBe(false);
  });

  it('is true for a viewer, and false for an editor, an admin or the owner', async () => {
    await signInWith({
      v: { ...base, role: 'viewer' },
      e: { ...base, role: 'editor' },
      a: { ...base, role: 'admin' },
      o: { ...base, role: 'owner' },
    });
    expect(isViewOnly(teamLinkOf('v'))).toBe(true);
    expect(isViewOnly(teamLinkOf('e'))).toBe(false);
    expect(isViewOnly(teamLinkOf('a'))).toBe(false);
    expect(isViewOnly(teamLinkOf('o'))).toBe(false);
  });

  it('is true for an editor once the team’s licence has ended, or the design is no longer shared', async () => {
    await signInWith({
      ended: { ...base, role: 'editor', active: false },
      lost: { ...base, role: 'editor', lost: true },
    });
    expect(isViewOnly(teamLinkOf('ended'))).toBe(true);
    expect(isViewOnly(teamLinkOf('lost'))).toBe(true);
  });

  it('is false for the sharer’s own design, whatever their role', async () => {
    who += 1;
    const me = `sharer-${who}`;
    stored = new Map([['mine', { ...base, ownerId: me, role: 'viewer', active: false }]]);
    await loadTeamLinks(null);
    await loadTeamLinks(me);
    expect(isViewOnly(teamLinkOf('mine'))).toBe(false);
  });
});
