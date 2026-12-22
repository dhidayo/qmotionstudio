import { afterEach, describe, expect, it, vi } from 'vitest';
import { RAIL_KEY, planHref, readRail, shellNavItems, showsUpgrade, storageAllowance, storageBytes, storagePercent, writeRail } from './nav';

describe('the shell’s places', () => {
  it('signed out or on the way: Home and Designs only', () => {
    expect(shellNavItems({ status: 'signed-out' }, 'home').map((item) => item.id)).toEqual(['home', 'designs']);
    expect(shellNavItems({ status: 'pending' }, 'home').map((item) => item.id)).toEqual(['home', 'designs']);
  });

  it('on a team: Team; otherwise Create a team, to the plans', () => {
    const member = shellNavItems({ status: 'signed-in', plan: 'team', onTeam: true }, 'team');
    expect(member.map((item) => item.id)).toEqual(['home', 'designs', 'inbox', 'team']);
    expect(member.find((item) => item.id === 'team')?.current).toBe(true);
    const free = shellNavItems({ status: 'signed-in', plan: 'free', onTeam: false }, 'inbox');
    expect(free.map((item) => [item.id, item.label, item.href])).toEqual([
      ['home', 'Home', '/home'],
      ['designs', 'Designs', '/designs'],
      ['inbox', 'Inbox', '/inbox'],
      ['create-team', 'Create a team', '/pricing#team'],
    ]);
  });

  it('marks exactly the page that is open', () => {
    const items = shellNavItems({ status: 'signed-in', plan: 'pro', onTeam: false }, 'home');
    expect(items.filter((item) => item.current).map((item) => item.id)).toEqual(['home']);
    expect(shellNavItems({ status: 'signed-in', plan: 'pro', onTeam: false }, 'account').some((item) => item.current)).toBe(false);
  });

  it('Upgrade for Free only', () => {
    expect(showsUpgrade({ status: 'signed-in', plan: 'free', onTeam: false })).toBe(true);
    expect(showsUpgrade({ status: 'signed-in', plan: 'pro', onTeam: false })).toBe(false);
    expect(showsUpgrade({ status: 'signed-out' })).toBe(false);
  });

  it('Plan and billing: the team’s plan for whoever sees its billing, the plans otherwise', () => {
    expect(planHref(true, true)).toBe('/team/plan');
    expect(planHref(true, false)).toBe('/pricing');
    expect(planHref(false, false)).toBe('/pricing');
  });
});

describe('the rail, remembered', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('reads and writes the choice', () => {
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => { kept.set(key, value); },
      removeItem: (key: string) => { kept.delete(key); },
    });
    expect(readRail()).toBe(false);
    writeRail(true);
    expect(kept.get(RAIL_KEY)).toBe('1');
    expect(readRail()).toBe(true);
    writeRail(false);
    expect(readRail()).toBe(false);
  });

  it('storage refused: the full sidebar, and no error', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('refused'); },
      setItem: () => { throw new Error('refused'); },
      removeItem: () => { throw new Error('refused'); },
    });
    expect(readRail()).toBe(false);
    expect(() => { writeRail(true); }).not.toThrow();
  });
});

describe('the storage meter', () => {
  it('says the bytes, the allowance and how full', () => {
    expect(storageBytes(312_000_000)).toBe('312.0 MB');
    expect(storageBytes(1_400_000_000)).toBe('1.4 GB');
    expect(storageBytes(4_000)).toBe('4 KB');
    expect(storageAllowance(1_000_000_000)).toBe('1 GB');
    expect(storageAllowance(50_000_000_000)).toBe('50 GB');
    expect(storagePercent(312_000_000, 1_000_000_000)).toBe(31);
    expect(storagePercent(5, 0)).toBe(100);
    expect(storagePercent(2_000, 1_000)).toBe(100);
  });
});
