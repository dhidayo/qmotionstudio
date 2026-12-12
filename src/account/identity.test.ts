import { describe, expect, it } from 'vitest';
import { AVATAR_COLOURS, avatarColour, firstName, initials } from './identity';

describe('how a person is shown (D-204)', () => {
  it('takes the first word of the name as the first name', () => {
    expect(firstName('Grace Example')).toBe('Grace');
    expect(firstName('  Ada   Lovelace ')).toBe('Ada');
    expect(firstName('Zoë')).toBe('Zoë');
    expect(firstName('')).toBe('');
    expect(firstName('   ')).toBe('');
  });

  it('makes initials from the first and last names, one name, or the email address', () => {
    expect(initials('Ada Lovelace', 'user@example.test')).toBe('AL');
    expect(initials('Mary Ann Example', 'user@example.test')).toBe('ME');
    expect(initials('grace', 'user@example.test')).toBe('G');
    expect(initials('', 'user@example.test')).toBe('U');
    expect(initials('  ', 'admin@example.test')).toBe('A');
    expect(initials('élodie Durand', 'user@example.test')).toBe('ÉD');
    // Leading punctuation is skipped, and a word of nothing but punctuation is not a name.
    expect(initials('(Sam) - Example', 'user@example.test')).toBe('SE');
    expect(initials('', '')).toBe('');
  });

  it('picks the same calm colour for the same account every time', () => {
    expect(avatarColour('user-1')).toBe(avatarColour('user-1'));
    expect(AVATAR_COLOURS).toContain(avatarColour('user-1'));
    expect(AVATAR_COLOURS).toContain(avatarColour(''));
    // Different accounts spread across the palette.
    const used = new Set(Array.from({ length: 64 }, (_, i) => avatarColour(`account-${String(i)}`)));
    expect(used.size).toBeGreaterThan(4);
  });

  it('keeps white initials readable on every colour (WCAG 1.4.3, 4.5:1)', () => {
    const luminance = (hex: string): number => {
      const [r, g, b] = [1, 3, 5].map((i) => {
        const c = parseInt(hex.slice(i, i + 2), 16) / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
    };
    for (const colour of AVATAR_COLOURS) {
      expect(1.05 / (luminance(colour) + 0.05), colour).toBeGreaterThanOrEqual(4.5);
    }
  });
});
