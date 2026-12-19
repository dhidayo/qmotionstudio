import { describe, expect, it } from 'vitest';
import { ago } from './time';

const now = new Date('2026-12-19T12:00:00Z').getTime();

describe('ago (D-216)', () => {
  it('says how long ago, plainly', () => {
    expect(ago(now - 10_000, now)).toBe('just now');
    expect(ago(now - 5 * 60_000, now)).toBe('5 min ago');
    expect(ago(now - 2 * 3_600_000, now)).toBe('2 h ago');
    expect(ago(now - 30 * 3_600_000, now)).toBe('yesterday');
    expect(ago(now - 3 * 86_400_000, now)).toBe('3 days ago');
    expect(ago(now - 20 * 86_400_000, now)).toBe('29 Nov');
    expect(ago(new Date('2025-03-02T12:00:00Z').getTime(), now)).toBe('2 Mar 2025');
    expect(ago(now + 5_000, now)).toBe('just now');
  });
});
