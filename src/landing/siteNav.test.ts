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

  it('adds "Your designs" to Home signed out, only when this browser keeps designs (D-213)', () => {
    expect(ids({ status: 'signed-out' })).not.toContain('designs');
    const items = siteNavItems({ status: 'signed-out' }, 'home', { hasDesigns: true });
    expect(items.map((i) => [i.id, i.label, i.href])).toContainEqual(['designs', 'Your designs', '/home']);
    // On Home itself it is the page open.
    expect(siteNavItems({ status: 'signed-out' }, 'portal').find((i) => i.id === 'designs')?.current).toBe(true);
    // Signed in, never: the logo is Home.
    expect(siteNavItems({ status: 'signed-in', plan: 'pro' }, 'home', { hasDesigns: true })).toEqual([]);
  });

  it('shows nothing while a browser that was signed in waits for the account', () => {
    expect(siteNavItems({ status: 'pending' }, 'home')).toEqual([]);
  });

  it('gives someone signed in on Free one Upgrade link and nothing else', () => {
    const items = siteNavItems({ status: 'signed-in', plan: 'free' }, 'home');
    expect(items.map((i) => [i.id, i.label, i.href])).toEqual([['upgrade', 'Upgrade', '/pricing']]);
    expect(siteNavItems({ status: 'signed-in', plan: 'free' }, 'pricing')[0]?.current).toBe(true);
  });

  it('gives someone paying no links at all: the bar carries actions only (D-208, revised)', () => {
    for (const plan of ['pro', 'team'] as const) {
      for (const page of ['home', 'portal', 'pricing', 'team', 'account', 'inbox'] as const) {
        expect(siteNavItems({ status: 'signed-in', plan }, page)).toEqual([]);
      }
    }
  });

  it('never offers Studio, Team or the plan as links: the profile menu holds them', () => {
    for (const plan of ['free', 'pro', 'team'] as const) {
      for (const gone of ['studio', 'team', 'plan', 'templates', 'how', 'pricing']) expect(ids({ status: 'signed-in', plan })).not.toContain(gone);
    }
  });

  it('knows someone on a team', () => {
    expect(isOnTeam({ status: 'signed-in', plan: 'team' })).toBe(true);
    expect(isOnTeam({ status: 'signed-in', plan: 'pro' })).toBe(false);
    expect(isOnTeam({ status: 'signed-out' })).toBe(false);
  });

  it('never lists Messages as a link: it is the inbox button', () => {
    for (const plan of ['free', 'pro', 'team'] as const) {
      expect(siteNavItems({ status: 'signed-in', plan }, 'inbox').map((i) => i.label)).not.toContain('Messages');
    }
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
