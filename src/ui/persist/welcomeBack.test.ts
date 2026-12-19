import { describe, expect, it } from 'vitest';
import { isDeepLink } from './welcomeBack';

describe('Welcome back is never asked over a deep link (D-168, D-215)', () => {
  it('knows the addresses that name what to open', () => {
    for (const search of ['?project=prj_1', '?new=image', '?design=usr_1.prj_1', '?template=pop-float', '?scene=3', '?aspect=1:1&template=pop-float']) {
      expect(isDeepLink(search), search).toBe(true);
    }
  });

  it('asks on a plain visit, whatever else the address carries', () => {
    for (const search of ['', '?', '?aspect=1:1', '?utm_source=home']) {
      expect(isDeepLink(search), search).toBe(false);
    }
  });
});
