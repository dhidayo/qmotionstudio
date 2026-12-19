import { describe, expect, it } from 'vitest';
import { inboxLabel, isOnTeam, siteNavItems, type NavViewer } from './siteNav';

const ids = (viewer: NavViewer, page: Parameters<typeof siteNavItems>[1] = 'home'): string[] => siteNavItems(viewer, page).map((item) => item.id);

describe('siteNavItems (D-208)', () => {
  it('keeps the shop window for someone signed out', () => {
    const items = siteNavItems({ status: 'signed-out' }, 'home');
    expect(items.map((i) => i.label)).toEqual(['Templates', 'How it works', 'Pricing']);
    // On the home page its sections are places on the page; elsewhere links back to it.
    expect(items[0]?.href).toBe('#designs');
    expect(siteNavItems({ status: 'signed-out' }, 'pricing').map((i) => i.href)).toEqual(['/#designs', '/#how', '/pricing']);
    expect(siteNavItems({ status: 'signed-out' }, 'pricing')[2]?.current).toBe(true);
  });

  it('shows nothing while a browser that was signed in waits for the account', () => {
    expect(siteNavItems({ status: 'pending' }, 'home')).toEqual([]);
  });

  it('gives someone signed in on Free the app and one Upgrade link, not the shop window', () => {
    const items = siteNavItems({ status: 'signed-in', plan: 'free', teamRole: null }, 'home');
    expect(items.map((i) => [i.id, i.label, i.href])).toEqual([['studio', 'Studio', '/studio'], ['upgrade', 'Upgrade', '/pricing']]);
    expect(ids({ status: 'signed-in', plan: 'free', teamRole: null })).not.toContain('templates');
  });

  it('gives someone paying for Pro their plan, and no Pricing or Upgrade', () => {
    const items = siteNavItems({ status: 'signed-in', plan: 'pro', teamRole: null }, 'home');
    expect(items.map((i) => i.id)).toEqual(['studio', 'plan']);
    const plan = items[1];
    expect(plan?.label).toBe('Pro');
    expect(plan?.badge).toBe(true);
    expect(plan?.spoken).toBe('Your plan: Pro');
    expect(items.map((i) => i.label)).not.toContain('Pricing');
    expect(items.map((i) => i.label)).not.toContain('Upgrade');
  });

  it('gives a team\'s owner and admins the Team and the team\'s plan', () => {
    for (const role of ['owner', 'admin'] as const) {
      const items = siteNavItems({ status: 'signed-in', plan: 'team', teamRole: role }, 'team');
      expect(items.map((i) => [i.id, i.href])).toEqual([['studio', '/studio'], ['team', '/team'], ['plan', '/team/plan']]);
      expect(items[1]?.current).toBe(true);
    }
  });

  it('gives a team member the Team once: their plan is the team page already in the bar', () => {
    for (const role of ['editor', 'viewer', null] as const) {
      expect(ids({ status: 'signed-in', plan: 'team', teamRole: role })).toEqual(['studio', 'team']);
    }
  });

  it('offers Team only to someone on a team', () => {
    expect(ids({ status: 'signed-in', plan: 'pro', teamRole: null })).not.toContain('team');
    expect(isOnTeam({ status: 'signed-in', plan: 'team', teamRole: 'viewer' })).toBe(true);
    expect(isOnTeam({ status: 'signed-in', plan: 'pro', teamRole: null })).toBe(false);
    expect(isOnTeam({ status: 'signed-out' })).toBe(false);
  });

  it('never lists Messages as a link: it is the inbox button', () => {
    expect(siteNavItems({ status: 'signed-in', plan: 'team', teamRole: 'owner' }, 'inbox').map((i) => i.label)).not.toContain('Messages');
  });
});

describe('inboxLabel', () => {
  it('names the button with the count in words', () => {
    expect(inboxLabel(3)).toBe('Messages, 3 unread');
    expect(inboxLabel(1)).toBe('Messages, 1 unread');
    expect(inboxLabel(0)).toBe('Messages, none unread');
    expect(inboxLabel(150)).toBe('Messages, 150 unread');
  });
});
