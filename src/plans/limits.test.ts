import { describe, expect, it } from 'vitest';
import { getLimits, type Limits } from '@/entitlements';
import { limitsFor, storageGbFor, tierOfPlan, type PlanLimits } from './limits';

describe('plan limits, one source (D-188)', () => {
  it('are exactly today’s entitlements, for Free and Pro, in both modes', () => {
    for (const mode of ['showcase', 'motionAd'] as const) {
      expect(limitsFor('free', mode)).toEqual(getLimits('free', mode));
      expect(limitsFor('pro', mode)).toEqual(getLimits('pro', mode));
    }
  });

  it('keep Free’s watermark and 30-second videos', () => {
    expect(limitsFor('free', 'motionAd')).toMatchObject({ watermark: true, maxDurationMs: 30_000, maxImageShortEdge: 1080 });
    expect(limitsFor('pro', 'motionAd')).toMatchObject({ watermark: false, maxDurationMs: 120_000, maxImageShortEdge: 2160 });
  });

  it('give every Team member Pro’s limits', () => {
    expect(tierOfPlan('team')).toBe('pro');
    expect(limitsFor('team', 'motionAd')).toEqual(limitsFor('pro', 'motionAd'));
  });

  it('give each plan its storage', () => {
    expect(storageGbFor('free')).toBe(1);
    expect(storageGbFor('pro')).toBe(20);
    expect(storageGbFor('free', { onTrial: true })).toBe(5);
    expect(storageGbFor('team', { seats: 50 })).toBe(1250);
    expect(storageGbFor('team', { seats: 60 })).toBe(1500);
    expect(storageGbFor('pro', { extraGb: 100 })).toBe(120);
  });

  it('have the same shape as the entitlements’ limits', () => {
    const one: Limits = limitsFor('free', 'showcase');
    const other: PlanLimits = getLimits('free', 'showcase');
    expect(one).toEqual(other);
  });
});
