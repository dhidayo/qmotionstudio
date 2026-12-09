import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CATALOGUE, blocksFor, customFromCents, customStorageGb, extraStorageCents, forBilling, formatStorage,
  largestTeam, parseCatalogue, perPersonCents, priceOf, teamBundle, yearlySavingCents,
} from './catalogue';

describe('the catalogue holds the owner’s prices (D-188)', () => {
  it('prices each plan in US cents a month, with its storage', () => {
    expect(DEFAULT_CATALOGUE.free).toEqual({ monthlyCents: 0, storageGb: 1 });
    expect(DEFAULT_CATALOGUE.pro).toEqual({ monthlyCents: 300, storageGb: 20 });
    expect(DEFAULT_CATALOGUE.teams.map((t) => [t.seats, t.monthlyCents, t.storageGb])).toEqual([
      [3, 1500, 75], [5, 2250, 125], [10, 3500, 250], [20, 5500, 500], [50, 10000, 1250],
    ]);
    expect(DEFAULT_CATALOGUE.custom).toEqual({ perPersonCentsFrom: 200, storageGbPerPerson: 25 });
    expect(DEFAULT_CATALOGUE.extraStorage).toEqual({ blockGb: 100, monthlyCents: 300 });
    expect(largestTeam()).toBe(50);
  });

  it('charges ten months for a year: two months free', () => {
    expect(forBilling(300, 'monthly')).toBe(300);
    expect(forBilling(300, 'yearly')).toBe(3000);
    expect(forBilling(2250, 'yearly')).toBe(22500);
    expect(yearlySavingCents(300)).toBe(600);
    expect(yearlySavingCents(10000)).toBe(20000);
  });

  it('works out a team’s price a person, monthly and yearly', () => {
    const perPerson = (seats: number, billing: 'monthly' | 'yearly'): number => {
      const bundle = teamBundle(seats);
      if (!bundle) throw new Error(`no bundle of ${seats}`);
      return perPersonCents(bundle, billing);
    };
    expect([3, 5, 10, 20, 50].map((s) => perPerson(s, 'monthly'))).toEqual([500, 450, 350, 275, 200]);
    expect([3, 5, 10, 20, 50].map((s) => perPerson(s, 'yearly'))).toEqual([5000, 4500, 3500, 2750, 2000]);
    expect(teamBundle(7)).toBeNull();
  });

  it('prices a custom team from $2.00 a person, with 25 GB each', () => {
    expect(customFromCents(60, 'monthly')).toBe(12000);
    expect(customFromCents(60, 'yearly')).toBe(120000);
    expect(customStorageGb(60)).toBe(1500);
  });

  it('sells extra storage at $3 per 100 GB a month, in whole blocks', () => {
    expect(extraStorageCents(1, 'monthly')).toBe(300);
    expect(extraStorageCents(3, 'monthly')).toBe(900);
    expect(extraStorageCents(3, 'yearly')).toBe(9000);
    expect(extraStorageCents(-2, 'monthly')).toBe(0);
    expect(extraStorageCents(1.7, 'monthly')).toBe(300);
    expect(blocksFor(0)).toBe(0);
    expect(blocksFor(1)).toBe(1);
    expect(blocksFor(100)).toBe(1);
    expect(blocksFor(150)).toBe(2);
  });

  it('prices an order: plan, billing and extra storage together', () => {
    expect(priceOf({ plan: 'pro', billing: 'monthly' })).toEqual({ planCents: 300, extraStorageCents: 0, totalCents: 300, storageGb: 20 });
    expect(priceOf({ plan: 'pro', billing: 'yearly', extraStorageBlocks: 2 })).toEqual({ planCents: 3000, extraStorageCents: 6000, totalCents: 9000, storageGb: 220 });
    expect(priceOf({ plan: 'team', seats: 10, billing: 'yearly', extraStorageBlocks: 1 })).toEqual({ planCents: 35000, extraStorageCents: 3000, totalCents: 38000, storageGb: 350 });
    expect(priceOf({ plan: 'free', billing: 'monthly' })?.totalCents).toBe(0);
    // More than 50 people is Custom: the admin calculator prices it (D-189).
    expect(priceOf({ plan: 'team', seats: 60, billing: 'monthly' })).toBeNull();
  });

  it('writes storage in GB, and in TB from a thousand', () => {
    expect(formatStorage(1)).toBe('1 GB');
    expect(formatStorage(125)).toBe('125 GB');
    expect(formatStorage(1250)).toBe('1.25 TB');
    expect(formatStorage(2000)).toBe('2 TB');
  });

  it('reads a catalogue from the network, and refuses one it cannot trust', () => {
    expect(parseCatalogue(JSON.parse(JSON.stringify(DEFAULT_CATALOGUE)))).toEqual(DEFAULT_CATALOGUE);
    const shuffled = { ...DEFAULT_CATALOGUE, teams: [...DEFAULT_CATALOGUE.teams].reverse() };
    expect(parseCatalogue(shuffled)?.teams.map((t) => t.seats)).toEqual([3, 5, 10, 20, 50]);
    expect(parseCatalogue(null)).toBeNull();
    expect(parseCatalogue('<!doctype html>')).toBeNull();
    expect(parseCatalogue({ ...DEFAULT_CATALOGUE, pro: { monthlyCents: -1, storageGb: 20 } })).toBeNull();
    expect(parseCatalogue({ ...DEFAULT_CATALOGUE, pro: { monthlyCents: 2.5, storageGb: 20 } })).toBeNull();
    expect(parseCatalogue({ ...DEFAULT_CATALOGUE, teams: [] })).toBeNull();
    expect(parseCatalogue({ ...DEFAULT_CATALOGUE, yearly: { monthsCharged: 13 } })).toBeNull();
  });
});
