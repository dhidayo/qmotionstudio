import { describe, expect, it } from 'vitest';
import { cleanName, copyName, defaultDesignName, isDefaultName, MAX_NAME, shortDate } from './designName';

const DEC_19 = new Date(2026, 11, 19, 15, 30).getTime();
const JAN_3 = new Date(2027, 0, 3, 9, 0).getTime();

describe('design names (D-219)', () => {
  it('names a new design for its kind or shape, then the day and the short month', () => {
    expect(defaultDesignName('showcase', '9:16', DEC_19)).toBe('Story, 19 Dec');
    expect(defaultDesignName('showcase', '1:1', JAN_3)).toBe('Square, 3 Jan');
    expect(defaultDesignName('motionAd', '16:9', DEC_19)).toBe('Wide video, 19 Dec');
    expect(defaultDesignName('motionAd', '4:5', JAN_3)).toBe('Portrait video, 3 Jan');
  });

  it('writes the date in British order on this device’s calendar', () => {
    expect(shortDate(DEC_19)).toBe('19 Dec');
    expect(shortDate(new Date(2026, 4, 1, 0, 0).getTime())).toBe('1 May');
  });

  it('cleans every name as the studio does: trimmed, at most 80 characters, never empty', () => {
    expect(cleanName('  Spring sale  ')).toBe('Spring sale');
    expect(cleanName('x'.repeat(200))).toHaveLength(MAX_NAME);
    expect(cleanName('   ')).toBe('Untitled design');
    expect(cleanName('', 'Story, 19 Dec')).toBe('Story, 19 Dec');
  });

  it('names a copy within the limit', () => {
    expect(copyName('Spring sale')).toBe('Spring sale copy');
    expect(copyName('y'.repeat(MAX_NAME))).toHaveLength(MAX_NAME);
  });

  it('knows a name is still the one a design was given, whatever its shape or mode now', () => {
    expect(isDefaultName('Story, 19 Dec', DEC_19)).toBe(true);
    expect(isDefaultName('Wide video, 19 Dec', DEC_19)).toBe(true);
    expect(isDefaultName('Story, 19 Dec', JAN_3)).toBe(false);
    expect(isDefaultName('Spring sale, 19 Dec', DEC_19)).toBe(false);
    expect(isDefaultName('Untitled image', DEC_19)).toBe(false);
  });
});
