import { describe, expect, it } from 'vitest';
import { lapsedExportMessage, lapsedSizeMessage, lapsedWatermarkMessage, teamEndedAt } from './teamLapse';

const ENDED = Date.UTC(2027, 0, 3, 12);
const NOW = Date.UTC(2027, 0, 10);

describe('an ended team licence at export (D-201)', () => {
  it('is a Team plan whose end has passed, and nothing else', () => {
    expect(teamEndedAt({ plan: 'team', planEndsAt: new Date(ENDED).toISOString() }, NOW)).toBe(ENDED);
    expect(teamEndedAt({ plan: 'team', planEndsAt: new Date(NOW + 1).toISOString() }, NOW)).toBeNull();
    expect(teamEndedAt({ plan: 'team', planEndsAt: null }, NOW)).toBeNull();
    // Ordinary Free, and Pro that ended, keep Free's own words.
    expect(teamEndedAt({ plan: 'free', planEndsAt: null }, NOW)).toBeNull();
    expect(teamEndedAt({ plan: 'pro', planEndsAt: new Date(ENDED).toISOString() }, NOW)).toBeNull();
    expect(teamEndedAt(null, NOW)).toBeNull();
  });

  it('tells a member to ask the owner, and the owner to renew', () => {
    expect(lapsedExportMessage({ endedAt: ENDED, owner: false })).toEqual({
      text: 'Your team’s licence ended on 3 January 2027, so Pro designs can’t be exported. Ask your team owner to renew it.', renew: false,
    });
    expect(lapsedExportMessage({ endedAt: ENDED, owner: true })).toEqual({
      text: 'Your team’s licence ended on 3 January 2027. Renew it to export Pro designs again.', renew: true,
    });
    expect(lapsedWatermarkMessage({ endedAt: ENDED, owner: false })).toContain('Ask your team owner to renew it.');
    expect(lapsedSizeMessage({ endedAt: ENDED, owner: true }, 1080)).toContain('1080 pixels');
  });
});
