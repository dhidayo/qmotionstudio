import { describe, expect, it } from 'vitest';
import { CHUNK_RELOAD_WINDOW_MS, UPDATE_CHECK_MS, areaOf, decideOnUpdate, mayReloadForMissingFile } from './policy';

describe('areaOf', () => {
  it('is the studio at /studio and under it, and the site everywhere else', () => {
    expect(areaOf('/studio')).toBe('studio');
    expect(areaOf('/studio/')).toBe('studio');
    expect(areaOf('/studio/anything')).toBe('studio');
    for (const path of ['/', '/pricing', '/order', '/team', '/team/people', '/account', '/admin', '/privacy', '/studios']) {
      expect(areaOf(path)).toBe('site');
    }
  });
});

describe('decideOnUpdate', () => {
  it('reloads a site page at once', () => {
    expect(decideOnUpdate({ area: 'site', unsavedTyping: false })).toBe('reload');
  });

  it('keeps a site page with typing that has not been sent, and says a new version is ready', () => {
    expect(decideOnUpdate({ area: 'site', unsavedTyping: true })).toBe('notify');
  });

  it('reloads the studio quietly only when saved, idle and not exporting', () => {
    expect(decideOnUpdate({ area: 'studio', projectSaved: true, editing: false, exporting: false })).toBe('reload');
  });

  it('never reloads the studio over work that is not saved, being edited, or being exported', () => {
    expect(decideOnUpdate({ area: 'studio', projectSaved: false, editing: false, exporting: false })).toBe('notify');
    expect(decideOnUpdate({ area: 'studio', projectSaved: true, editing: true, exporting: false })).toBe('notify');
    expect(decideOnUpdate({ area: 'studio', projectSaved: true, editing: false, exporting: true })).toBe('notify');
    expect(decideOnUpdate({ area: 'studio', projectSaved: false, editing: true, exporting: true })).toBe('notify');
  });
});

describe('mayReloadForMissingFile', () => {
  const now = 1_800_000_000_000;

  it('reloads the first time', () => {
    expect(mayReloadForMissingFile(null, now)).toBe(true);
    expect(mayReloadForMissingFile(Number.NaN, now)).toBe(true);
  });

  it('does not reload again within the window, so a missing file cannot loop', () => {
    expect(mayReloadForMissingFile(now - 1_000, now)).toBe(false);
    expect(mayReloadForMissingFile(now - CHUNK_RELOAD_WINDOW_MS + 1, now)).toBe(false);
  });

  it('reloads again once the window has passed, or when the clock went backwards', () => {
    expect(mayReloadForMissingFile(now - CHUNK_RELOAD_WINDOW_MS, now)).toBe(true);
    expect(mayReloadForMissingFile(now + 5_000, now)).toBe(true);
  });
});

it('asks for a new version at least every 30 minutes', () => {
  expect(UPDATE_CHECK_MS).toBeLessThanOrEqual(30 * 60_000);
});
