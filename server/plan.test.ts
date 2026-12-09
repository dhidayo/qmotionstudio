import { describe, expect, it } from 'vitest';
import { effectivePlan, parsePlan, tierForPlan } from '../src/entitlements/plan';
import { getLimits } from '../src/entitlements/index';

describe('plan to entitlements (D-187)', () => {
  const now = Date.parse('2026-12-09T12:00:00Z');

  it('knows free, pro and team; anything else is free', () => {
    expect(parsePlan('pro')).toBe('pro');
    expect(parsePlan('team')).toBe('team');
    expect(parsePlan('PRO')).toBe('free');
    expect(parsePlan('enterprise')).toBe('free');
    expect(parsePlan(null)).toBe('free');
    expect(parsePlan(undefined)).toBe('free');
  });

  it('keeps a paid plan until its end date, and is free after it', () => {
    expect(effectivePlan('pro', null, now)).toBe('pro');
    expect(effectivePlan('pro', '2026-12-31T00:00:00Z', now)).toBe('pro');
    expect(effectivePlan('team', new Date('2027-01-01'), now)).toBe('team');
    expect(effectivePlan('pro', '2026-12-01T00:00:00Z', now)).toBe('free');
    expect(effectivePlan('pro', now, now)).toBe('free');
    expect(effectivePlan('pro', 'not a date', now)).toBe('free');
    expect(effectivePlan('free', '2030-01-01', now)).toBe('free');
  });

  it('gives Pro’s limits to Pro and Team, Free’s to Free', () => {
    expect(tierForPlan('free')).toBe('free');
    expect(tierForPlan('pro')).toBe('pro');
    expect(tierForPlan('team')).toBe('pro');
    expect(getLimits(tierForPlan('team'), 'showcase').watermark).toBe(false);
    expect(getLimits(tierForPlan('free'), 'showcase').watermark).toBe(true);
  });
});
