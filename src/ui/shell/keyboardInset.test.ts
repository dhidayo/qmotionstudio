import { describe, expect, it } from 'vitest';
import { keyboardInset } from './keyboardInset';

const upright = { layoutHeight: 844, visualHeight: 844, visualTop: 0, scale: 1, typing: false };

describe('keyboardInset (D-193)', () => {
  it('is nothing while nobody is typing', () => {
    expect(keyboardInset(upright)).toBe(0);
    expect(keyboardInset({ ...upright, visualHeight: 500 })).toBe(0);
  });

  it('is the gap under the visual viewport while a field has the focus', () => {
    expect(keyboardInset({ ...upright, visualHeight: 508, typing: true })).toBe(336);
  });

  it('allows for the visual viewport having scrolled down', () => {
    expect(keyboardInset({ ...upright, visualHeight: 508, visualTop: 40, typing: true })).toBe(296);
  });

  it('ignores the browser bars coming and going', () => {
    expect(keyboardInset({ ...upright, visualHeight: 790, typing: true })).toBe(0);
  });

  it('ignores a pinch-zoomed page, whose visual viewport is smaller too', () => {
    expect(keyboardInset({ ...upright, visualHeight: 422, scale: 2, typing: true })).toBe(0);
  });
});
