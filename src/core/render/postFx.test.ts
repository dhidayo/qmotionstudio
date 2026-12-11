import { describe, expect, it } from 'vitest';
import { drawWatermark, watermarkInk } from './postFx';
import type { Ctx2D } from '@/core/types';
import { BRAND } from '@/brand';
import { LOOK_PRESETS } from '@/templates/_shared/look';

describe('the watermark (D-121)', () => {
  it('is dark on light grounds and light on dark ones', () => {
    expect(watermarkInk('#f2e6d0').fill).toMatch(/^rgba\(20,/);
    expect(watermarkInk('#ffd23f').fill).toMatch(/^rgba\(20,/);
    expect(watermarkInk('#0c0c11').fill).toMatch(/^rgba\(255,/);
    expect(watermarkInk('#1d3fcf').fill).toMatch(/^rgba\(255,/);
  });

  it('goes dark on every light look and light on every dark one', () => {
    for (const look of LOOK_PRESETS) {
      const dark = watermarkInk(look.palette.bg).fill.startsWith('rgba(20,');
      if (look.tone === 'light') expect(dark, look.id).toBe(true);
      if (look.tone === 'dark') expect(dark, look.id).toBe(false);
    }
  });

  it('says the product’s name, from the brand module (D-198)', () => {
    const written: string[] = [];
    const ctx = { save() {}, restore() {}, fillText: (text: string) => { written.push(text); } } as unknown as Ctx2D;
    drawWatermark(ctx, { w: 1080, h: 1080 });
    expect(written).toEqual([BRAND.watermark]);
    expect(BRAND.watermark).toBe(`Made with ${BRAND.name}`);
  });
});
