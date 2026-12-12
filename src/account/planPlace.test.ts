import { describe, expect, it } from 'vitest';
import { planPlace } from './planPlace';

describe('planPlace', () => {
  it('takes a team\'s owner and admins to its plan and seats', () => {
    expect(planPlace('team', 'owner')).toBe('/team/plan');
    expect(planPlace('team', 'admin')).toBe('/team/plan');
  });

  it('takes a member who cannot manage the team to the team', () => {
    expect(planPlace('team', 'editor')).toBe('/team');
    expect(planPlace('team', 'viewer')).toBe('/team');
    // Their role not known yet: the page every member may open.
    expect(planPlace('team', null)).toBe('/team');
  });

  it('takes anyone on their own plan to the plans', () => {
    expect(planPlace('free', null)).toBe('/pricing');
    expect(planPlace('pro', null)).toBe('/pricing');
  });
});
