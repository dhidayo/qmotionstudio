import { describe, expect, it } from 'vitest';
import { failedWords } from './failed';

describe('the page-did-not-load screen (D-231)', () => {
  it('says plainly when the device is offline', () => {
    expect(failedWords('studio', true)).toMatchObject({ title: 'You are offline', offline: true });
    expect(failedWords('landing', true).line).toContain('no internet connection');
  });

  it('says what did not load when the device is online', () => {
    expect(failedWords('studio', false).title).toBe('The studio did not load');
    expect(failedWords('legal', false).title).toBe('This page did not load');
    expect(failedWords('landing', false).line).toBe('Part of it did not download. Reload to try again.');
  });
});
